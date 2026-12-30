// Rich song randomizer for Advanced music. Every roll produces a complete
// SIGNATURE scaffolding at the richness of its reference song: a genre blend,
// a coherent instrument roster, a tonal center, sections with bars, meters
// (alternations, contrasting bridges, meter sequences) and tempo changes, and
// per-section arrangement directions that name the roster's instruments.

import { PROGRESSIONS } from "./songs";
import type { SongKey, SongRequest, SongStudio } from "./types";

export type Complexity = "straight" | "rich" | "wild";

interface Roles {
  drums: string[];
  bass: string[];
  harmony: string[];
  lead: string[];
  texture: string[];
  /** Signature colors, lent to fusions. */
  color: string[];
}

export interface Archetype {
  id: string;
  label: string;
  genres: string[];
  bpm: [number, number];
  /** Global meters, weighted by repetition. "7/8:2+2+3" carries a grouping. */
  meters: string[];
  /** Contrasting and alternating meters this style tolerates. */
  odd: string[];
  roles: Roles;
  forms: string[][];
  moods: string[];
  production: string[];
  traits: string[];
  modes: string[];
  exclude: string[];
  studio: SongStudio[];
  /** Usually sung? Instrumental styles exclude vocals. */
  vocal: boolean;
  /** Electronic forms use build/drop language. */
  electronic?: boolean;
}

const POP_FORMS = [
  ["Intro", "Verse 1", "Pre-Chorus", "Chorus 1", "Verse 2", "Pre-Chorus 2", "Chorus 2", "Bridge", "Final Chorus", "Outro"],
  ["Intro", "Verse 1", "Chorus 1", "Verse 2", "Chorus 2", "Bridge", "Final Chorus", "Outro"],
  ["Intro", "Verse 1", "Chorus 1", "Post-Chorus", "Verse 2", "Chorus 2", "Bridge", "Final Chorus", "Outro"],
];
const EDM_FORMS = [
  ["Intro", "Build", "Drop", "Breakdown", "Build 2", "Drop 2", "Outro"],
  ["Intro", "Verse 1", "Build", "Drop", "Breakdown", "Verse 2", "Build 2", "Drop 2", "Outro"],
];
const JAM_FORMS = [
  ["Intro", "Verse 1", "Chorus 1", "Verse 2", "Chorus 2", "Solo", "Bridge", "Final Chorus", "Outro"],
  ["Intro", "Theme", "Verse 1", "Interlude", "Verse 2", "Solo", "Theme 2", "Outro"],
];
const ARC_FORMS = [
  ["Intro", "Theme", "Build", "Climax", "Interlude", "Climax 2", "Resolution"],
  ["Intro", "Verse 1", "Build", "Chorus 1", "Interlude", "Build 2", "Final Chorus", "Outro"],
];
const HIPHOP_FORMS = [
  ["Intro", "Verse 1", "Hook", "Verse 2", "Hook 2", "Bridge", "Verse 3", "Hook 3", "Outro"],
  ["Intro", "Hook", "Verse 1", "Hook 2", "Verse 2", "Breakdown", "Hook 3", "Outro"],
];

export const ARCHETYPES: Archetype[] = [
  {
    id: "synth-pop",
    label: "Electronic pop",
    genres: ["synth-pop", "darksynth", "electropop", "dark pop", "synthwave", "dream pop", "new wave"],
    bpm: [96, 124],
    meters: ["4/4", "4/4", "4/4", "7/8:2+2+3"],
    odd: ["7/8:2+2+3", "11/16:3+3+3+2", "5/4:3+2", "3/4"],
    roles: {
      drums: ["kick", "snare", "closed hi-hats", "claps", "electronic percussion"],
      bass: ["melodic synth bass", "sub-bass", "analog bass"],
      harmony: ["synth pad", "glassy keys", "string synth"],
      lead: ["lead synth", "supersaw lead", "vocal chop"],
      texture: ["arpeggiator", "granular texture", "plucked synth"],
      color: ["arpeggiator", "vocoder", "gated synth stabs"],
    },
    forms: POP_FORMS,
    moods: ["nocturnal", "yearning", "euphoric", "brooding", "cinematic", "bittersweet"],
    production: ["glossy production", "gated reverb drums", "sidechained pads", "wide stereo synths", "analog warmth"],
    traits: ["an immediately recognizable recurring hook", "an active sustained melodic bass", "interlocking rhythm", "connected extended harmony"],
    modes: ["dorian", "minor", "minor", "mixolydian"],
    exclude: ["acoustic guitar", "orchestral instruments", "brass"],
    studio: [
      { chords: "evolving", melodyContour: "motif", bass: "pulsed", drums: "four-on-the-floor", fills: "subtle", synth: "warm", effects: "stereo-echo", effectAmount: 0.4 },
      { chords: "sevenths", melodyContour: "arch", bass: "syncopated", drums: "broken-beat", fills: "subtle", synth: "bright" },
    ],
    vocal: true,
    electronic: true,
  },
  {
    id: "house",
    label: "House & techno",
    genres: ["deep house", "tech house", "melodic techno", "progressive house", "afro house", "acid house", "minimal techno"],
    bpm: [120, 132],
    meters: ["4/4"],
    odd: ["7/8:2+2+3", "3/4"],
    roles: {
      drums: ["four-on-the-floor kick", "open hats", "shaker", "rimshot", "claps"],
      bass: ["rolling bassline", "acid 303 bass", "sub-bass"],
      harmony: ["warm chord stabs", "deep pads", "organ chords"],
      lead: ["hypnotic synth lead", "vocal hook", "plucked lead"],
      texture: ["filtered noise sweeps", "atmospheric pads", "tape delay throws"],
      color: ["acid 303 line", "chord stabs", "shaker groove"],
    },
    forms: EDM_FORMS,
    moods: ["hypnotic", "driving", "late-night", "euphoric", "deep"],
    production: ["sidechain pumping", "warm analog compression", "long filter sweeps", "dub delays"],
    traits: ["a hypnotic groove", "a slow-building arrangement", "a big emotional breakdown"],
    modes: ["minor", "dorian", "phrygian"],
    exclude: ["guitar", "orchestral instruments"],
    studio: [{ chords: "sevenths", melodyDensity: "balanced", melodyContour: "motif", bass: "pulsed", drums: "four-on-the-floor", fills: "subtle", synth: "warm", effects: "stereo-echo", effectAmount: 0.45 }],
    vocal: false,
    electronic: true,
  },
  {
    id: "bass",
    label: "Bass music",
    genres: ["drum and bass", "liquid drum and bass", "neurofunk", "dubstep", "future bass", "UK garage", "jungle", "breakbeat"],
    bpm: [140, 176],
    meters: ["4/4", "4/4", "4/4"],
    odd: ["7/8:2+2+3", "3/4", "5/4:3+2"],
    roles: {
      drums: ["chopped amen breaks", "punchy snare", "shuffled hats", "half-time drums"],
      bass: ["reese bass", "wobble bass", "sub-bass"],
      harmony: ["lush pads", "Rhodes chords", "string pads"],
      lead: ["vocal chops", "detuned lead", "atmospheric lead"],
      texture: ["risers", "vinyl crackle", "granular atmospheres"],
      color: ["amen breaks", "reese bass", "vocal chops"],
    },
    forms: EDM_FORMS,
    moods: ["restless", "dark", "euphoric", "urgent", "weightless"],
    production: ["heavy sub pressure", "crisp transient drums", "wide stereo atmospheres", "aggressive bass design"],
    traits: ["rolling momentum", "a huge drop", "syncopated breakbeats"],
    modes: ["minor", "phrygian", "dorian"],
    exclude: ["acoustic guitar", "orchestral instruments"],
    studio: [{ chords: "ninths", melodyDensity: "fast", bass: "syncopated", bassRegister: "low", drums: "broken-beat", fills: "busy", synth: "bright", effects: "saturation", effectAmount: 0.35 }],
    vocal: false,
    electronic: true,
  },
  {
    id: "hiphop",
    label: "Hip-hop & trap",
    genres: ["boom bap", "trap", "drill", "phonk", "cloud rap", "lo-fi hip hop", "jazz rap", "G-funk"],
    bpm: [70, 98],
    meters: ["4/4"],
    odd: ["3/4", "6/8"],
    roles: {
      drums: ["808s", "crisp trap hats", "boom-bap drums", "rimshots"],
      bass: ["808 bass", "sliding 808", "upright bass"],
      harmony: ["dusty piano chords", "soul sample", "Rhodes"],
      lead: ["flute melody", "bell lead", "chopped vocal sample"],
      texture: ["vinyl crackle", "tape hiss", "ambient pads"],
      color: ["sliding 808", "dusty soul sample", "cowbell"],
    },
    forms: HIPHOP_FORMS,
    moods: ["gritty", "hazy", "menacing", "nostalgic", "confident"],
    production: ["punchy low end", "sidechained 808s", "lo-fi tape saturation", "sparse arrangement"],
    traits: ["a head-nodding pocket", "a hard-hitting hook", "sliding 808 lines"],
    modes: ["minor", "phrygian", "dorian"],
    exclude: ["orchestral instruments", "electric guitar"],
    studio: [{ chords: "sevenths", melodyDensity: "spacious", bass: "808", bassRegister: "low", drums: "half-time", fills: "subtle", synth: "warm", effects: "lo-fi", effectAmount: 0.4 }],
    vocal: true,
  },
  {
    id: "soul",
    label: "R&B, soul & funk",
    genres: ["neo-soul", "funk", "contemporary R&B", "P-funk", "psychedelic soul", "new jack swing"],
    bpm: [78, 112],
    meters: ["4/4", "4/4", "6/8"],
    odd: ["6/8", "3/4", "5/4:3+2"],
    roles: {
      drums: ["live drums", "ghost-note snare", "tambourine", "congas"],
      bass: ["slap bass", "fingerstyle bass", "synth bass"],
      harmony: ["Rhodes", "Hammond organ", "clean electric guitar"],
      lead: ["horn section", "falsetto vocal", "wah guitar"],
      texture: ["string pads", "backing vocal harmonies"],
      color: ["horn stabs", "wah guitar", "Hammond organ"],
    },
    forms: JAM_FORMS,
    moods: ["sultry", "warm", "joyful", "intimate", "groovy"],
    production: ["warm analog console sound", "live room ambience", "tight pocket", "lush harmonies"],
    traits: ["a deep pocket groove", "extended jazz chords", "call-and-response hooks"],
    modes: ["dorian", "mixolydian", "minor"],
    exclude: ["distorted guitar", "EDM drops"],
    studio: [{ chords: "ninths", melodyDensity: "balanced", melodyContour: "arch", bass: "syncopated", drums: "broken-beat", fills: "subtle", synth: "warm", effects: "dry" }],
    vocal: true,
  },
  {
    id: "rock",
    label: "Rock & indie",
    genres: ["indie rock", "alternative rock", "shoegaze", "post-rock", "garage rock", "psychedelic rock", "Britpop"],
    bpm: [92, 150],
    meters: ["4/4", "4/4", "4/4", "6/8", "3/4"],
    odd: ["7/8:2+2+3", "5/4:3+2", "6/8", "3/4"],
    roles: {
      drums: ["live drums", "crashing cymbals", "floor toms"],
      bass: ["driving bass guitar", "fuzz bass"],
      harmony: ["jangly guitars", "wall of distorted guitars", "organ"],
      lead: ["lead guitar", "soaring vocal", "tremolo guitar"],
      texture: ["feedback swells", "reverb-drenched guitars", "e-bow drones"],
      color: ["fuzz guitar", "tremolo guitar", "live drums"],
    },
    forms: JAM_FORMS.concat(POP_FORMS.slice(0, 1)),
    moods: ["anthemic", "raw", "melancholic", "defiant", "euphoric"],
    production: ["live-room drums", "layered guitars", "tape saturation", "big dynamic swells"],
    traits: ["a soaring chorus", "a quiet-loud dynamic", "a cathartic final build"],
    modes: ["major", "minor", "mixolydian", "dorian"],
    exclude: ["synth bass", "808s", "EDM drops"],
    studio: [{ chords: "triads", melodyContour: "rising", bass: "pulsed", drums: "four-on-the-floor", fills: "busy", effects: "saturation", effectAmount: 0.5 }],
    vocal: true,
  },
  {
    id: "prog",
    label: "Prog, math & metal",
    genres: ["progressive metal", "math rock", "djent", "progressive rock", "post-metal", "metalcore"],
    bpm: [110, 168],
    meters: ["7/8:2+2+3", "4/4", "5/4:3+2", "7/4:4+3"],
    odd: ["7/8:2+2+3", "11/16:3+3+3+2", "5/4:3+2", "9/8:2+2+2+3", "13/8:3+3+3+2+2", "7/4:4+3"],
    roles: {
      drums: ["double-kick drums", "tight snare", "china cymbal", "polyrhythmic toms"],
      bass: ["growling bass guitar", "tapped bass"],
      harmony: ["8-string guitars", "clean arpeggiated guitars", "synth pads"],
      lead: ["shredding lead guitar", "soaring clean vocal", "tapped guitar riff"],
      texture: ["ambient guitar swells", "string section"],
      color: ["tapped guitar riff", "polyrhythmic toms", "palm-muted chugs"],
    },
    forms: JAM_FORMS,
    moods: ["intense", "intricate", "majestic", "aggressive", "cerebral"],
    production: ["tight modern production", "huge guitar walls", "precise grid-locked drums"],
    traits: ["odd-meter riffs", "polyrhythmic interplay", "dramatic dynamic shifts"],
    modes: ["phrygian", "minor", "lydian", "dorian"],
    exclude: ["synth pop elements", "808s"],
    studio: [{ chords: "sevenths", melodyDensity: "fast", melodyContour: "motif", bass: "meter-group", drums: "meter-group", fills: "busy", effects: "saturation", effectAmount: 0.6 }],
    vocal: false,
  },
  {
    id: "jazz",
    label: "Jazz",
    genres: ["jazz fusion", "bebop", "smooth jazz", "acid jazz", "nu jazz", "soul jazz", "Latin jazz"],
    bpm: [84, 190],
    meters: ["4/4", "4/4", "3/4", "5/4:3+2"],
    odd: ["5/4:3+2", "3/4", "7/4:4+3", "6/8"],
    roles: {
      drums: ["brushed drums", "ride cymbal", "conga"],
      bass: ["upright bass", "fretless bass"],
      harmony: ["piano comping", "Rhodes", "vibraphone"],
      lead: ["tenor saxophone", "muted trumpet", "flugelhorn", "jazz guitar"],
      texture: ["string section", "flute"],
      color: ["tenor saxophone", "vibraphone", "muted trumpet"],
    },
    forms: JAM_FORMS,
    moods: ["smoky", "playful", "sophisticated", "late-night", "searching"],
    production: ["live-room recording", "natural dynamics", "warm tube mics"],
    traits: ["extended harmony", "a walking bass line", "improvised solos"],
    modes: ["dorian", "mixolydian", "major", "lydian"],
    exclude: ["distorted guitar", "808s", "EDM drops"],
    studio: [{ chords: "ninths", melodyDensity: "fast", melodyContour: "arch", bass: "pulsed", drums: "broken-beat", fills: "subtle", effects: "dry" }],
    vocal: false,
  },
  {
    id: "cinematic",
    label: "Cinematic",
    genres: ["epic orchestral", "film score", "neoclassical", "trailer music", "romantic orchestral", "minimalism"],
    bpm: [64, 120],
    meters: ["4/4", "4/4", "3/4", "6/8"],
    odd: ["5/4:3+2", "7/8:2+2+3", "3/4", "6/8"],
    roles: {
      drums: ["taiko drums", "timpani", "orchestral percussion"],
      bass: ["low strings", "contrabass", "low brass"],
      harmony: ["string section", "choir", "piano"],
      lead: ["solo cello", "French horn theme", "solo violin"],
      texture: ["harp arpeggios", "celesta", "ambient synth swells"],
      color: ["taiko drums", "choir", "French horns"],
    },
    forms: ARC_FORMS,
    moods: ["epic", "heartfelt", "ominous", "triumphant", "awe-struck"],
    production: ["wide hall reverb", "huge dynamic range", "lush orchestration"],
    traits: ["a soaring main theme", "a slow-building arc", "a triumphant climax"],
    modes: ["minor", "dorian", "lydian", "major"],
    exclude: ["drum machines", "synth bass", "electric guitar"],
    studio: [{ chords: "evolving", melodyDensity: "spacious", melodyContour: "arch", bass: "sustained", drums: "half-time", fills: "subtle", synth: "soft", effects: "stereo-echo", effectAmount: 0.35 }],
    vocal: false,
  },
  {
    id: "ambient",
    label: "Ambient & downtempo",
    genres: ["ambient", "trip hop", "downtempo", "chillwave", "IDM", "dark ambient", "glitch"],
    bpm: [68, 104],
    meters: ["4/4", "4/4", "6/8", "5/4:3+2"],
    odd: ["5/4:3+2", "7/8:2+2+3", "6/8", "3/4"],
    roles: {
      drums: ["dusty breakbeat", "glitchy percussion", "soft kick"],
      bass: ["deep sub-bass", "warm synth bass"],
      harmony: ["evolving pads", "Rhodes", "bowed strings"],
      lead: ["music box melody", "breathy flute", "processed piano"],
      texture: ["field recordings", "tape loops", "granular textures"],
      color: ["glitchy percussion", "tape loops", "music box"],
    },
    forms: ARC_FORMS,
    moods: ["dreamy", "melancholic", "weightless", "introspective", "hazy"],
    production: ["lush reverb", "tape saturation", "slow-moving filters", "wide stereo field"],
    traits: ["slowly evolving textures", "a hypnotic pulse", "a bittersweet melody"],
    modes: ["lydian", "dorian", "minor", "major"],
    exclude: ["distorted guitar", "aggressive drums"],
    studio: [{ chords: "ninths", melodyDensity: "spacious", melodyContour: "arch", bass: "sustained", bassRegister: "low", drums: "half-time", fills: "none", synth: "soft", effects: "stereo-echo", effectAmount: 0.75 }],
    vocal: false,
  },
  {
    id: "folk",
    label: "Folk & country",
    genres: ["indie folk", "Americana", "bluegrass", "Celtic", "contemporary folk", "alt-country"],
    bpm: [76, 132],
    meters: ["4/4", "3/4", "6/8", "6/8"],
    odd: ["6/8", "3/4", "5/4:3+2", "9/8:2+2+2+3"],
    roles: {
      drums: ["brushed snare", "stomps and claps", "bodhrán"],
      bass: ["upright bass", "acoustic bass"],
      harmony: ["fingerpicked acoustic guitar", "banjo", "harmonium"],
      lead: ["fiddle", "mandolin", "tin whistle", "warm lead vocal"],
      texture: ["pedal steel swells", "accordion", "string trio"],
      color: ["fiddle", "banjo", "pedal steel"],
    },
    forms: POP_FORMS.slice(1).concat(JAM_FORMS.slice(0, 1)),
    moods: ["earnest", "wistful", "rustic", "joyful", "intimate"],
    production: ["warm natural recording", "close-miked acoustic instruments", "room reverb"],
    traits: ["a singalong chorus", "lilting rhythm", "rich vocal harmonies"],
    modes: ["major", "mixolydian", "dorian"],
    exclude: ["synths", "808s", "electronic drums"],
    studio: [{ chords: "triads", melodyDensity: "balanced", melodyContour: "arch", bass: "pulsed", drums: "half-time", fills: "subtle", effects: "dry" }],
    vocal: true,
  },
  {
    id: "latin",
    label: "Latin & Afro",
    genres: ["reggaeton", "afrobeats", "amapiano", "salsa", "cumbia", "bossa nova", "baile funk", "dancehall"],
    bpm: [90, 118],
    meters: ["4/4", "4/4", "6/8"],
    odd: ["6/8", "12/8:3+3+3+3", "3/4"],
    roles: {
      drums: ["dembow rhythm", "log drums", "congas and timbales", "shaker", "afro percussion"],
      bass: ["round sub-bass", "tumbao bass", "log drum bass"],
      harmony: ["nylon guitar", "piano montuno", "warm synth chords"],
      lead: ["trumpet section", "steel pan", "kalimba", "lead vocal"],
      texture: ["crowd chants", "marimba", "airy pads"],
      color: ["log drums", "piano montuno", "steel pan"],
    },
    forms: POP_FORMS.concat(HIPHOP_FORMS.slice(0, 1)),
    moods: ["sun-drenched", "sensual", "festive", "hypnotic", "confident"],
    production: ["punchy percussion", "warm low end", "wide dancefloor mix"],
    traits: ["an irresistible groove", "syncopated percussion", "a call-and-response hook"],
    modes: ["minor", "major", "dorian", "mixolydian"],
    exclude: ["distorted guitar", "orchestral instruments"],
    studio: [{ chords: "sevenths", melodyDensity: "balanced", melodyContour: "motif", bass: "syncopated", drums: "broken-beat", fills: "subtle", synth: "warm", effects: "stereo-echo", effectAmount: 0.3 }],
    vocal: true,
  },
  {
    id: "world",
    label: "World fusion",
    genres: ["Balkan brass", "flamenco", "qawwali", "gamelan", "klezmer", "Arabic pop", "bhangra", "Ethio-jazz"],
    bpm: [88, 160],
    meters: ["7/8:2+2+3", "9/8:2+2+2+3", "4/4", "6/8", "12/8:3+3+2+2+2"],
    odd: ["7/8:3+2+2", "9/8:2+2+2+3", "11/8:3+3+3+2", "5/8:3+2", "12/8:3+3+2+2+2"],
    roles: {
      drums: ["darbuka", "tabla", "frame drums", "palmas", "dhol"],
      bass: ["tuba", "upright bass", "oud bass line"],
      harmony: ["accordion", "flamenco guitar", "harmonium", "gamelan metallophones"],
      lead: ["clarinet", "trumpet", "ney flute", "sarangi", "oud"],
      texture: ["drones", "hand claps", "string section"],
      color: ["Balkan brass", "tabla", "oud", "palmas"],
    },
    forms: JAM_FORMS,
    moods: ["exuberant", "mystical", "fiery", "hypnotic", "celebratory"],
    production: ["live ensemble recording", "rich room ambience", "close-miked hand percussion"],
    traits: ["asymmetric dance rhythms", "ornamented melodies", "a rising frenzy"],
    modes: ["phrygian", "minor", "dorian", "mixolydian"],
    exclude: ["808s", "EDM drops"],
    studio: [{ chords: "triads", melodyDensity: "fast", melodyContour: "motif", bass: "meter-group", drums: "meter-group", fills: "busy", effects: "dry" }],
    vocal: false,
  },
];

// ── Random helpers ──────────────────────────────────────────────────────

type Rand = () => number;
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: Rand, p: number) => r() < p;
const between = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
function sample<T>(r: Rand, xs: readonly T[], n: number): T[] {
  const pool = [...xs];
  const out: T[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return out;
}
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Deterministic PRNG (mulberry32) so a seed reproduces a roll. */
export function rng(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Meters ──────────────────────────────────────────────────────────────

interface M {
  num: number;
  den: number;
  groups: number[];
}
function meter(spec: string): M {
  const [sig, g] = spec.split(":");
  const [num, den] = sig.split("/").map(Number);
  return { num, den, groups: g ? g.split("+").map(Number) : [] };
}
const q = (m: M) => (m.num * 4) / m.den;
const same = (a: M, b: M) => a.num === b.num && a.den === b.den;
/** "7/8 grouped 2+2+3" — the friendly form the planner reads. */
const say = (m: M) => `${m.num}/${m.den}${m.groups.length > 1 ? ` grouped ${m.groups.join("+")}` : ""}`;
/** "[Meter: 7/8; groups=2+2+3]" — the canonical global directive. */
const canonical = (m: M) => `${m.num}/${m.den}${m.groups.length > 1 ? `; groups=${m.groups.join("+")}` : ""}`;

// ── Sections ────────────────────────────────────────────────────────────

const BARS: Record<string, number[]> = {
  intro: [4, 8],
  verse: [8, 16],
  "pre-chorus": [4, 8],
  chorus: [8, 16],
  "post-chorus": [4],
  hook: [8],
  bridge: [4, 8],
  breakdown: [8],
  build: [8],
  drop: [16],
  interlude: [4, 8],
  solo: [8, 16],
  theme: [8],
  climax: [8, 16],
  resolution: [8],
  outro: [4, 8],
};
function kindOf(name: string) {
  const l = name.toLowerCase();
  if (l.includes("pre-chorus")) return "pre-chorus";
  if (l.includes("post-chorus")) return "post-chorus";
  return Object.keys(BARS).find((k) => l.includes(k)) ?? "verse";
}

type Cast = { drums: string[]; bass: string; harmony: string; lead: string; texture: string; color: string[] };

/** Plural subjects ("crowd chants", "808s", "a and b") take plural verbs. */
function plural(subject: string): boolean {
  const s = subject.toLowerCase().trim();
  if (s.includes(" and ")) return true;
  if (/(ss|us|is|rhodes|bodhrán)$/.test(s)) return false; // bass, brass, chorus, Rhodes
  return /s$/.test(s);
}
const verb = (subject: string, one: string, many: string) => (plural(subject) ? many : one);
/** "a" or "an" for the following word. */
const art = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");
/** "a", "a and b", "a, b and c"; items that already contain "and" get "plus". */
function join(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? "";
  const glue = xs.some((x) => x.includes(" and ")) ? ", plus " : " and ";
  return `${xs.slice(0, -1).join(", ")}${glue}${xs[xs.length - 1]}`;
}

/** Arrangement directions per section kind, naming the cast. */
function directions(r: Rand, kind: string, name: string, c: Cast, first: boolean, n: number): string[] {
  const drums = join(c.drums);
  const col = c.color[0] ?? c.texture;
  const d0 = c.drums[0];
  const T: Record<string, string[]> = {
    intro: [
      `${cap(c.harmony)} and ${c.bass} only`,
      `Solo ${c.lead} states the motif`,
      `${cap(c.texture)} ${verb(c.texture, "fades", "fade")} in under ${plural(c.harmony) ? "" : "a "}filtered ${c.harmony}`,
      `Introduce ${art(c.bass)} ${c.bass} motif that returns throughout the song`,
      `${cap(col)} alone, sparse and spacious`,
    ],
    verse: first
      ? [`${cap(drums)} ${verb(drums, "enters", "enter")}`, `Keep ${c.bass} active beneath sustained ${c.harmony}`, `${cap(c.harmony)} ${verb(c.harmony, "carries", "carry")} the chords; ${c.lead} ${verb(c.lead, "stays", "stay")} out`, `${cap(col)} ${verb(col, "answers", "answer")} the melody`]
      : [`Develop the accompaniment without replacing the ${c.bass} motif`, `Add ${col} as a counter-melody`, `${cap(d0)} ${verb(d0, "gets", "get")} busier; ${c.harmony} ${verb(c.harmony, "thins", "thin")} out`, `Vary the percussion around the groove`],
    "pre-chorus": [`Rising tension; ${d0} ${verb(d0, "drives", "drive")} eighth notes`, `Filter opens on the ${c.harmony}`, `${cap(c.texture)} ${verb(c.texture, "swells", "swell")} into the chorus`, `Drums drop out for the last bar`],
    chorus: first
      ? [`${cap(c.lead)} ${verb(c.lead, "introduces", "introduce")} Hook A`, `Open voicings; make Hook A the foreground`, `Full arrangement with ${join(c.color) || c.texture}`, `Big wide ${c.harmony} under the hook`]
      : [`Repeat Hook A with identical pitches`, `Vary the percussion around Hook A`, `${cap(col)} ${verb(col, "doubles", "double")} the hook`, `Lift the energy with extra ${c.drums[c.drums.length - 1]}`],
    "post-chorus": [`${cap(c.lead)} ${verb(c.lead, "answers", "answer")} Hook A`, `Chant-like refrain over ${d0}`],
    hook: first ? [`${cap(c.lead)} ${verb(c.lead, "introduces", "introduce")} Hook A`, `Hard-hitting ${d0} under the hook`] : [`Repeat Hook A`, `Add ${col} layers to the hook`],
    bridge: [`${cap(c.lead)} ${verb(c.lead, "rests", "rest")}; ${c.bass} and ${c.texture} move forward`, `Half-time feel, stripped back to ${c.harmony}`, `Reharmonize with darker chords`, `${cap(col)} ${verb(col, "takes", "take")} the melody`],
    breakdown: [`Drums out; airy ${c.harmony} and ${c.texture}`, `Filtered ${c.bass} only`, `Snare roll and riser into the next section`],
    build: [`Snare roll and rising white-noise sweep`, `Filter opens; ${d0} ${verb(d0, "doubles", "double")} up`, `${cap(c.texture)} ${verb(c.texture, "rises", "rise")} into the drop`, `Pitch lift on the ${c.lead}`],
    drop: first ? [`Full energy; ${c.lead} carries Hook A`, `Sidechained ${c.bass} ${verb(c.bass, "hits", "hit")} hard`, `${cap(drums)} at full force`] : [`Variation of the drop with extra ${c.color[0] ?? d0}`, `Hook A returns with new ${c.texture}`],
    interlude: [`${cap(col)} alone`, `Just ${c.harmony} and ${c.texture}, breathing room`, `A short call-and-response between ${c.lead} and ${c.color[0] ?? c.harmony}`],
    solo: [`${cap(c.color[0] ?? c.lead)} ${verb(c.color[0] ?? c.lead, "solos", "solo")} over the changes`, `${cap(c.lead)} ${verb(c.lead, "improvises", "improvise")}; ${d0} ${verb(d0, "answers", "answer")}`],
    theme: first ? [`${cap(c.lead)} ${verb(c.lead, "states", "state")} the main theme`, `${cap(c.harmony)} ${verb(c.harmony, "joins", "join")} under the theme`] : [`The main theme returns, fuller`, `${cap(col)} ${verb(col, "doubles", "double")} the theme`],
    climax: [`Everything in; ${join(c.color) || d0} at full power`, `${cap(c.lead)} ${verb(c.lead, "soars", "soar")} over ${d0}`, `Triumphant restatement of the theme`],
    resolution: [`Return to solo ${c.lead}, fading`, `${cap(c.harmony)} and ${c.texture} resolve the final chord`],
    outro: [`Return to ${c.harmony} and ${c.bass} only`, `Fade on the ${c.bass} motif`, `End on the downbeat`, `${cap(c.texture)} ${verb(c.texture, "lingers", "linger")} after the band stops`],
  };
  const pool = T[kind] ?? T.verse;
  const out = sample(r, pool, n);
  if (kind === "chorus" && name.toLowerCase().includes("final") && !out.some((d) => d.includes("Hook A"))) out.unshift("Preserve Hook A; develop only the existing accompaniment");
  return out;
}

// ── Titles ──────────────────────────────────────────────────────────────

const ADJ = ["Glass", "Neon", "Copper", "Velvet", "Hollow", "Silver", "Midnight", "Paper", "Electric", "Amber", "Quiet", "Iron", "Golden", "Distant", "Crimson", "Northern", "Static", "Lunar", "Wild", "Burning"];
const NOUN = ["Harbor", "Meridian", "Tides", "Signal", "Orchard", "Cathedral", "Horizon", "Engine", "Lanterns", "Rivers", "Satellites", "Gardens", "Machines", "Weather", "Mirrors", "Highway", "Constellation", "Archive", "Atlas", "Monsoon"];

// ── Generation ──────────────────────────────────────────────────────────

export interface RollOptions {
  complexity: Complexity;
  /** Lock the primary style to one archetype id; otherwise any. */
  family?: string | null;
  /** Upper bound for the song (the model's limit). */
  maxSeconds: number;
  seed?: number;
}

export interface Roll {
  song: Partial<SongRequest>;
  archetype: string;
  fusion: string | null;
  seed: number;
}

const TONICS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** Find the archetype a current song most likely came from (for Variant). */
export function guessArchetype(song: Pick<SongRequest, "style" | "include">): Archetype | null {
  const text = `${song.style} ${song.include.join(" ")}`.toLowerCase();
  let best: Archetype | null = null;
  let score = 0;
  for (const a of ARCHETYPES) {
    const s = a.genres.filter((g) => text.includes(g.toLowerCase())).length * 3 + Object.values(a.roles).flat().filter((i) => text.includes(i.toLowerCase())).length;
    if (s > score) {
      score = s;
      best = a;
    }
  }
  return best;
}

/** A complete song: title, style, roster, key, studio and a rich structure. */
export function rollSong(opts: RollOptions): Roll {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const r = rng(seed);
  const a = ARCHETYPES.find((x) => x.id === opts.family) ?? pick(r, ARCHETYPES);
  const fusionP = opts.complexity === "straight" ? 0.25 : opts.complexity === "rich" ? 0.55 : 0.8;
  const b = chance(r, fusionP) ? pick(r, ARCHETYPES.filter((x) => x.id !== a.id)) : null;

  // Weighted genre blend (as in Simple mode); the fusion takes the second share.
  const names = sample(r, a.genres, b ? (cx(opts) === "wild" && chance(r, 0.5) ? 2 : 1) : chance(r, 0.55) ? 2 : 1);
  if (b) names.push(pick(r, b.genres));
  const genres = weigh(r, names);
  const moods = sample(r, a.moods.concat(b ? b.moods.slice(0, 2) : []), 2);
  const prod = sample(r, a.production, 2);
  const style = `${cap(moods.join(" and "))}, with ${prod.join(" and ")} and ${pick(r, a.traits)}`;

  // Cast: who plays, from the primary style plus the fusion's colors.
  const cast: Cast = {
    drums: sample(r, a.roles.drums, between(r, 2, 3)),
    bass: pick(r, a.roles.bass),
    harmony: pick(r, a.roles.harmony),
    lead: pick(r, a.roles.lead),
    texture: pick(r, a.roles.texture),
    color: b ? sample(r, b.roles.color, between(r, 1, 2)) : sample(r, a.roles.color, 1),
  };
  const include = [...new Set([...cast.drums, cast.bass, cast.harmony, cast.lead, cast.texture, ...cast.color])];
  const exclude = sample(r, a.exclude.filter((x) => !include.some((i) => i.toLowerCase().includes(x.toLowerCase()))), between(r, 1, 2));
  if (!a.vocal && !exclude.includes("vocals")) exclude.push("vocals");

  const key: SongKey = { tonic: pick(r, TONICS), mode: pick(r, a.modes) };
  const studio: SongStudio = { ...pick(r, a.studio) };
  const minor = ["minor", "dorian", "phrygian"].includes(key.mode);
  studio.progression = pick(r, PROGRESSIONS.filter((p) => (minor ? p.startsWith("i") || p.startsWith("ii") : p.startsWith("I") || p.startsWith("vi") || p.startsWith("IV"))));

  const structure = rollStructure(r, a, b, cast, key, opts, genres);
  return {
    song: { title: `${pick(r, ADJ)} ${pick(r, NOUN)}`, genres, style, include, exclude, key, studio, structure, sectionPasses: true },
    archetype: a.id,
    fusion: b?.id ?? null,
    seed,
  };
}

/** Variant: keep the style, roster, key and title; re-roll form, meters,
 *  tempo and arrangement. */
export function rollVariant(song: SongRequest, opts: RollOptions): Roll {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const r = rng(seed);
  const a = ARCHETYPES.find((x) => x.id === opts.family) ?? guessArchetype(song) ?? pick(r, ARCHETYPES);
  const inc = song.include.length ? song.include : [...a.roles.drums.slice(0, 2), a.roles.bass[0], a.roles.harmony[0], a.roles.lead[0], a.roles.texture[0]];
  const has = (pool: string[]) => inc.filter((i) => pool.some((p) => p.toLowerCase() === i.toLowerCase()));
  const rest = [...inc];
  const take = (pool: string[], fallback: string) => {
    const hit = has(pool)[0] ?? rest.shift() ?? fallback;
    const i = rest.indexOf(hit);
    if (i >= 0) rest.splice(i, 1);
    return hit;
  };
  const drums = has(a.roles.drums).length ? has(a.roles.drums) : [take(a.roles.drums, a.roles.drums[0])];
  const cast: Cast = {
    drums,
    bass: take(a.roles.bass, a.roles.bass[0]),
    harmony: take(a.roles.harmony, a.roles.harmony[0]),
    lead: take(a.roles.lead, a.roles.lead[0]),
    texture: take(a.roles.texture, a.roles.texture[0]),
    color: rest.filter((x) => !drums.includes(x)).slice(0, 2),
  };
  const key = song.key ?? { tonic: pick(r, TONICS), mode: pick(r, a.modes) };
  const genres = song.genres?.length ? song.genres : weigh(r, sample(r, a.genres, 2));
  return { song: { structure: rollStructure(r, a, null, cast, key, opts, genres) }, archetype: a.id, fusion: null, seed };
}

const cx = (o: RollOptions) => o.complexity;

/** Whole-percent weights, strongest first: 100 · 65/35 · 55/30/15. */
function weigh(r: Rand, names: string[]): Blend {
  if (names.length <= 1) return names.map((name) => ({ name, weight: 100 }));
  if (names.length === 2) {
    const w = between(r, 55, 75);
    return [
      { name: names[0], weight: w },
      { name: names[1], weight: 100 - w },
    ];
  }
  const w1 = between(r, 45, 60);
  const w2 = between(r, 20, Math.min(35, 100 - w1 - 10));
  return [
    { name: names[0], weight: w1 },
    { name: names[1], weight: w2 },
    { name: names[2], weight: 100 - w1 - w2 },
  ].sort((x, y) => y.weight - x.weight);
}

type Blend = { name: string; weight: number }[];

/** A section's blend shift: lean into the secondary genre, or bring in a guest. */
function shiftFor(r: Rand, blend: Blend, a: Archetype, b: Archetype | null): Blend {
  if (blend.length >= 2 && chance(r, 0.6)) {
    const [x, y] = [blend[1], blend[0]];
    const w = between(r, 60, 75);
    return [
      { name: x.name, weight: w },
      { name: y.name, weight: 100 - w },
    ];
  }
  const pool = (b ?? pick(r, ARCHETYPES.filter((z) => z.id !== a.id))).genres.filter((g) => !blend.some((x) => x.name.toLowerCase() === g.toLowerCase()));
  const guest = pick(r, pool.length ? pool : a.genres);
  const w = between(r, 35, 55);
  return [
    { name: blend[0]?.name ?? pick(r, a.genres), weight: 100 - w },
    { name: guest, weight: w },
  ].sort((m, n) => n.weight - m.weight);
}

function rollStructure(r: Rand, a: Archetype, b: Archetype | null, cast: Cast, key: SongKey, opts: RollOptions, blend: Blend): string {
  const cx = opts.complexity;
  const form = [...pick(r, a.forms)];
  const bpm = between(r, a.bpm[0], a.bpm[1]);
  // Global meter: straight songs stay in the style's common meter.
  const globalSpec = cx === "straight" ? a.meters.find((m) => !m.includes(":")) ?? a.meters[0] : cx === "wild" && chance(r, 0.5) ? pick(r, a.odd) : pick(r, a.meters);
  const g = meter(globalSpec);
  const oddPool = [...new Set(a.odd.concat(b ? b.odd.slice(0, 2) : []))].map(meter).filter((m) => !same(m, g));

  type Sec = { name: string; kind: string; bars: number; header: M | null; alt: M[] | null; sameAs: string | null; tempo: number | null; dirs: string[]; shift: Blend | null };
  const secs: Sec[] = [];
  const seen = new Set<string>();
  let altVerse: { name: string; meters: M[] } | null = null;
  const pAlt = cx === "straight" ? 0 : cx === "rich" ? 0.55 : 0.85;
  const pContrast = cx === "straight" ? 0 : cx === "rich" ? 0.75 : 1;
  const pTempo = cx === "straight" ? 0 : cx === "rich" ? 0.5 : 0.8;
  const nDirs = cx === "straight" ? 1 : cx === "rich" ? 2 : 3;

  for (const name of form) {
    const kind = kindOf(name);
    const first = !seen.has(kind);
    seen.add(kind);
    const s: Sec = { name, kind, bars: pick(r, BARS[kind] ?? [8]), header: null, alt: null, sameAs: null, tempo: null, dirs: directions(r, kind, name, cast, first, nDirs), shift: null };
    if (kind === "verse" && oddPool.length) {
      if (altVerse && chance(r, 0.8)) s.sameAs = altVerse.name;
      else if (chance(r, pAlt)) {
        const pair = [g, pick(r, oddPool)];
        s.alt = chance(r, 0.5) ? pair : [pair[1], pair[0]];
        s.bars = Math.max(4, s.bars - (s.bars % 2));
        altVerse ??= { name, meters: s.alt };
      }
    }
    if ((kind === "intro" || kind === "outro") && cx !== "straight" && chance(r, 0.35) && oddPool.length) s.header = pick(r, oddPool);
    if (["bridge", "breakdown", "solo", "interlude", "climax"].includes(kind) && chance(r, pContrast) && oddPool.length) s.header = pick(r, oddPool);
    if (["chorus", "drop", "hook"].includes(kind) && !same(g, meter("4/4")) && cx !== "straight" && chance(r, 0.4)) s.header = meter("4/4");
    if (["bridge", "breakdown", "interlude", "resolution"].includes(kind) && chance(r, pTempo)) {
      const t = chance(r, 0.6) ? Math.round(bpm * pick(r, [0.75, 0.8, 0.85])) : Math.round(bpm / 2) >= 50 ? Math.round(bpm / 2) : Math.round(bpm * 0.8);
      s.tempo = Math.max(48, t);
    }
    if (cx === "wild" && ["solo", "drop", "climax"].includes(kind) && chance(r, 0.4)) s.tempo = Math.min(220, Math.round(bpm * pick(r, [1.1, 1.15, 1.25])));
    secs.push(s);
  }
  // Genre shifts: a contrasting section leans into another part of the blend.
  const pShift = cx === "straight" ? 0 : cx === "rich" ? 0.5 : 0.85;
  const shiftable = secs.filter((x) => ["bridge", "breakdown", "solo", "interlude", "climax"].includes(x.kind));
  if (shiftable.length && chance(r, pShift)) pick(r, shiftable).shift = shiftFor(r, blend, a, b);
  if (cx === "wild" && chance(r, 0.4)) {
    const edge = secs.filter((x) => x.kind === "outro" || x.kind === "intro");
    if (edge.length) pick(r, edge).shift = shiftFor(r, blend, a, b);
  }

  // Fit the song between ~75 s and the model's limit (cap 5 minutes).
  const max = Math.min(opts.maxSeconds, 300);
  const seconds = () =>
    secs.reduce((acc, s) => {
      const meters = s.alt ?? (s.sameAs ? secs.find((x) => x.name === s.sameAs)?.alt ?? [s.header ?? g] : [s.header ?? g]);
      const quarters = Array.from({ length: s.bars }, (_, k) => q(meters[k % meters.length])).reduce((x, y) => x + y, 0);
      return acc + quarters * (60 / (s.tempo ?? bpm));
    }, 0);
  let guard = 0;
  while (seconds() > max && guard++ < 40) {
    const longest = secs.reduce((x, y) => (y.bars > x.bars ? y : x));
    if (longest.bars <= 4) break;
    longest.bars = Math.max(4, longest.bars / 2 - ((longest.bars / 2) % 2));
  }
  guard = 0;
  while (seconds() < 75 && guard++ < 20) {
    const s = secs.filter((x) => ["verse", "chorus", "drop", "hook", "climax", "solo"].includes(x.kind)).sort((x, y) => x.bars - y.bars)[0];
    if (!s || s.bars >= 16) break;
    s.bars *= 2;
  }

  const lines = ["[Global]", `[Tempo: ${bpm} BPM; beat=quarter]`, `[Tonal center: ${key.tonic} ${cap(key.mode)}]`, `[Meter: ${canonical(g)}]`];
  let prevTempo = bpm;
  for (const s of secs) {
    lines.push("");
    lines.push(`[${s.name} — ${s.bars} bars${s.header ? ` — ${say(s.header)}` : ""}]`);
    if (s.tempo) lines.push(`[Tempo: ${s.tempo} BPM; beat=quarter]`);
    else if (prevTempo !== bpm) lines.push(`[Tempo: ${bpm} BPM; beat=quarter]`);
    prevTempo = s.tempo ?? bpm;
    if (s.alt) {
      lines.push(`[Alternate ${say(s.alt[0])} and ${say(s.alt[1])}]`);
      lines.push(`[Repeat that two-bar sequence ${s.bars / 2 === 1 ? "once" : `${s.bars / 2} times`}]`);
    } else if (s.sameAs) {
      lines.push(`[Use the same meter sequence as ${s.sameAs}]`);
    }
    if (s.shift) lines.push(`[Blend: ${s.shift.map((g) => `${g.name} ${g.weight}`).join(", ")}]`);
    for (const d of s.dirs) lines.push(`[${d}]`);
  }
  return lines.join("\n");
}
