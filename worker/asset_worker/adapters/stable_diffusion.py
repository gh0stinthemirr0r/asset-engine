"""Stable Diffusion and SDXL text-to-image pipelines, including Turbo variants."""

from __future__ import annotations

from typing import Any

from PIL import Image

from .. import memory
from ..context import JobContext
from ..errors import WorkerError
from .base import ImageAdapter, cpu_generator


class StableDiffusionAdapter(ImageAdapter):
    pipe: Any = None

    def load(self, ctx: JobContext) -> None:
        import torch
        from diffusers import StableDiffusionPipeline, StableDiffusionXLPipeline

        cls = StableDiffusionXLPipeline if self.spec["adapter"] == "sdxl" else StableDiffusionPipeline
        ctx.stage("loading model", message=f"Loading {self.name}")
        self.pipe = cls.from_pretrained(
            self.path(), variant=self.options.get("variant"), local_files_only=True, use_safetensors=True,
            torch_dtype=torch.float16 if memory.has_cuda() else torch.float32,
        )
        self.pipe.set_progress_bar_config(disable=True)
        memory.apply_plan(self.pipe, self.plan)

    def unload(self) -> None:
        memory.release_pipeline(self.pipe)
        self.pipe = None

    def render_image(self, req: dict[str, Any], refs: list[Image.Image], seed: int,
                     ctx: JobContext, state: dict[str, Any]) -> Image.Image:
        import torch

        if refs:
            raise WorkerError("UNSUPPORTED", "Use a reference-enabled model to edit a source image.")
        memory.configure_vae(self.pipe, bool(self.plan.get("vaeTiling")))
        steps = int(req["steps"])
        with torch.inference_mode():
            result = self.pipe(
                prompt=req["prompt"],
                negative_prompt=req.get("negativePrompt") or None,
                height=int(req["height"]),
                width=int(req["width"]),
                num_inference_steps=steps,
                guidance_scale=float(req["guidance"]),  # zero is intentional for Turbo
                generator=cpu_generator(seed),
                callback_on_step_end=ctx.step_callback(steps),
            )
        if getattr(result, "nsfw_content_detected", None) and result.nsfw_content_detected[0]:
            raise WorkerError("CONTENT_FILTER", "The image was flagged by this model's safety checker. Revise the prompt.")
        return result.images[0]
