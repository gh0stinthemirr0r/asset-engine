"""Local narration via Kokoro ONNX or language-specific MMS VITS checkpoints."""

from __future__ import annotations

import re
import textwrap
from pathlib import Path
from typing import Any

import numpy as np

from .. import memory
from ..context import JobContext
from ..errors import WorkerError
from .base import AudioAdapter


def script_chunks(text: str, limit: int = 180) -> list[str]:
    """Keep sentence endings. Bound individual forward passes even for URLs."""
    chunks = []
    for line in text.splitlines():
        for sentence in re.split(r"(?<=[.!?])\s+", line.strip()):
            chunks.extend(
                piece for piece in textwrap.wrap(sentence, width=limit, break_on_hyphens=False)
                if any(char.isalnum() for char in piece)
            )
    return chunks


class VoiceAdapter(AudioAdapter):
    pipe: Any = None
    tokenizer: Any = None

    @property
    def kokoro(self) -> bool:
        return self.spec["adapter"] == "kokoro"

    def load(self, ctx: JobContext) -> None:
        ctx.stage("loading model", message=f"Loading {self.name}")
        base = Path(self.path())
        if self.kokoro:
            from kokoro_onnx import Kokoro
            from onnxruntime import InferenceSession

            session = InferenceSession(str(base / "model.onnx"), providers=["CPUExecutionProvider"])
            self.pipe = Kokoro.from_session(session, str(base / "voices.bin"))
        else:
            from transformers import VitsModel, VitsTokenizer

            self.tokenizer = VitsTokenizer.from_pretrained(base, local_files_only=True)
            model = VitsModel.from_pretrained(base, local_files_only=True, use_safetensors=True)
            self.pipe = model.eval().to(memory.device())

    def unload(self) -> None:
        self.pipe = self.tokenizer = None

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        voice = req.get("voice") or {}
        speed = float(voice.get("speed", 1.0))
        if not 0.5 <= speed <= 2:
            raise WorkerError("BAD_INPUT", "Set narration speed between 0.5 and 2.")
        speakers = self.options["speakers"]
        languages = self.options["languages"]
        speaker = voice.get("speaker") or speakers[0]
        language = voice.get("language") or languages[0]
        if speaker not in speakers or language not in languages:
            raise WorkerError("BAD_INPUT", f"Choose a supported voice and language for {self.name}.")
        script = req["prompt"].strip()
        limit = self.options.get("maxTextChars", 2000)
        if len(script) > limit:
            raise WorkerError("BAD_INPUT", f"Shorten this script to {limit} characters or fewer.")
        chunks = script_chunks(script)
        if not chunks:
            raise WorkerError("BAD_INPUT", "Enter a script containing words to read aloud.")
        if self.kokoro:
            speaker = self.options["speakerIds"][speaker]
        return {"chunks": chunks, "speed": speed, "language": language, "speaker": speaker}

    def _vits(self, text: str, speed: float) -> tuple[np.ndarray, int]:
        import torch

        inputs = self.tokenizer(text, return_tensors="pt").to(self.pipe.device)
        # MMS tokenizers drop characters outside the checkpoint alphabet.
        if inputs.input_ids.shape[-1] <= 1:
            raise WorkerError("BAD_INPUT", "Write numbers as words and use the selected language's alphabet.")
        # Transformers 4.x reads this attribute. Version 5 also exposes it as a kwarg.
        self.pipe.speaking_rate = speed
        with torch.inference_mode():
            audio = self.pipe(**inputs).waveform[0].detach().float().cpu().numpy()
        return audio, int(self.pipe.config.sampling_rate)

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[np.ndarray, int]:
        if not self.kokoro:
            import torch

            torch.manual_seed(seed)
        parts = []
        chunks = state["chunks"]
        speed = state["speed"]
        for i, text in enumerate(chunks):
            ctx.stage("speaking", message=f"Reading passage {i + 1} of {len(chunks)}",
                      fraction=ctx.unit_fraction(0.90 * i / len(chunks)))
            if self.kokoro:
                audio, rate = self.pipe.create(text, voice=state["speaker"], speed=speed, lang=state["language"])
            else:
                audio, rate = self._vits(text, speed)
            ctx.check()
            if parts:
                parts.append(np.zeros(round(rate * 0.14 / speed), dtype=np.float32))
            parts.append(np.asarray(audio, dtype=np.float32).reshape(-1))
        return np.concatenate(parts), rate
