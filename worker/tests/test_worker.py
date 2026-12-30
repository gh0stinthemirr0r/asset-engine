"""Worker tests. Run with the runtime interpreter:

    python -m pytest worker/tests -q

They drive the real RPC server in simulation mode through stdio, so the
protocol, progress, cancellation, encoding and metadata paths are covered
without a GPU or model weights."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np
import pytest

WORKER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_DIR))

from asset_worker import media  # noqa: E402
from asset_worker.errors import Cancelled, classify, is_oom  # noqa: E402


class Worker:
    def __init__(self, tmp: Path, *, simulate: bool = True):
        env = dict(os.environ, ASSET_ENGINE_SIMULATION="1" if simulate else "0",
                   PYTHONPATH=str(WORKER_DIR), PYTHONUNBUFFERED="1")
        if not simulate:
            env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_IMPLICIT_TOKEN="1")
        self.proc = subprocess.Popen(
            [sys.executable, "-u", "-m", "asset_worker", "serve"],
            cwd=WORKER_DIR,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        self.events: list[dict] = []
        self.responses: dict[str, dict] = {}
        self.lock = threading.Condition()
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._drain_err, daemon=True).start()
        self.ready = self.wait_event("ready", 60 if simulate else 240)["data"]

    def _read(self) -> None:
        for line in self.proc.stdout:
            msg = json.loads(line)
            with self.lock:
                if "id" in msg:
                    self.responses[msg["id"]] = msg
                else:
                    self.events.append(msg)
                self.lock.notify_all()

    def _drain_err(self) -> None:
        for _ in self.proc.stderr:
            pass

    def send(self, rid, method, params=None) -> None:
        self.proc.stdin.write(json.dumps({"id": rid, "method": method, "params": params or {}}) + "\n")
        self.proc.stdin.flush()

    def wait_response(self, rid: str, timeout: float = 120) -> dict:
        end = time.time() + timeout
        with self.lock:
            while rid not in self.responses:
                left = end - time.time()
                if left <= 0:
                    raise TimeoutError(rid)
                self.lock.wait(left)
            return self.responses[rid]

    def wait_event(self, name: str, timeout: float = 60) -> dict:
        end = time.time() + timeout
        with self.lock:
            while True:
                for e in self.events:
                    if e["event"] == name:
                        return e
                left = end - time.time()
                if left <= 0:
                    raise TimeoutError(name)
                self.lock.wait(left)

    def close(self) -> None:
        try:
            self.send("bye", "shutdown")
            self.proc.wait(10)
        except Exception:
            self.proc.kill()


def job(tmp: Path, kind: str = "image", **over) -> dict:
    base = {
        "jobId": f"job-{time.time_ns()}",
        "model": {"id": f"mock-{kind}", "name": "Mock", "adapter": "mock", "kind": kind, "tasks": [], "paths": {}, "options": {}},
        "plan": {"level": "model_offload", "fp8": False, "vaeTiling": True},
        "task": "t2i" if kind == "image" else "t2v",
        "prompt": "a lighthouse at dusk",
        "width": 256,
        "height": 160,
        "steps": 4,
        "guidance": 1.0,
        "seed": 42,
        "count": 1,
        "images": [],
        "output": {"dir": str(tmp), "stem": "out", "crf": 23},
        "metadata": {"app": "Asset Engine", "prompt": "a lighthouse at dusk"},
    }
    if kind == "video":
        base.update(frames=17, segments=1, fps=16.0, colorMatch=True)
    base.update(over)
    return base


@pytest.fixture()
def worker(tmp_path):
    w = Worker(tmp_path)
    yield w
    w.close()


def test_image_generation_writes_png_with_metadata(worker, tmp_path):
    worker.send("g1", "generate", job(tmp_path, count=2))
    r = worker.wait_response("g1")
    assert "result" in r, r
    outs = r["result"]["outputs"]
    assert len(outs) == 2
    from PIL import Image

    img = Image.open(outs[0]["path"])
    assert img.size == (256, 160)
    params = json.loads(img.text["parameters"])
    assert params["seed"] == 42
    assert Path(outs[0]["thumbnail"]).is_file()
    assert any(e["event"] == "progress" for e in worker.events)


def test_chained_video_has_expected_frame_count(worker, tmp_path):
    worker.send("v1", "generate", job(tmp_path, kind="video", frames=17, segments=3))
    r = worker.wait_response("v1", 300)
    assert "result" in r, r
    out = r["result"]["outputs"][0]
    # 1 + segments × (frames − 1)
    assert out["frames"] == 1 + 3 * 16
    info = media.probe_video(out["path"])
    assert (info["width"], info["height"]) == (256, 160)
    assert Path(out["thumbnail"]).is_file()


def test_extend_appends_to_source_clip(worker, tmp_path):
    worker.send("v1", "generate", job(tmp_path, kind="video", frames=17, segments=1))
    src = worker.wait_response("v1", 300)["result"]["outputs"][0]
    ext = job(tmp_path, kind="video", frames=17, segments=1, task="i2v", extendFrom=src["path"])
    ext["output"]["stem"] = "extended"
    worker.send("v2", "generate", ext)
    out = worker.wait_response("v2", 300)["result"]["outputs"][0]
    assert out["frames"] == src["frames"] + 16


def _audio_seconds(path: str) -> float | None:
    """Duration of the first audio stream, via ffmpeg (None if there is none)."""
    import re

    proc = subprocess.run([media.ffmpeg_exe(), "-i", path, "-map", "0:a:0", "-f", "null", "-"], capture_output=True, text=True)
    if "Audio:" not in proc.stderr:
        return None
    times = re.findall(r"time=(\d+):(\d+):([\d.]+)", proc.stderr)
    h, m, s = times[-1]
    return int(h) * 3600 + int(m) * 60 + float(s)


def test_audio_is_stitched_in_sync_across_segments(worker, tmp_path):
    j = job(tmp_path, kind="video", frames=17, segments=3, audio=True)
    j["model"]["features"] = {"audio": True}
    worker.send("a1", "generate", j)
    out = worker.wait_response("a1", 300)["result"]["outputs"][0]
    assert out["audio"] is True
    seconds = _audio_seconds(out["path"])
    assert seconds is not None, "soundtrack missing"
    # Video is 1 + 3×16 = 49 frames @ 16 fps; audio must match within a frame.
    assert abs(seconds - 49 / 16) < 1 / 16 + 0.05, seconds


def test_audio_off_produces_silent_video(worker, tmp_path):
    j = job(tmp_path, kind="video", frames=17, segments=1, audio=False)
    j["model"]["features"] = {"audio": True}
    worker.send("a2", "generate", j)
    out = worker.wait_response("a2", 300)["result"]["outputs"][0]
    assert out["audio"] is False
    assert _audio_seconds(out["path"]) is None


def test_fit_audio_pads_and_trims_to_video_length():
    rate = 1000
    short = media.fit_audio(np.ones((2, 300), np.float32), rate, 0.5)
    assert short.shape == (2, 500) and short[:, 300:].max() == 0
    long = media.fit_audio(np.ones((2, 900), np.float32), rate, 0.5)
    assert long.shape == (2, 500)


def test_stitch_audio_crossfades_without_losing_length():
    rate = 1000
    a = np.ones((2, 500), np.float32)
    b = np.ones((2, 400), np.float32) * 0.5
    out = media.stitch_audio([a, b], rate, crossfade_s=0.05)
    assert out.shape == (2, 500 + 400 - 50)
    assert np.all(np.isfinite(out))


def music_job(tmp: Path, fmt: str = "wav", **over) -> dict:
    j = job(tmp, kind="audio", task="t2m", steps=4, audioSeconds=6.0,
            music={"lyrics": "[Verse]\nla la", "instrumental": False, "bpm": 120, "keyscale": "A minor",
                   "timeSignature": 4, "vocalLanguage": "en", "outputFormat": fmt})
    j["model"].update({"kind": "audio", "audio": {"sampleRate": 48000, "channels": 2}})
    j["output"]["stem"] = f"song_{fmt}"
    j.update(over)
    return j


@pytest.mark.parametrize("fmt", ["wav", "flac", "mp3"])
def test_music_renders_in_each_format(worker, tmp_path, fmt):
    worker.send(f"m-{fmt}", "generate", music_job(tmp_path, fmt, count=2))
    r = worker.wait_response(f"m-{fmt}", 180)
    assert "result" in r, r
    outs = r["result"]["outputs"]
    assert len(outs) == 2 and all(o["kind"] == "audio" for o in outs)
    o = outs[0]
    assert o["path"].endswith(f".{fmt}") and Path(o["path"]).is_file()
    assert Path(o["thumbnail"]).is_file()
    assert abs(o["durationS"] - 6.0) < 0.05
    assert o["sampleRate"] == 48000 and o["channels"] == 2
    decoded = media.load_audio(o["path"], 48000)
    assert decoded.shape[0] == 2 and abs(decoded.shape[1] / 48000 - 6.0) < 0.1


def test_music_caption_folds_controls():
    from asset_worker.adapters.base import music_caption

    cap = music_caption({"prompt": "dark synthwave", "music": {"bpm": 98, "keyscale": "F# minor", "timeSignature": 3, "instrumental": True}})
    assert "BPM: 98" in cap and "Key: F# minor" in cap and "3/4" in cap and "Instrumental" in cap


@pytest.mark.parametrize("model_id,task,channels,rate", [
    ("kokoro-82m", "tts", 1, 24000),
    ("stable-audio-open", "sfx", 2, 44100),
    ("audioldm2", "sfx", 1, 16000),
])
def test_sound_and_voice_rpc(worker, tmp_path, model_id, task, channels, rate):
    catalog = json.loads((WORKER_DIR.parent / "src-tauri/catalog/models.json").read_text(encoding="utf-8"))
    model = next(m for m in catalog["models"] if m["id"] == model_id)
    req = job(tmp_path, kind="audio", model=model, task=task, audioSeconds=1.25,
              music={"outputFormat": "flac"}, voice={"speed": 1.1} if task == "tts" else None)
    worker.send("audio", "generate", req)
    response = worker.wait_response("audio")
    assert "result" in response, response
    out = response["result"]["outputs"][0]
    assert out["channels"] == channels and out["sampleRate"] == rate
    assert out["durationS"] == 1.25 and Path(out["thumbnail"]).is_file()
    assert out["path"].endswith(".flac") and Path(out["path"]).is_file()


def test_composed_style_caption_wins_over_prompt():
    from asset_worker.adapters.base import music_caption, style_caption

    req = {
        "prompt": "",
        "music": {"instrumental": True, "bpm": 120, "caption": "Genre: primarily synthwave with jazz influences. Instrumental, no vocals."},
    }
    assert style_caption(req).startswith("Genre: primarily synthwave")
    cap = music_caption(req)
    assert cap.count("Instrumental") == 1 and "BPM: 120" in cap
    assert style_caption({"prompt": "lo-fi beat", "music": {}}) == "lo-fi beat"


def test_soundtrack_mux_matches_video_length(worker, tmp_path):
    worker.send("v", "generate", job(tmp_path, kind="video", frames=17, segments=2))
    video = worker.wait_response("v", 300)["result"]["outputs"][0]
    worker.send("s", "generate", music_job(tmp_path, "wav", audioSeconds=10.0))
    song = worker.wait_response("s", 180)["result"]["outputs"][0]
    out = media.mux_soundtrack(video["path"], song["path"], tmp_path / "scored.mp4", volume=0.8, fade=0.5)
    seconds = _audio_seconds(str(out))
    assert seconds is not None
    assert abs(seconds - video["frames"] / 16) < 0.1  # trimmed to the clip, not the 10 s song


def test_cancel_interrupts_running_job(worker, tmp_path):
    j = job(tmp_path, steps=60)
    worker.send("c1", "generate", j)
    worker.wait_event("progress", 60)
    time.sleep(0.5)
    worker.send(None, "cancel", {"jobId": j["jobId"]})
    r = worker.wait_response("c1", 60)
    assert r["error"]["code"] == "CANCELLED"
    # The worker stays healthy afterwards.
    worker.send("p1", "ping")
    assert worker.wait_response("p1")["result"]["ok"]


def test_unknown_method_returns_structured_error(worker):
    worker.send("u1", "nope")
    assert worker.wait_response("u1")["error"]["code"] == "UNKNOWN_METHOD"


def test_color_match_moves_stats_toward_reference():
    rng = np.random.default_rng(0)
    ref = rng.integers(100, 140, size=(4, 8, 8, 3), dtype=np.uint8)
    drifted = np.clip(ref.astype(int) + 40, 0, 255).astype(np.uint8)
    m, s = media.channel_stats(ref)
    fixed = media.color_match(drifted, m, s, strength=1.0)
    assert abs(fixed.mean() - ref.mean()) < abs(drifted.mean() - ref.mean()) / 4


def test_error_classification():
    assert is_oom(RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB"))
    assert classify(RuntimeError("CUDA out of memory")).code == "OOM"
    assert classify(Cancelled()).code == "CANCELLED"
    assert classify(ImportError("no module named gguf")).code == "RUNTIME_INCOMPLETE"


def test_convert_keeps_metadata(tmp_path):
    from PIL import Image
    from PIL.PngImagePlugin import PngInfo

    src = tmp_path / "shot.png"
    info = PngInfo()
    info.add_text("parameters", '{"prompt": "harbor at dawn"}')
    Image.new("RGBA", (64, 48), (200, 120, 40, 255)).save(src, pnginfo=info)
    jpg = media.convert_file(str(src), tmp_path / "shot.jpg")
    webp = media.convert_file(str(src), tmp_path / "shot.webp")
    with Image.open(jpg) as im:
        assert im.format == "JPEG" and im.size == (64, 48)
        assert "harbor at dawn" in im.getexif().get(0x010E, "")
    with Image.open(webp) as im:
        assert im.format == "WEBP"
    png = media.convert_file(str(jpg), tmp_path / "back.png")
    with Image.open(png) as im:
        assert im.format == "PNG"
    assert not list(tmp_path.glob("*.partial.*")), "no temp files left behind"

    t = np.linspace(0, 2.0, 96000, dtype=np.float32)
    tone = np.stack([np.sin(2 * np.pi * 440 * t), np.sin(2 * np.pi * 660 * t)]) * 0.3
    wav = media.save_audio(tmp_path / "tone.wav", tone, 48000, "wav", {"title": "Test tone"})
    for fmt in ("mp3", "flac"):
        out = media.convert_file(str(wav), tmp_path / f"tone.{fmt}")
        back = media.load_audio(str(out), 48000)
        assert back.shape[0] == 2 and abs(back.shape[1] / 48000 - 2.0) < 0.1
        tags = subprocess.run([media.ffmpeg_exe(), "-nostdin", "-i", str(out), "-f", "ffmetadata", "-"], capture_output=True, text=True).stdout
        assert "Test tone" in tags, fmt
    with pytest.raises(ValueError):
        media.convert_file(str(src), tmp_path / "shot.gif")


def test_song_mode_runs_one_pass_per_directed_section(worker, tmp_path):
    song = {
        "title": "Glass Harbor",
        "sections": [
            {"name": "Intro", "start": 0.0, "end": 2.0},
            {"name": "Chorus", "start": 2.0, "end": 5.0},
            {"name": "Bridge", "start": 5.0, "end": 7.0},
        ],
        "passes": [
            {"section": 0, "start": 0.0, "end": 2.0, "caption": "Intro section: pad only.", "bpm": 112},
            {"section": 2, "start": 5.0, "end": 7.0, "caption": "Bridge section: half-time.", "bpm": 96},
        ],
        "lyrics": "[Intro]\n\n[Chorus]\nla la\n\n[Bridge]",
    }
    j = music_job(tmp_path, "wav", audioSeconds=7.0, segments=3)
    j["music"].update({"song": song, "caption": "Genre: dark pop.", "lyrics": song["lyrics"]})
    j["output"]["stem"] = "song_mode"
    worker.events.clear()
    worker.send("song", "generate", j)
    r = worker.wait_response("song", 180)
    assert "result" in r, r
    o = r["result"]["outputs"][0]
    assert abs(o["durationS"] - 7.0) < 0.05
    seen = {e["data"].get("segment") for e in worker.events if e["event"] == "progress" and e["data"].get("segments") == 3}
    assert seen == {1, 2, 3}, seen


def test_splice_window_keeps_outside_identical():
    rate = 1000
    base = np.stack([np.linspace(0, 1, 5000, dtype=np.float32)] * 2)
    new = np.full_like(base, -0.5)
    out = media.splice_window(base, new, rate, 2.0, 3.0, fade=0.1)
    assert out.shape == base.shape
    assert np.array_equal(out[:, :1940], base[:, :1940]) and np.array_equal(out[:, 3060:], base[:, 3060:])
    assert np.allclose(out[:, 2060:2940], -0.5)
    # Equal-power edges: no step bigger than the material itself.
    assert np.abs(np.diff(out[0])).max() < 0.05
    whole = media.splice_window(base, new, rate, 0.0, 5.0)
    assert np.allclose(whole, -0.5)
