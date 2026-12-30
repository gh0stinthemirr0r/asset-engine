"""Runtime health report, printed as a single JSON line."""

from __future__ import annotations

import importlib
import json
import os
import platform
import sys
from typing import Any


def _version(mod: str) -> str | None:
    try:
        m = importlib.import_module(mod)
        return getattr(m, "__version__", "unknown")
    except Exception:
        return None


def run() -> int:
    report: dict[str, Any] = {
        "ok": False,
        "python": platform.python_version(),
        "executable": sys.executable,
        "platform": platform.platform(),
        "errors": [],
        "warnings": [],
        "pipelines": {},
        "features": {},
    }
    errors: list[str] = report["errors"]
    warnings: list[str] = report["warnings"]

    try:
        import torch

        report["torch"] = torch.__version__
        report["cuda"] = torch.version.cuda
        report["cudaAvailable"] = torch.cuda.is_available()
        if torch.cuda.is_available():
            p = torch.cuda.get_device_properties(0)
            report["device"] = p.name
            report["vramTotalGb"] = round(p.total_memory / 1024**3, 2)
            report["computeCapability"] = f"{p.major}.{p.minor}"
            report["bf16"] = bool(torch.cuda.is_bf16_supported())
            report["features"]["fp8"] = (p.major, p.minor) >= (8, 9)
        else:
            warnings.append("CUDA is not available to PyTorch. Generation will be extremely slow; check the GPU driver and the CUDA wheel index.")
    except Exception as e:
        errors.append(f"PyTorch failed to import: {e}")

    for name in ("diffusers", "transformers", "accelerate", "huggingface_hub", "safetensors", "gguf", "numpy", "PIL", "av", "kokoro_onnx"):
        report[name if name != "PIL" else "pillow"] = _version(name)
    for required in ("diffusers", "transformers", "accelerate", "huggingface_hub"):
        if report.get(required) is None:
            errors.append(f"{required} is not installed")
    if not report.get("kokoro_onnx"):
        warnings.append("Kokoro narration needs kokoro-onnx. Repair the runtime to install it.")
    if report.get("transformers"):
        import transformers

        for cls in ("VitsModel", "MusicgenForConditionalGeneration"):
            try:
                report["pipelines"][cls] = getattr(transformers, cls, None) is not None
            except Exception:
                report["pipelines"][cls] = False

    if report.get("diffusers"):
        try:
            import diffusers

            for cls in (
                "WanPipeline",
                "WanImageToVideoPipeline",
                "Flux2KleinPipeline",
                "StableDiffusionPipeline",
                "StableDiffusionXLPipeline",
                "StableAudioPipeline",
                "AudioLDMPipeline",
                "AudioLDM2Pipeline",
                "ModularPipeline",
                "GGUFQuantizationConfig",
                "AutoencoderKLWan",
            ):
                try:
                    report["pipelines"][cls] = getattr(diffusers, cls, None) is not None
                except Exception:
                    report["pipelines"][cls] = False
            try:
                from diffusers.hooks import apply_group_offloading  # noqa: F401

                report["features"]["groupOffload"] = True
            except Exception:
                report["features"]["groupOffload"] = False
            try:
                from diffusers import ModelMixin

                report["features"]["layerwiseCasting"] = hasattr(ModelMixin, "enable_layerwise_casting")
            except Exception:
                report["features"]["layerwiseCasting"] = False
            if not report["pipelines"].get("WanPipeline"):
                errors.append("diffusers is too old for Wan 2.2 (WanPipeline missing)")
            report["pipelines"]["LTX2Pipeline"] = getattr(diffusers, "LTX2Pipeline", None) is not None
            if report["pipelines"]["LTX2Pipeline"] and report.get("av") is None:
                warnings.append("PyAV is missing; LTX-2.5 image-to-video and clip chaining need it (repair the runtime)")
            if not report["pipelines"].get("Flux2KleinPipeline"):
                warnings.append("diffusers has no Flux2KleinPipeline; FLUX.2 [klein] needs diffusers ≥ 0.37 or git main")
        except Exception as e:
            errors.append(f"diffusers failed to import: {e}")

    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        report["ffmpeg"] = exe if os.path.isfile(exe) else None
        if not report["ffmpeg"]:
            errors.append("ffmpeg binary missing (imageio-ffmpeg)")
    except Exception as e:
        errors.append(f"imageio-ffmpeg unavailable: {e}")

    try:
        import psutil

        report["ramTotalGb"] = round(psutil.virtual_memory().total / 1024**3, 1)
    except Exception:
        pass

    report["ok"] = not errors
    if errors:
        report["message"] = errors[0]
    elif warnings:
        report["message"] = warnings[0]
    else:
        report["message"] = f"Ready: torch {report.get('torch')} · CUDA {report.get('cuda')} · diffusers {report.get('diffusers')}"
    print(json.dumps(report))
    return 0 if report["ok"] else 1
