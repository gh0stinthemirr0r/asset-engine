"""FLUX.3 Image [klein] adapter (released Oct 2026).

BFL ships this model for diffusers' *modular* pipelines. We try the classic
``DiffusionPipeline`` loader first (with standard offload hooks) and fall back
to ``ModularPipeline`` + ``ComponentsManager`` auto-offload. The diffusers
surface for this model is new, so every call is defensive."""

from __future__ import annotations

import logging
from typing import Any

from PIL import Image

from .. import memory
from ..context import JobContext
from ..errors import WorkerError
from .base import ImageAdapter, cpu_generator, filter_kwargs

log = logging.getLogger("asset_worker.flux3")


class Flux3Adapter(ImageAdapter):
    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        super().__init__(spec, plan)
        self.pipe: Any = None
        self.modular = False
        self.components: Any = None

    def load(self, ctx: JobContext) -> None:
        import torch

        base = self.path("base")
        ctx.stage("loading model", message=f"Loading {self.name}")
        first_error: Exception | None = None
        try:
            from diffusers import DiffusionPipeline

            self.pipe = DiffusionPipeline.from_pretrained(base, torch_dtype=torch.bfloat16)
            self.pipe.set_progress_bar_config(disable=True)
            memory.apply_plan(self.pipe, self.plan)
            return
        except Exception as e:
            first_error = e
            log.info("DiffusionPipeline loader unavailable for FLUX.3 (%s); trying ModularPipeline", e)
            memory.cleanup()

        try:
            from diffusers import ComponentsManager, ModularPipeline
        except ImportError as e:
            raise WorkerError(
                "RUNTIME_INCOMPLETE",
                "FLUX.3 needs diffusers with modular pipelines. Repair the runtime with diffusers from git.",
                str(first_error),
            ) from e
        self.components = ComponentsManager()
        self.pipe = ModularPipeline.from_pretrained(base, components_manager=self.components)
        try:
            self.pipe.load_components(torch_dtype=torch.bfloat16)
        except TypeError:
            self.pipe.load_components(dtype=torch.bfloat16)
        if memory.has_cuda():
            if self.plan.get("level") == "resident":
                self.pipe.to(memory.device())
            else:
                self.components.enable_auto_cpu_offload(device=memory.device())
        self.modular = True

    def unload(self) -> None:
        memory.release_pipeline(self.pipe)
        self.pipe = None
        self.components = None

    def render_image(self, req: dict[str, Any], refs: list[Image.Image], seed: int, ctx: JobContext, state: dict[str, Any]) -> Image.Image:
        import torch

        steps = int(req["steps"])
        base_kwargs: dict[str, Any] = {
            "prompt": req["prompt"],
            "height": int(req["height"]),
            "width": int(req["width"]),
            "num_inference_steps": steps,
            "generator": cpu_generator(seed),
        }
        if refs:
            base_kwargs["image"] = refs if len(refs) > 1 else refs[0]

        if not self.modular:
            memory.configure_vae(self.pipe, bool(self.plan.get("vaeTiling", False)))
            kwargs = filter_kwargs(self.pipe.__call__, {**base_kwargs, "callback_on_step_end": ctx.step_callback(steps)})
            with torch.inference_mode():
                out = self.pipe(**kwargs)
            return out.images[0]

        # Modular pipelines don't expose step callbacks; report indeterminate progress.
        ctx.stage("denoising", message="Rendering (FLUX.3 modular pipeline)")
        attempts = [base_kwargs, {k: v for k, v in base_kwargs.items() if k in ("prompt", "image", "generator")}]
        last: Exception | None = None
        for kwargs in attempts:
            try:
                with torch.inference_mode():
                    out = self.pipe(**kwargs, output="images")
                img = out[0] if isinstance(out, (list, tuple)) else getattr(out, "images", [out])[0]
                if not isinstance(img, Image.Image):
                    raise WorkerError("PIPELINE_ERROR", f"Unexpected FLUX.3 output type {type(img).__name__}")
                return img
            except (TypeError, ValueError) as e:
                last = e
                log.info("FLUX.3 call rejected arguments (%s); retrying with a minimal set", e)
        raise WorkerError("PIPELINE_ERROR", f"FLUX.3 pipeline call failed: {last}")
