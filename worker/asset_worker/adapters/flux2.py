"""FLUX.2 [klein] adapter (4B Apache-2.0 and 9B): text-to-image and
multi-reference editing through ``Flux2KleinPipeline``."""

from __future__ import annotations

import json
import logging
import os
from typing import Any

from PIL import Image

from .. import memory
from ..context import JobContext
from .base import ImageAdapter, cpu_generator, filter_kwargs

log = logging.getLogger("asset_worker.flux2")


class Flux2Adapter(ImageAdapter):
    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        super().__init__(spec, plan)
        self.pipe: Any = None

    def load(self, ctx: JobContext) -> None:
        import torch
        import diffusers

        base = self.path("base")
        with open(os.path.join(base, "model_index.json"), encoding="utf-8") as f:
            cls_name = json.load(f).get("_class_name", "Flux2KleinPipeline")
        cls = getattr(diffusers, cls_name, None)
        if cls is None:
            from ..errors import WorkerError

            raise WorkerError(
                "RUNTIME_INCOMPLETE",
                f"Your diffusers build has no {cls_name}. Repair the runtime with diffusers from git in Settings › Runtime.",
            )
        ctx.stage("loading model", message=f"Loading {self.name}")
        self.pipe = cls.from_pretrained(base, torch_dtype=torch.bfloat16)
        self.pipe.set_progress_bar_config(disable=True)
        memory.apply_plan(self.pipe, self.plan)

    def unload(self) -> None:
        memory.release_pipeline(self.pipe)
        self.pipe = None
        self._prompt_cache = None

    _prompt_cache: tuple[str, Any] | None = None

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        """Encode once per job (and reuse across jobs with the same prompt), so
        batches and re-rolls never touch the 8–16 GB Qwen3 text encoder again."""
        import torch

        prompt = req["prompt"]
        if self._prompt_cache and self._prompt_cache[0] == prompt:
            return {"prompt": None, "prompt_embeds": self._prompt_cache[1]}
        if not hasattr(self.pipe, "encode_prompt"):
            return {}
        try:
            ctx.stage("encoding prompt", message="Encoding the prompt")
            with torch.inference_mode():
                out = self.pipe.encode_prompt(prompt=prompt, device=self.pipe._execution_device, num_images_per_prompt=1)
            embeds = out[0] if isinstance(out, tuple) else out
            self._prompt_cache = (prompt, embeds)
            return {"prompt": None, "prompt_embeds": embeds}
        except Exception as e:  # pragma: no cover - API drift fallback
            log.warning("prompt pre-encoding unavailable (%s); encoding per image", e)
            return {}

    def render_image(self, req: dict[str, Any], refs: list[Image.Image], seed: int, ctx: JobContext, state: dict[str, Any]) -> Image.Image:
        import torch

        memory.configure_vae(self.pipe, bool(self.plan.get("vaeTiling", False)))
        steps = int(req["steps"])
        kwargs: dict[str, Any] = {
            "prompt": req["prompt"],
            **state,
            "height": int(req["height"]),
            "width": int(req["width"]),
            "num_inference_steps": steps,
            "guidance_scale": float(req.get("guidance") or 1.0),
            "generator": cpu_generator(seed),
            "callback_on_step_end": ctx.step_callback(steps),
        }
        if refs:
            kwargs["image"] = refs
        kwargs = filter_kwargs(self.pipe.__call__, kwargs)
        with torch.inference_mode():
            out = self.pipe(**kwargs)
        return out.images[0]
