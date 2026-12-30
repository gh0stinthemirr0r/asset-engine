"""Model contracts, parameter routing and VRAM caps without downloading weights."""

from __future__ import annotations

import json
import sys
import threading
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "worker"))

from asset_worker import memory, protocol  # noqa: E402
from asset_worker.adapters import create_adapter  # noqa: E402
from asset_worker.adapters.musicgen import musicgen_tokens  # noqa: E402
from asset_worker.adapters.voice import script_chunks  # noqa: E402
from asset_worker.context import JobContext  # noqa: E402
from asset_worker.download import _superseded_weights  # noqa: E402
from asset_worker.errors import Cancelled, WorkerError  # noqa: E402
from asset_worker.server import ModelManager  # noqa: E402

CATALOG = json.loads((ROOT / "src-tauri/catalog/models.json").read_text(encoding="utf-8"))["models"]
MODELS = {model["id"]: model for model in CATALOG}


def test_every_catalog_entry_routes_to_an_adapter():
    assert len(CATALOG) == len(MODELS)
    for model in CATALOG:
        adapter = create_adapter(model, {}, False)
        assert adapter.kind == model["kind"]
        assert model["defaults"]["tier"] in {tier["id"] for tier in model["tiers"]}
        if "tts" in adapter.tasks:
            assert adapter.options["speakers"] and adapter.options["languages"]
        if model["adapter"] in ("sd15", "sdxl"):
            assert adapter.options["variant"] == "fp16"
            assert "unet/*.fp16.safetensors" in model["sources"][0]["allow"]


@pytest.fixture()
def ctx(monkeypatch):
    monkeypatch.setattr(protocol, "event", Mock())
    return JobContext("test", threading.Event())


def test_script_chunks_limit_even_without_spaces():
    assert script_chunks("Hello world. How are you?\nGood!") == ["Hello world.", "How are you?", "Good!"]
    script = "j" * 401
    chunks = script_chunks(script)
    assert "".join(chunks) == script
    assert max(map(len, chunks)) <= 180


def test_kokoro_maps_voice_and_renders_all_sentences(ctx):
    adapter = create_adapter(MODELS["kokoro-82m"], {}, False)
    adapter.pipe = Mock()
    adapter.pipe.create.return_value = (np.ones(24000), 24000)
    req = {"prompt": "One. Two!", "voice": {"language": "en-gb", "speaker": "Emma", "speed": 1.4}}
    state = adapter.prepare_prompt(req, ctx)
    out, rate = adapter.render_audio(req, 1, ctx, state)
    assert rate == 24000 and out.shape == (50400,)
    adapter.pipe.create.assert_called_with("Two!", voice="bf_emma", speed=1.4, lang="en-gb")
    assert adapter.pipe.create.call_count == 2
    ctx.cancel.set()
    with pytest.raises(Cancelled):
        adapter.render_audio(req, 1, ctx, state)


@pytest.mark.parametrize("voice", [{"speaker": "x"}, {"speed": 2.5}, {"language": "de"}])
def test_kokoro_rejects_unsupported_options(ctx, voice):
    adapter = create_adapter(MODELS["kokoro-82m"], {}, False)
    with pytest.raises(WorkerError, match="speed|voice"):
        adapter.prepare_prompt({"voice": voice, "prompt": "Test."}, ctx)


def test_vits_rate_and_seed(ctx, monkeypatch):
    fake = SimpleNamespace(inference_mode=nullcontext, manual_seed=Mock())
    monkeypatch.setitem(sys.modules, "torch", fake)
    adapter = create_adapter(MODELS["mms-tts-fra"], {}, False)
    adapter.pipe = Mock()
    adapter.pipe.config.sampling_rate = 16000
    wave = adapter.pipe.return_value.waveform = [Mock()]
    wave[0].detach.return_value.float.return_value.cpu.return_value.numpy.return_value = np.ones(8000)

    class Tokens(dict):
        input_ids = np.ones((1, 4))

    adapter.tokenizer = Mock()
    adapter.tokenizer.return_value.to.return_value = Tokens(input_ids=Tokens.input_ids)
    req = {"prompt": "Bonjour.", "voice": {"speed": 0.85}}
    out, rate = adapter.render_audio(req, 123, ctx, adapter.prepare_prompt(req, ctx))
    assert adapter.pipe.speaking_rate == 0.85
    assert rate == 16000 and out.shape == (8000,)
    fake.manual_seed.assert_called_once_with(123)


@pytest.mark.parametrize("model", ["stable-audio-open", "audioldm2", "audioldm2-large", "audioldm-m", "audioldm2-music"])
def test_sound_pipeline_uses_native_duration_and_preserves_channels(ctx, model, monkeypatch):
    from asset_worker.adapters import sound

    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(inference_mode=nullcontext))
    monkeypatch.setattr(sound, "cpu_generator", lambda seed: seed)
    spec = MODELS[model]
    adapter = create_adapter(spec, {}, False)
    c, r = spec["audio"]["channels"], spec["audio"]["sampleRate"]
    adapter.pipe = Mock(return_value=SimpleNamespace(audios=[np.ones((c, 2 * r))]))
    req = dict(prompt="Wind", task=spec["tasks"][0], steps=37, guidance=4.5,
               negativePrompt="buzz", audioSeconds=1.25, music={"bpm": 80})
    out, rate = adapter.render_audio(req, 7, ctx, {})
    assert rate == r and out.shape == (c, round(1.25 * r))
    kw = adapter.pipe.call_args.kwargs
    assert kw["generator"] == 7 and kw["num_inference_steps"] == 37 and kw["guidance_scale"] == 4.5
    assert kw["negative_prompt"] == "buzz" and ("80" in kw["prompt"]) == (req["task"] == "t2m")
    assert kw["audio_end_in_s" if model == "stable-audio-open" else "audio_length_in_s"] == 1.25
    ctx.cancel.set()
    with pytest.raises(Cancelled):
        kw["callback"](1, 1, {})


def test_turbo_keeps_zero_guidance_and_uses_user_seed(ctx, monkeypatch):
    from asset_worker.adapters import stable_diffusion

    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(inference_mode=nullcontext))
    monkeypatch.setattr(stable_diffusion, "cpu_generator", lambda seed: seed)
    adapter = create_adapter(MODELS["sdxl-turbo"], {}, False)
    adapter.pipe = Mock(return_value=SimpleNamespace(images=["result"]))
    req = dict(prompt="Test", width=512, height=512, steps=1, guidance=0)
    assert adapter.render_image(req, [], 7, ctx, {}) == "result"
    assert adapter.pipe.call_args.kwargs["guidance_scale"] == 0
    assert adapter.pipe.call_args.kwargs["generator"] == 7


def test_musicgen_token_delay_and_limit():
    assert musicgen_tokens(30, 50, 4, 1) == musicgen_tokens(30, 50, 8, 2) == 1503
    assert musicgen_tokens(1.01, 50, 4, 1) == 54
    with pytest.raises(WorkerError):
        musicgen_tokens(31, 50, 4, 1)


def test_large_gpu_honors_small_profile_and_reloads(monkeypatch):
    cuda = Mock()
    cuda.is_available.return_value = True
    cuda.get_device_properties.return_value.total_memory = 80 * 1024**3
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=cuda))
    memory.enforce_budget(8)
    cuda.set_per_process_memory_fraction.assert_called_once_with(pytest.approx(7.55 / 80), 0)
    small = ModelManager._key(MODELS["sdxl-base"], {"level": "resident", "budgetGb": 8})
    large = ModelManager._key(MODELS["sdxl-base"], {"level": "resident", "budgetGb": 24})
    assert small != large


def test_snapshot_follows_revision_index_for_duplicate_shard_layouts():
    root = "transformer/"
    stem = "diffusion_pytorch_model"
    single = stem + ".safetensors"
    indexed = {f"{stem}-{i:05}-of-00004.safetensors" for i in range(1, 5)}
    obsolete = {f"{stem}-{i:05}-of-00008.safetensors" for i in range(1, 9)}
    names = {root + f for f in indexed | obsolete | {single, single + ".index.json", "config.json"}}
    read = Mock(return_value={"weight_map": dict(enumerate(indexed))})
    skip = _superseded_weights(names, read)
    read.assert_called_once_with(root + single + ".index.json")
    assert skip == {root + f for f in obsolete | {single}}
    # An ordinary single-layout model needs no extra metadata request.
    assert not _superseded_weights(names - skip, read)
    assert read.call_count == 1
    with pytest.raises(ValueError):
        _superseded_weights(names - {root + sorted(indexed)[0]}, read)
