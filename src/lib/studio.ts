import type { MediaKind, ModelView, Task, VoiceSettings } from "./types";

export type Channel = "image" | "video" | "music" | "sfx" | "voice";
export const labels = { image: "Image", video: "Video", music: "Music", sfx: "Sound FX", voice: "Voice" };

export function channel(kind: MediaKind, task?: Task | null): Channel {
  if (kind !== "audio") return kind;
  return task === "tts" ? "voice" : task === "sfx" ? "sfx" : "music";
}
export const category = (model: ModelView) => channel(model.kind, model.tasks[0]);
export function choices(m: ModelView, field: "speakers" | "languages"): string[] {
  const values = m.options?.[field];
  return Array.isArray(values) ? values.filter((v) => typeof v === "string") : [];
}
export function voiceDefaults(model: ModelView): VoiceSettings {
  return { speaker: choices(model, "speakers")[0] ?? "", speed: 1, language: choices(model, "languages")[0] ?? "" };
}
export const examples = [
  [
    "city",
    "A futuristic rider overlooking a neon city at sunset, a glowing pink sun behind distant mountains. Reflections of cyan skyscrapers in a black visor, cinematic lighting, ultra-detailed sci-fi concept art.",
  ],
  [
    "portal",
    "A lone hiker facing a luminous circular portal above a forest stream, misty green mountains, atmospheric light, epic scale.",
  ],
  [
    "portrait",
    "Close portrait of a woman in futuristic armor, cyan shadows and glowing amber reflections, windswept hair, cinematic detail.",
  ],
  ["dunes", "A figure in a red cloak crosses vast sand dunes toward a brutalist monolith, amber sunset, graphic silhouettes."],
  ["peaks", "Snow-covered peaks glowing pink above a still alpine lake, violet clouds, golden hour landscape photography."],
  [
    "midnight",
    "A black supercar on rain-slick streets at midnight, vivid red tail lights and blue neon reflections, low angle street photography.",
  ],
  ["bloom", "A red torii gate framed by pale cherry blossoms, mountain in the distance, warm sunlight, tranquil spring morning."],
].map(([id, prompt], i) => ({
  id: "example-" + id,
  url: "/examples/" + id + ".webp",
  prompt,
  width: i ? 685 : 1881,
  height: i ? 378 : 836,
}));

export const prompts: Record<Channel, string[]> = {
  image: examples.map((e) => e.prompt),
  video: [
    "Slow dolly past a rain-covered window into a neon city at dusk, distant aircraft drift between towers, smooth cinematic motion.",
    "A steady aerial tracking shot along a curling turquoise wave, sea foam tumbling over black volcanic sand.",
    "Leaves rustle around a lantern in an empty forest clearing. The camera pushes slowly toward the flame.",
  ],
  music: [
    "An atmospheric synthwave track with pulsing analog bass, shimmering arpeggios and a slow build into a spacious chorus.",
    "Soft felt piano and muted strings over a distant tape hiss, sparse and warm.",
    "A propulsive breakbeat with hand percussion and bright synthesizer stabs, playful instrumental.",
  ],
  sfx: [
    "A heavy spaceship hatch sliding open, pneumatic hiss, low metallic impact and a short echo.",
    "Ocean waves rolling onto pebbles with a faint breeze, natural stereo ambience.",
    "A tiny bright notification chime with a soft glassy decay, isolated on silence.",
  ],
  voice: [
    "Welcome to Asset Engine. The studio is ready for your next idea.",
    "The last train left at midnight. By morning, the whole valley was covered in snow.",
    "When you're ready, take a deep breath and begin.",
  ],
};
