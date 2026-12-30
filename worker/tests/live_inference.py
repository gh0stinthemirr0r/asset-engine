"""Opt-in inference checks for local snapshots. See docs/RESEARCH.md."""

import json
import os
import wave
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from test_worker import WORKER_DIR, Worker, job


def checkpoint(key, model_id, required):
    if not os.getenv(key):
        pytest.skip(f"Set {key} to the local snapshot directory")
    folder = Path(os.environ[key]).resolve(strict=True)
    for name in required:
        assert (folder / name).is_file(), f"Missing {name} in {folder}"
    data = (WORKER_DIR.parent / "src-tauri/catalog/models.json").read_text(encoding="utf-8")
    spec = next(m for m in json.loads(data)["models"] if m["id"] == model_id)
    return dict(spec, paths={"base": str(folder)})


@pytest.fixture()
def live(tmp_path):
    worker = Worker(tmp_path, simulate=False)
    try:
        assert worker.ready["simulation"] is False
        yield worker
    finally:
        worker.close()


def render(worker, req):
    tag = req["jobId"]
    worker.send(tag, "generate", req)
    response = worker.wait_response(tag, timeout=600)
    assert "result" in response, response
    result = response["result"]
    print(req["model"]["id"], result["metrics"])
    output, = result["outputs"]
    assert Path(output["thumbnail"]).stat().st_size > 0
    assert output["seed"] == req["seed"]
    return output


@pytest.mark.skipif(not os.getenv("AE_KOKORO"), reason="Kokoro snapshot not selected")
def test_live_voice(live, tmp_path):
    model = checkpoint("AE_KOKORO", "kokoro-82m", ["model.onnx", "voices.bin"])
    script = "Welcome to Asset Engine. This is a test of the studio voice controls."
    durations = []
    for speed in (1.0, 1.4):
        request = job(tmp_path, kind="audio", model=model, task="tts", prompt=script, metadata={},
                      plan={"level": "resident"}, voice={"speaker": "Heart", "speed": speed}, steps=1)
        request["output"]["stem"] = f"speech-{speed}"
        output = render(live, request)
        assert output["sampleRate"] == 24000 and output["channels"] == 1
        with wave.open(output["path"], "rb") as wav:
            assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (24000, 1, 2)
            audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
            assert audio.std() > 10
            durations.append(len(audio) / 24000)
    assert 1 < durations[1] < durations[0] < 12


@pytest.mark.skipif(not os.getenv("AE_KLEIN"), reason="FLUX.2 klein 4B snapshot not selected")
def test_live_image(live, tmp_path):
    model = checkpoint("AE_KLEIN", "flux2-klein-4b", ["model_index.json"])
    assert live.ready.get("vramTotalGb", 0) >= 12, "This smoke test requires a 12 GiB or larger CUDA device"
    request = job(tmp_path, model=model, width=256, height=256, steps=4)
    request["plan"]["budgetGb"] = 12
    output = render(live, request)
    with Image.open(output["path"]) as image:
        assert (image.format, image.size, image.mode) == ("PNG", (256, 256), "RGB")
        assert json.loads(image.text["parameters"])["seed"] == request["seed"]
        assert np.asarray(image).std() > 1
