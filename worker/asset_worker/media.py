"""Image/video I/O: metadata-rich PNGs, streaming H.264 encoding via the
bundled ffmpeg (imageio-ffmpeg), thumbnails, frame extraction and
segment-to-segment colour matching for chained clips."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any, Iterable, Iterator

import numpy as np
from PIL import Image, ImageOps
from PIL.PngImagePlugin import PngInfo

THUMB_SIDE = 512


def ffmpeg_exe() -> str:
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def load_image(path: str) -> Image.Image:
    img = Image.open(path)
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        bg = Image.new("RGB", img.size, (0, 0, 0))
        bg.paste(img.convert("RGBA"), mask=img.convert("RGBA").split()[-1])
        return bg
    return img.convert("RGB")


def fit_cover(img: Image.Image, width: int, height: int) -> Image.Image:
    """Resize to cover ``width×height`` and centre-crop (keeps aspect)."""
    return ImageOps.fit(img, (width, height), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))


def save_png(img: Image.Image, path: Path, metadata: dict[str, Any]) -> Path:
    info = PngInfo()
    info.add_text("Software", f"{metadata.get('app', 'Asset Engine')} {metadata.get('version', '')}".strip())
    info.add_text("parameters", json.dumps(metadata, ensure_ascii=False))
    if metadata.get("prompt"):
        info.add_text("Description", str(metadata["prompt"])[:2000])
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp.png")
    img.save(tmp, format="PNG", pnginfo=info, compress_level=6)
    tmp.replace(path)
    return path


def save_thumbnail(img: Image.Image, path: Path, side: int = THUMB_SIDE) -> Path:
    t = img.copy()
    t.thumbnail((side, side), Image.Resampling.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    t.save(path, format="WEBP", quality=84, method=4)
    return path


def to_uint8(frames: Any) -> np.ndarray:
    """Accept float [0,1] / uint8 arrays or a list of PIL images; return (F,H,W,3) uint8."""
    if isinstance(frames, list) and frames and isinstance(frames[0], Image.Image):
        return np.stack([np.asarray(f.convert("RGB")) for f in frames])
    arr = np.asarray(frames)
    if arr.ndim == 5:
        arr = arr[0]
    if arr.dtype != np.uint8:
        arr = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    if arr.shape[-1] == 4:
        arr = arr[..., :3]
    return arr


class VideoWriter:
    """Streaming H.264 writer: frames go straight to ffmpeg so long, chained
    clips never have to fit in RAM at once."""

    def __init__(self, path: Path, width: int, height: int, fps: float, crf: int = 17, metadata: dict | None = None):
        import imageio_ffmpeg

        self.path = path
        self.tmp = path.with_suffix(".partial.mp4")
        path.parent.mkdir(parents=True, exist_ok=True)
        params = ["-crf", str(int(crf)), "-preset", "medium", "-movflags", "+faststart"]
        if metadata:
            params += ["-metadata", "comment=" + json.dumps(metadata, ensure_ascii=False)[:4000]]
            if metadata.get("prompt"):
                params += ["-metadata", "title=" + str(metadata["prompt"])[:240]]
        self._gen = imageio_ffmpeg.write_frames(
            str(self.tmp),
            (width, height),
            fps=fps,
            codec="libx264",
            pix_fmt_in="rgb24",
            pix_fmt_out="yuv420p",
            quality=None,
            bitrate=None,
            macro_block_size=16,
            output_params=params,
            ffmpeg_log_level="error",
        )
        self._gen.send(None)
        self.frames = 0
        self.width, self.height, self.fps = width, height, fps

    def write(self, frames: Iterable[np.ndarray] | np.ndarray) -> None:
        for f in frames:
            if f.shape[0] != self.height or f.shape[1] != self.width:
                f = np.asarray(Image.fromarray(f).resize((self.width, self.height), Image.Resampling.LANCZOS))
            self._gen.send(np.ascontiguousarray(f, dtype=np.uint8))
            self.frames += 1

    def close(self) -> Path:
        self._gen.close()
        self.tmp.replace(self.path)
        return self.path

    def abort(self) -> None:
        try:
            self._gen.close()
        except Exception:
            pass
        try:
            self.tmp.unlink(missing_ok=True)
        except Exception:
            pass


def probe_video(path: str) -> dict[str, Any]:
    import imageio_ffmpeg

    reader = imageio_ffmpeg.read_frames(path)
    meta = reader.__next__()
    reader.close()
    w, h = meta.get("size", (0, 0))
    return {"width": int(w), "height": int(h), "fps": float(meta.get("fps") or 0), "duration": float(meta.get("duration") or 0)}


def iter_video_frames(path: str) -> Iterator[np.ndarray]:
    import imageio_ffmpeg

    reader = imageio_ffmpeg.read_frames(path, pix_fmt="rgb24")
    meta = reader.__next__()
    w, h = meta["size"]
    try:
        for buf in reader:
            yield np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 3)
    finally:
        reader.close()


def extract_frame(video: str, at: str, out: Path) -> Path:
    """``at`` is ``first``, ``last``, ``middle`` or a time in seconds."""
    exe = ffmpeg_exe()
    out.parent.mkdir(parents=True, exist_ok=True)
    flags = 0x08000000 if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
    if at == "last":
        args = [exe, "-nostdin", "-y", "-v", "error", "-sseof", "-0.5", "-i", video, "-update", "1", "-q:v", "1", str(out)]
    else:
        if at == "first":
            ts = 0.0
        elif at == "middle":
            ts = probe_video(video)["duration"] / 2
        else:
            ts = max(0.0, float(at))
        args = [exe, "-nostdin", "-y", "-v", "error", "-ss", f"{ts:.3f}", "-i", video, "-frames:v", "1", "-q:v", "1", str(out)]
    subprocess.run(args, check=True, capture_output=True, stdin=subprocess.DEVNULL, creationflags=flags)
    if not out.is_file():
        raise RuntimeError(f"ffmpeg did not produce {out}")
    return out


def _no_window() -> int:
    return 0x08000000 if hasattr(subprocess, "CREATE_NO_WINDOW") else 0


def to_audio_array(audio: Any) -> np.ndarray:
    """Normalize a waveform (torch/numpy, ``(n,)``, ``(c, n)`` or ``(1, c, n)``) to float32 ``(c, n)``."""
    if hasattr(audio, "detach"):
        audio = audio.detach().float().cpu().numpy()
    a = np.asarray(audio, dtype=np.float32)
    while a.ndim > 2:
        a = a[0]
    if a.ndim == 1:
        a = a[None, :]
    if a.shape[0] > a.shape[1]:  # (n, c) → (c, n)
        a = a.T
    return np.ascontiguousarray(a)


def stitch_audio(chunks: list[np.ndarray], sample_rate: int, crossfade_s: float = 0.03) -> np.ndarray:
    """Concatenate per-segment waveforms with short equal-power crossfades so
    segment boundaries don't click."""
    if not chunks:
        return np.zeros((1, 0), dtype=np.float32)
    channels = max(c.shape[0] for c in chunks)
    chunks = [np.repeat(c, channels, axis=0) if c.shape[0] == 1 and channels > 1 else c for c in chunks]
    out = chunks[0]
    fade = int(sample_rate * crossfade_s)
    for nxt in chunks[1:]:
        n = min(fade, out.shape[1], nxt.shape[1])
        if n > 0:
            t = np.linspace(0, np.pi / 2, n, dtype=np.float32)
            blended = out[:, -n:] * np.cos(t) + nxt[:, :n] * np.sin(t)
            out = np.concatenate([out[:, :-n], blended, nxt[:, n:]], axis=1)
        else:
            out = np.concatenate([out, nxt], axis=1)
    return out


def write_wav(path: Path, audio: np.ndarray, sample_rate: int) -> Path:
    import wave

    a = np.clip(audio, -1.0, 1.0)
    pcm = (a.T * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(a.shape[0])
        w.setsampwidth(2)
        w.setframerate(int(sample_rate))
        w.writeframes(pcm.tobytes())
    return path


def extract_audio(video: str, sample_rate: int) -> np.ndarray | None:
    """Decode a clip's soundtrack to float32 ``(2, n)`` (None if it has no audio)."""
    exe = ffmpeg_exe()
    proc = subprocess.run(
        [exe, "-nostdin", "-v", "error", "-i", video, "-vn", "-ac", "2", "-ar", str(int(sample_rate)), "-f", "s16le", "-"],
        capture_output=True,
        stdin=subprocess.DEVNULL,
        creationflags=_no_window(),
    )
    if proc.returncode != 0 or not proc.stdout:
        return None
    pcm = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float32) / 32767.0
    return np.ascontiguousarray(pcm.reshape(-1, 2).T)


def fit_audio(audio: np.ndarray, sample_rate: int, seconds: float) -> np.ndarray:
    """Pad with silence or trim so the soundtrack is exactly `seconds` long."""
    n = int(round(seconds * sample_rate))
    if audio.shape[1] >= n:
        return audio[:, :n]
    return np.concatenate([audio, np.zeros((audio.shape[0], n - audio.shape[1]), np.float32)], axis=1)


def mux_audio(video: Path, audio: np.ndarray, sample_rate: int, seconds: float | None = None) -> Path:
    """Add an AAC soundtrack to an MP4 without re-encoding the video. The audio
    is fitted to the video's duration so frames are never dropped."""
    if seconds:
        audio = fit_audio(audio, sample_rate, seconds)
    exe = ffmpeg_exe()
    wav = video.with_suffix(".audio.wav")
    tmp = video.with_suffix(".mux.mp4")
    write_wav(wav, audio, sample_rate)
    try:
        subprocess.run(
            [exe, "-nostdin", "-y", "-v", "error", "-i", str(video), "-i", str(wav), "-map", "0:v:0", "-map", "1:a:0",
             "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(tmp)],
            check=True,
            capture_output=True,
            stdin=subprocess.DEVNULL,
            creationflags=_no_window(),
        )
        tmp.replace(video)
    finally:
        wav.unlink(missing_ok=True)
        tmp.unlink(missing_ok=True)
    return video


def load_audio(path: str, sample_rate: int, channels: int = 2) -> np.ndarray:
    """Decode any audio/video file to float32 ``(channels, n)`` at ``sample_rate``."""
    exe = ffmpeg_exe()
    proc = subprocess.run(
        [exe, "-nostdin", "-v", "error", "-i", path, "-vn", "-ac", str(channels), "-ar", str(int(sample_rate)), "-f", "s16le", "-"],
        capture_output=True,
        stdin=subprocess.DEVNULL,
        creationflags=_no_window(),
    )
    if proc.returncode != 0 or not proc.stdout:
        raise RuntimeError(f"could not decode audio from {path}: {proc.stderr.decode(errors='ignore')[-300:]}")
    pcm = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float32) / 32767.0
    return np.ascontiguousarray(pcm.reshape(-1, channels).T)


def save_audio(path: Path, audio: np.ndarray, sample_rate: int, fmt: str, metadata: dict[str, Any] | None = None) -> Path:
    """Write a track as WAV (16-bit PCM), FLAC or MP3 (320 kbps) with tags.
    Peaks are normalized to -0.3 dBFS only if the model clipped."""
    a = np.nan_to_num(audio.astype(np.float32))
    peak = float(np.abs(a).max()) if a.size else 0.0
    if peak > 0.97:
        a = a * (0.966 / peak)
    path.parent.mkdir(parents=True, exist_ok=True)
    fmt = fmt.lower()
    if fmt == "wav" and not metadata:
        return write_wav(path, a, sample_rate)
    exe = ffmpeg_exe()
    wav = path.with_suffix(".src.wav")
    write_wav(wav, a, sample_rate)
    args = [exe, "-nostdin", "-y", "-v", "error", "-i", str(wav)]
    for key, value in (metadata or {}).items():
        if value:
            args += ["-metadata", f"{key}={str(value)[:4000]}"]
    codec = {"wav": ["-c:a", "pcm_s16le"], "flac": ["-c:a", "flac", "-compression_level", "8"], "mp3": ["-c:a", "libmp3lame", "-b:a", "320k"]}[fmt]
    tmp = path.with_suffix(f".tmp.{fmt}")
    try:
        subprocess.run(args + codec + [str(tmp)], check=True, capture_output=True, stdin=subprocess.DEVNULL, creationflags=_no_window())
        tmp.replace(path)
    finally:
        wav.unlink(missing_ok=True)
        tmp.unlink(missing_ok=True)
    return path


def waveform_image(audio: np.ndarray, path: Path, width: int = 1024, height: int = 256) -> Path:
    """Render a mirrored peak waveform (RMS core + peak halo) as a transparent WebP."""
    mono = np.abs(audio).mean(axis=0) if audio.ndim == 2 else np.abs(audio)
    if mono.size == 0:
        mono = np.zeros(width, np.float32)
    bins = np.array_split(mono, width)
    peaks = np.array([b.max() if b.size else 0.0 for b in bins])
    rms = np.array([np.sqrt((b**2).mean()) if b.size else 0.0 for b in bins])
    norm = max(float(peaks.max()), 1e-4)
    peaks, rms = peaks / norm, rms / norm
    img = np.zeros((height, width, 4), np.uint8)
    mid = height // 2
    for x in range(width):
        p = int(peaks[x] * (mid - 2))
        r = int(rms[x] * (mid - 2))
        img[mid - p : mid + p + 1, x] = (244, 114, 182, 110)
        img[mid - r : mid + r + 1, x] = (251, 207, 232, 255)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img, "RGBA").save(path, format="WEBP", quality=90)
    return path


def mux_soundtrack(video: str, audio: str, out: Path, volume: float = 1.0, fade: float = 2.0) -> Path:
    """Score a video: the track is trimmed or padded to the clip, faded out, and
    any existing soundtrack is replaced. The video stream is copied untouched."""
    duration = probe_video(video)["duration"]
    if duration <= 0:
        raise RuntimeError("could not read the video's duration")
    fade = max(0.0, min(fade, duration / 2))
    chain = f"[1:a]volume={volume:.3f},apad"
    if fade > 0:
        chain += f",afade=t=out:st={duration - fade:.3f}:d={fade:.3f}"
    chain += "[a]"
    exe = ffmpeg_exe()
    tmp = out.with_suffix(".tmp.mp4")
    try:
        subprocess.run(
            [exe, "-nostdin", "-y", "-v", "error", "-i", video, "-i", audio, "-filter_complex", chain,
             "-map", "0:v:0", "-map", "[a]", "-t", f"{duration:.3f}", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k",
             "-movflags", "+faststart", str(tmp)],
            check=True,
            capture_output=True,
            stdin=subprocess.DEVNULL,
            creationflags=_no_window(),
        )
        tmp.replace(out)
    finally:
        tmp.unlink(missing_ok=True)
    return out


def channel_stats(frames: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    f = frames.reshape(-1, 3).astype(np.float32)
    return f.mean(axis=0), f.std(axis=0) + 1e-3


def color_match(frames: np.ndarray, ref_mean: np.ndarray, ref_std: np.ndarray, strength: float = 0.85) -> np.ndarray:
    """Per-channel mean/std transfer that suppresses the colour drift chained
    I2V segments accumulate. The scale is clamped so it can't blow out."""
    mean, std = channel_stats(frames)
    scale = np.clip(ref_std / std, 0.8, 1.25)
    out = (frames.astype(np.float32) - mean) * scale + ref_mean
    out = frames.astype(np.float32) * (1 - strength) + out * strength
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


IMAGE_FORMATS = {"png": "PNG", "jpg": "JPEG", "jpeg": "JPEG", "webp": "WEBP"}
AUDIO_CODECS = {
    "wav": ["-c:a", "pcm_s16le"],
    "flac": ["-c:a", "flac", "-compression_level", "8"],
    "mp3": ["-c:a", "libmp3lame", "-b:a", "320k"],
}


def convert_file(src: str, dst: Path) -> Path:
    """Re-encode an asset for "Save as" / export. Images keep their generation
    parameters (PNG text chunk, or the EXIF description for JPEG/WebP); audio
    keeps its tags. Output goes to a temp file first, so a failed conversion
    never leaves a half-written file behind."""
    s, d = Path(src), Path(dst)
    ext = d.suffix.lower().lstrip(".")
    d.parent.mkdir(parents=True, exist_ok=True)
    tmp = d.with_name(f"{d.stem}.partial{d.suffix}")
    try:
        if ext in IMAGE_FORMATS:
            with Image.open(s) as im:
                im.load()
                params = im.info.get("parameters")
                if ext == "png":
                    info = PngInfo()
                    for key, value in im.info.items():
                        if isinstance(value, str):
                            info.add_text(key, value)
                    im.save(tmp, "PNG", pnginfo=info)
                else:
                    exif = Image.Exif()
                    if params:
                        exif[0x010E] = params[:60000]  # ImageDescription
                    rgb = im.convert("RGB") if im.mode != "RGB" else im
                    opts = {"quality": 95, "subsampling": 0} if ext in ("jpg", "jpeg") else {"quality": 95, "method": 4}
                    rgb.save(tmp, IMAGE_FORMATS[ext], exif=exif.tobytes(), **opts)
        elif ext in AUDIO_CODECS:
            subprocess.run(
                [ffmpeg_exe(), "-nostdin", "-y", "-v", "error", "-i", str(s), "-vn", "-map_metadata", "0", *AUDIO_CODECS[ext], str(tmp)],
                check=True,
                capture_output=True,
                stdin=subprocess.DEVNULL,
                creationflags=_no_window(),
            )
        else:
            raise ValueError(f"can't convert to .{ext}")
        tmp.replace(d)
    finally:
        tmp.unlink(missing_ok=True)
    return d


def splice_window(base: np.ndarray, new: np.ndarray, rate: int, start: float, end: float, fade: float = 0.08) -> np.ndarray:
    """Keep `base` outside [start, end] and `new` inside, with equal-power
    crossfades of `fade` seconds centred on each edge. Repaint regenerates the
    window but also re-encodes the whole song; splicing keeps everything else
    sample-identical to the original."""
    n = min(base.shape[-1], new.shape[-1])
    base, new = base[..., :n], new[..., :n]
    w = np.zeros(n, dtype=np.float32)
    s, e = int(round(start * rate)), int(round(end * rate))
    f = max(1, int(round(fade * rate)))
    s0, s1 = max(0, s - f // 2), min(n, s + f // 2)
    e0, e1 = max(0, e - f // 2), min(n, e + f // 2)
    w[s1:e0] = 1.0
    if s1 > s0:
        w[s0:s1] = np.sin(np.linspace(0, np.pi / 2, s1 - s0, dtype=np.float32)) ** 2
    if e1 > e0:
        w[e0:e1] = np.cos(np.linspace(0, np.pi / 2, e1 - e0, dtype=np.float32)) ** 2
    if s <= 0:
        w[:max(s1, 1)] = 1.0
    if e >= n:
        w[e0:] = 1.0
    gb, gn = np.sqrt(1 - w), np.sqrt(w)
    return (base * gb + new * gn).astype(np.float32)
