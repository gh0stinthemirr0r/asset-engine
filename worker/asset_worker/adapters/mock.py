"""Simulation adapters: deterministic procedural renders with realistic step
timing. They exercise the full pipeline (queue, progress, cancellation,
encoding, library) on machines without a GPU or downloaded weights."""

from __future__ import annotations

import hashlib
import math
import time
from typing import Any

import numpy as np
from PIL import Image

from ..context import JobContext
from .base import AudioAdapter, ImageAdapter, VideoAdapter


def _palette(prompt: str, seed: int) -> np.ndarray:
    h = hashlib.sha256(f"{prompt}|{seed}".encode()).digest()
    rng = np.random.default_rng(int.from_bytes(h[:8], "little"))
    base = rng.uniform(0, 1, size=(3, 3))
    return (base * 0.85 + 0.1).astype(np.float32)


def _field(w: int, h: int, t: float, pal: np.ndarray, seed: int) -> np.ndarray:
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    x /= max(w, 1)
    y /= max(h, 1)
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w, 3), dtype=np.float32)
    for i in range(5):
        cx = 0.5 + 0.35 * math.sin(t * (0.6 + i * 0.13) + rng.uniform(0, 6.28))
        cy = 0.5 + 0.35 * math.cos(t * (0.4 + i * 0.11) + rng.uniform(0, 6.28))
        r = 0.18 + 0.08 * i
        d = np.exp(-(((x - cx) ** 2 + (y - cy) ** 2) / (r * r)))
        out += d[..., None] * pal[i % 3][None, None, :]
    grad = (y[..., None] * pal[2] + (1 - y[..., None]) * pal[0]) * 0.35
    out = out * 0.75 + grad
    return np.clip(out, 0, 1)


def _simulate_steps(ctx: JobContext, steps: int, per_step: float) -> None:
    cb = ctx.step_callback(steps)
    for s in range(steps):
        time.sleep(per_step)
        cb(None, s, None, {})


class MockImageAdapter(ImageAdapter):
    def load(self, ctx: JobContext) -> None:
        ctx.stage("loading model", message=f"Simulating load of {self.name}")
        time.sleep(0.6)

    def render_image(self, req: dict[str, Any], refs: list[Image.Image], seed: int, ctx: JobContext, state: dict[str, Any]) -> Image.Image:
        w, h = int(req["width"]), int(req["height"])
        steps = int(req["steps"])
        _simulate_steps(ctx, steps, min(0.35, 2.0 / max(steps, 1)))
        pal = _palette(req["prompt"], seed)
        arr = _field(w, h, seed % 97, pal, seed)
        if refs:
            ref = np.asarray(refs[0].resize((w, h))).astype(np.float32) / 255.0
            arr = arr * 0.45 + ref * 0.55
        time.sleep(0.2)
        return Image.fromarray((arr * 255).astype(np.uint8))


class MockVideoAdapter(VideoAdapter):
    _audio: tuple[np.ndarray, int] | None = None

    def take_audio(self) -> tuple[np.ndarray, int] | None:
        audio, self._audio = self._audio, None
        return audio

    def load(self, ctx: JobContext) -> None:
        ctx.stage("loading model", message=f"Simulating load of {self.name}")
        time.sleep(0.8)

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
        steps = int(req["steps"])
        _simulate_steps(ctx, steps, min(0.12, 3.0 / max(steps, 1)))
        pal = _palette(req["prompt"], int(req["seed"]))
        # Render at reduced resolution for speed; the writer upsamples.
        sw, sh = max(64, width // 4), max(64, height // 4)
        start = None
        if image is not None:
            start = np.asarray(image.resize((sw, sh))).astype(np.float32) / 255.0
        out = []
        for i in range(frames):
            t = (seed % 1000) * 0.01 + i / 24.0
            f = _field(sw, sh, t, pal, int(req["seed"]))
            if start is not None:
                a = max(0.0, 1.0 - i / max(frames - 1, 1)) * 0.7
                f = f * (1 - a) + start * a
            out.append((f * 255).astype(np.uint8))
        arr = np.stack(out)
        if image is not None:
            arr[0] = np.asarray(image.resize((sw, sh)))
        up = np.stack([np.asarray(Image.fromarray(fr).resize((width, height), Image.Resampling.BILINEAR)) for fr in arr])
        if (self.spec.get("features") or {}).get("audio"):
            # A soft stereo tone whose pitch follows the seed, one frame-accurate segment long.
            rate = 24000
            n = int(round(frames / float(req.get("fps") or 24) * rate))
            t = np.arange(n, dtype=np.float32) / rate
            tone = 0.2 * np.sin(2 * np.pi * (220 + seed % 220) * t)
            self._audio = (np.stack([tone, tone * 0.8]), rate)
        time.sleep(0.3)
        return up


class MockAudioAdapter(AudioAdapter):
    """Seeded chord progression with drums-like transients: audible, varied
    and cheap, so the music pipeline can be exercised without weights."""

    def load(self, ctx: JobContext) -> None:
        ctx.stage("loading model", message=f"Simulating load of {self.name}")
        time.sleep(0.5)

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[np.ndarray, int]:
        steps = int(req["steps"])
        _simulate_steps(ctx, steps, min(0.15, 2.0 / max(steps, 1)))
        # Song mode: one simulated pass per directed section, like the real adapter.
        music = req.get("music") or {}
        extra = (music.get("song") or {}).get("passes") or []
        if music.get("song") and music.get("sourceAudio"):
            extra = extra[1:]  # regenerating a section: the passes are the whole job
        for i, _ in enumerate(extra, start=1):
            ctx.end_denoise()
            ctx.begin_unit(ctx.item, i)
            _simulate_steps(ctx, steps, min(0.05, 1.0 / max(steps, 1)))
        rate = int((self.spec.get("audio") or {}).get("sampleRate") or 48000)
        seconds = float(req.get("audioSeconds") or 10.0)
        music = req.get("music") or {}
        bpm = int(music.get("bpm") or 90 + seed % 60)
        n = int(seconds * rate)
        t = np.arange(n, dtype=np.float32) / rate
        rng = np.random.default_rng(seed)
        channels = int((self.spec.get("audio") or {}).get("channels", 2))
        if req.get("task") in {"sfx", "tts"}:
            # A synthetic noise sweep for effects, a pulse train for narration.
            # Voice simulation never claims to have spoken the supplied text.
            if req["task"] == "sfx":
                signal = rng.standard_normal(n, dtype=np.float32) * np.exp(-4 * t / seconds)
                signal *= 0.13
            else:
                speed = (req.get("voice") or {}).get("speed", 1.0)
                signal = np.sin(2 * np.pi * (155 + seed % 80) * t)
                signal *= 0.15 * np.sin(np.pi * t * 4 * speed) ** 4
            return np.stack([np.roll(signal, i * rate // 120) for i in range(channels)]), rate
        roots = 110.0 * 2 ** (rng.choice([0, 3, 5, 7, 8, 10], size=4) / 12)
        bar = 4 * 60.0 / bpm
        idx = (t // bar).astype(int) % 4
        f0 = roots[idx]
        chord = sum(np.sin(2 * np.pi * f0 * r * t) for r in (1.0, 1.26, 1.5)) / 3
        beat = (t % (60.0 / bpm)) / (60.0 / bpm)
        kick = np.exp(-beat * 18) * np.sin(2 * np.pi * 55 * t)
        left = 0.35 * chord + 0.4 * kick
        right = 0.33 * np.roll(chord, rate // 50) + 0.4 * kick
        fade = np.minimum(1.0, np.minimum(t, seconds - t) / 0.5)
        return np.stack([left * fade, right * fade][:channels]).astype(np.float32), rate
