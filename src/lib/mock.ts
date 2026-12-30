// Browser-only simulation. No weights, secrets, prompts or files leave the page.
// The UI talks to this module through the same event and request shapes as Tauri.
import catalog from "../../src-tauri/catalog/models.json";
import { channel, choices } from "./studio";
import type {
  AssetQuery,
  AssetRecord,
  DownloadState,
  EstimateView,
  GenerationRequest,
  GpuSnapshot,
  JobProgress,
  JobRecord,
  LogLine,
  MemoryPlan,
  ModelView,
  NormalizedRequest,
  OffloadLevel,
  RuntimeStatus,
  Settings,
  SongMeter,
  SongPlan,
  SongRequest,
  Task,
  WorkerStatus,
} from "./types";

type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
const now = () => new Date().toISOString();
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (n: number) => Math.round(n * 100) / 100;
const uid = () => crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
function invalid(message: string, code = "INVALID"): never {
  throw { code, message };
}

function emit(event: string, payload: unknown) {
  listeners.get(event)?.forEach((cb) => cb(structuredClone(payload)));
}

export async function listen<T>(event: string, cb: (p: T) => void) {
  const set = listeners.get(event) ?? new Set();
  set.add(cb as Listener);
  listeners.set(event, set);
  return () => set.delete(cb as Listener);
}

const TOTAL_GB = 16;
const RAM_GB = 64;
let settings: Settings = {
  torchIndexUrl: "https://download.pytorch.org/whl/cu128",
  diffusersSource: "git",
  gpuIndex: 0,
  vramReserveGb: 1.25,
  vramBudgetOverrideGb: null,
  memoryPolicy: "auto",
  allowFp8: true,
  vaeTiling: "auto",
  smartBatching: true,
  idleUnloadMinutes: 10,
  keepWorkerWarm: true,
  autoRetryOom: true,
  simulationMode: true,
  colorMatchSegments: true,
  videoCrf: 17,
  theme: "dark",
  reduceMotion: false,
  telemetryIntervalMs: 1000,
  notifyOnComplete: true,
};
const jobs = new Map<string, JobRecord>();
const assets: AssetRecord[] = [];
const logs: LogLine[] = [];
const history: { prompt: string; kind: string; channel: string }[] = [];
const downloads = new Map<string, DownloadState>();
const installed = new Map(
  ["wan22-ti2v-5b", "flux2-klein-4b", "acestep15-xl-turbo", "kokoro-82m", "audioldm2"].map((id) => [id, now()]),
);
let loaded: string | null = "flux2-klein-4b";
let seq = 0;
function log(message: string, source = "preview") {
  const line = { seq: ++seq, ts: now(), level: "info", source, message };
  logs.push(line);
  if (logs.length > 500) logs.shift();
  emit("worker://log", line);
}

type Spec = ModelView & {
  activation: { patch: number; baseGb: number; gbPerKiloToken: number; vaeDecodeGb: number; vaeDecodeTiledGb: number };
};
function align(v: number, c: ModelView["constraints"]) {
  const m = c.multiple;
  return Math.floor(clamp(Math.round(v / m) * m, c.minSide, c.maxSide) / m) * m;
}
const specs = (catalog.models as unknown as Spec[]).map((m) => ({
  ...m,
  options: m.options ?? {},
  presets: m.presets ?? [],
  downloadGb: m.sources.reduce((n, s) => n + s.sizeGb, 0),
  resolutions: m.tiers.flatMap((t) =>
    catalog.aspects.map((a) => ({
      tier: t.id,
      aspect: a.id,
      width: align(Math.sqrt((t.pixels * a.w) / a.h), m.constraints),
      height: align(Math.sqrt((t.pixels * a.h) / a.w), m.constraints),
    })),
  ),
}));
function spec(id: string) {
  return specs.find((m) => m.id === id) ?? invalid("Model not found.", "NOT_FOUND");
}
function models(): ModelView[] {
  return specs.map((m) => ({
    ...m,
    installed: installed.has(m.id),
    install: installed.has(m.id)
      ? { modelId: m.id, paths: {}, sizeBytes: m.downloadGb * 1e9, installedAt: installed.get(m.id)! }
      : null,
    loaded: loaded === m.id,
    download: downloads.get(m.id) ?? null,
  }));
}

// Lightweight timing preview for the advanced song editor. The desktop planner
// owns exact meter arithmetic, caption budgeting and section regeneration.
function planSong(m: Spec, song: SongRequest): SongPlan {
  if (!m.tasks.includes("t2m")) invalid("Choose a music model.");
  const diagnostics: SongPlan["diagnostics"] = [
    { level: "info", message: "Approximate browser timing. Desktop renders use the full song planner." },
  ];
  const sections: SongPlan["sections"] = [];
  let bpm = 120,
    key = song.key;
  let meter: SongMeter = { num: 4, den: 4, groups: [] };
  const readMeters = (s: string) =>
    Array.from(s.matchAll(/(\d+)\s*\/\s*(\d+)(?:[;\s]+(?:grouped\s+|groups\s*=\s*)([\d+]+))?/gi), (x) => ({
      num: Number(x[1]),
      den: Number(x[2]),
      groups: x[3]?.split("+").map(Number) ?? [],
    })).filter((x) => x.num > 0 && x.den > 0);
  for (const [i, line] of song.structure.split(/\r?\n/).entries()) {
    const text = line.trim().replace(/^\[|\]$/g, "");
    if (!text || /^global$/i.test(text)) continue;
    const bars = text.match(/\bbars\s*=\s*(\d+)|\b(\d+)\s*bars?\b/i);
    const current = sections.at(-1);
    if (bars || /^section:/i.test(text)) {
      const name = text
        .replace(/^section:\s*/i, "")
        .split(/\s*[;—–]\s*|\s+-\s+/)[0]
        .trim();
      const meters = readMeters(text);
      const count = Number(bars?.[1] ?? bars?.[2] ?? 8);
      if (count < 1 || count > 256) diagnostics.push({ line: i + 1, level: "error", message: "Use 1–256 bars per section." });
      sections.push({
        name,
        kind: name.toLowerCase().replace(/^final\s+|\s+\d+$/g, ""),
        line: i + 1,
        bars: clamp(count, 1, 256),
        meters: meters.length ? meters : [meter],
        bpm,
        start: 0,
        end: 0,
        quarters: "",
        directions: [],
        lyrics: m.features.lyrics ? (song.lyrics[name] ?? "") : "",
      });
      continue;
    }
    const tempo = text.match(/^tempo:\s*(\d+(\.\d+)?)/i);
    const tonal = text.match(/^tonal center:\s*(\S+)\s+(.+)$/i);
    if (tonal && !key) {
      key = { tonic: tonal[1], mode: tonal[2].toLowerCase() };
    } else if (tempo) {
      bpm = clamp(+tempo[1], 30, 300);
      if (current) current.bpm = bpm;
    } else if (/^meter( sequence)?:|^alternate \d+\//i.test(text)) {
      const meters = readMeters(text);
      if (!meters.length) diagnostics.push({ line: i + 1, level: "error", message: "Specify a meter such as 4/4." });
      else if (current) current.meters = meters;
      else meter = meters[0];
    } else if (current && /^blend:/i.test(text)) {
      current.blend = text
        .slice(6)
        .split(",")
        .map((entry) => {
          const match = entry.trim().match(/^(.+?)\s+(\d+)%?$/);
          return { name: match?.[1] ?? entry.trim(), weight: match ? Number(match[2]) : 1 };
        });
    } else if (current) {
      const same = text.match(/^use the same meter sequence as (.*)/i);
      const earlier = same && sections.find((s) => s.name === same[1]);
      if (earlier) current.meters = earlier.meters;
      else current.directions.push(text);
    }
  }
  if (!sections.length) diagnostics.push({ level: "error", message: "Add a section such as [Verse — 8 bars]." });
  let totalBars = 0,
    totalSeconds = 0,
    totalQuarters = 0;
  for (const s of sections) {
    s.start = totalSeconds;
    let quarters = 0;
    for (let b = 0; b < s.bars; b++) {
      const mt = s.meters[b % s.meters.length];
      quarters += (mt.num * 4) / mt.den;
    }
    totalBars += s.bars;
    totalQuarters += quarters;
    totalSeconds += (quarters * 60) / s.bpm;
    s.end = totalSeconds;
    s.quarters = String(round(quarters));
  }
  const caption = [song.genres.map((g) => g.name).join(", "), song.style, ...song.include].filter(Boolean).join(". ");
  return {
    title: song.title,
    key,
    genres: song.genres,
    sections,
    diagnostics,
    totalBars,
    totalSeconds: round(totalSeconds),
    totalQuarters: String(round(totalQuarters)),
    bpm: sections[0]?.bpm ?? bpm,
    meter,
    caption,
    captionTokens: Math.ceil(caption.length / 4),
    request: song,
    lyrics: sections.map((s) => `[${s.name}]\n${s.lyrics}`.trim()).join("\n\n"),
    instrumental: !sections.some((s) => s.lyrics.trim()),
    passes:
      song.sectionPasses && m.tasks.includes("repaint")
        ? sections.flatMap((s, section) =>
            s.directions.length || s.blend?.length || s.bpm !== sections[0].bpm
              ? [
                  {
                    section,
                    start: s.start,
                    end: s.end,
                    bpm: s.bpm,
                    caption: [...(s.blend ?? []).map((g) => g.name), ...s.directions].join(". ") || caption,
                  },
                ]
              : [],
          )
        : [],
  };
}

function normalize(m: Spec, req: GenerationRequest, warnings: string[]): NormalizedRequest {
  const refs = req.images ?? [];
  const task: Task =
    req.task ??
    (m.kind === "image"
      ? refs.length
        ? "edit"
        : "t2i"
      : m.kind === "video"
        ? refs.length || req.extendFromAsset
          ? "i2v"
          : "t2v"
        : m.tasks[0]);
  if (!m.tasks.includes(task)) invalid(`${m.name} does not support ${task}.`);
  const extend = req.extendFromAsset ? assets.find((a) => a.id === req.extendFromAsset && a.kind === "video") : null;
  if (req.extendFromAsset && (!m.video?.chainable || !extend)) invalid("Choose an existing clip and a model that can extend it.");
  if ((task === "edit" || task === "i2v") && !refs.length && !extend) invalid("Add a reference image first.");
  const prompt = req.prompt.trim();
  if ([...prompt].length > 6000 || [...(req.negativePrompt ?? "")].length > 6000) invalid("Prompts are limited to 6,000 characters.");
  const c = m.constraints;
  const resolution =
    m.resolutions.find((o) => o.tier === (req.tier ?? m.defaults.tier) && o.aspect === (req.aspect ?? m.defaults.aspect)) ??
    m.resolutions.find((o) => o.tier === m.defaults.tier && o.aspect === m.defaults.aspect)!;
  const custom = m.kind !== "audio" && req.width && req.height;
  const r: NormalizedRequest = {
    modelId: m.id,
    task,
    prompt,
    negativePrompt: m.features.negativePrompt ? (req.negativePrompt ?? m.defaults.negativePrompt)?.trim() || null : null,
    aspect: m.audio ? null : custom ? "custom" : resolution.aspect,
    tier: resolution.tier,
    width: custom ? align(req.width!, c) : resolution.width,
    height: custom ? align(req.height!, c) : resolution.height,
    steps: clamp(Math.round(req.steps ?? m.defaults.steps), c.minSteps, c.maxSteps),
    guidance: clamp(req.guidance ?? m.defaults.guidance, c.minGuidance, c.maxGuidance),
    guidance2: m.features.guidance2 ? clamp(req.guidance2 ?? m.defaults.guidance2 ?? 1, c.minGuidance, c.maxGuidance) : null,
    seed: req.seed ?? crypto.getRandomValues(new Uint32Array(1))[0],
    count: clamp(Math.round(req.count ?? m.defaults.count ?? 1), 1, m.kind === "image" ? 8 : 4),
    images: task === "edit" || task === "i2v" ? refs.slice(0, m.features.maxRefImages) : [],
    extendFrom: extend ? { assetId: extend.id, path: extend.path } : null,
    colorMatch: !m.audio && (req.colorMatch ?? settings.colorMatchSegments),
    audio: !!m.audio || (!!m.features.audio && (req.audio ?? true)),
    priority: clamp(req.priority ?? 0, -100, 100),
    strategy: req.strategy ?? {},
    frames: null,
  };
  if (custom && (r.width !== req.width || r.height !== req.height)) warnings.push(`Resolution aligned to ${r.width}×${r.height}.`);
  if (m.video) {
    const v = m.video,
      t = v.temporalCompression;
    const maxSeg = Math.floor((v.maxFramesPerSegment - 1) / t) * t + 1;
    const max = v.chainable ? v.maxSeconds : Math.min(v.maxSeconds, (maxSeg - 1) / v.fps);
    const desired = Math.round(clamp(req.seconds ?? m.defaults.seconds ?? 5, 0.25, max) * v.fps);
    const segments = Math.max(1, Math.ceil(desired / (maxSeg - 1)));
    const per = Math.min(maxSeg, Math.max(2, Math.round(Math.ceil(desired / segments) / t)) * t + 1);
    const totalFrames = (per - 1) * segments + 1;
    r.frames = {
      totalFrames,
      framesPerSegment: per,
      segments,
      fps: v.fps,
      seconds: round(totalFrames / v.fps),
      clamped: (req.seconds ?? 0) > max,
    };
    if (segments > 1) warnings.push(`${segments} chained segments of ${per} frames.`);
    if (r.frames.clamped) warnings.push(`Duration limited to ${max} seconds.`);
  }
  if (m.audio) {
    const a = m.audio;
    const mu = req.music ?? {};
    const music = channel(m.kind, task) === "music";
    const song = music && mu.song ? planSong(m, mu.song) : null;
    const error = song?.diagnostics.find((d) => d.level === "error");
    if (error) invalid(error.message);
    if ((task === "cover" || task === "repaint") && !mu.sourceAudio) invalid("Choose a source track first.");
    if (task === "repaint" && mu.songSection == null && (mu.repaintEnd ?? 10) <= (mu.repaintStart ?? 0))
      invalid("End the repaint range after its start.");
    if (song && (song.totalSeconds < a.minSeconds || song.totalSeconds > a.maxSeconds))
      invalid(`The song must run ${a.minSeconds}–${a.maxSeconds} seconds.`);
    let seconds = song?.totalSeconds ?? req.seconds ?? a.defaultSeconds;
    if (task === "tts") {
      const choose = (field: "speakers" | "languages", value?: string) => {
        const list = choices(m, field);
        return value
          ? (list.find((v) => v.toLowerCase() === value.toLowerCase()) ?? invalid(`Choose from the available ${field}.`))
          : list[0];
      };
      const limit = Number(m.options.maxTextChars ?? 2000);
      if ([...prompt].length > limit) invalid(`Scripts are limited to ${limit} characters.`);
      r.voice = {
        speaker: choose("speakers", req.voice?.speaker),
        language: choose("languages", req.voice?.language),
        speed: clamp(req.voice?.speed ?? 1, 0.5, 2),
      };
      seconds =
        [...prompt].reduce((n, ch) => n + (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/.test(ch) ? 0.22 : 1 / 14), 0) / r.voice.speed;
    }
    r.audioSeconds = clamp(seconds, a.minSeconds, a.maxSeconds);
    if (seconds !== r.audioSeconds && task !== "tts") warnings.push(`Duration limited to ${r.audioSeconds} seconds.`);
    const style = music ? mu.style : null;
    const caption =
      song?.caption ||
      [
        style?.genres.map((g) => `${g.name} ${g.weight}%`).join(", "),
        prompt,
        style?.instruments.join(", "),
        style?.moods.join(", "),
        style?.production.join(", "),
        style?.vocals.join(", "),
      ]
        .filter(Boolean)
        .join(". ");
    const instrumental =
      song?.instrumental ?? (music ? !m.features.lyrics || !!mu.instrumental || !mu.lyrics?.trim() : task === "sfx");
    r.music = {
      caption,
      song,
      style,
      instrumental,
      lyrics: song?.lyrics ?? (instrumental ? "" : (mu.lyrics ?? "")),
      outputFormat: mu.outputFormat ?? "wav",
      vocalLanguage: r.voice?.language ?? mu.vocalLanguage ?? "en",
      bpm: song?.bpm ?? mu.bpm,
      keyscale: mu.keyscale,
      timeSignature: mu.timeSignature,
      shift: mu.shift,
      cfgInterval: m.features.cfgInterval ? [mu.cfgIntervalStart ?? 0, mu.cfgIntervalEnd ?? 1] : null,
      sourceAudio: mu.sourceAudio,
      repaintStart: mu.repaintStart,
      repaintEnd: mu.repaintEnd,
      coverStrength: mu.coverStrength,
    };
  }
  if (!prompt && !r.music?.caption && !r.music?.song) invalid(task === "tts" ? "Write the script to speak." : "Write a prompt first.");
  return r;
}

const levels: Record<OffloadLevel, [string, number]> = {
  resident: ["Fully resident", 1],
  hybrid: ["Resident denoiser", 1.04],
  modelOffload: ["Model offload", 1.3],
  groupOffload: ["Streamed weights", 1.45],
  sequential: ["Sequential offload", 4],
};

// Mirrors the native phase estimates. Browser estimates have no measured
// calibration because the simulated GPU never runs inference.
function plan(m: Spec, r: NormalizedRequest): MemoryPlan {
  const a = m.activation,
    cpu = m.options.cpuOnly === true;
  const grid = Math.ceil(r.width / a.patch) * Math.ceil(r.height / a.patch);
  const duration = r.audioSeconds ?? 0;
  const tokens = m.audio
    ? Math.ceil(m.audio.latentRate * duration)
    : r.frames && m.video
      ? grid * (1 + (r.frames.framesPerSegment - 1) / m.video.temporalCompression)
      : grid + Math.min(grid, 4096) * r.images.length;
  const act = a.baseGb + (a.gbPerKiloToken * tokens) / 1000;
  const pixels = r.width * r.height;
  const ratio = pixels / Math.max(...m.tiers.map((t) => t.pixels));
  const tiling =
    !cpu &&
    m.components.some((c) => c.role === "vae") &&
    (settings.vaeTiling === "on" || (settings.vaeTiling === "auto" && (m.kind === "video" || duration > 90 || pixels > 2200000)));
  const decode = tiling
    ? a.vaeDecodeTiledGb * (m.video ? clamp(ratio, 0.85, 1.6) : 1)
    : a.vaeDecodeGb *
      (m.video && r.frames
        ? ratio * Math.max(0.25, r.frames.framesPerSegment / m.video.maxFramesPerSegment)
        : Math.max(0.25, m.audio ? duration / 60 : pixels / 1048576));
  const capacity = settings.vramBudgetOverrideGb ?? TOTAL_GB;
  const budgetGb = Math.max(0, round(Math.min(capacity, TOTAL_GB) - settings.vramReserveGb));
  const hostBudgetGb = RAM_GB * 0.75;
  const total = (values: number[]) => values.reduce((n, v) => n + v, 0);
  const enc = m.components.filter((c) => c.role === "encoder").map((c) => c.gb);
  const encMax = Math.max(...enc, 0),
    encSum = total(enc),
    encPart = Math.max(encMax * 0.1, 0.3);
  const vae = total(m.components.filter((c) => c.role === "vae").map((c) => c.gb));
  const denoisers = m.components.filter((c) => c.role === "denoiser");
  const fp8Allowed =
    !cpu && !m.noFp8 && settings.allowFp8 && settings.memoryPolicy !== "quality" && denoisers.some((c) => !c.quantized);
  const supported = (Object.keys(levels) as OffloadLevel[]).filter(
    (l) => !(m.video && l === "hybrid") && (!m.allowedLevels || m.allowedLevels.includes(l)),
  );
  const forced = r.strategy.level && supported.includes(r.strategy.level) ? r.strategy.level : null;
  const low = supported.filter((l) => l === "groupOffload" || l === "sequential");
  const order = forced ? [forced] : settings.memoryPolicy === "lowVram" && low.length ? low : supported;
  const strategies = order.flatMap((level) => {
    const speed = settings.memoryPolicy === "speed";
    const variants = !fp8Allowed
      ? [false]
      : r.strategy.fp8 != null
        ? [r.strategy.fp8]
        : forced ||
            (level !== "sequential" &&
              (speed || (settings.memoryPolicy === "auto" && ["modelOffload", "groupOffload"].includes(level))))
          ? speed && level === "groupOffload"
            ? [true, false]
            : [false, true]
          : [false];
    return variants.map((fp8) => {
      const den = denoisers.map((c) => (fp8 && !c.quantized ? c.gb / 2 + 0.15 : c.gb));
      const denMax = Math.max(...den, 0),
        denSum = total(den),
        denPart = Math.max(denMax * 0.12, 0.35);
      const all = encSum + denSum + vae;
      let weights = all,
        host = 0,
        phases = [all + 0.4, all + act, all + decode];
      switch (level) {
        case "hybrid":
          weights = denSum + vae + encPart;
          host = encSum;
          phases = [weights + 0.4, weights + act, weights + decode];
          break;
        case "modelOffload":
          weights = Math.max(denMax, encMax);
          host = all;
          phases = [encMax + 0.4, denMax + act, vae + decode];
          break;
        case "groupOffload":
          weights = denPart + encPart + vae;
          host = denSum + encSum;
          phases = [encPart + vae + 0.4, denPart + vae + act, vae + decode];
          break;
        case "sequential":
          weights = 0.6;
          host = all;
          phases = [0.7, 0.5 + act, 0.4 + decode];
          break;
      }
      const gb = cpu ? [] : phases.map((v) => round(v + 0.45));
      const peakGb = Math.max(0, ...gb),
        hostGb = round(cpu ? all + Math.max(act, decode) : host);
      const fits = peakGb <= budgetGb && hostGb <= hostBudgetGb;
      const speedFactor = levels[level][1] * (fp8 ? 1.04 : 1);
      const estimate = {
        tokens,
        weightsGb: cpu ? 0 : round(weights),
        activationsGb: cpu ? 0 : round(act),
        decodeGb: cpu ? 0 : round(decode),
        peakGb,
        hostGb,
        budgetGb,
        hostBudgetGb,
        totalGb: TOTAL_GB,
        phases: gb.map((value, i) => ({ name: ["encode", "denoise", "decode"][i], gb: value })),
      };
      return { level, fp8, peakGb, fits, speedFactor, estimate };
    });
  });
  const chosen = strategies.find((s) => s.fits) ?? strategies.at(-1)!;
  const { level, fp8, peakGb, fits, estimate, speedFactor } = chosen;
  const notes = [cpu ? "This model runs on the CPU." : "Browser estimates use a simulated 16 GB GPU and 64 GB of system RAM."];
  if (capacity > TOTAL_GB && !cpu) notes.push("The profile is capped by the simulated GPU before the display reserve.");
  if (r.strategy.level && !forced)
    notes.push("Automatic strategy selected because this model does not support the requested strategy.");
  if (!fits) notes.push("Estimated memory exceeds the selected limits. Try a smaller model or reduce the requested size.");
  return {
    level,
    fp8,
    fits,
    vaeTiling: tiling,
    pinMemory: estimate.hostGb <= 0.4 * RAM_GB,
    speedFactor,
    estimate,
    notes,
    summary: cpu
      ? `CPU · ${estimate.hostGb.toFixed(1)} GB RAM`
      : `${levels[level][0]}${fp8 ? " + FP8" : ""} · ${peakGb.toFixed(1)} / ${budgetGb.toFixed(1)} GB`,
    alternatives: strategies.map(({ level, fp8, peakGb, fits, speedFactor }) => ({ level, fp8, peakGb, fits, speedFactor })),
  };
}

function secondsFor(r: NormalizedRequest) {
  return clamp(1.5 + r.steps * 0.07 * (r.frames?.segments ?? 1), 2, 6) * r.count;
}
function estimate(req: GenerationRequest): EstimateView {
  const m = spec(req.modelId),
    warnings: string[] = [];
  const request = normalize(m, req, warnings);
  return {
    request,
    warnings,
    plan: plan(m, request),
    installed: installed.has(m.id),
    loaded: loaded === m.id,
    jobs: m.video ? request.count : 1,
    etaSeconds: secondsFor(request),
  };
}

function random(seed: number, prompt: string) {
  let h = seed | 0;
  for (let i = 0; i < prompt.length; i++) h = Math.imul(h ^ prompt.charCodeAt(i), 16777619);
  return () => ((h = (Math.imul(1664525, h) + 1013904223) | 0) >>> 0) / 4294967296;
}

// Deterministic procedural poster, deliberately distinct from model output.
function art(r: NormalizedRequest, seed: number): string {
  const rand = random(seed, r.modelId + "|" + r.prompt);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1280 / Math.max(r.width, r.height));
  const w = (canvas.width = Math.round(r.width * scale)),
    h = (canvas.height = Math.round(r.height * scale));
  const g = canvas.getContext("2d")!;
  const hue = Math.floor(rand() * 360) + r.guidance * 5,
    accent = hue + 65 + rand() * 70;
  const x = w * (0.25 + rand() * 0.5),
    y = h * (0.32 + rand() * 0.13);
  const radius = Math.min(w, h) * (0.13 + rand() * 0.14);
  const sky = g.createRadialGradient(x, y, 0, x, y, Math.hypot(w, h) * 0.75);
  sky.addColorStop(0, `hsl(${accent},88%,78%)`);
  sky.addColorStop(0.26, `hsl(${hue},62%,32%)`);
  sky.addColorStop(0.68, `hsl(${hue - 20},62%,11%)`);
  sky.addColorStop(1, "#040711");
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#ffffff80";
  for (let i = 0; i < 700; i++) g.fillRect(rand() * w, rand() * h * 0.68, rand() * 1.7, rand() * 1.7);
  const glow = g.createLinearGradient(x, y - radius, x, y + radius);
  glow.addColorStop(0, "#fffce9");
  glow.addColorStop(1, `hsl(${accent},92%,64%)`);
  g.fillStyle = glow;
  g.beginPath();
  g.arc(x, y, radius, 0, Math.PI * 2);
  g.fill();
  const phase = rand() * 8 + Math.log1p(r.steps) * 0.85;
  for (let k = 0; k < 11; k++) {
    g.beginPath();
    g.moveTo(0, h);
    let noise = 0;
    for (let i = 0; i <= w; i++) {
      noise = noise * 0.94 + (rand() - 0.5) * h * 0.004;
      const t = i / w;
      const wave = Math.sin(phase + t * 8 + k * 0.61) * 0.067 + Math.sin(t * 18 + k * 0.27) * 0.025;
      const altitude = 0.53 + k * 0.045 - 0.32 * Math.abs(t - x / w) + wave;
      g.lineTo(i, altitude * h + noise);
    }
    g.lineTo(w, h);
    g.closePath();
    const hills = g.createLinearGradient(0, h * (0.35 + k * 0.04), 0, h);
    hills.addColorStop(0, `hsl(${hue - k * 4},58%,${47 - k * 4}%)`);
    hills.addColorStop(1, "#060819");
    g.fillStyle = hills;
    g.fill();
    g.strokeStyle = `hsla(${accent},90%,78%,0.3)`;
    g.stroke();
  }
  return canvas.toDataURL("image/jpeg", 0.9);
}

// Provide a seekable silent clock for auditioning the UI. The sketch in the
// thumbnail is labelled so it cannot be mistaken for a generated waveform.
function audioPreview(seconds: number, seed: number) {
  const rate = 8000,
    samples = Math.round(seconds * rate);
  const data = new Uint8Array(44 + samples + (samples % 2));
  const view = new DataView(data.buffer);
  const set = (i: number, n: number) => view.setUint32(i, n, true);
  const text = (i: number, s: string) => data.set(new TextEncoder().encode(s), i);
  text(0, "RIFF");
  set(4, data.length - 8);
  text(8, "WAVEfmt ");
  set(16, 16);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  set(24, rate);
  set(28, rate);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  set(40, samples);
  data.fill(128, 44);
  const rand = random(seed, "preview");
  const bars = Array.from({ length: 180 }, (_, i) => {
    const h = 4 + Math.round(rand() * (16 + 42 * Math.sin(i * 0.11) ** 2));
    return `<rect x="${i * 5}" y="${44 - h / 2}" width="3" height="${h}" rx="1.5"/>`;
  }).join("");
  const wave = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 110" preserveAspectRatio="none"><g fill="#66f5cf">${bars}</g><text fill="#ddfff7" x="450" y="101" font-family="sans-serif" font-size="17" text-anchor="middle" letter-spacing="3">SILENT PREVIEW</text></svg>`;
  return {
    path: URL.createObjectURL(new Blob([data], { type: "audio/wav" })),
    thumbPath: "data:image/svg+xml," + encodeURIComponent(wave),
    fileSize: data.length,
  };
}

let running: string | null = null;
let paused = false,
  stopped = false,
  restarts = 0;
let progress: JobProgress | null = null;
let clock: ReturnType<typeof setInterval> | null = null;
let loadedLevel: OffloadLevel | null = "hybrid";
function queue() {
  return { paused, runningJob: running, queued: [...jobs.values()].filter((j) => j.status === "queued").length };
}
function job(id: string) {
  return jobs.get(id) ?? invalid("Job not found.", "NOT_FOUND");
}
function active(j: JobRecord) {
  return j.status === "running" || j.status === "queued";
}
function notify(j: JobRecord) {
  emit("job://updated", j);
  emit("queue://state", queue());
}
function submit(req: GenerationRequest) {
  const e = estimate(req),
    m = spec(req.modelId);
  const prompt = e.request.prompt || e.request.music?.song?.title || e.request.music?.caption || "Untitled";
  const key = channel(m.kind, e.request.task);
  if (e.request.prompt) {
    history.unshift({ prompt: e.request.prompt, channel: key, kind: m.kind });
    if (history.length > 1000) history.pop();
  }
  const added = Array.from({ length: e.jobs }, (_, i) => {
    const request = { ...e.request, seed: e.request.seed + i, count: m.video ? 1 : e.request.count };
    const j: JobRecord = {
      id: uid(),
      createdAt: now(),
      status: "queued",
      modelId: m.id,
      kind: m.kind,
      task: request.task,
      prompt,
      request,
      plan: e.plan,
      priority: request.priority,
      attempt: 0,
      progress: 0,
      assetIds: [],
    };
    jobs.set(j.id, j);
    notify(j);
    return j;
  });
  setTimeout(pump, 0);
  return added;
}
function outputs(j: JobRecord) {
  const r = j.request;
  const result = Array.from({ length: r.count }, (_, i): AssetRecord => {
    const seed = r.seed + i;
    const durationS = r.frames?.seconds ?? r.audioSeconds;
    const poster = j.kind === "audio" ? "" : art(r, seed);
    const media = poster
      ? { path: poster, thumbPath: poster, fileSize: Math.floor(poster.length * 0.75) }
      : audioPreview(durationS ?? 1, seed);
    return {
      id: uid(),
      jobId: j.id,
      createdAt: now(),
      kind: j.kind,
      ...media,
      width: r.width || null,
      height: r.height || null,
      frames: r.frames?.totalFrames,
      fps: r.frames?.fps,
      durationS,
      modelId: j.modelId,
      task: j.task,
      prompt: j.prompt,
      seed,
      request: { request: r, plan: j.plan?.summary },
      favorite: false,
    };
  });
  for (const a of result) {
    assets.unshift(a);
    emit("asset://created", a);
  }
  return result.map((a) => a.id);
}
function finish(j: JobRecord, status: "completed" | "cancelled" | "failed") {
  if (running === j.id) {
    if (clock !== null) clearInterval(clock);
    clock = null;
    running = null;
    progress = null;
  }
  j.status = status;
  j.stage = status;
  j.finishedAt = now();
  if (j.startedAt) j.durationS = (Date.now() - Date.parse(j.startedAt)) / 1000;
  if (status === "completed") {
    j.progress = 1;
    j.peakVramGb = j.plan?.estimate.peakGb;
  }
  notify(j);
  log(`Simulation ${j.id.slice(0, 8)} ${status}.`);
  setTimeout(pump, 0);
}
function pump() {
  if (running || paused || runtime.setup.running) return;
  const affinity = (j: JobRecord) => Number(settings.smartBatching && j.modelId === loaded);
  const j = [...jobs.values()]
    .filter((j) => j.status === "queued")
    .sort((a, b) => b.priority - a.priority || affinity(b) - affinity(a) || a.createdAt.localeCompare(b.createdAt))[0];
  if (!j) return;
  const r = j.request;
  j.plan = plan(spec(j.modelId), r);
  running = j.id;
  loaded = j.modelId;
  loadedLevel = j.plan.level;
  stopped = false;
  j.status = "running";
  j.startedAt = now();
  j.stage = "preparing";
  notify(j);
  emit("worker://status", worker());
  emit("model://changed", j.modelId);
  const start = performance.now(),
    seconds = secondsFor(r);
  const segments = r.frames?.segments ?? 1 + (r.music?.song?.passes.length ?? 0);
  const steps = r.steps * segments * r.count;
  clock = setInterval(() => {
    const elapsedSeconds = (performance.now() - start) / 1000;
    const fraction = Math.min(1, elapsedSeconds / seconds);
    const n = Math.min(steps - 1, Math.floor(fraction * steps));
    j.progress = fraction;
    j.stage = fraction < 0.1 ? "preparing" : fraction < 0.95 ? "simulating" : "encoding preview";
    progress = {
      jobId: j.id,
      stage: j.stage,
      fraction,
      elapsedSeconds,
      etaSeconds: Math.max(0, seconds - elapsedSeconds),
      itPerSec: steps / seconds,
      step: (n % r.steps) + 1,
      steps: r.steps,
      segment: (Math.floor(n / r.steps) % segments) + 1,
      segments,
      item: Math.floor(n / (r.steps * segments)) + 1,
      items: r.count,
    };
    emit("job://progress", progress);
    if (fraction < 1) return;
    try {
      j.assetIds = outputs(j);
      finish(j, "completed");
    } catch (error) {
      j.errorMessage = error instanceof Error ? error.message : "Failed to create browser preview.";
      finish(j, "failed");
    }
  }, 100);
}

let downloadTimer: ReturnType<typeof setInterval> | null = null;
function startNextDownload() {
  if (downloadTimer !== null) return;
  const d = [...downloads.values()].find((d) => d.phase === "queued");
  if (!d) return;
  d.phase = "downloading";
  d.bytesPerSec = d.totalBytes / 4;
  emit("model://download", d);
  const start = performance.now();
  downloadTimer = setInterval(() => {
    const pct = Math.min(1, (performance.now() - start) / 4000);
    d.downloadedBytes = Math.round(pct * d.totalBytes);
    d.filesDone = Math.floor(pct * d.filesTotal);
    d.etaSeconds = 4 * (1 - pct);
    if (pct === 1) {
      installed.set(d.modelId, now());
      endDownload(d, "done");
    } else emit("model://download", d);
  }, 150);
}
function endDownload(d: DownloadState, phase: "cancelled" | "done") {
  if (d.phase === "downloading" && downloadTimer !== null) {
    clearInterval(downloadTimer);
    downloadTimer = null;
  }
  downloads.delete(d.modelId);
  emit("model://download", { ...d, phase, bytesPerSec: 0, etaSeconds: null });
  emit("model://changed", d.modelId);
  startNextDownload();
}

function gpu(): GpuSnapshot {
  const active = running ? job(running).plan?.estimate : null;
  const busy = !!active?.peakGb;
  const usedGb = round(Math.min(TOTAL_GB, 1.1 + (active?.peakGb ?? (loaded === "flux2-klein-4b" ? 8.2 : 0))));
  return {
    available: true,
    index: 0,
    name: "NVIDIA GeForce RTX 4090 Laptop GPU",
    driver: "595.79",
    cudaDriver: "13.1",
    totalGb: TOTAL_GB,
    usedGb,
    freeGb: round(TOTAL_GB - usedGb),
    utilPct: busy ? 96 : 2,
    memUtilPct: busy ? 70 : 1,
    tempC: busy ? 74 : 46,
    powerW: busy ? 148 : 18,
    powerLimitW: 175,
    ramTotalGb: RAM_GB,
    ramUsedGb: Math.min(RAM_GB, 12 + (active?.hostGb ?? 0)),
  };
}
const telemetry = setInterval(() => emit("gpu://telemetry", gpu()), 1000);
const runtime: RuntimeStatus = {
  state: "ready",
  pythonPath: "browser-preview",
  managed: false,
  doctor: { device: "Simulated GPU", cudaAvailable: false, warnings: ["Open the desktop app for local inference."] },
  message: "Browser preview uses simulated jobs and silent audio.",
  setup: { running: false, step: 0, total: 5, label: "" },
  uvAvailable: false,
};
const worker = (): WorkerStatus => ({
  state: stopped ? "stopped" : "ready",
  info: { device: "Simulated GPU", vramTotalGb: TOTAL_GB, loadedModel: loaded, loadedLevel, restarts, simulation: true },
});
let setupTimer: ReturnType<typeof setInterval> | null = null;
function stopSetup(cancelled: boolean) {
  if (setupTimer !== null) clearInterval(setupTimer);
  setupTimer = null;
  runtime.state = "ready";
  runtime.setup = { ...runtime.setup, running: false, finishedAt: now(), label: cancelled ? "Cancelled" : "Preview ready" };
  emit("runtime://status", runtime);
  pump();
}

function selectFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.oncancel = () => resolve([]);
    input.click();
  });
}
export async function pickImages(multiple = true): Promise<string[]> {
  const files = await selectFiles("image/png,image/jpeg,image/webp,image/bmp", multiple);
  return Promise.all(
    files.slice(0, 10).map(
      (file) =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error("Unable to read the selected image."));
          reader.onload = () => resolve(String(reader.result));
          reader.readAsDataURL(file);
        }),
    ),
  );
}
const importedAudio = new Set<string>();
export async function pickAudio(): Promise<string | null> {
  const [file] = await selectFiles("audio/*", false);
  if (!file) return null;
  const url = URL.createObjectURL(file);
  importedAudio.add(url);
  return url;
}
function freeAsset(a: AssetRecord) {
  if (a.path.startsWith("blob:")) URL.revokeObjectURL(a.path);
}
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    clearInterval(telemetry);
    for (const timer of [clock, setupTimer, downloadTimer]) if (timer !== null) clearInterval(timer);
    assets.forEach(freeAsset);
    importedAudio.forEach((url) => URL.revokeObjectURL(url));
  });

type Args = {
  id: string;
  request: GenerationRequest;
  paused: boolean;
  priority: number;
  limit?: number;
  source?: string;
  modelId: string;
  song: SongRequest;
  query?: AssetQuery;
  favorite: boolean;
  assetId: string;
  kind?: string;
  patch: Partial<Settings>;
  path: string;
};
function dispatch(cmd: string, a: Args): unknown {
  switch (cmd) {
    case "app_info":
      return {
        version: "2.0.0",
        platform: "browser",
        arch: "preview",
        outputsDir: "In-memory browser session",
        debug: true,
        paths: {
          dataDir: "",
          configDir: "",
          logsDir: "",
          dbPath: "",
          runtimeDir: "",
          installsDir: "",
          defaultOutputsDir: "",
          workerDir: "",
          inputsDir: "",
        },
      };
    case "gpu_snapshot":
      return gpu();
    case "worker_status":
      return worker();
    case "worker_restart":
    case "worker_stop":
    case "worker_unload":
      if (running) invalid("Wait for the running job to finish first.");
      stopped = cmd === "worker_stop" || (cmd === "worker_unload" && stopped);
      if (cmd === "worker_restart") restarts++;
      loaded = null;
      loadedLevel = null;
      emit("worker://status", worker());
      emit("model://changed", "*");
      log(`Preview worker ${cmd.slice(7)}.`);
      return;
    case "runtime_check":
      runtime.checkedAt = now();
      emit("runtime://status", runtime);
      return runtime;
    case "runtime_status":
      return runtime;
    case "runtime_setup": {
      if (setupTimer !== null || running) invalid("Wait for the current operation to finish.");
      const labels = ["Starting preview", "Checking preview", "Preparing catalog", "Testing queue", "Checking settings"];
      runtime.state = "installing";
      runtime.setup = { running: true, step: 0, total: labels.length, label: labels[0] };
      emit("runtime://status", runtime);
      setupTimer = setInterval(() => {
        const step = ++runtime.setup.step;
        if (step === labels.length) return stopSetup(false);
        runtime.setup.label = labels[step];
        emit("runtime://status", runtime);
      }, 500);
      return;
    }
    case "runtime_cancel_setup":
      if (setupTimer !== null) stopSetup(true);
      return;
    case "list_models":
      return models();
    case "reload_catalog":
      emit("model://changed", "*");
      return;
    case "download_model": {
      const model = spec(a.id);
      if (downloads.has(a.id)) invalid("This model is already downloading.");
      const d: DownloadState = {
        modelId: model.id,
        phase: "queued",
        totalBytes: Math.round(model.downloadGb * 1e9),
        downloadedBytes: 0,
        filesDone: 0,
        filesTotal: Math.max(1, model.sources.length),
        bytesPerSec: 0,
        message: "Simulated download",
      };
      downloads.set(a.id, d);
      emit("model://download", d);
      startNextDownload();
      return;
    }
    case "cancel_download": {
      const d = downloads.get(a.id);
      if (d) endDownload(d, "cancelled");
      return;
    }
    case "delete_model": {
      if (running && job(running).modelId === a.id) invalid("The model is busy rendering.");
      if (downloads.has(a.id)) invalid("Cancel the download before removing this model.");
      const freed = installed.delete(a.id) ? Math.round(spec(a.id).downloadGb * 1e9) : 0;
      if (loaded === a.id) {
        loaded = null;
        loadedLevel = null;
        emit("worker://status", worker());
      }
      emit("model://changed", a.id);
      return freed;
    }
    case "estimate_job":
      return estimate(a.request);
    case "plan_song":
      return planSong(spec(a.modelId), a.song);
    case "submit_job":
      return submit(a.request);
    case "cancel_job": {
      const j = job(a.id);
      if (active(j)) finish(j, "cancelled");
      return;
    }
    case "retry_job": {
      const j = job(a.id);
      if (!["failed", "cancelled"].includes(j.status)) invalid("Only failed or cancelled jobs can be retried.");
      Object.assign(j, {
        status: "queued",
        stage: null,
        startedAt: null,
        finishedAt: null,
        durationS: null,
        errorMessage: null,
        progress: 0,
      });
      j.attempt++;
      notify(j);
      setTimeout(pump, 0);
      return;
    }
    case "set_job_priority": {
      const j = job(a.id);
      if (j.status !== "queued") invalid("Only queued jobs can change priority.");
      j.priority = clamp(a.priority, -100, 100);
      notify(j);
      return;
    }
    case "delete_job":
      if (active(job(a.id))) invalid("Cancel the job before deleting it.");
      jobs.delete(a.id);
      return;
    case "clear_finished_jobs": {
      const size = jobs.size;
      for (const [id, j] of jobs) if (!active(j)) jobs.delete(id);
      return size - jobs.size;
    }
    case "list_jobs":
      return [...jobs.values()].reverse().slice(0, a.limit ?? 300);
    case "job_progress":
      return progress;
    case "set_queue_paused":
      paused = a.paused;
      emit("queue://state", queue());
      if (!paused) setTimeout(pump, 0);
      return;
    case "queue_state":
      return queue();
    case "list_assets": {
      const q = a.query ?? {},
        offset = q.offset ?? 0;
      return assets
        .filter(
          (x) =>
            (!q.kind || x.kind === q.kind) &&
            (!q.modelId || x.modelId === q.modelId) &&
            (!q.favoritesOnly || x.favorite) &&
            (!q.search || x.prompt?.toLowerCase().includes(q.search.trim().toLowerCase())),
        )
        .slice(offset, offset + (q.limit ?? 200));
    }
    case "set_favorite": {
      const asset = assets.find((x) => x.id === a.id) ?? invalid("Asset not found.", "NOT_FOUND");
      asset.favorite = a.favorite;
      return;
    }
    case "delete_asset": {
      const i = assets.findIndex((x) => x.id === a.id);
      if (i >= 0) freeAsset(assets.splice(i, 1)[0]);
      return;
    }
    case "library_stats":
      return {
        total: assets.length,
        images: assets.filter((x) => x.kind === "image").length,
        videos: assets.filter((x) => x.kind === "video").length,
      };
    case "extract_frame":
      return assets.find((x) => x.id === a.assetId && x.kind === "video")?.thumbPath ?? invalid("Preview poster not found.");
    case "import_image":
      if (!/^(data:image\/(png|jpeg|webp|bmp);base64,|\/examples\/[\w-]+\.webp$)/i.test(a.path))
        invalid("Select a PNG, JPEG, WebP or BMP image.");
      return a.path;
    case "import_audio":
      if (!importedAudio.has(a.path) && !assets.some((x) => x.kind === "audio" && x.path === a.path))
        invalid("Choose a source track in this tab.");
      return a.path;
    case "prompt_history":
      return [...new Set(history.filter((h) => !a.kind || a.kind === h.kind || a.kind === h.channel).map((h) => h.prompt))].slice(
        0,
        40,
      );
    case "get_settings":
      return settings;
    case "update_settings": {
      if (a.patch.simulationMode === false) invalid("Local inference requires the desktop app.", "PREVIEW");
      settings = { ...settings, ...a.patch, simulationMode: true };
      settings.vramReserveGb = clamp(settings.vramReserveGb, 0, 8);
      const size = settings.vramBudgetOverrideGb;
      settings.vramBudgetOverrideGb = size && size > 1 ? Math.min(size, 256) : null;
      return settings;
    }
    case "hf_token_status":
      return { present: false, hint: null };
    case "set_hf_token":
    case "clear_hf_token":
    case "verify_hf_token":
      invalid("Credentials are only supported in the desktop app. The browser preview has no credential vault.", "PREVIEW");
    case "get_logs":
      return logs.filter((x) => !a.source || x.source === a.source).slice(-(a.limit ?? 500));
    default:
      invalid("Open the desktop app to use this action. Browser simulation has no local filesystem or media encoder.", "PREVIEW");
  }
}

// Match the desktop IPC boundary. The renderer always receives snapshots,
// never references to mutable jobs, assets, downloads or runtime state.
export async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return structuredClone(dispatch(cmd, structuredClone(args) as Args)) as T;
}
