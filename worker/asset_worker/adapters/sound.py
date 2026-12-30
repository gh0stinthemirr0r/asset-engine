"""Diffusers sound effects and instrumental cues with exact-duration export."""

from __future__ import annotations

from typing import Any

from .. import media, memory
from ..context import JobContext
from ..errors import WorkerError
from .base import AudioAdapter, cpu_generator, music_caption


class SoundAdapter(AudioAdapter):
    pipe: Any = None
    pipelines = {"audioldm": "AudioLDMPipeline", "audioldm2": "AudioLDM2Pipeline", "stable_audio": "StableAudioPipeline"}

    def load(self, ctx: JobContext) -> None:
        import diffusers
        import torch

        name = self.pipelines[self.spec["adapter"]]
        cls = getattr(diffusers, name, None)
        if cls is None:
            raise WorkerError("RUNTIME_INCOMPLETE", f"{name} is missing. Repair your Diffusers runtime.")
        ctx.stage("loading model", message=f"Loading {self.name}")
        self.pipe = cls.from_pretrained(
            self.path(), local_files_only=True, use_safetensors=True,
            torch_dtype=torch.float16 if memory.has_cuda() else torch.float32,
        )
        self.pipe.set_progress_bar_config(disable=True)
        memory.apply_plan(self.pipe, self.plan)

    def unload(self) -> None:
        memory.release_pipeline(self.pipe)
        self.pipe = None

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[Any, int]:
        import torch

        profile = self.spec["audio"]
        seconds = float(req["audioSeconds"])
        if not profile["minSeconds"] <= seconds <= profile["maxSeconds"]:
            raise WorkerError("BAD_INPUT", f"Duration exceeds {self.name}'s supported range.")
        steps = int(req["steps"])
        progress = ctx.step_callback(steps)
        # The audio pipelines expose the original 3-argument callback API.
        def on_step(step: int, timestep: Any, latents: Any) -> None:
            progress(self.pipe, step, timestep, {})

        length_kw = "audio_end_in_s" if self.spec["adapter"] == "stable_audio" else "audio_length_in_s"
        prompt = music_caption(req) if req["task"] == "t2m" else req["prompt"]
        with torch.inference_mode():
            output = self.pipe(
                prompt=prompt,
                negative_prompt=req.get("negativePrompt") or None,
                guidance_scale=float(req["guidance"]),
                num_inference_steps=steps,
                generator=cpu_generator(seed),
                callback=on_step,
                callback_steps=1,
                **{length_kw: seconds},
            )
        rate = int(profile["sampleRate"])
        return media.fit_audio(media.to_audio_array(output.audios[0]), rate, seconds), rate
