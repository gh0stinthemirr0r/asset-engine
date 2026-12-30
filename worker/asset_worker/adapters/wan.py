"""Wan 2.2 adapter: TI2V-5B (unified text/image-to-video) and the A14B
Mixture-of-Experts models (optionally GGUF-quantized experts).

For TI2V-5B a ``WanImageToVideoPipeline`` is derived from the text-to-video
pipeline so both tasks share one set of weights in memory."""

from __future__ import annotations

import inspect
import json
import logging
import os
from typing import Any

import numpy as np
from PIL import Image

from .. import media, memory
from ..context import JobContext
from ..errors import WorkerError
from .base import VideoAdapter, cpu_generator, filter_kwargs

log = logging.getLogger("asset_worker.wan")


class WanAdapter(VideoAdapter):
    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        super().__init__(spec, plan)
        self.t2v: Any = None
        self.i2v: Any = None
        self.active: Any = None

    # ── loading ─────────────────────────────────────────────────────────
    def load(self, ctx: JobContext) -> None:
        import torch
        import diffusers
        from diffusers import AutoencoderKLWan

        base = self.path("base")
        dtype = torch.bfloat16
        with open(os.path.join(base, "model_index.json"), encoding="utf-8") as f:
            index = json.load(f)
        cls_name = index.get("_class_name", "WanPipeline")

        ctx.stage("loading model", message="Loading the Wan VAE")
        # The Wan VAE decodes noticeably cleaner in FP32 and is small enough.
        vae = AutoencoderKLWan.from_pretrained(base, subfolder="vae", torch_dtype=torch.float32)
        extra: dict[str, Any] = {"vae": vae, "torch_dtype": dtype}

        if "gguf" in self.paths:
            extra.update(self._load_gguf_experts(base, dtype, ctx))

        ctx.stage("loading model", message=f"Loading {self.name}")
        pipe_cls = getattr(diffusers, cls_name, None) or diffusers.WanPipeline
        primary = pipe_cls.from_pretrained(base, **extra)
        primary.set_progress_bar_config(disable=True)

        if cls_name == "WanImageToVideoPipeline":
            self.i2v = primary
        else:
            self.t2v = primary
            if "i2v" in self.tasks:
                self.i2v = self._derive_i2v(primary)

        if self.plan.get("fp8"):
            memory.apply_fp8(primary)
        self._activate(primary)

    def _load_gguf_experts(self, base: str, dtype: Any, ctx: JobContext) -> dict[str, Any]:
        from diffusers import GGUFQuantizationConfig, WanTransformer3DModel

        gguf_dir = self.path("gguf")
        q = GGUFQuantizationConfig(compute_dtype=dtype)
        experts = {}
        for key, sub, label in (("ggufHigh", "transformer", "high-noise"), ("ggufLow", "transformer_2", "low-noise")):
            rel = self.options.get(key)
            if not rel:
                raise WorkerError("CATALOG_ERROR", f"{self.name}: catalog option '{key}' is missing")
            file = os.path.join(gguf_dir, rel)
            if not os.path.isfile(file):
                raise WorkerError("MODEL_FILES_MISSING", f"{self.name}: {rel} is missing. Re-download the model.")
            ctx.stage("loading model", message=f"Loading the {label} expert (GGUF)")
            experts[sub] = WanTransformer3DModel.from_single_file(
                file, quantization_config=q, config=base, subfolder=sub, torch_dtype=dtype
            )
        return experts

    def _derive_i2v(self, t2v: Any) -> Any:
        from diffusers import WanImageToVideoPipeline

        params = inspect.signature(WanImageToVideoPipeline.__init__).parameters
        cfg = dict(getattr(t2v, "config", {}) or {})
        kwargs: dict[str, Any] = {
            "tokenizer": t2v.tokenizer,
            "text_encoder": t2v.text_encoder,
            "vae": t2v.vae,
            "scheduler": t2v.scheduler,
            "transformer": t2v.transformer,
        }
        optional = {
            "transformer_2": getattr(t2v, "transformer_2", None),
            "image_encoder": None,
            "image_processor": None,
            "boundary_ratio": cfg.get("boundary_ratio"),
            "expand_timesteps": bool(cfg.get("expand_timesteps", self.options.get("expandTimesteps", False))),
        }
        kwargs.update({k: v for k, v in optional.items() if k in params})
        pipe = WanImageToVideoPipeline(**kwargs)
        pipe.set_progress_bar_config(disable=True)
        return pipe

    def _activate(self, pipe: Any) -> None:
        """Make ``pipe`` the one that owns the offload hooks."""
        if self.active is pipe:
            return
        level = self.plan.get("level")
        if level in ("model_offload", "sequential"):
            if self.active is not None and hasattr(self.active, "remove_all_hooks"):
                self.active.remove_all_hooks()
            memory.apply_plan(pipe, self.plan, fp8_applied=True)
        elif self.active is None:
            memory.apply_plan(pipe, self.plan, fp8_applied=True)
        elif level in ("group_offload", "hybrid"):
            memory.force_execution_device(pipe, memory.device())
        self.active = pipe

    def unload(self) -> None:
        for p in {id(x): x for x in (self.t2v, self.i2v) if x is not None}.values():
            memory.release_pipeline(p)
        self.t2v = self.i2v = self.active = None

    # ── generation ──────────────────────────────────────────────────────
    def _pipe_for(self, image: Image.Image | None) -> Any:
        pipe = self.i2v if image is not None else self.t2v
        if pipe is None:
            need = "image-to-video" if image is not None else "text-to-video"
            raise WorkerError("UNSUPPORTED", f"{self.name} does not support {need}")
        return pipe

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        """Encode the prompt once per job so chained segments don't re-run
        (and re-load) the 11 GB UMT5 encoder."""
        pipe = self.t2v or self.i2v
        self._activate(pipe)
        ctx.stage("encoding prompt", message="Encoding the prompt")
        cfg = float(req.get("guidance") or 0) > 1.0
        try:
            import torch

            kwargs = filter_kwargs(
                pipe.encode_prompt,
                {
                    "prompt": req["prompt"],
                    "negative_prompt": req.get("negativePrompt") or "",
                    "do_classifier_free_guidance": cfg,
                    "num_videos_per_prompt": 1,
                    "max_sequence_length": 512,
                    "device": pipe._execution_device,
                },
            )
            with torch.inference_mode():
                pe, ne = pipe.encode_prompt(**kwargs)
            return {"prompt_embeds": pe, "negative_prompt_embeds": ne if cfg else None}
        except Exception as e:  # pragma: no cover - API drift fallback
            log.warning("prompt pre-encoding unavailable (%s); encoding per segment", e)
            return {"prompt": req["prompt"], "negative_prompt": req.get("negativePrompt")}

    def render_segment(
        self,
        state: dict[str, Any],
        image: Image.Image | None,
        frames: int,
        seed: int,
        width: int,
        height: int,
        req: dict[str, Any],
        ctx: JobContext,
    ) -> np.ndarray:
        import torch

        pipe = self._pipe_for(image)
        self._activate(pipe)
        memory.configure_vae(pipe, bool(self.plan.get("vaeTiling", True)))
        steps = int(req["steps"])
        kwargs: dict[str, Any] = {
            **{k: v for k, v in state.items() if v is not None},
            "height": height,
            "width": width,
            "num_frames": frames,
            "num_inference_steps": steps,
            "guidance_scale": float(req["guidance"]),
            "generator": cpu_generator(seed),
            "output_type": "np",
            "callback_on_step_end": ctx.step_callback(steps),
        }
        if req.get("guidance2") is not None:
            kwargs["guidance_scale_2"] = float(req["guidance2"])
        if image is not None:
            kwargs["image"] = media.fit_cover(image, width, height)
        kwargs = filter_kwargs(pipe.__call__, kwargs)
        ctx.stage("denoising", fraction=ctx.unit_fraction(0.0))
        with torch.inference_mode():
            result = pipe(**kwargs)
        return media.to_uint8(result.frames[0])
