"""MiniMax Music 3 adapter: complete songs (up to 5 min) from lyrics plus a
structured music description, via diffusers' modular pipeline.

The 8B planner LLM is far larger than 16 GB allows next to the synthesis
stack, so this follows MiniMax's documented low-VRAM recipe: automatic CPU
offload for every component, with the language model additionally streamed
layer by layer. BPM/key/time signature are folded into the caption, which is
how the model is conditioned."""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

import numpy as np

from .. import memory
from ..context import JobContext
from ..errors import WorkerError
from .base import AudioAdapter, music_caption

log = logging.getLogger("asset_worker.minimax")


class MiniMaxMusic3Adapter(AudioAdapter):
    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        super().__init__(spec, plan)
        self.pipe: Any = None
        self.manager: Any = None

    def load(self, ctx: JobContext) -> None:
        import torch

        try:
            from diffusers import ComponentsManager, ModularPipeline
            from diffusers.hooks import apply_group_offloading
        except ImportError as e:
            raise WorkerError("RUNTIME_INCOMPLETE", "This diffusers build lacks modular pipelines; repair the runtime.") from e

        ctx.stage("loading model", message=f"Loading {self.name} (8B planner + synthesis)")
        dev = memory.device()
        self.manager = ComponentsManager()
        if dev.type == "cuda":
            self.manager.enable_auto_cpu_offload(device=dev)
        self.pipe = ModularPipeline.from_pretrained(self.path("base"), components_manager=self.manager)
        try:
            self.pipe.load_components(dtype=torch.bfloat16)
        except TypeError:
            self.pipe.load_components(torch_dtype=torch.bfloat16)
        lm = getattr(self.pipe, "language_model", None)
        if dev.type == "cuda" and lm is not None and self.plan.get("level") in ("group_offload", "sequential"):
            import inspect

            kw: dict[str, Any] = dict(onload_device=dev, offload_type="leaf_level", use_stream=True)
            if not self.plan.get("pinMemory", True) and "low_cpu_mem_usage" in inspect.signature(apply_group_offloading).parameters:
                kw["low_cpu_mem_usage"] = True
            apply_group_offloading(lm, **kw)
            log.info("language model streams from system RAM (%s)", "pinned" if self.plan.get("pinMemory", True) else "paged")

    def unload(self) -> None:
        memory.release_pipeline(self.pipe)
        self.pipe = None
        self.manager = None

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[Any, int]:
        import torch

        if (req.get("task") or "t2m") != "t2m":
            raise WorkerError("UNSUPPORTED", f"{self.name} only generates new songs (no cover/repaint)")
        m = req.get("music") or {}
        seconds = float(req.get("audioSeconds") or 90.0)
        lyrics = "[Instrumental]" if m.get("instrumental") else (m.get("lyrics") or "")
        kwargs = {
            "prompt": music_caption(req),
            "lyrics": lyrics,
            "audio_duration": seconds,
            "num_inference_steps": int(req.get("steps") or 30),
            "generator": torch.Generator(device="cpu").manual_seed(int(seed)),
            "output": "audios",
        }

        # Modular pipelines expose no step callback; report elapsed time so the
        # UI shows life during the (long) autoregressive composition phase.
        stop = threading.Event()
        started = time.perf_counter()
        expected = max(30.0, seconds * 1.6)

        def heartbeat() -> None:
            while not stop.wait(2.0):
                elapsed = time.perf_counter() - started
                ctx._emit(  # noqa: SLF001 - internal progress hook
                    stage="denoising",
                    message=f"Composing and synthesizing · {int(elapsed)} s",
                    fraction=ctx.unit_fraction(min(0.9, 0.9 * elapsed / expected)),
                    etaSeconds=max(0.0, expected - elapsed),
                )

        ctx.stage("denoising", message="Composing (planner LLM)")
        beat = threading.Thread(target=heartbeat, daemon=True)
        beat.start()
        try:
            with torch.inference_mode():
                out = self.pipe(**kwargs)
        finally:
            stop.set()
        audio = out[0] if isinstance(out, (list, tuple)) else out
        if hasattr(audio, "ndim") and audio.ndim == 3:
            audio = audio[0]
        rate = int(getattr(self.pipe, "sampling_rate", 32000) or 32000)
        return (audio if not isinstance(audio, np.ndarray) else audio.astype(np.float32)), rate
