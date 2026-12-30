"""LTX-2.5 adapter (Lightricks): 1080p video with a synchronized soundtrack.

Two-stage distilled pipeline, following the reference Diffusers recipe:

1. Render at half resolution with the 8-sigma distilled schedule, keeping latents.
2. Upscale the video latents ×2 with the spatial latent upsampler.
3. Refine at full resolution with the 3-sigma stage-2 tail, re-noised to its
   first sigma, then decode video (tiled VAE) and audio (audio VAE + vocoder).

On 16 GB the 19B transformer streams from system RAM in FP8 (see the
planner). The prompt is encoded once per job and reused by both stages and
by every chained segment, so the ~24 GB text encoder streams through only once.
"""

from __future__ import annotations

import inspect
import logging
from typing import Any

import numpy as np
from PIL import Image

from .. import media, memory
from ..context import JobContext
from ..errors import WorkerError
from .base import VideoAdapter, cpu_generator, filter_kwargs

log = logging.getLogger("asset_worker.ltx2")

# Distilled checkpoints are trained for unit guidance; these disable CFG, STG
# and modality guidance for both streams (matching the model card).
_DISTILLED_GUIDANCE = dict(
    guidance_scale=1.0,
    audio_guidance_scale=1.0,
    stg_scale=0.0,
    audio_stg_scale=0.0,
    modality_scale=1.0,
    audio_modality_scale=1.0,
)


class LTX2Adapter(VideoAdapter):
    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        super().__init__(spec, plan)
        self.t2v: Any = None
        self.i2v: Any = None
        self.active: Any = None
        self.upsampler: Any = None
        self.upsample_pipe: Any = None
        self._audio: tuple[Any, int] | None = None

    # ── loading ─────────────────────────────────────────────────────────
    def load(self, ctx: JobContext) -> None:
        import torch

        try:
            from diffusers import LTX2ImageToVideoPipeline, LTX2LatentUpsamplePipeline, LTX2Pipeline
            from diffusers.pipelines.ltx2.latent_upsampler import LTX2LatentUpsamplerModel
        except ImportError as e:
            raise WorkerError(
                "RUNTIME_INCOMPLETE",
                "This diffusers build has no LTX-2 pipelines. Repair the runtime with diffusers from git main.",
            ) from e

        base = self.path("base")
        ctx.stage("loading model", message="Loading LTX-2.5 (19B transformer, streamed)")
        self.t2v = LTX2Pipeline.from_pretrained(base, torch_dtype=torch.bfloat16)
        self.t2v.set_progress_bar_config(disable=True)

        if "i2v" in self.tasks:
            params = inspect.signature(LTX2ImageToVideoPipeline.__init__).parameters
            components = {k: getattr(self.t2v, k, None) for k in params if k != "self"}
            self.i2v = LTX2ImageToVideoPipeline(**components)
            self.i2v.set_progress_bar_config(disable=True)

        if self.plan.get("fp8"):
            memory.apply_fp8(self.t2v)
        self._activate(self.t2v)

        ctx.stage("loading model", message="Loading the ×2 latent upsampler")
        self.upsampler = LTX2LatentUpsamplerModel.from_pretrained(base, subfolder="latent_upsampler", torch_dtype=torch.bfloat16)
        self.upsample_pipe = LTX2LatentUpsamplePipeline(vae=self.t2v.vae, latent_upsampler=self.upsampler)
        self.upsample_pipe.set_progress_bar_config(disable=True)

    def _activate(self, pipe: Any) -> None:
        """Same hook ownership rules as the Wan adapter (shared modules)."""
        if self.active is pipe:
            return
        level = self.plan.get("level")
        if level in ("model_offload", "sequential"):
            if self.active is not None and hasattr(self.active, "remove_all_hooks"):
                self.active.remove_all_hooks()
            memory.apply_plan(pipe, self.plan, fp8_applied=True)
        elif self.active is None:
            memory.apply_plan(pipe, self.plan, fp8_applied=True)
        else:
            memory.force_execution_device(pipe, memory.device())
        self.active = pipe

    def unload(self) -> None:
        for p in {id(x): x for x in (self.t2v, self.i2v, self.upsample_pipe) if x is not None}.values():
            memory.release_pipeline(p)
        self.t2v = self.i2v = self.active = self.upsample_pipe = self.upsampler = None
        self._audio = None

    # ── generation ──────────────────────────────────────────────────────
    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        import torch

        pipe = self.t2v
        self._activate(pipe)
        ctx.stage("encoding prompt", message="Encoding the prompt")
        try:
            kwargs = filter_kwargs(
                pipe.encode_prompt,
                {
                    "prompt": req["prompt"],
                    "do_classifier_free_guidance": False,
                    "num_videos_per_prompt": 1,
                    "device": pipe._execution_device,
                },
            )
            with torch.inference_mode():
                pe, pm, _, _ = pipe.encode_prompt(**kwargs)
            return {"prompt": None, "prompt_embeds": pe, "prompt_attention_mask": pm}
        except Exception as e:  # pragma: no cover - API drift fallback
            log.warning("prompt pre-encoding unavailable (%s); encoding per stage", e)
            return {"prompt": req["prompt"]}

    def take_audio(self) -> tuple[Any, int] | None:
        audio, self._audio = self._audio, None
        return audio

    def _upscale(self, latents: Any) -> Any:
        import torch

        dev = memory.device()
        self.upsampler.to(dev)
        try:
            with torch.inference_mode():
                return self.upsample_pipe(latents=latents, output_type="latent", return_dict=False)[0]
        finally:
            if self.plan.get("level") in ("model_offload", "sequential"):
                self.upsampler.to("cpu")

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
        from diffusers.pipelines.ltx2.utils import DISTILLED_SIGMA_VALUES, STAGE_2_DISTILLED_SIGMA_VALUES

        if width % 64 or height % 64:
            raise WorkerError("BAD_INPUT", f"LTX-2.5 needs dimensions divisible by 64 (got {width}×{height}).")
        pipe = self.i2v if image is not None else self.t2v
        if pipe is None:
            raise WorkerError("UNSUPPORTED", f"{self.name} was loaded without image-to-video support")
        self._activate(pipe)
        memory.configure_vae(pipe, True)  # stage 2 decodes at full resolution

        s1, s2 = list(DISTILLED_SIGMA_VALUES), list(STAGE_2_DISTILLED_SIGMA_VALUES)
        cb = ctx.step_callback(len(s1) + len(s2))
        shared: dict[str, Any] = {
            **{k: v for k, v in state.items() if v is not None},
            **_DISTILLED_GUIDANCE,
            "num_frames": frames,
            "frame_rate": float(req.get("fps") or 24.0),
            "generator": cpu_generator(seed),
            "return_dict": False,
        }
        if image is not None:
            shared["image"] = media.fit_cover(image, width, height)

        # Stage 1: half-resolution draft, latents out.
        ctx.stage("denoising", message="Stage 1 of 2: half-resolution draft", fraction=ctx.unit_fraction(0.0))
        stage1 = filter_kwargs(
            pipe.__call__,
            {**shared, "height": height // 2, "width": width // 2, "sigmas": s1, "output_type": "latent", "callback_on_step_end": cb},
        )
        with torch.inference_mode():
            latents, audio_latents = pipe(**stage1)

        # ×2 spatial latent upsample.
        ctx.stage("upscaling", message="Upscaling latents ×2")
        latents = self._upscale(latents)

        # Stage 2: refine at full resolution, decode video + audio.
        offset = len(s1)

        def cb2(p: Any, i: int, t: Any, k: dict) -> dict:
            return cb(p, i + offset, t, k)

        stage2 = filter_kwargs(
            pipe.__call__,
            {
                **shared,
                "sigmas": s2,
                "latents": latents,
                "audio_latents": audio_latents,
                "noise_scale": s2[0],
                "output_type": "np",
                "callback_on_step_end": cb2,
            },
        )
        ctx.stage("denoising", message="Stage 2 of 2: refining at full resolution")
        with torch.inference_mode():
            video, audio = pipe(**stage2)

        rate = int(getattr(getattr(pipe.vocoder, "config", None), "output_sampling_rate", 24000))
        if audio is not None and len(audio):
            self._audio = (audio[0], rate)
        return media.to_uint8(video[0])
