"""Per-job context: cancellation, stage reporting and step callbacks with
throughput/ETA estimation across segments and batch items."""

from __future__ import annotations

import threading
import time
from typing import Any, Callable

from . import protocol
from .errors import Cancelled

EMIT_INTERVAL = 0.2
DENOISE_SHARE = 0.9  # fraction of each unit spent denoising (rest: decode/encode)


class JobContext:
    def __init__(self, job_id: str, cancel: threading.Event, *, items: int = 1, segments: int = 1, steps: int = 1):
        self.job_id = job_id
        self.cancel = cancel
        self.items = max(1, items)
        self.segments = max(1, segments)
        self.steps = max(1, steps)
        self.t0 = time.perf_counter()
        self.denoise_seconds = 0.0
        self.decode_seconds: list[float] = []
        self.load_seconds = 0.0
        self._unit_start: float | None = None
        self._last_emit = 0.0
        self._rate: float | None = None
        self._last_step_t: float | None = None
        self.item = 0
        self.segment = 0
        self.stage_name = "preparing"

    # ── cancellation ────────────────────────────────────────────────────
    def check(self) -> None:
        if self.cancel.is_set():
            raise Cancelled()

    # ── reporting ───────────────────────────────────────────────────────
    @property
    def units(self) -> int:
        return self.items * self.segments

    @property
    def unit_index(self) -> int:
        return self.item * self.segments + self.segment

    def _emit(self, **data: Any) -> None:
        payload = {
            "jobId": self.job_id,
            "stage": self.stage_name,
            "segment": self.segment + 1,
            "segments": self.segments,
            "item": self.item + 1,
            "items": self.items,
        }
        payload.update({k: v for k, v in data.items() if v is not None})
        protocol.event("progress", payload)

    def stage(self, name: str, message: str | None = None, fraction: float | None = None) -> None:
        self.check()
        self.stage_name = name
        self._emit(message=message, fraction=fraction if fraction is not None else self.unit_fraction(0.0))
        self._last_emit = time.perf_counter()

    def unit_fraction(self, within: float) -> float:
        return min(1.0, (self.unit_index + max(0.0, min(1.0, within))) / self.units)

    def begin_unit(self, item: int, segment: int) -> None:
        self.item, self.segment = item, segment
        self._unit_start = time.perf_counter()
        self._last_step_t = None
        self._denoise_done_t: float | None = None

    def end_denoise(self) -> None:
        """Close the current unit. Time after the final step is VAE decode."""
        if self._unit_start is None:
            return
        now = time.perf_counter()
        done = getattr(self, "_denoise_done_t", None) or now
        self.denoise_seconds += done - self._unit_start
        if now - done > 0.05:
            self.decode_seconds.append(now - done)
        self._unit_start = None

    def eta(self, step: int) -> float | None:
        if not self._rate:
            return None
        remaining_steps = (self.steps - step) + (self.units - self.unit_index - 1) * self.steps
        decode = (sum(self.decode_seconds) / len(self.decode_seconds)) if self.decode_seconds else 3.0
        remaining_decodes = self.units - self.unit_index
        return remaining_steps / self._rate + remaining_decodes * decode

    def step_callback(self, total_steps: int | None = None) -> Callable[..., dict]:
        steps = max(1, total_steps or self.steps)
        self.steps = steps
        self.stage_name = "denoising"

        def callback(pipe: Any, step: int, timestep: Any, callback_kwargs: dict) -> dict:
            if self.cancel.is_set():
                raise Cancelled()
            now = time.perf_counter()
            if self._last_step_t is not None:
                dt = max(1e-6, now - self._last_step_t)
                inst = 1.0 / dt
                self._rate = inst if self._rate is None else self._rate * 0.7 + inst * 0.3
            self._last_step_t = now
            done = step + 1
            if now - self._last_emit >= EMIT_INTERVAL or done >= steps:
                self._last_emit = now
                self._emit(
                    step=done,
                    steps=steps,
                    fraction=self.unit_fraction(DENOISE_SHARE * done / steps),
                    itPerSec=round(self._rate, 3) if self._rate else None,
                    etaSeconds=self.eta(done),
                )
            if done >= steps:
                # The pipeline decodes latents right after the final step.
                self._denoise_done_t = now
                self.stage_name = "decoding"
                self._emit(message="Decoding latents", fraction=self.unit_fraction(DENOISE_SHARE), etaSeconds=self.eta(done))
            return callback_kwargs

        return callback

    def decoding(self, label: str = "decoding") -> "_Timer":
        self.stage(label, fraction=self.unit_fraction(0.97))
        return _Timer()


class _Timer:
    def __enter__(self) -> "_Timer":
        self.t = time.perf_counter()
        return self

    def __exit__(self, *exc: Any) -> None:
        self.elapsed = time.perf_counter() - self.t
