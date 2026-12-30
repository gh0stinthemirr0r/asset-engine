// Regenerate with Node 24 from any working directory.
import { writeFile } from "node:fs/promises";
import catalog from "../src-tauri/catalog/models.json" with { type: "json" };
import { categories, categoryLabels, rankModels } from "../src/lib/rankings.ts";

const entries = rankModels(
  catalog.models.map((m) => ({
    ...m,
    downloadGb: m.sources.reduce((sum, source) => sum + source.sizeGb, 0),
  })),
);
const lines = [
  "# Model rankings by medium",
  "",
  `The studio ranks ${entries.length} configurations by the number of distinct tasks and controls each exposes. Ties favor more reference images, then a larger output preset or higher sample rate. Remaining ties share a rank. Each model name links to its publisher or repository.`,
  "",
  "A specialized model can be a better fit than the highest-ranked entry. Use the [model guide](MODELS.md) to match a project to a checkpoint. Rank does not measure perceptual quality, speed or license suitability. Check the publisher’s current usage conditions.",
  "",
  "Weights total the estimated sizes of the components. The planner estimates peak memory separately for each job. Download estimates assume an empty cache. Default steps have different costs across architectures. Output shows the largest preset or audio sample rate.",
  "",
];
const escape = (value) => String(value).replace(/[|[\]]/g, (c) => "\\" + c);
for (const category of categories) {
  const group = entries.filter((row) => row.category === category);
  const title = category === "sfx" ? "Sound effects" : categoryLabels[category];
  lines.push(
    "## " + title,
    "",
    "| Rank | Model | Strengths | Output | Weights (GB) | Download (GB) | Steps |",
    "| ---: | --- | --- | --- | ---: | ---: | ---: |",
  );
  for (const { model, rank, strengths, outputLabel, weightsGb, steps } of group) {
    const name = `[${escape(model.name)}](${model.homepage})`;
    const row = [
      rank,
      name,
      escape(strengths.join(" · ")),
      escape(outputLabel),
      weightsGb,
      +model.downloadGb.toFixed(3),
      steps,
    ];
    lines.push("| " + row.join(" | ") + " |");
  }
  lines.push("");
}
lines.push(
  "Generated from the [catalog](../src-tauri/catalog/models.json) using the [same ranking logic as Studio](../src/lib/rankings.ts). Run `node docs/rankings.mjs` after editing the catalog.",
  "",
);
await writeFile(new URL("./RANKINGS.md", import.meta.url), lines.join("\n"));
