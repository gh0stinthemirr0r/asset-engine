import type { ModelView } from "./types";
import { category as modelCategory, choices, labels, type Channel } from "./studio.ts";

export const categories = ["image", "video", "music", "sfx", "voice"] as const;
export type ModelCategory = Channel;
export type RankBy = "capability" | "memory" | "speed" | "download" | "output";

export { modelCategory, labels as categoryLabels };

const taskLabels: Record<string, string> = {
  t2i: "Text to image",
  edit: "Image editing",
  t2v: "Text to video",
  i2v: "Image animation",
  t2m: "Text to music",
  cover: "Covers",
  repaint: "Section repaint",
  tts: "Text to speech",
  sfx: "Text to sound",
};

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
export function modelLanguages(model: ModelView): string[] {
  return choices(model, "languages").map((code) => {
    try {
      return languageNames.of(code) ?? code;
    } catch {
      return code;
    } // An override can already contain a human-readable name.
  });
}

/** Each entry is a task or feature the catalog explicitly advertises. */
export function modelStrengths(model: ModelView): string[] {
  const f = model.features;
  const strengths = model.tasks.map((task) => taskLabels[task] ?? task);
  const languages = modelLanguages(model);
  const voices = choices(model, "speakers");
  if (f.maxRefImages > 1) strengths.push(`Up to ${f.maxRefImages} references`);
  if (f.audio) strengths.push("Synced audio");
  if (model.audio?.channels === 2) strengths.push("Stereo");
  if (model.video?.chainable) strengths.push("Clip extension");
  if (f.lyrics) strengths.push("Lyrics");
  if (f.nativeMusicControls) strengths.push("Tempo, key & meter");
  if (languages.length) strengths.push(languages.length > 1 ? `${languages.length} locales` : languages[0]);
  if (voices.length > 1) strengths.push(`${voices.length} voices`);
  if (f.negativePrompt) strengths.push("Negative prompt");
  if (f.guidance2) strengths.push("Dual guidance");
  if (f.shift) strengths.push("Flow shift");
  if (f.cfgInterval) strengths.push("Guidance window");
  if (f.seed) strengths.push("Seed control");
  return [...new Set(strengths)];
}

export interface RankedModel {
  model: ModelView;
  category: ModelCategory;
  rank: number;
  strengths: string[];
  weightsGb: number;
  steps: number;
  outputLabel: string;
  searchText: string;
}

function describe(model: ModelView): RankedModel {
  const category = modelCategory(model);
  const strengths = modelStrengths(model);
  const best = model.tiers.reduce((a, b) => (b.pixels > a.pixels ? b : a), model.tiers[0]);
  const outputLabel = model.audio ? `${model.audio.sampleRate / 1000} kHz` : (best?.label ?? "—");
  const searchText = [
    model.name,
    model.id,
    model.family,
    model.vendor,
    model.summary,
    category,
    labels[category],
    category === "sfx" ? "sound effects" : "",
    model.license.name,
    model.adapter,
    model.tier,
    outputLabel,
    ...strengths,
    ...model.tasks,
    ...modelLanguages(model),
    ...choices(model, "languages"),
    ...choices(model, "speakers"),
    ...model.sources.map((s) => s.repo),
  ]
    .join(" ")
    .toLowerCase();
  return {
    model,
    category,
    strengths,
    rank: 0,
    searchText,
    outputLabel,
    steps: model.defaults.steps,
    // Count every component, even if two experts are never loaded at the same time.
    // This is a size comparison. Only the planner estimates a job's peak VRAM.
    weightsGb: Number(model.components.reduce((sum, component) => sum + component.gb, 0).toFixed(3)),
  };
}

/** Lower values sort first. Round decimal sizes to avoid f32 IPC noise breaking ties. */
function metric(entry: RankedModel, by: RankBy) {
  const { model, strengths, weightsGb, steps } = entry;
  switch (by) {
    case "capability":
      return -strengths.length;
    case "memory":
      return weightsGb;
    case "speed":
      return steps;
    case "download":
      return Number(model.downloadGb.toFixed(3));
    case "output":
      return -(model.audio?.sampleRate ?? Math.max(0, ...model.tiers.map((t) => t.pixels)));
  }
}

function compare(a: RankedModel, b: RankedModel, by: RankBy) {
  const delta = metric(a, by) - metric(b, by);
  if (by !== "capability" || delta) return delta;
  return b.model.features.maxRefImages - a.model.features.maxRefImages || metric(a, "output") - metric(b, "output");
}

/** Rank independently per medium. Filter after ranking so a search never changes a model's position. */
export function rankModels(models: ModelView[], by: RankBy = "capability"): RankedModel[] {
  const entries = models.map(describe);
  return categories.flatMap((category) => {
    const sorted = entries
      .filter((entry) => entry.category === category)
      .sort((a, b) => compare(a, b, by) || a.model.name.localeCompare(b.model.name, "en", { numeric: true }));
    sorted.forEach((entry, index) => {
      const prev = sorted[index - 1];
      entry.rank = prev && !compare(prev, entry, by) ? prev.rank : index + 1;
    });
    return sorted;
  });
}
