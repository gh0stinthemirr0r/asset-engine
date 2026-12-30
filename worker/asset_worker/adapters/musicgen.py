"""MusicGen instrumentals through the local Transformers implementation."""

from __future__ import annotations

import math
from typing import Any

from .. import media, memory
from ..context import JobContext
from ..errors import WorkerError
from .base import AudioAdapter, music_caption


def musicgen_tokens(seconds: float, frame_rate: float, codebooks: int, channels: int) -> int:
    """Stereo interleaves its codebooks. Both variants delay the last stream by 3 frames."""
    if not 0 < seconds <= 30:
        raise WorkerError("BAD_INPUT", "MusicGen supports a maximum of 30 seconds per take.")
    return math.ceil(seconds * frame_rate) + codebooks // channels - 1


class MusicGenAdapter(AudioAdapter):
    pipe: Any = None
    processor: Any = None

    def load(self, ctx: JobContext) -> None:
        import torch
        from transformers import AutoProcessor, MusicgenForConditionalGeneration

        ctx.stage("loading model", message=f"Loading {self.name}")
        self.processor = AutoProcessor.from_pretrained(self.path(), local_files_only=True)
        model = MusicgenForConditionalGeneration.from_pretrained(
            self.path(), local_files_only=True, use_safetensors=True,
            dtype=torch.float16 if memory.has_cuda() else torch.float32,
        )
        self.pipe = model.eval().to(memory.device())

    def unload(self) -> None:
        self.pipe = self.processor = None

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        ctx.stage("encoding prompt")
        return self.processor(text=[music_caption(req)], padding=True, return_tensors="pt").to(self.pipe.device)

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[Any, int]:
        import torch
        from transformers import StoppingCriteria, StoppingCriteriaList

        seconds = float(req["audioSeconds"])
        cfg = self.pipe.config
        rate = int(cfg.audio_encoder.sampling_rate)
        tokens = musicgen_tokens(seconds, cfg.audio_encoder.frame_rate,
                                 cfg.decoder.num_codebooks, cfg.decoder.audio_channels)
        progress = ctx.step_callback(tokens)

        class Progress(StoppingCriteria):
            def __call__(self, input_ids: Any, scores: Any, **kwargs: Any) -> bool:
                # One prefix token precedes the sampled tokens.
                progress(None, input_ids.shape[-1] - 2, None, {})
                return False

        torch.manual_seed(seed)
        with torch.inference_mode():
            values = self.pipe.generate(
                **state,
                do_sample=True,
                guidance_scale=float(req["guidance"]),
                max_new_tokens=tokens,
                stopping_criteria=StoppingCriteriaList([Progress()]),
            )
        return media.fit_audio(media.to_audio_array(values[0]), rate, seconds), rate
