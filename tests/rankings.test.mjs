// Node 22.18+ or 24+    node --test tests/rankings.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import catalog from "../src-tauri/catalog/models.json" with { type: "json" };
import { categories, modelCategory, modelLanguages, modelStrengths, rankModels } from "../src/lib/rankings.ts";

// Match the view returned by the native catalog, without installing any weights.
const models = catalog.models.map((m) => ({
  ...m,
  downloadGb: m.sources.reduce((sum, source) => sum + source.sizeGb, 0),
}));

test("all catalog entries appear once, in their own medium, without altering catalog order", () => {
  const original = structuredClone(models);
  const ranked = rankModels(models);
  assert.deepEqual(models, original);
  assert.equal(ranked.length, models.length);
  assert.equal(new Set(ranked.map((e) => e.model.id)).size, models.length);
  assert.deepEqual(new Set(ranked.map((e) => e.category)), new Set(["image", "video", "music", "sfx", "voice"]));
  for (const { model, category, strengths } of ranked) {
    const expected =
      model.kind !== "audio" ? model.kind : model.tasks.includes("tts") ? "voice" : model.tasks.includes("sfx") ? "sfx" : "music";
    assert.equal(category, expected, model.name);
    assert.equal(strengths.length, new Set(strengths).size, model.name);
    assert.ok(strengths.length > 0, model.name);
  }
  assert.deepEqual(rankModels([]), []);
});

const metrics = {
  capability: (e) => -e.strengths.length,
  memory: (e) => +e.model.components.reduce((sum, c) => sum + c.gb, 0).toFixed(3),
  speed: (e) => e.model.defaults.steps,
  download: (e) => +e.model.downloadGb.toFixed(3),
  output: (e) => -(e.model.audio?.sampleRate ?? Math.max(...e.model.tiers.map((t) => t.pixels))),
};

for (const [by, metric] of Object.entries(metrics)) {
  test(`${by} sort direction and independent rankings across all five media`, () => {
    const ranked = rankModels(models, by);
    for (const category of categories) {
      const group = ranked.filter((e) => e.category === category);
      assert.ok(group.length > 1, category);
      assert.equal(group[0].rank, 1, category);
      for (const [index, current] of group.entries()) {
        assert.ok(Number.isFinite(metric(current)), current.model.name);
        if (!index) continue;
        const prev = group[index - 1];
        assert.ok(metric(prev) <= metric(current), current.model.name);
        if (metric(prev) !== metric(current)) assert.equal(current.rank, index + 1);
        else if (by !== "capability") assert.equal(current.rank, prev.rank);
      }
    }
  });
}

test("capability ties prefer references then resolution, with true ties sharing rank", () => {
  const base = models.find((m) => m.tasks.includes("edit"));
  const variant = (name, refs, pixels) => ({
    ...base,
    id: name,
    name,
    features: { ...base.features, maxRefImages: refs },
    tiers: [{ id: "custom", pixels, label: String(pixels) }],
  });
  const rows = rankModels([variant("B", 2, 1024), variant("C", 5, 256), variant("A", 2, 1024), variant("D", 2, 512)]);
  assert.deepEqual(
    rows.map((e) => [e.model.id, e.rank]),
    [
      ["C", 1],
      ["A", 2],
      ["B", 2],
      ["D", 4],
    ],
  );
});

test("memory counts all components and ignores floating-point noise in equivalent totals", () => {
  const base = models[0];
  const row = (id, sizes) => ({ ...base, id, name: id, components: sizes.map((gb) => ({ gb })) });
  const ranked = rankModels([row("A", [0.1, 0.2]), row("B", [Math.fround(0.3)]), row("C", [0.5])], "memory");
  assert.deepEqual(
    ranked.map((e) => [e.weightsGb, e.rank]),
    [
      [0.3, 1],
      [0.3, 1],
      [0.5, 3],
    ],
  );
});

test("voice and sound searches include readable locales, speaker names and task synonyms", () => {
  const voice = models.find((m) => modelCategory(m) === "voice");
  const override = { ...voice, options: { languages: ["es", "Custom locale"], speakers: ["Test One", "Test Two"] } };
  assert.deepEqual(modelLanguages(override), ["Spanish", "Custom locale"]);
  assert.ok(modelStrengths(override).includes("2 voices"));
  const [entry] = rankModels([override]);
  for (const word of ["spanish", "custom locale", "test two", "text to speech"]) {
    assert.ok(entry.searchText.includes(word), word);
  }
  assert.ok(
    rankModels(models)
      .filter((e) => e.category === "sfx")
      .every((e) => e.searchText.includes("sound effects")),
  );
});
