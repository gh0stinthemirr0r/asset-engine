import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { axes, suggested, variations } from "../src/lib/variations.ts";
import { category, channel, voiceDefaults } from "../src/lib/studio.ts";
const { models } = JSON.parse(readFileSync(new URL("../src-tauri/catalog/models.json", import.meta.url), "utf8"));

test("each catalog entry exposes at least one valid variation, respecting constraints", () => {
  for (const model of models) {
    const req = {
      modelId: model.id,
      task: model.tasks[0],
      prompt: "Trial",
      count: 3,
      seed: 1234,
      seconds: model.audio?.defaultSeconds,
      voice: model.tasks.includes("tts") ? voiceDefaults(model) : null,
    };
    const options = axes(model, req);
    assert.ok(options.length, model.id);
    for (const opt of options) {
      const trials = variations(req, opt, suggested(opt));
      assert.ok(trials.length >= 2 && trials.length <= 4);
      for (const t of trials) {
        assert.equal(t.request.count, 1);
        assert.equal(t.request.prompt, req.prompt);
        if (opt.id !== "seed") assert.equal(t.request.seed, req.seed);
      }
      assert.equal(req.count, 3);
    }
  }
});

test("sweeps reject empty, duplicate, excessive, invalid and fractional step counts", () => {
  const axis = { id: "steps", min: 1, max: 8, step: 1 };
  for (const input of ["", "4", "1,", "1,1.0", "1,2,3,4,5", "2,x", "0,2", "2,9", "1,2.3"]) {
    assert.throws(() => variations({}, axis, input));
  }
});

test("pace and flow variations update nested parameters without mutating the draft", () => {
  const req = { voice: { speaker: "Bella", speed: 1 }, music: { shift: 1, lyrics: "test" } };
  const speeds = variations(req, { id: "speed", min: 0.5, max: 2, step: 0.05 }, "0.8,1.2");
  assert.deepEqual(
    speeds.map((t) => t.request.voice),
    [
      { speaker: "Bella", speed: 0.8 },
      { speaker: "Bella", speed: 1.2 },
    ],
  );
  const shifts = variations(req, { id: "shift", min: 1, max: 6, step: 0.1 }, "2,3");
  assert.equal(shifts[0].request.music.lyrics, "test");
  assert.equal(shifts[1].request.music.shift, 3);
  assert.equal(req.voice.speed, 1);
  assert.equal(req.music.shift, 1);
});

test("all tasks for a model route to a consistent studio and library channel", () => {
  const kinds = new Set();
  for (const model of models) {
    const kind = category(model);
    kinds.add(kind);
    for (const task of model.tasks) assert.equal(channel(model.kind, task), kind);
    if (kind === "voice") {
      const v = voiceDefaults(model);
      assert.ok(v.speaker && v.language && v.speed === 1);
    }
  }
  assert.equal(kinds.size, 5);
});
