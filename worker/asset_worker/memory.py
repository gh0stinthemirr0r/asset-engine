"""VRAM strategies. Each plan from the Rust planner maps onto diffusers'
memory primitives:

* ``resident``       – everything on the GPU
* ``hybrid``         – denoiser + VAE resident, text encoder streamed on demand
* ``model_offload``  – accelerate hooks swap whole components (``enable_model_cpu_offload``)
* ``group_offload``  – leaf-level weight streaming with CUDA-stream prefetch
* ``sequential``     – ``enable_sequential_cpu_offload`` (minimum footprint)

plus FP8 weight storage (``enable_layerwise_casting``) and VAE tiling.
"""

from __future__ import annotations

import gc
import logging
from typing import Any, Iterable

log = logging.getLogger("asset_worker.memory")

DENOISERS = ("transformer", "transformer_2")
ENCODERS = ("text_encoder", "text_encoder_2", "image_encoder")


def device() -> Any:
    import torch

    return torch.device("cuda:0" if torch.cuda.is_available() else "cpu")


def has_cuda() -> bool:
    try:
        import torch

        return torch.cuda.is_available()
    except Exception:
        return False


def cleanup() -> None:
    gc.collect()
    if has_cuda():
        import torch

        torch.cuda.empty_cache()
        try:
            torch.cuda.ipc_collect()
        except Exception:
            pass


def enforce_budget(budget_gb: float | None) -> None:
    """Cap this process's CUDA allocations at the planner's budget.

    On Windows the NVIDIA driver silently spills VRAM overruns into shared
    system memory, which makes a job 10–50× slower instead of failing. With a
    cap, PyTorch raises OutOfMemoryError and the scheduler retries the job with
    a leaner strategy."""
    if budget_gb is None or not has_cuda():
        return
    import torch

    total = torch.cuda.get_device_properties(0).total_memory / 1024**3
    # The CUDA context (~0.45 GB) isn't tracked by the caching allocator.
    # A fixed 25% floor allowed 20 GiB on an 80 GiB card in an 8 GiB profile.
    fraction = max(0.0, min(0.98, (float(budget_gb) - 0.45) / total))
    torch.cuda.set_per_process_memory_fraction(fraction, 0)


def reset_peak() -> None:
    if has_cuda():
        import torch

        torch.cuda.reset_peak_memory_stats()


def stats() -> dict[str, float]:
    if not has_cuda():
        return {}
    import torch

    gib = 1024**3
    free, total = torch.cuda.mem_get_info()
    return {
        "allocatedGb": round(torch.cuda.memory_allocated() / gib, 3),
        "reservedGb": round(torch.cuda.memory_reserved() / gib, 3),
        "peakGb": round(torch.cuda.max_memory_reserved() / gib, 3),
        "freeGb": round(free / gib, 3),
        "totalGb": round(total / gib, 3),
    }


def _is_quantized(module: Any) -> bool:
    if getattr(module, "is_quantized", False):
        return True
    cfg = getattr(module, "config", None)
    return bool(getattr(cfg, "quantization_config", None)) if cfg is not None else False


def _modules(pipe: Any, names: Iterable[str]) -> list[tuple[str, Any]]:
    import torch

    out = []
    for n in names:
        m = getattr(pipe, n, None)
        if isinstance(m, torch.nn.Module):
            out.append((n, m))
    return out


def apply_fp8(pipe: Any) -> list[str]:
    """Store denoiser weights in FP8 (e4m3) and upcast per layer to BF16."""
    import torch

    applied = []
    for name, m in _modules(pipe, DENOISERS):
        if _is_quantized(m):
            continue
        if hasattr(m, "enable_layerwise_casting"):
            m.enable_layerwise_casting(storage_dtype=torch.float8_e4m3fn, compute_dtype=torch.bfloat16)
            applied.append(name)
    if applied:
        log.info("FP8 weight storage enabled for %s", ", ".join(applied))
    return applied


def _group_offload(module: Any, onload: Any, pin: bool = True) -> None:
    """Leaf-level weight streaming with CUDA-stream prefetch. ``pin=False``
    pins each group on the fly instead of pre-pinning the whole model, which
    keeps 40+ GB of streamed weights pageable so the OS isn't starved."""
    import inspect

    import torch
    from diffusers.hooks import apply_group_offloading

    kwargs: dict[str, Any] = dict(onload_device=onload, offload_device=torch.device("cpu"), offload_type="leaf_level", use_stream=True)
    if not pin and "low_cpu_mem_usage" in inspect.signature(apply_group_offloading).parameters:
        kwargs["low_cpu_mem_usage"] = True
    if hasattr(module, "enable_group_offload"):
        module.enable_group_offload(**kwargs)
        return
    apply_group_offloading(module, **kwargs)


def force_execution_device(pipe: Any, dev: Any) -> None:
    """Some pipelines infer their device from the first registered module.
    With streamed weights that module lives on the CPU, so pin it explicitly."""
    try:
        current = pipe._execution_device
    except Exception:
        current = None
    if current is not None and getattr(current, "type", None) == dev.type:
        return
    cls = pipe.__class__
    patched = type(cls.__name__, (cls,), {"_execution_device": property(lambda self: dev)})
    pipe.__class__ = patched
    log.info("pinned execution device to %s", dev)


def apply_plan(pipe: Any, plan: dict[str, Any], *, fp8_applied: bool = False) -> None:
    level = plan.get("level", "model_offload")
    pin = bool(plan.get("pinMemory", True))
    dev = device()
    if plan.get("fp8") and not fp8_applied:
        apply_fp8(pipe)
    if dev.type != "cuda":
        log.warning("CUDA unavailable; running on CPU (very slow)")
        pipe.to(dev)
        return
    if level == "resident":
        pipe.to(dev)
    elif level == "hybrid":
        # Denoiser + VAE resident; text encoders stream layer-by-layer on use.
        import torch

        streamed = set()
        for name, m in _modules(pipe, ENCODERS):
            _group_offload(m, dev, pin)
            streamed.add(name)
        for name, comp in getattr(pipe, "components", {}).items():
            if isinstance(comp, torch.nn.Module) and name not in streamed:
                comp.to(dev)
        force_execution_device(pipe, dev)
    elif level == "model_offload":
        pipe.enable_model_cpu_offload(device=dev)
    elif level == "group_offload":
        streamed = set()
        for name, m in _modules(pipe, DENOISERS + ENCODERS):
            _group_offload(m, dev, pin)
            streamed.add(name)
        import torch

        for name, comp in getattr(pipe, "components", {}).items():
            if isinstance(comp, torch.nn.Module) and name not in streamed:
                comp.to(dev)
        force_execution_device(pipe, dev)
    elif level == "sequential":
        pipe.enable_sequential_cpu_offload(device=dev)
    else:
        raise ValueError(f"unknown offload level {level!r}")
    log.info("memory plan applied: %s%s", level, " + fp8" if plan.get("fp8") else "")


def configure_vae(pipe: Any, tiling: bool) -> None:
    vae = getattr(pipe, "vae", None)
    if vae is None:
        return
    try:
        if tiling and hasattr(vae, "enable_tiling"):
            vae.enable_tiling()
        elif not tiling and hasattr(vae, "disable_tiling"):
            vae.disable_tiling()
    except Exception as e:  # some VAEs don't implement tiling
        log.debug("VAE tiling toggle unsupported: %s", e)


def release_pipeline(pipe: Any) -> None:
    if pipe is None:
        return
    try:
        if hasattr(pipe, "remove_all_hooks"):
            pipe.remove_all_hooks()
    except Exception:
        pass
    try:
        import torch

        for comp in getattr(pipe, "components", {}).values():
            if isinstance(comp, torch.nn.Module):
                try:
                    comp.to("meta")
                except Exception:
                    pass
    except Exception:
        pass
