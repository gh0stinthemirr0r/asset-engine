import { create } from "zustand";
import { api, on, toAppError } from "./lib/api";
import { category, channel, examples, labels, prompts, voiceDefaults, type Channel } from "./lib/studio";
import { emptySong } from "./lib/songs";
import type {
  MusicStyle,
  VoiceSettings,
  NormalizedRequest,
  SongRequest,
  AppInfo,
  AssetRecord,
  DownloadState,
  EstimateView,
  GenerationRequest,
  GpuSnapshot,
  JobNotice,
  JobProgress,
  JobRecord,
  LogLine,
  MediaKind,
  ModelView,
  QueueState,
  RuntimeStatus,
  Settings,
  StrategyOverride,
  TokenStatus,
  WorkerStatus,
} from "./lib/types";

export type SettingsTab = "runtime" | "performance" | "storage" | "access" | "interface" | "diagnostics";
export type View = "create" | "queue" | "library" | "models" | "settings";

export interface Toast {
  id: number;
  tone: "info" | "ok" | "warn" | "bad";
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
}

export interface ModeParams {
  voice: VoiceSettings;
  modelId: string;
  aspect: string;
  tier: string;
  steps: number;
  guidance: number;
  guidance2: number | null;
  seconds: number;
  count: number;
  seed: number;
  seedLocked: boolean;
  negativePrompt: string;
  useNegative: boolean;
  custom: { width: number; height: number } | null;
  strategy: StrategyOverride;
  preset: string | null;
  audio: boolean;
  music: MusicState;
}

export type MusicTask = "t2m" | "cover" | "repaint";

export interface MusicState {
  task: MusicTask;
  lyrics: string;
  instrumental: boolean;
  bpm: number | null;
  keyscale: string | null;
  timeSignature: number | null;
  vocalLanguage: string;
  shift: number;
  cfgStart: number;
  cfgEnd: number;
  source: { path: string; name: string; duration?: number | null; assetId?: string | null } | null;
  repaintStart: number;
  repaintEnd: number;
  coverStrength: number;
  outputFormat: "wav" | "flac" | "mp3";
  style: MusicStyle;
  /** Advanced: build a song from SIGNATURE's scaffolding. */
  advanced: boolean;
  song: SongRequest;
}

export const emptyStyle = (): MusicStyle => ({ genres: [], instruments: [], moods: [], production: [], vocals: [] });

export function hasStyle(s?: MusicStyle | null) {
  return (
    !!s &&
    (s.genres?.length ?? 0) +
      (s.instruments?.length ?? 0) +
      (s.moods?.length ?? 0) +
      (s.production?.length ?? 0) +
      (s.vocals?.length ?? 0) >
      0
  );
}

export const defaultMusic = (): MusicState => ({
  task: "t2m",
  lyrics: "",
  instrumental: false,
  bpm: null,
  keyscale: null,
  timeSignature: null,
  vocalLanguage: "en",
  shift: 3,
  cfgStart: 0,
  cfgEnd: 1,
  source: null,
  repaintStart: 0,
  repaintEnd: 10,
  coverStrength: 1,
  outputFormat: "wav",
  style: emptyStyle(),
  advanced: false,
  song: emptySong(),
});

export interface CreateState {
  mode: MediaKind;
  prompt: string;
  drafts: Partial<Record<Channel, { prompt: string; params: ModeParams }>>;
  params: Record<MediaKind, ModeParams | null>;
  refs: Record<MediaKind, string[]>;
  extendFrom: AssetRecord | null;
  estimate: EstimateView | null;
  estimateError: string | null;
  focusAssetId: string | null;
  lastJobId: string | null;
  /// Modes showing a blank canvas after "New" instead of the latest result.
  blank: Partial<Record<MediaKind, boolean>>;
}

interface Store {
  booted: boolean;
  view: View;
  settingsTab: SettingsTab;
  modelFilter: string;
  appInfo: AppInfo | null;
  gpu: GpuSnapshot | null;
  worker: WorkerStatus | null;
  runtime: RuntimeStatus | null;
  queue: QueueState;
  settings: Settings | null;
  token: TokenStatus;
  models: ModelView[];
  downloads: Record<string, DownloadState>;
  jobs: Record<string, JobRecord>;
  progress: Record<string, JobProgress>;
  assets: AssetRecord[];
  logs: LogLine[];
  toasts: Toast[];
  lightbox: string | null;
  create: CreateState;

  boot: () => Promise<void>;
  bootOnce: () => Promise<void>;
  setView: (v: View, target?: string) => void;
  toast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
  refreshModels: () => Promise<void>;
  refreshAssets: () => Promise<void>;
  refreshJobs: () => Promise<void>;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  setLightbox: (id: string | null) => void;

  switchChannel: (channel: Channel, modelId?: string) => void;
  recall: (req: NormalizedRequest) => void;
  setMode: (m: MediaKind) => void;
  setPrompt: (p: string) => void;
  setModel: (kind: MediaKind, id: string) => void;
  patchParams: (patch: Partial<ModeParams>) => void;
  applyPreset: (presetId: string) => void;
  setRefs: (kind: MediaKind, refs: string[]) => void;
  addRefs: (kind: MediaKind, refs: string[]) => Promise<void>;
  setExtendFrom: (a: AssetRecord | null) => void;
  buildRequest: () => GenerationRequest | null;
  runEstimate: () => Promise<void>;
  generate: () => Promise<void>;
  useAssetAs: (asset: AssetRecord, as: "animate" | "edit" | "extend" | "lastFrame" | "remix" | "cover" | "repaint") => Promise<void>;
  patchMusic: (patch: Partial<MusicState>) => void;
  patchSong: (patch: Partial<SongRequest>) => void;
  /** Blank canvas and empty inputs for the current mode; model and settings stay. */
  newGeneration: () => void;
  /** Show one result on the stage, or the latest when `id` is null. */
  focusAsset: (id: string | null) => void;
  /** New take of one section of a song; the rest of the song is kept. */
  regenerateSection: (asset: AssetRecord, index: number) => Promise<void>;
  /** Swap in a renamed/moved asset and repoint inputs that used its old path. */
  assetFileChanged: (asset: AssetRecord, previousPath: string) => void;
}

let toastSeq = 1;

export function modelDefaults(m: ModelView, prev?: ModeParams | null): ModeParams {
  const keepAspect = prev && m.resolutions.some((r) => r.aspect === prev.aspect) ? prev.aspect : m.defaults.aspect;
  const a = m.audio;
  const seconds = a
    ? Math.min(a.maxSeconds, Math.max(a.minSeconds, prev?.seconds && prev.seconds >= a.minSeconds ? prev.seconds : a.defaultSeconds))
    : (prev?.seconds ?? m.defaults.seconds ?? 5);
  const music = { ...defaultMusic(), ...(prev?.music ?? {}) };
  music.style = { ...emptyStyle(), ...(prev?.music?.style ?? {}) };
  music.song = { ...emptySong(), ...(prev?.music?.song ?? {}) };
  if (!m.features.lyrics) {
    music.advanced = false;
    music.instrumental = true;
  }
  if (!m.tasks.includes(music.task)) music.task = "t2m";
  if (m.features.shift) music.shift = Number(m.options?.shift ?? music.shift ?? 3);
  return {
    modelId: m.id,
    voice: voiceDefaults(m),
    aspect: keepAspect,
    tier: m.defaults.tier,
    steps: m.defaults.steps,
    guidance: m.defaults.guidance,
    guidance2: m.defaults.guidance2 ?? null,
    seconds,
    count: prev?.count ?? m.defaults.count ?? 1,
    seed: prev?.seed ?? Math.floor(Math.random() * 2 ** 32),
    seedLocked: prev?.seedLocked ?? false,
    negativePrompt: m.defaults.negativePrompt ?? "",
    useNegative: true,
    custom: null,
    strategy: {},
    audio: prev?.audio ?? true,
    music,
    preset: m.presets.find((p) => p.tier === m.defaults.tier && p.steps === m.defaults.steps)?.id ?? null,
  };
}

function pickModel(models: ModelView[], kind: MediaKind): ModelView | undefined {
  const of = models.filter((m) => m.kind === kind && (kind !== "audio" || category(m) === "music"));
  return (
    of.find((m) => m.installed && m.tier === "recommended") ??
    of.find((m) => m.installed) ??
    of.find((m) => m.tier === "recommended") ??
    of[0]
  );
}

const PERSIST_KEY = "asset-engine.create.v1";

function loadPersisted(): Partial<CreateState> {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw);
    const params = { image: null, video: null, audio: null, ...(v.params ?? {}) };
    // Older sessions predate some music fields (e.g. `style`); fill them in.
    for (const k of ["image", "video", "audio"] as const) {
      const p = params[k];
      if (p)
        params[k] = {
          ...p,
          music: {
            ...defaultMusic(),
            ...(p.music ?? {}),
            style: { ...emptyStyle(), ...(p.music?.style ?? {}) },
            song: { ...emptySong(), ...(p.music?.song ?? {}) },
          },
        };
    }
    return {
      mode: ["image", "audio", "video"].includes(v.mode) ? v.mode : "image",
      prompt: v.prompt ?? "",
      drafts: v.drafts ?? {},
      params,
    };
  } catch {
    return {};
  }
}

let bootPromise: Promise<void> | null = null;
let estimateTimer: number | undefined;
let estimateSeq = 0;

export const useStore = create<Store>((set, get) => ({
  booted: false,
  view: "create",
  settingsTab: "runtime",
  modelFilter: "",
  appInfo: null,
  gpu: null,
  worker: null,
  runtime: null,
  queue: { paused: false, queued: 0, runningJob: null },
  settings: null,
  token: { present: false },
  models: [],
  downloads: {},
  jobs: {},
  progress: {},
  assets: [],
  logs: [],
  toasts: [],
  lightbox: null,
  create: {
    mode: "image",
    prompt: examples[0].prompt,
    drafts: {},
    params: { image: null, video: null, audio: null },
    refs: { image: [], video: [], audio: [] },
    extendFrom: null,
    estimate: null,
    estimateError: null,
    focusAssetId: null,
    lastJobId: null,
    blank: {},
    ...loadPersisted(),
  },

  async boot() {
    // StrictMode mounts effects twice in development; subscribe exactly once.
    if (bootPromise) return bootPromise;
    bootPromise = get().bootOnce();
    return bootPromise;
  },

  async bootOnce() {
    const [appInfo, gpu, worker, runtime, queue, settings, token, models, jobs, assets, logs] = await Promise.all([
      api.appInfo(),
      api.gpu(),
      api.workerStatus(),
      api.runtimeStatus(),
      api.queueState(),
      api.getSettings(),
      api.tokenStatus().catch(() => ({ present: false })),
      api.listModels(),
      api.listJobs(),
      api.listAssets({ limit: 400 }),
      api.logs(400),
    ]);
    const jobMap = Object.fromEntries(jobs.map((j) => [j.id, j]));
    set((s) => {
      const params = { ...s.create.params };
      for (const kind of ["image", "video", "audio"] as MediaKind[]) {
        const p = params[kind];
        const m = (p && models.find((x) => x.id === p.modelId)) || pickModel(models, kind);
        params[kind] = m ? (p && p.modelId === m.id ? { ...modelDefaults(m), ...p } : modelDefaults(m, p)) : null;
      }
      if (!s.create.params.image && params.image && !assets.length) params.image.aspect = "16:9";
      return {
        booted: true,
        appInfo,
        gpu,
        worker,
        runtime,
        queue,
        settings,
        token,
        models,
        jobs: jobMap,
        assets,
        logs,
        create: { ...s.create, params, prompt: !s.create.params.image && assets.length ? "" : s.create.prompt },
      };
    });
    const live = await api.jobProgress().catch(() => null);
    if (live) set((s) => ({ progress: { ...s.progress, [live.jobId]: live } }));

    on<GpuSnapshot>("gpu://telemetry", (gpu) => set({ gpu }));
    on<WorkerStatus>("worker://status", (worker) => {
      set({ worker });
    });
    on<RuntimeStatus>("runtime://status", (runtime) => set({ runtime }));
    on<QueueState>("queue://state", (queue) => set({ queue }));
    on<LogLine>("worker://log", (l) => set((s) => ({ logs: [...s.logs.slice(-1500), l] })));
    on<LogLine>("runtime://log", (l) => set((s) => ({ logs: [...s.logs.slice(-1500), l] })));
    on<JobRecord>("job://updated", (job) => {
      const prev = get().jobs[job.id];
      set((s) => {
        const progress = { ...s.progress };
        if (job.status !== "running") delete progress[job.id];
        return { jobs: { ...s.jobs, [job.id]: job }, progress };
      });
      if (prev && prev.status !== job.status) {
        if (job.status === "completed") {
          const n = job.assetIds.length;
          get().toast({
            tone: "ok",
            title:
              job.kind === "audio"
                ? labels[channel(job.kind, job.task)] + " ready"
                : job.kind === "video"
                  ? "Video ready"
                  : n > 1
                    ? `${n} images ready`
                    : "Image ready",
            body: `${job.prompt.slice(0, 80)}${job.prompt.length > 80 ? "…" : ""} · ${(job.durationS ?? 0).toFixed(1)}s`,
            action: job.assetIds[0] ? { label: "Open", run: () => get().setLightbox(job.assetIds[0]) } : undefined,
          });
        } else if (job.status === "failed") {
          get().toast({ tone: "bad", title: "Generation failed", body: job.errorMessage ?? "Unknown error" });
        }
      }
    });
    on<JobProgress>("job://progress", (p) => set((s) => ({ progress: { ...s.progress, [p.jobId]: p } })));
    on<JobNotice>("job://notice", (n) =>
      get().toast({
        tone: n.kind === "worker-crash" ? "bad" : "warn",
        title: n.kind === "oom-retry" ? "Adjusting memory strategy" : "Notice",
        body: n.message,
      }),
    );
    on<AssetRecord>("asset://created", (a) =>
      set((s) => ({
        assets: [a, ...s.assets.filter((x) => x.id !== a.id)],
        create:
          s.create.mode === a.kind && (a.kind !== "audio" || a.modelId === s.create.params.audio?.modelId)
            ? { ...s.create, focusAssetId: a.id, blank: { ...s.create.blank, [a.kind]: false } }
            : s.create,
      })),
    );
    // A renamed or moved file: update the library and anything that points at the old path.
    on<{ asset: AssetRecord; previousPath: string }>("asset://updated", ({ asset, previousPath }) =>
      get().assetFileChanged(asset, previousPath),
    );
    on<DownloadState>("model://download", (d) => {
      set((s) => ({ downloads: { ...s.downloads, [d.modelId]: d } }));
      if (d.phase === "done") {
        get().toast({ tone: "ok", title: "Model installed", body: get().models.find((m) => m.id === d.modelId)?.name });
        get().refreshModels();
      } else if (d.phase === "failed") {
        get().toast({ tone: "bad", title: "Download failed", body: d.message ?? undefined });
      }
    });
    on<string>("model://changed", () => get().refreshModels());
    get().runEstimate();
  },

  setView: (view, target) =>
    set({
      view,
      settingsTab: view === "settings" ? ((target as SettingsTab) ?? "runtime") : "runtime",
      modelFilter: view === "models" ? (target ?? "") : "",
      lightbox: null,
    }),

  toast(t) {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
    window.setTimeout(() => get().dismissToast(id), t.tone === "bad" ? 9000 : t.action ? 10000 : 5200);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  async refreshModels() {
    const models = await api.listModels();
    set((s) => {
      const params = { ...s.create.params };
      for (const kind of ["image", "video", "audio"] as MediaKind[]) {
        if (!params[kind] || !models.some((m) => m.id === params[kind]?.modelId)) {
          const m = pickModel(models, kind);
          if (m) params[kind] = modelDefaults(m);
        }
      }
      return { models, create: { ...s.create, params } };
    });
    get().runEstimate();
  },
  async refreshAssets() {
    set({ assets: await api.listAssets({ limit: 400 }) });
  },
  async refreshJobs() {
    const jobs = await api.listJobs();
    set({ jobs: Object.fromEntries(jobs.map((j) => [j.id, j])) });
  },
  async saveSettings(patch) {
    try {
      const settings = await api.updateSettings(patch);
      set({ settings });
      get().runEstimate();
    } catch (e) {
      get().toast({ tone: "bad", title: "Could not save settings", body: toAppError(e).message });
    }
  },
  setLightbox: (lightbox) => set({ lightbox }),

  setMode(mode) {
    const current = get().models.find((x) => x.id === get().create.params[mode]?.modelId);
    get().switchChannel(current ? category(current) : channel(mode));
  },
  switchChannel(next, modelId) {
    const { create: c, models, toast } = get();
    const current = c.params[c.mode];
    const from = models.find((x) => x.id === current?.modelId);
    const prev = from ? category(from) : channel(c.mode);
    const group = models.filter((m) => category(m) === next);
    const draft = c.drafts[next];
    const kind = group[0]?.kind;
    const saved = prev === next ? current : (draft?.params ?? c.params[kind]);
    const model =
      group.find((x) => x.id === (modelId ?? saved?.modelId)) ??
      group.find((x) => x.installed && x.tier === "recommended") ??
      group.find((x) => x.installed) ??
      group.find((x) => x.tier === "recommended") ??
      group[0];
    if (!model) return toast({ tone: "warn", title: "No models available for " + labels[next] });
    const keep = group.some((m) => m.id === saved?.modelId) ? saved : null;
    const p = keep && keep.modelId === model.id ? keep : modelDefaults(model, keep);
    const drafts = { ...c.drafts };
    if (current && prev !== next) drafts[prev] = { prompt: c.prompt, params: current };
    delete drafts[next];
    const refs = c.refs[kind].slice(0, model.features.maxRefImages);
    set({
      create: {
        ...c,
        mode: kind,
        drafts,
        prompt: prev === next ? c.prompt : (draft?.prompt ?? prompts[next][0]),
        params: { ...c.params, [kind]: p },
        refs: { ...c.refs, [kind]: refs },
        extendFrom: kind === "video" && !model.video?.chainable ? null : c.extendFrom,
        estimate: null,
        estimateError: null,
        focusAssetId: prev === next ? c.focusAssetId : null,
      },
    });
    persist();
    get().runEstimate();
  },
  recall(r) {
    const m = get().models.find((x) => x.id === r.modelId);
    if (!m) return get().toast({ tone: "warn", title: "The original model is no longer in the catalog" });
    get().switchChannel(category(m), m.id);
    const rm = r.music;
    const base = modelDefaults(m);
    const mu: MusicState = rm
      ? {
          ...base.music,
          task: r.task === "cover" || r.task === "repaint" ? r.task : "t2m",
          lyrics: rm.lyrics ?? "",
          instrumental: rm.instrumental,
          bpm: rm.bpm ?? null,
          keyscale: rm.keyscale ?? null,
          timeSignature: rm.timeSignature ?? null,
          vocalLanguage: rm.vocalLanguage ?? "en",
          shift: rm.shift ?? base.music.shift,
          cfgStart: rm.cfgInterval?.[0] ?? 0,
          cfgEnd: rm.cfgInterval?.[1] ?? 1,
          source: rm.sourceAudio ? { path: rm.sourceAudio, name: "Original source" } : null,
          repaintStart: rm.repaintStart ?? 0,
          repaintEnd: rm.repaintEnd ?? 10,
          coverStrength: rm.coverStrength ?? 1,
          outputFormat: (rm.outputFormat as MusicState["outputFormat"]) ?? "wav",
          style: { ...emptyStyle(), ...rm.style },
          advanced: !!rm.song?.request,
          song: { ...emptySong(), ...rm.song?.request },
        }
      : base.music;
    const p: ModeParams = {
      ...base,
      music: mu,
      voice: r.voice ?? base.voice,
      seed: r.seed,
      seedLocked: true,
      steps: r.steps,
      guidance: r.guidance,
      guidance2: r.guidance2 ?? null,
      count: r.count,
      audio: r.audio ?? true,
      strategy: r.strategy ?? {},
      seconds: r.frames?.seconds ?? r.audioSeconds ?? base.seconds,
      negativePrompt: r.negativePrompt ?? "",
      useNegative: !!r.negativePrompt,
      aspect: r.aspect && r.aspect !== "custom" ? r.aspect : base.aspect,
      tier: r.tier ?? base.tier,
      preset: null,
      custom: r.aspect === "custom" ? { width: r.width, height: r.height } : null,
    };
    set((s) => ({
      view: "create",
      lightbox: null,
      create: {
        ...s.create,
        prompt: r.prompt,
        params: { ...s.create.params, [m.kind]: p },
        refs: { ...s.create.refs, [m.kind]: r.images ?? [] },
        extendFrom: m.kind === "video" ? (s.assets.find((a) => a.id === r.extendFrom?.assetId) ?? null) : s.create.extendFrom,
      },
    }));
    persist();
    get().runEstimate();
  },
  setPrompt(prompt) {
    set((s) => ({ create: { ...s.create, prompt } }));
    persist();
    get().runEstimate();
  },
  setModel(kind, id) {
    const m = get().models.find((x) => x.id === id);
    if (m && m.kind === kind) get().switchChannel(category(m), m.id);
  },
  newGeneration() {
    const before = get().create;
    const mode = before.mode;
    const p = before.params[mode];
    set((s) => ({
      create: {
        ...s.create,
        prompt: "",
        refs: { ...s.create.refs, [mode]: [] },
        extendFrom: mode === "video" ? null : s.create.extendFrom,
        focusAssetId: null,
        blank: { ...s.create.blank, [mode]: true },
        params: p
          ? {
              ...s.create.params,
              [mode]: {
                ...p,
                music: {
                  ...p.music,
                  task: "t2m",
                  lyrics: "",
                  style: emptyStyle(),
                  source: null,
                  repaintStart: 0,
                  repaintEnd: 10,
                  song: { ...emptySong(), sectionPasses: p.music.song.sectionPasses },
                },
              },
            }
          : s.create.params,
      },
    }));
    persist();
    get().runEstimate();
    const model = get().models.find((m) => m.id === p?.modelId);
    const label = model ? labels[category(model)].toLowerCase() : mode;
    get().toast({
      tone: "info",
      title: `New ${label}`,
      body: "Canvas and inputs cleared. Model and settings are kept.",
      action: {
        label: "Undo",
        run: () => {
          set((s) => ({
            create: {
              ...s.create,
              mode,
              prompt: before.prompt,
              refs: before.refs,
              extendFrom: before.extendFrom,
              focusAssetId: before.focusAssetId,
              blank: before.blank,
              params: { ...s.create.params, [mode]: before.params[mode] },
            },
          }));
          persist();
          get().runEstimate();
        },
      },
    });
  },
  assetFileChanged(asset, previousPath) {
    set((s) => {
      const swap = (p: string) => (p === previousPath ? asset.path : p);
      const params = { ...s.create.params };
      for (const k of ["image", "video", "audio"] as const) {
        const src = params[k]?.music.source;
        if (params[k] && src?.path === previousPath)
          params[k] = { ...params[k]!, music: { ...params[k]!.music, source: { ...src, path: asset.path } } };
      }
      return {
        assets: s.assets.map((a) => (a.id === asset.id ? asset : a)),
        create: {
          ...s.create,
          params,
          refs: { image: s.create.refs.image.map(swap), video: s.create.refs.video.map(swap), audio: s.create.refs.audio.map(swap) },
          extendFrom: s.create.extendFrom?.id === asset.id ? asset : s.create.extendFrom,
        },
      };
    });
    persist();
  },
  async regenerateSection(asset, index) {
    const { models, toast } = get();
    const r = asset.request?.request;
    const plan = r?.music?.song;
    if (!r || !plan?.request) return;
    const model =
      models.find((m) => m.id === asset.modelId && m.tasks.includes("repaint")) ??
      models.find((m) => m.kind === "audio" && m.tasks.includes("repaint") && m.installed);
    if (!model) {
      toast({ tone: "warn", title: "No model can regenerate sections", body: "Install ACE-Step 1.5 to repaint a section." });
      return;
    }
    try {
      const jobs = await api.submit({
        modelId: model.id,
        task: "repaint",
        prompt: "",
        steps: r.steps,
        guidance: r.guidance,
        seed: null,
        count: 1,
        images: [],
        strategy: r.strategy,
        music: {
          vocalLanguage: r.music?.vocalLanguage ?? "en",
          shift: r.music?.shift ?? null,
          outputFormat: (r.music?.outputFormat as "wav" | "flac" | "mp3") ?? "wav",
          song: plan.request,
          songSection: index,
          sourceAudio: asset.path,
        },
      });
      set((s) => ({
        jobs: { ...s.jobs, ...Object.fromEntries(jobs.map((j) => [j.id, j])) },
        create: { ...s.create, lastJobId: jobs[0]?.id ?? null },
      }));
      toast({
        tone: "info",
        title: `Regenerating ${plan.sections[index]?.name ?? "section"}`,
        body: "A new take; the rest of the song is kept.",
      });
    } catch (e) {
      toast({ tone: "bad", title: "Couldn't regenerate", body: toAppError(e).message });
    }
  },
  focusAsset(id) {
    set((s) => ({ create: { ...s.create, focusAssetId: id, blank: { ...s.create.blank, [s.create.mode]: false } } }));
  },
  patchSong(patch) {
    const p = get().create.params.audio;
    if (!p) return;
    get().patchMusic({ song: { ...p.music.song, ...patch } });
  },
  patchMusic(patch) {
    const p = get().create.params[get().create.mode];
    if (!p) return;
    get().patchParams({ music: { ...p.music, ...patch } });
  },
  patchParams(patch) {
    set((s) => {
      const mode = s.create.mode;
      const cur = s.create.params[mode];
      if (!cur) return s;
      return { create: { ...s.create, params: { ...s.create.params, [mode]: { ...cur, ...patch } } } };
    });
    persist();
    get().runEstimate();
  },
  applyPreset(presetId) {
    const { create, models } = get();
    const p = create.params[create.mode];
    const m = models.find((x) => x.id === p?.modelId);
    const preset = m?.presets.find((x) => x.id === presetId);
    if (!preset) return;
    get().patchParams({ tier: preset.tier, steps: preset.steps, preset: preset.id, custom: null });
  },
  setRefs(kind, refs) {
    set((s) => ({ create: { ...s.create, refs: { ...s.create.refs, [kind]: refs } } }));
    get().runEstimate();
  },
  async addRefs(kind, paths) {
    const { create, models, toast } = get();
    const p = create.params[kind];
    const m = models.find((x) => x.id === p?.modelId);
    const max = m?.features.maxRefImages ?? 0;
    if (!max) {
      toast({ tone: "warn", title: "Select a model with image input first" });
      return;
    }
    const imported: string[] = [];
    for (const path of paths) {
      try {
        imported.push(await api.importImage(path));
      } catch (e) {
        toast({ tone: "bad", title: "Couldn't use image", body: toAppError(e).message });
      }
    }
    if (!imported.length) return;
    const next = kind === "video" ? imported.slice(-1) : [...create.refs[kind], ...imported].slice(-max);
    get().setRefs(kind, next);
    if (kind === "video") set((s) => ({ create: { ...s.create, extendFrom: null } }));
  },
  setExtendFrom(extendFrom) {
    set((s) => ({ create: { ...s.create, extendFrom } }));
    get().runEstimate();
  },

  buildRequest() {
    const { create, models } = get();
    const p = create.params[create.mode];
    if (!p) return null;
    const m = models.find((x) => x.id === p.modelId);
    if (!m) return null;
    if (m.kind === "audio") {
      const mu = p.music;
      if (m.tasks.includes("sfx") || m.tasks.includes("tts")) {
        const speech = m.tasks.includes("tts");
        return {
          modelId: m.id,
          task: speech ? "tts" : "sfx",
          prompt: create.prompt,
          images: [],
          strategy: p.strategy,
          voice: speech ? p.voice : null,
          seconds: speech ? null : p.seconds,
          negativePrompt: m.features.negativePrompt && p.useNegative ? p.negativePrompt : "",
          seed: m.features.seed && p.seedLocked ? p.seed : null,
          steps: p.steps,
          guidance: p.guidance,
          count: p.count,
          music: { outputFormat: mu.outputFormat },
        };
      }
      if (mu.advanced) {
        return {
          modelId: m.id,
          task: "t2m",
          prompt: "",
          steps: p.steps,
          guidance: p.guidance,
          seed: p.seedLocked ? p.seed : null,
          count: p.count,
          images: [],
          strategy: p.strategy,
          music: {
            vocalLanguage: mu.vocalLanguage,
            shift: m.features.shift ? mu.shift : null,
            cfgIntervalStart: m.features.cfgInterval ? mu.cfgStart : null,
            cfgIntervalEnd: m.features.cfgInterval ? mu.cfgEnd : null,
            outputFormat: mu.outputFormat,
            song: mu.song,
          },
        };
      }
      const task = m.tasks.includes(mu.task) ? mu.task : "t2m";
      return {
        modelId: m.id,
        task,
        negativePrompt: m.features.negativePrompt && p.useNegative ? p.negativePrompt : "",
        prompt: create.prompt,
        seconds: p.seconds,
        steps: p.steps,
        guidance: p.guidance,
        seed: p.seedLocked ? p.seed : null,
        count: p.count,
        images: [],
        strategy: p.strategy,
        music: {
          lyrics: mu.instrumental ? "" : mu.lyrics,
          instrumental: mu.instrumental,
          bpm: mu.bpm,
          keyscale: mu.keyscale,
          timeSignature: mu.timeSignature,
          vocalLanguage: mu.vocalLanguage,
          shift: m.features.shift ? mu.shift : null,
          cfgIntervalStart: m.features.cfgInterval ? mu.cfgStart : null,
          cfgIntervalEnd: m.features.cfgInterval ? mu.cfgEnd : null,
          sourceAudio: task === "t2m" ? null : (mu.source?.path ?? null),
          repaintStart: task === "repaint" ? mu.repaintStart : null,
          repaintEnd: task === "repaint" ? mu.repaintEnd : null,
          coverStrength: task === "cover" ? mu.coverStrength : null,
          outputFormat: mu.outputFormat,
          style: mu.style,
        },
      };
    }
    const refs = create.refs[create.mode];
    const extend = create.mode === "video" ? create.extendFrom : null;
    const supportsI2v = m.tasks.includes("i2v");
    const images = m.kind === "video" ? (supportsI2v && !extend ? refs.slice(0, 1) : []) : m.features.maxRefImages ? refs : [];
    return {
      modelId: m.id,
      prompt: create.prompt,
      negativePrompt: m.features.negativePrompt && p.useNegative ? p.negativePrompt : m.features.negativePrompt ? "" : null,
      aspect: p.aspect,
      tier: p.tier,
      width: p.custom?.width ?? null,
      height: p.custom?.height ?? null,
      seconds: m.kind === "video" ? p.seconds : null,
      steps: p.steps,
      guidance: p.guidance,
      guidance2: m.features.guidance2 ? p.guidance2 : null,
      seed: p.seedLocked ? p.seed : null,
      count: p.count,
      images,
      extendFromAsset: extend && m.video?.chainable ? extend.id : null,
      audio: m.features.audio ? p.audio !== false : null,
      strategy: p.strategy,
      task: null,
    };
  },

  async runEstimate() {
    window.clearTimeout(estimateTimer);
    const seq = ++estimateSeq;
    estimateTimer = window.setTimeout(async () => {
      const req = get().buildRequest();
      if (!req) return;

      try {
        // Plans don't depend on the words; a filler keeps the estimate valid
        // while the prompt is empty (music with a style needs no prompt).
        const filler = hasStyle(req.music?.style) || req.music?.song ? "" : "preview";
        const estimate = await api.estimate({ ...req, prompt: req.prompt.trim() || filler });
        if (seq === estimateSeq) set((s) => ({ create: { ...s.create, estimate, estimateError: null } }));
      } catch (e) {
        if (seq === estimateSeq) set((s) => ({ create: { ...s.create, estimate: null, estimateError: toAppError(e).message } }));
      }
    }, 140);
  },

  async generate() {
    const { buildRequest, toast, create } = get();
    const req = buildRequest();
    if (!req) return;
    // Music can be described by its style alone; the backend validates the rest.
    const songReady = !!req.music?.song?.structure.trim();
    if (!req.prompt.trim() && !songReady && !(create.mode === "audio" && hasStyle(req.music?.style))) {
      toast({
        tone: "warn",
        title: "Add a prompt",
        body: create.mode === "audio" ? "Describe the track or pick a genre." : "Describe what you want to create.",
      });
      return;
    }
    try {
      const jobs = await api.submit(req);
      set((s) => ({
        jobs: { ...s.jobs, ...Object.fromEntries(jobs.map((j) => [j.id, j])) },
        create: {
          ...s.create,
          lastJobId: jobs[0]?.id ?? null,
          focusAssetId: null,
          blank: { ...s.create.blank, [s.create.mode]: false },
        },
      }));
      const p = create.params[create.mode];
      if (p && !p.seedLocked && get().create.params[get().create.mode]?.modelId === p.modelId)
        get().patchParams({ seed: Math.floor(Math.random() * 2 ** 32) });
      if (create.mode === "video" && get().create.mode === "video" && create.extendFrom)
        set((s) => ({ create: { ...s.create, extendFrom: null } }));
    } catch (e) {
      const err = toAppError(e);
      toast({
        tone: "bad",
        title: err.code === "MODEL_NOT_INSTALLED" ? "Model not installed" : "Couldn't queue job",
        body: err.message,
        action: err.code === "MODEL_NOT_INSTALLED" ? { label: "Models", run: () => get().setView("models") } : undefined,
      });
    }
  },

  async useAssetAs(asset, as) {
    const s = get();
    const r = asset.request?.request;
    try {
      if (as === "remix") {
        if (r) s.recall({ ...r, seed: asset.seed ?? r.seed, count: 1 });
        else {
          s.switchChannel(channel(asset.kind, asset.task), asset.modelId ?? undefined);
          s.setPrompt(asset.prompt ?? "");
          s.setView("create");
          s.setLightbox(null);
        }
        return;
      }
      if (asset.kind === "audio" && (as === "cover" || as === "repaint")) {
        s.switchChannel("music");
        const st = get();
        let cur = st.create.params.audio;
        // Cover needs a cover-capable model; switch if the current one can't.
        {
          const curModel = st.models.find((x) => x.id === cur?.modelId);
          if (!curModel?.tasks.includes(as)) {
            const alt =
              st.models.find((x) => x.kind === "audio" && x.tasks.includes(as) && x.installed) ??
              st.models.find((x) => x.kind === "audio" && x.tasks.includes(as));
            if (alt) st.setModel("audio", alt.id);
            cur = get().create.params.audio;
          }
        }
        if (cur) {
          const source = {
            path: asset.path,
            name: asset.prompt?.slice(0, 48) || "Source",
            duration: asset.durationS,
            assetId: asset.id,
          };
          get().patchMusic({ task: as, advanced: false, source, repaintStart: 0, repaintEnd: Math.min(10, asset.durationS ?? 10) });
          get().setPrompt(asset.prompt ?? "");
        }
      } else if (as === "animate") {
        s.switchChannel("video");
        const videoModel = s.create.params.video && s.models.find((m) => m.id === s.create.params.video!.modelId);
        if (videoModel && !videoModel.tasks.includes("i2v")) {
          const alt =
            s.models.find((m) => m.kind === "video" && m.tasks.includes("i2v") && m.installed) ??
            s.models.find((m) => m.kind === "video" && m.tasks.includes("i2v"));
          if (alt) s.setModel("video", alt.id);
        }
        set((st) => ({
          create: {
            ...st.create,
            mode: "video",
            refs: { ...st.create.refs, video: [asset.path] },
            extendFrom: null,
            prompt: asset.prompt || st.create.prompt,
          },
        }));
        get().patchParams({ aspect: "auto" });
      } else if (as === "edit") {
        s.switchChannel("image");
        const edit =
          s.models.find((m) => m.kind === "image" && m.tasks.includes("edit") && m.installed) ??
          s.models.find((m) => m.kind === "image" && m.tasks.includes("edit"));
        if (edit && !s.models.find((m) => m.id === s.create.params.image?.modelId)?.tasks.includes("edit"))
          s.setModel("image", edit.id);
        set((st) => ({
          create: {
            ...st.create,
            mode: "image",
            refs: {
              ...st.create.refs,
              image: [...st.create.refs.image, asset.path].slice(
                -(st.models.find((m) => m.id === st.create.params.image?.modelId)?.features.maxRefImages || 1),
              ),
            },
          },
        }));
      } else if (as === "extend") {
        s.switchChannel("video");
        const vm = s.create.params.video && s.models.find((m) => m.id === s.create.params.video!.modelId);
        if (!vm?.video?.chainable) {
          const alt =
            s.models.find((m) => m.kind === "video" && m.video?.chainable && m.installed) ??
            s.models.find((m) => m.kind === "video" && m.video?.chainable);
          if (alt) s.setModel("video", alt.id);
        }
        set((st) => ({ create: { ...st.create, mode: "video", extendFrom: asset, prompt: asset.prompt ?? st.create.prompt } }));
      } else if (as === "lastFrame") {
        const frame = await api.extractFrame(asset.id, "last");
        const candidates = s.models.filter((m) => m.tasks.includes("i2v"));
        s.switchChannel(
          "video",
          (candidates.find((m) => m.id === s.create.params.video?.modelId) ?? candidates.find((m) => m.installed) ?? candidates[0])
            ?.id,
        );
        set((st) => ({ create: { ...st.create, mode: "video", refs: { ...st.create.refs, video: [frame] }, extendFrom: null } }));
        get().patchParams({ aspect: "auto" });
      }
      set({ view: "create", lightbox: null });
      persist();
      get().runEstimate();
    } catch (e) {
      s.toast({ tone: "bad", title: "Action failed", body: toAppError(e).message });
    }
  },
}));

function persist() {
  const c = useStore.getState().create;
  try {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ mode: c.mode, prompt: c.prompt, drafts: c.drafts, params: c.params }));
  } catch {
    /* storage unavailable */
  }
}

export const useModel = (kind?: MediaKind) =>
  useStore((s) => {
    const k = kind ?? s.create.mode;
    const id = s.create.params[k]?.modelId;
    return s.models.find((m) => m.id === id) ?? null;
  });
