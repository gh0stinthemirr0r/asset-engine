// Song-building helpers for Advanced music: SIGNATURE's scaffolding
// (Structure / Style / Include / Exclude / Key + Creative Studio), its
// structure randomizer and recipes, and starting templates.

import type { SongKey, SongRequest, SongStudio } from "./types";

export const TONICS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const MODES = ["major", "minor", "dorian", "mixolydian", "phrygian", "lydian"];

export const emptySong = (): SongRequest => ({
  title: "",
  structure: "",
  style: "",
  include: [],
  exclude: [],
  key: null,
  lyrics: {},
  studio: {},
  sectionPasses: true,
  genres: [],
});

/** Section colors by kind, matching the plan's `kind`. */
export const SECTION_COLORS: Record<string, string> = {
  intro: "var(--cyan)",
  outro: "var(--cyan)",
  verse: "var(--accent)",
  "pre-chorus": "var(--warn)",
  build: "var(--warn)",
  chorus: "var(--pink)",
  "post-chorus": "var(--pink)",
  hook: "var(--pink)",
  drop: "var(--pink)",
  bridge: "var(--ok)",
  breakdown: "var(--ok)",
  interlude: "var(--fg-3)",
  solo: "var(--fg-3)",
  section: "var(--fg-3)",
};

// ── Creative Studio (SIGNATURE) ─────────────────────────────────────────

type Opt = { value: string; label: string };
const o = (value: string, label: string): Opt => ({ value, label });

export const STUDIO_OPTIONS = {
  chords: [o("triads", "Triads"), o("sevenths", "7ths"), o("ninths", "9ths"), o("evolving", "Evolving")],
  melodyDensity: [o("spacious", "Spacious"), o("balanced", "Balanced"), o("fast", "Fast")],
  melodyContour: [o("motif", "Motif"), o("rising", "Rising"), o("falling", "Falling"), o("arch", "Arch")],
  bass: [o("sustained", "Sustained"), o("pulsed", "Pulsed"), o("syncopated", "Syncopated"), o("meter-group", "Meter groups"), o("808", "808")],
  bassRegister: [o("low", "Low"), o("normal", "Normal"), o("high", "High")],
  drums: [o("four-on-the-floor", "Four on the floor"), o("broken-beat", "Broken beat"), o("half-time", "Half-time"), o("meter-group", "Meter groups")],
  fills: [o("none", "None"), o("subtle", "Subtle"), o("busy", "Busy")],
  synth: [o("warm", "Warm"), o("bright", "Bright"), o("soft", "Soft"), o("varied", "Varied")],
  effects: [o("dry", "Dry"), o("stereo-echo", "Stereo echo"), o("saturation", "Saturation"), o("lo-fi", "Lo-fi")],
} as const;

export const PROGRESSIONS = ["I V vi IV", "vi IV I V", "i VI III VII", "i iv v i", "ii V I vi", "I IV vi V", "i VII VI VII", "I vi IV V", "IV V iii vi"];

/** SIGNATURE's explicit starting recipes. They set only the Studio and keep
 *  the structure, roster, key and lyrics. */
export const RECIPES: Record<string, SongStudio> = {
  House: { progression: "i VI III VII", chords: "sevenths", melodyDensity: "balanced", melodyContour: "motif", bass: "pulsed", bassRegister: "normal", drums: "four-on-the-floor", fills: "subtle", synth: "warm", effects: "stereo-echo", effectAmount: 0.4 },
  Ambient: { progression: "I IV vi V", chords: "ninths", melodyDensity: "spacious", melodyContour: "arch", bass: "sustained", bassRegister: "low", drums: "half-time", fills: "none", synth: "soft", effects: "stereo-echo", effectAmount: 0.75 },
  "Broken beat": { progression: "ii V I vi", chords: "sevenths", melodyDensity: "fast", melodyContour: "motif", bass: "syncopated", bassRegister: "normal", drums: "broken-beat", fills: "busy", synth: "bright", effects: "saturation", effectAmount: 0.4 },
  "Lo-fi": { progression: "ii V I vi", chords: "sevenths", melodyDensity: "spacious", melodyContour: "falling", bass: "sustained", bassRegister: "normal", drums: "half-time", fills: "subtle", synth: "warm", effects: "lo-fi", effectAmount: 0.6 },
};

const pick = <T,>(xs: readonly T[], not?: T): T => {
  const pool = xs.length > 1 && not !== undefined ? xs.filter((x) => x !== not) : xs;
  return pool[Math.floor(Math.random() * pool.length)];
};

export const STUDIO_AREAS = {
  harmony: (s: SongStudio): SongStudio => ({ ...s, progression: pick(PROGRESSIONS, s.progression ?? undefined), chords: pick(STUDIO_OPTIONS.chords).value }),
  melody: (s: SongStudio): SongStudio => ({ ...s, melodyDensity: pick(STUDIO_OPTIONS.melodyDensity).value, melodyContour: pick(STUDIO_OPTIONS.melodyContour).value }),
  bass: (s: SongStudio): SongStudio => ({ ...s, bass: pick(STUDIO_OPTIONS.bass).value, bassRegister: pick(STUDIO_OPTIONS.bassRegister).value }),
  drums: (s: SongStudio): SongStudio => ({ ...s, drums: pick(STUDIO_OPTIONS.drums).value, fills: pick(STUDIO_OPTIONS.fills).value }),
  synth: (s: SongStudio): SongStudio => ({ ...s, synth: pick(STUDIO_OPTIONS.synth).value }),
  effects: (s: SongStudio): SongStudio => ({ ...s, effects: pick(STUDIO_OPTIONS.effects).value, effectAmount: Math.round((0.2 + Math.random() * 0.7) * 20) / 20 }),
};

export function randomizeStudio(s: SongStudio): SongStudio {
  return Object.values(STUDIO_AREAS).reduce((acc, f) => f(acc), s);
}

export function randomKey(current: SongKey | null): SongKey {
  let k: SongKey;
  do {
    k = { tonic: pick(TONICS), mode: pick(MODES.slice(0, 4)) };
  } while (current && k.tonic === current.tonic && k.mode === current.mode);
  return k;
}

// ── Templates ───────────────────────────────────────────────────────────

export interface SongTemplate {
  name: string;
  blurb: string;
  song: Partial<SongRequest>;
}

export const TEMPLATES: SongTemplate[] = [
  {
    name: "Dark electronic pop (SIGNATURE reference)",
    blurb: "Mixed meters, a tempo-shifted bridge and a recurring hook",
    song: {
      title: "Hook A",
      genres: [
        { name: "dark pop", weight: 50 },
        { name: "synth-pop", weight: 30 },
        { name: "darksynth", weight: 20 },
      ],
      structure: `[Global]
[Tempo: 112 BPM; beat=quarter]
[Tonal center: D Dorian]

[Intro — 4 bars — 7/8 grouped 2+2+3]
[Melodic synth bass and pad only]
[Introduce a bass motif that returns throughout the song]

[Verse 1 — 8 bars]
[Alternate 7/8 grouped 2+2+3 and 11/16 grouped 3+3+3+2]
[Repeat that two-bar sequence four times]
[Kick, snare, closed hats, percussion, sub-bass and arpeggiator enter]
[Keep melodic bass active beneath sustained harmony]

[Chorus 1 — 8 bars — 4/4]
[Lead synth introduces Hook A]
[Open voicings; make Hook A the foreground]

[Verse 2 — 8 bars]
[Use the same meter sequence as Verse 1]
[Develop accompaniment without replacing the bass motif]

[Chorus 2 — 8 bars — 4/4]
[Repeat Hook A; vary the percussion around it]

[Bridge — 4 bars — 5/4 grouped 3+2]
[Tempo: 96 BPM; beat=quarter]
[Lead synth rests; bass and arpeggiator move forward]

[Final Chorus — 8 bars — 4/4]
[Tempo: 112 BPM; beat=quarter]
[Preserve Hook A; develop only existing accompaniment]

[Outro — 4 bars — 7/8 grouped 2+2+3]
[Return to melodic synth bass and pad only]`,
      style: "Dark electronic pop with connected extended harmony, interlocking rhythm, an active sustained melodic bass and an immediately recognizable recurring hook",
      include: ["kick", "snare", "closed hi-hat", "percussion", "sub-bass", "melodic synth bass", "synth pad", "arpeggiator", "lead synth"],
      exclude: ["guitar", "orchestral instruments", "vocals"],
      studio: { chords: "evolving", melodyContour: "motif", bass: "meter-group", drums: "meter-group", fills: "subtle", synth: "warm" },
    },
  },
  {
    name: "Pop song",
    blurb: "Verse, pre-chorus, chorus, bridge, final chorus",
    song: {
      structure: `[Global]
[Tempo: 104 BPM; beat=quarter]
[Meter: 4/4]

[Intro — 4 bars]
[Filtered piano and soft pads]

[Verse 1 — 8 bars]
[Pre-Chorus — 4 bars]
[Rising tension, drums thin out]

[Chorus — 8 bars]
[Full band, big wide vocals]

[Verse 2 — 8 bars]
[Pre-Chorus 2 — 4 bars]
[Chorus 2 — 8 bars]

[Bridge — 8 bars]
[Half-time feel, stripped back to piano and vocal]

[Final Chorus — 8 bars]
[Key change up a step, everything in]

[Outro — 4 bars]`,
      genres: [
        { name: "pop", weight: 70 },
        { name: "dance pop", weight: 30 },
      ],
      style: "Polished modern pop, punchy drums, glossy synths and an anthemic chorus",
      include: ["piano", "synth pads", "bass guitar", "live drums"],
      studio: { progression: "I V vi IV", chords: "evolving", melodyContour: "arch", bass: "pulsed", drums: "four-on-the-floor", fills: "subtle", synth: "bright" },
    },
  },
  {
    name: "EDM build & drop",
    blurb: "Two builds into big drops, with a breakdown",
    song: {
      structure: `[Global]
[Tempo: 128 BPM; beat=quarter]
[Meter: 4/4]

[Intro — 8 bars]
[Kick and filtered chords]

[Build — 8 bars]
[Snare roll, rising white-noise sweep, filter opens]

[Drop — 16 bars]
[Full energy, supersaw lead, sidechained bass]

[Breakdown — 8 bars]
[Drums out, airy pads and plucked arpeggio]

[Build 2 — 8 bars]
[Bigger riser, pitch lift]

[Drop 2 — 16 bars]
[Variation of the drop with extra percussion]

[Outro — 8 bars]
[Strip back to kick and bass]`,
      genres: [
        { name: "progressive house", weight: 70 },
        { name: "future bass", weight: 30 },
      ],
      style: "Festival progressive house, euphoric and driving",
      include: ["kick", "clap", "supersaw lead", "sub bass", "pluck arpeggio", "pads"],
      exclude: ["vocals"],
      studio: { progression: "vi IV I V", chords: "sevenths", bass: "pulsed", bassRegister: "low", drums: "four-on-the-floor", fills: "busy", synth: "bright", effects: "stereo-echo", effectAmount: 0.4 },
    },
  },
  {
    name: "Cinematic arc",
    blurb: "From a solo theme to a full orchestral climax",
    song: {
      structure: `[Global]
[Tempo: 76 BPM; beat=quarter]
[Meter: 4/4]
[Tonal center: D minor]

[Intro — 4 bars]
[Solo piano states the theme]

[Theme — 8 bars]
[Strings join under the piano]

[Build — 8 bars]
[Taiko drums and low brass swell]

[Climax — 8 bars]
[Full orchestra and choir, triumphant]

[Resolution — 8 bars]
[Return to solo piano, fading]`,
      genres: [
        { name: "epic orchestral", weight: 60 },
        { name: "film score", weight: 40 },
      ],
      style: "Epic cinematic orchestral score, emotional and expansive",
      include: ["piano", "strings", "low brass", "taiko drums", "choir"],
      exclude: ["synths", "electronic drums"],
      studio: { chords: "evolving", melodyDensity: "spacious", melodyContour: "arch", bass: "sustained", synth: "soft" },
    },
  },
  {
    name: "Odd-meter math rock",
    blurb: "7/8 verses, a 5/4 bridge, tight interlocking guitars",
    song: {
      structure: `[Global]
[Tempo: 138 BPM; beat=quarter]
[Meter: 7/8; groups=2+2+3]

[Intro — 4 bars]
[Tapped guitar riff alone]

[Verse 1 — 8 bars]
[Bass and drums lock to the 2+2+3 grouping]

[Chorus — 8 bars — 4/4]
[Open, ringing chords; big release]

[Verse 2 — 8 bars]

[Bridge — 8 bars — 5/4 grouped 3+2]
[Polyrhythmic guitars, sparse drums]

[Final Chorus — 8 bars — 4/4]
[Outro — 4 bars]`,
      genres: [
        { name: "math rock", weight: 70 },
        { name: "progressive rock", weight: 30 },
      ],
      style: "Intricate math rock with clean tapped guitars, busy drums and melodic bass",
      include: ["clean electric guitar", "bass guitar", "live drums"],
      exclude: ["synths", "vocals"],
      studio: { melodyDensity: "fast", melodyContour: "motif", bass: "meter-group", drums: "meter-group", fills: "busy" },
    },
  },
  {
    name: "Lo-fi beat tape",
    blurb: "Dusty loop with a mellow switch-up",
    song: {
      structure: `[Global]
[Tempo: 82 BPM; beat=quarter]
[Meter: 4/4]

[Intro — 4 bars]
[Vinyl crackle and Rhodes alone]

[Verse 1 — 16 bars]
[Boom-bap drums enter]

[Hook — 8 bars]
[Add a muted trumpet melody]

[Verse 2 — 16 bars]

[Outro — 8 bars]
[Drums drop out, tape slows down]`,
      genres: [
        { name: "lo-fi hip hop", weight: 70 },
        { name: "jazz rap", weight: 30 },
      ],
      style: "Warm lo-fi hip hop, dusty and nostalgic",
      include: ["Rhodes", "upright bass", "boom-bap drums", "muted trumpet"],
      exclude: ["vocals"],
      studio: { ...RECIPES["Lo-fi"] },
    },
  },
];
