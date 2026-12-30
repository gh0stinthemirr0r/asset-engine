"""Adapter base classes. ``ImageAdapter`` and ``VideoAdapter`` own the
output pipeline (batching, segment chaining, clip extension, colour
matching, encoding, thumbnails); concrete adapters only implement model
loading and a single render call."""

from __future__ import annotations

import inspect
import json
import logging
import os
from collections import deque
from pathlib import Path
from typing import Any, Callable

import numpy as np
from PIL import Image

from .. import media
from ..context import JobContext
from ..errors import WorkerError

log = logging.getLogger("asset_worker.adapter")


def filter_kwargs(fn: Callable[..., Any], kwargs: dict[str, Any]) -> dict[str, Any]:
    """Drop arguments a pipeline doesn't accept (APIs differ across diffusers versions)."""
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return kwargs
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
        return kwargs
    dropped = [k for k in kwargs if k not in params]
    if dropped:
        log.debug("dropping unsupported pipeline arguments: %s", ", ".join(dropped))
    return {k: v for k, v in kwargs.items() if k in params}


def cpu_generator(seed: int) -> Any:
    import torch

    # CPU generators make results reproducible regardless of offload strategy.
    return torch.Generator(device="cpu").manual_seed(int(seed) & 0xFFFF_FFFF_FFFF_FFFF)


class Adapter:
    kind = "image"

    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        self.spec = spec
        self.plan = plan
        self.paths: dict[str, str] = spec.get("paths") or {}
        self.options: dict[str, Any] = spec.get("options") or {}
        self.tasks: set[str] = set(spec.get("tasks") or [])

    @property
    def name(self) -> str:
        return self.spec.get("name") or self.spec.get("id", "model")

    def path(self, role: str = "base") -> str:
        p = self.paths.get(role)
        if not p or not os.path.isdir(p):
            raise WorkerError(
                "MODEL_FILES_MISSING",
                f"{self.name}: local files for '{role}' are missing. Re-download the model from the Models page.",
            )
        return p

    def load(self, ctx: JobContext) -> None:  # pragma: no cover - abstract
        raise NotImplementedError

    def unload(self) -> None:
        pass

    def generate(self, req: dict[str, Any], ctx: JobContext) -> list[dict[str, Any]]:  # pragma: no cover
        raise NotImplementedError


def _output_path(req: dict[str, Any], index: int, count: int, ext: str) -> Path:
    out = req["output"]
    stem = out["stem"] + (f"_{index + 1}" if count > 1 else "")
    return Path(out["dir"]) / f"{stem}.{ext}"


class ImageAdapter(Adapter):
    kind = "image"

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        """Return pipeline kwargs for the prompt (precomputed embeddings when supported)."""
        return {}

    def render_image(self, req: dict[str, Any], refs: list[Image.Image], seed: int, ctx: JobContext, state: dict[str, Any]) -> Image.Image:
        raise NotImplementedError

    def generate(self, req: dict[str, Any], ctx: JobContext) -> list[dict[str, Any]]:
        refs = [media.load_image(p) for p in req.get("images") or []]
        count = max(1, int(req.get("count") or 1))
        state = self.prepare_prompt(req, ctx)
        outputs = []
        for i in range(count):
            seed = int(req["seed"]) + i
            ctx.begin_unit(i, 0)
            ctx.stage("denoising", fraction=ctx.unit_fraction(0.0))
            img = self.render_image(req, refs, seed, ctx, state)
            ctx.end_denoise()
            ctx.check()
            with ctx.decoding("saving"):
                path = _output_path(req, i, count, "png")
                meta = dict(req.get("metadata") or {}, seed=seed, width=img.width, height=img.height)
                media.save_png(img, path, meta)
                thumb = media.save_thumbnail(img, path.with_suffix(".thumb.webp"))
            outputs.append(
                {
                    "path": str(path),
                    "kind": "image",
                    "thumbnail": str(thumb),
                    "width": img.width,
                    "height": img.height,
                    "seed": seed,
                }
            )
        return outputs


class VideoAdapter(Adapter):
    kind = "video"

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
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
        raise NotImplementedError

    def take_audio(self) -> tuple[Any, int] | None:
        """Soundtrack of the segment just rendered, as `(waveform, sample_rate)`.
        Audio-capable adapters override this; the rest return None."""
        return None

    def generate(self, req: dict[str, Any], ctx: JobContext) -> list[dict[str, Any]]:
        width, height = int(req["width"]), int(req["height"])
        fps = float(req.get("fps") or 24)
        frames = int(req.get("frames") or 81)
        segments = max(1, int(req.get("segments") or 1))
        count = max(1, int(req.get("count") or 1))
        extend = req.get("extendFrom")
        crf = int((req.get("output") or {}).get("crf", 17))
        color_match = bool(req.get("colorMatch", True))
        want_audio = bool(req.get("audio"))

        if extend:
            info = media.probe_video(extend)
            if info["width"] >= 64 and info["height"] >= 64:
                width, height = info["width"], info["height"]
            if info["fps"] > 0:
                fps = info["fps"]

        init: Image.Image | None = None
        if req.get("task") == "i2v" and req.get("images"):
            init = media.fit_cover(media.load_image(req["images"][0]), width, height)

        state = self.prepare_prompt(req, ctx)
        outputs = []
        for item in range(count):
            seed = int(req["seed"]) + item
            path = _output_path(req, item, count, "mp4")
            meta = dict(req.get("metadata") or {}, seed=seed, width=width, height=height, fps=fps)
            writer = media.VideoWriter(path, width, height, fps, crf=crf, metadata=meta)
            thumb_frame = None
            audio_chunks: list[np.ndarray] = []
            audio_rate = 0
            source_frames = 0
            try:
                tail: deque[np.ndarray] = deque(maxlen=8)
                start = init
                if extend:
                    ctx.stage("preparing", message="Reading the source clip")
                    for f in media.iter_video_frames(extend):
                        writer.write([f])
                        tail.append(f)
                    if not tail:
                        raise WorkerError("BAD_INPUT", "The clip to extend has no frames")
                    source_frames = writer.frames
                    start = Image.fromarray(tail[-1])
                for seg in range(segments):
                    ctx.begin_unit(item, seg)
                    if start is None and seg == 0:
                        image = None
                    else:
                        image = start
                    arr = self.render_segment(state, image, frames, seed + seg * 7919, width, height, req, ctx)
                    sound = self.take_audio()
                    ctx.end_denoise()
                    ctx.check()
                    dropped = image is not None and (seg > 0 or bool(extend))
                    if dropped:
                        arr = arr[1:]  # first frame duplicates the conditioning frame
                    if want_audio and sound is not None:
                        wav, audio_rate = media.to_audio_array(sound[0]), int(sound[1])
                        if dropped:  # keep audio in sync with the dropped frame
                            wav = wav[:, int(round(audio_rate / fps)) :]
                        if not audio_chunks and extend:
                            source = media.extract_audio(extend, audio_rate)
                            pad = int(round(source_frames / fps * audio_rate))
                            audio_chunks.append(source if source is not None else np.zeros((wav.shape[0], pad), np.float32))
                        audio_chunks.append(wav)
                    if color_match and tail and (seg > 0 or extend):
                        ref_mean, ref_std = media.channel_stats(np.stack(tail))
                        arr = media.color_match(arr, ref_mean, ref_std)
                    with ctx.decoding("encoding"):
                        writer.write(arr)
                    if thumb_frame is None and len(arr):
                        thumb_frame = arr[len(arr) // 2]
                    tail.extend(arr[-8:])
                    start = Image.fromarray(arr[-1])
                    del arr
                writer.close()
                if audio_chunks:
                    ctx.stage("encoding", message="Muxing the soundtrack")
                    try:
                        media.mux_audio(path, media.stitch_audio(audio_chunks, audio_rate), audio_rate, writer.frames / fps)
                    except Exception as e:  # the video is still valid without sound
                        log.warning("could not add the soundtrack: %s", e)
            except BaseException:
                writer.abort()
                raise
            thumb = None
            if thumb_frame is not None:
                thumb = media.save_thumbnail(Image.fromarray(thumb_frame), path.with_suffix(".thumb.webp"))
            outputs.append(
                {
                    "path": str(path),
                    "kind": "video",
                    "thumbnail": str(thumb) if thumb else None,
                    "width": width,
                    "height": height,
                    "frames": writer.frames,
                    "fps": fps,
                    "durationS": round(writer.frames / fps, 3) if fps else None,
                    "seed": seed,
                    "audio": bool(audio_chunks),
                }
            )
        return outputs


KEY_ALIASES = {"major": "maj", "minor": "min"}


def style_caption(req: dict[str, Any]) -> str:
    """The caption the app composed from the genre blend, description and
    tags; falls back to the bare prompt for requests made before styles."""
    m = req.get("music") or {}
    return (m.get("caption") or req.get("prompt") or "").strip()


def music_caption(req: dict[str, Any]) -> str:
    """Fold musical controls into a structured caption for models that only
    read text (MiniMax recommends "Genre: … BPM: … Key: …" metadata)."""
    m = req.get("music") or {}
    base = style_caption(req)
    parts = [base if base.endswith((".", "!", "?")) else base + "."]
    if m.get("bpm"):
        parts.append(f"BPM: {m['bpm']}.")
    if m.get("keyscale"):
        parts.append(f"Key: {m['keyscale']}.")
    if m.get("timeSignature"):
        parts.append(f"Time signature: {m['timeSignature']}/4.")
    if m.get("instrumental"):
        if "Instrumental" not in base:
            parts.append("Instrumental, no vocals.")
    elif m.get("vocalLanguage") and m["vocalLanguage"] != "en":
        parts.append(f"Vocals sung in language code '{m['vocalLanguage']}'.")
    return " ".join(parts)


class AudioAdapter(Adapter):
    kind = "audio"

    def prepare_prompt(self, req: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        return {}

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[Any, int]:
        """Return ``(waveform, sample_rate)``; waveform is ``(channels, samples)``."""
        raise NotImplementedError

    def generate(self, req: dict[str, Any], ctx: JobContext) -> list[dict[str, Any]]:
        music = req.get("music") or {}
        fmt = music.get("outputFormat") or "wav"
        if fmt not in ("wav", "flac", "mp3"):
            raise WorkerError("BAD_INPUT", "Choose WAV, FLAC or MP3 as the output format.")
        count = max(1, int(req.get("count") or 1))
        state = self.prepare_prompt(req, ctx)
        outputs = []
        for i in range(count):
            seed = int(req["seed"]) + i
            ctx.begin_unit(i, 0)
            ctx.stage("denoising", fraction=ctx.unit_fraction(0.0))
            wave, rate = self.render_audio(req, seed, ctx, state)
            ctx.end_denoise()
            ctx.check()
            audio = media.to_audio_array(wave)
            with ctx.decoding("saving"):
                path = _output_path(req, i, count, fmt)
                meta = dict(req.get("metadata") or {})
                if req.get("voice"):
                    meta["voice"] = req["voice"]
                tags = {
                    "title": (req.get("title") or req.get("prompt") or "")[:120],
                    "artist": "Asset Engine",
                    "comment": json.dumps({**meta, "seed": seed, "music": music}, ensure_ascii=False),
                    "lyrics": music.get("lyrics") or "",
                }
                media.save_audio(path, audio, rate, fmt, tags)
                thumb = media.waveform_image(audio, path.with_suffix(".wave.webp"))
            outputs.append(
                {
                    "path": str(path),
                    "kind": "audio",
                    "thumbnail": str(thumb),
                    "durationS": round(audio.shape[1] / rate, 3),
                    "sampleRate": rate,
                    "channels": int(audio.shape[0]),
                    "seed": seed,
                }
            )
        return outputs
