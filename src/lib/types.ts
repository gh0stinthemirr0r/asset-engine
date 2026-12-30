// Mirrors of the Rust IPC types (serde camelCase).

export type MediaKind = "image" | "video" | "audio";
export type Task = "t2i" | "edit" | "t2v" | "i2v" | "t2m" | "cover" | "repaint" | "sfx" | "tts";
export type OffloadLevel = "resident" | "hybrid" | "modelOffload" | "groupOffload" | "sequential";
export type MemoryPolicy = "auto" | "speed" | "quality" | "lowVram";
export type Toggle = "auto" | "on" | "off";
export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface AppError {
  code: string;
  message: string;
}

export interface License {
  name: string;
  commercial: boolean;
  url: string;
}

export interface Source {
  role: string;
  repo: string;
  allow: string[];
  ignore: string[];
  sizeGb: number;
}

export interface Component {
  name: string;
  gb: number;
  role: "encoder" | "denoiser" | "vae";
  quantized?: boolean;
}

export interface VideoProfile {
  fps: number;
  temporalCompression: number;
  maxFramesPerSegment: number;
  maxSeconds: number;
  chainable: boolean;
}

export interface Constraints {
  multiple: number;
  minSide: number;
  maxSide: number;
  minSteps: number;
  maxSteps: number;
  minGuidance: number;
  maxGuidance: number;
}

export interface Tier {
  id: string;
  label: string;
  pixels: number;
}

export interface Defaults {
  tier: string;
  aspect: string;
  steps: number;
  guidance: number;
  guidance2?: number | null;
  seconds?: number | null;
  negativePrompt?: string | null;
  count?: number | null;
}

export interface Preset {
  id: string;
  label: string;
  tier: string;
  steps: number;
}

export interface Features {
  negativePrompt: boolean;
  guidance2: boolean;
  maxRefImages: number;
  seed: boolean;
  audio?: boolean;
  fixedSchedule?: boolean;
  lyrics?: boolean;
  nativeMusicControls?: boolean;
  shift?: boolean;
  cfgInterval?: boolean;
}

export interface AudioProfile {
  sampleRate: number;
  channels: number;
  minSeconds: number;
  maxSeconds: number;
  defaultSeconds: number;
  latentRate: number;
}

export interface DownloadState {
  modelId: string;
  phase: "queued" | "starting" | "downloading" | "verifying" | "done" | "failed" | "cancelled";
  downloadedBytes: number;
  totalBytes: number;
  filesDone: number;
  filesTotal: number;
  bytesPerSec: number;
  etaSeconds?: number | null;
  message?: string | null;
  errorCode?: string | null;
}

export interface InstallRecord {
  modelId: string;
  paths: Record<string, string>;
  sizeBytes: number;
  installedAt: string;
}

export interface ResolutionOption {
  tier: string;
  aspect: string;
  width: number;
  height: number;
}

export interface ModelView {
  id: string;
  name: string;
  family: string;
  vendor: string;
  kind: MediaKind;
  tasks: Task[];
  adapter: string;
  tier: "recommended" | "advanced" | "experimental" | string;
  summary: string;
  license: License;
  gated: boolean;
  homepage: string;
  minSystemRamGb?: number | null;
  sources: Source[];
  components: Component[];
  video?: VideoProfile | null;
  audio?: AudioProfile | null;
  allowedLevels?: OffloadLevel[] | null;
  noFp8?: boolean;
  constraints: Constraints;
  tiers: Tier[];
  defaults: Defaults;
  presets: Preset[];
  features: Features;
  options: Record<string, unknown>;
  downloadGb: number;
  installed: boolean;
  install?: InstallRecord | null;
  download?: DownloadState | null;
  loaded: boolean;
  resolutions: ResolutionOption[];
}

export interface StrategyOverride {
  level?: OffloadLevel | null;
  fp8?: boolean | null;
}

export interface VoiceSettings {
  speaker: string;
  speed: number;
  language: string;
}

export interface GenerationRequest {
  voice?: VoiceSettings | null;
  modelId: string;
  task?: Task | null;
  prompt: string;
  negativePrompt?: string | null;
  aspect?: string | null;
  tier?: string | null;
  width?: number | null;
  height?: number | null;
  seconds?: number | null;
  steps?: number | null;
  guidance?: number | null;
  guidance2?: number | null;
  seed?: number | null;
  count?: number | null;
  images: string[];
  extendFromAsset?: string | null;
  colorMatch?: boolean | null;
  audio?: boolean | null;
  priority?: number | null;
  strategy: StrategyOverride;
  music?: MusicRequest | null;
}

export interface MusicStyle {
  genres: { name: string; weight: number }[];
  instruments: string[];
  moods: string[];
  production: string[];
  vocals: string[];
}

/** SIGNATURE song scaffolding (Advanced music). */
export interface SongKey {
  tonic: string;
  mode: string;
}

export interface SongStudio {
  progression?: string | null;
  chords?: string | null;
  melodyDensity?: string | null;
  melodyContour?: string | null;
  bass?: string | null;
  bassRegister?: string | null;
  drums?: string | null;
  fills?: string | null;
  synth?: string | null;
  effects?: string | null;
  effectAmount?: number | null;
}

export interface SongRequest {
  title: string;
  structure: string;
  style: string;
  include: string[];
  exclude: string[];
  key: SongKey | null;
  lyrics: Record<string, string>;
  studio: SongStudio;
  sectionPasses: boolean;
  /** Weighted genre blend, as in Simple mode. */
  genres: { name: string; weight: number }[];
}

export interface SongMeter {
  num: number;
  den: number;
  groups: number[];
}

export interface PlanSection {
  name: string;
  kind: string;
  line: number;
  bars: number;
  meters: SongMeter[];
  bpm: number;
  start: number;
  end: number;
  quarters: string;
  directions: string[];
  lyrics: string;
  /** A [Blend: …] shift for this section; empty = the song's blend. */
  blend?: { name: string; weight: number }[];
}

export interface SectionPass {
  section: number;
  start: number;
  end: number;
  caption: string;
  bpm?: number | null;
  timeSignature?: number | null;
}

export interface SongDiagnostic {
  line?: number | null;
  level: "error" | "warning" | "info";
  message: string;
}

export interface SongPlan {
  title: string;
  sections: PlanSection[];
  totalBars: number;
  totalQuarters: string;
  totalSeconds: number;
  bpm: number;
  meter?: SongMeter | null;
  key?: SongKey | null;
  caption: string;
  captionTokens: number;
  lyrics: string;
  instrumental: boolean;
  passes: SectionPass[];
  diagnostics: SongDiagnostic[];
  request?: SongRequest | null;
  genres?: { name: string; weight: number }[];
}

export interface MusicRequest {
  lyrics?: string | null;
  instrumental?: boolean;
  bpm?: number | null;
  keyscale?: string | null;
  timeSignature?: number | null;
  vocalLanguage?: string | null;
  shift?: number | null;
  cfgIntervalStart?: number | null;
  cfgIntervalEnd?: number | null;
  sourceAudio?: string | null;
  repaintStart?: number | null;
  repaintEnd?: number | null;
  coverStrength?: number | null;
  outputFormat?: "wav" | "flac" | "mp3" | null;
  style?: MusicStyle | null;
  song?: SongRequest | null;
  songSection?: number | null;
}

export interface MusicParams {
  lyrics: string;
  instrumental: boolean;
  bpm?: number | null;
  keyscale?: string | null;
  timeSignature?: number | null;
  vocalLanguage: string;
  shift?: number | null;
  cfgInterval?: [number, number] | null;
  sourceAudio?: string | null;
  repaintStart?: number | null;
  repaintEnd?: number | null;
  coverStrength?: number | null;
  outputFormat: string;
  style?: MusicStyle | null;
  /** Exactly what the model reads: blend, description and tags. */
  caption?: string;
  song?: SongPlan | null;
}

export interface FramePlan {
  totalFrames: number;
  framesPerSegment: number;
  segments: number;
  fps: number;
  seconds: number;
  clamped: boolean;
}

export interface NormalizedRequest {
  voice?: VoiceSettings | null;
  modelId: string;
  task: Task;
  prompt: string;
  negativePrompt?: string | null;
  aspect?: string | null;
  tier?: string | null;
  width: number;
  height: number;
  frames?: FramePlan | null;
  steps: number;
  guidance: number;
  guidance2?: number | null;
  seed: number;
  count: number;
  images: string[];
  extendFrom?: { assetId: string; path: string } | null;
  colorMatch: boolean;
  audio?: boolean;
  priority: number;
  strategy: StrategyOverride;
  audioSeconds?: number | null;
  music?: MusicParams | null;
}

export interface Phase {
  name: string;
  gb: number;
}

export interface Estimate {
  tokens: number;
  weightsGb: number;
  activationsGb: number;
  decodeGb: number;
  peakGb: number;
  budgetGb: number;
  totalGb: number;
  phases: Phase[];
  hostGb: number;
  hostBudgetGb?: number | null;
}

export interface Alternative {
  level: OffloadLevel;
  fp8: boolean;
  peakGb: number;
  fits: boolean;
  speedFactor: number;
}

export interface MemoryPlan {
  level: OffloadLevel;
  fp8: boolean;
  vaeTiling: boolean;
  fits: boolean;
  pinMemory: boolean;
  speedFactor: number;
  estimate: Estimate;
  notes: string[];
  summary: string;
  alternatives: Alternative[];
}

export interface EstimateView {
  request: NormalizedRequest;
  plan: MemoryPlan;
  warnings: string[];
  etaSeconds?: number | null;
  installed: boolean;
  loaded: boolean;
  jobs: number;
}

export interface JobRecord {
  id: string;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  status: JobStatus;
  modelId: string;
  kind: MediaKind;
  task: Task;
  prompt: string;
  request: NormalizedRequest;
  plan?: MemoryPlan | null;
  priority: number;
  attempt: number;
  minLevel?: number | null;
  progress: number;
  stage?: string | null;
  message?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  errorDetail?: string | null;
  peakVramGb?: number | null;
  durationS?: number | null;
  assetIds: string[];
}

export interface JobProgress {
  jobId: string;
  stage: string;
  fraction: number;
  step?: number | null;
  steps?: number | null;
  segment?: number | null;
  segments?: number | null;
  item?: number | null;
  items?: number | null;
  message?: string | null;
  etaSeconds?: number | null;
  itPerSec?: number | null;
  elapsedSeconds: number;
  preview?: string | null;
}

export interface QueueState {
  paused: boolean;
  queued: number;
  runningJob?: string | null;
}

export interface AssetRecord {
  id: string;
  jobId?: string | null;
  createdAt: string;
  kind: MediaKind;
  path: string;
  thumbPath?: string | null;
  width?: number | null;
  height?: number | null;
  frames?: number | null;
  fps?: number | null;
  durationS?: number | null;
  modelId?: string | null;
  task?: Task | null;
  prompt?: string | null;
  seed?: number | null;
  request?: { request?: NormalizedRequest; plan?: string } | null;
  favorite: boolean;
  fileSize?: number | null;
}

export interface AssetQuery {
  kind?: MediaKind | null;
  favoritesOnly?: boolean;
  search?: string | null;
  modelId?: string | null;
  limit?: number;
  offset?: number;
}

export interface GpuSnapshot {
  available: boolean;
  index: number;
  name?: string | null;
  driver?: string | null;
  cudaDriver?: string | null;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  utilPct?: number | null;
  memUtilPct?: number | null;
  tempC?: number | null;
  powerW?: number | null;
  powerLimitW?: number | null;
  ramTotalGb: number;
  ramUsedGb: number;
  error?: string | null;
}

export type WorkerPhase = "stopped" | "starting" | "ready" | "crashed" | "halted";

export interface WorkerInfo {
  pid?: number | null;
  python?: string | null;
  torch?: string | null;
  cuda?: string | null;
  device?: string | null;
  vramTotalGb?: number | null;
  loadedModel?: string | null;
  loadedLevel?: string | null;
  startedAt?: string | null;
  restarts: number;
  simulation: boolean;
}

export interface WorkerStatus {
  state: WorkerPhase;
  message?: string;
  info: WorkerInfo;
}

export type RuntimeState = "unknown" | "missing" | "ready" | "broken" | "installing";

export interface SetupProgress {
  running: boolean;
  step: number;
  total: number;
  label: string;
  error?: string | null;
  finishedAt?: string | null;
}

export interface RuntimeStatus {
  state: RuntimeState;
  pythonPath: string;
  managed: boolean;
  doctor?: Record<string, unknown> | null;
  message?: string | null;
  checkedAt?: string | null;
  setup: SetupProgress;
  uvAvailable: boolean;
}

export interface Settings {
  outputsDir?: string | null;
  modelsDir?: string | null;
  pythonPath?: string | null;
  torchIndexUrl: string;
  diffusersSource: "git" | "pypi";
  gpuIndex: number;
  vramReserveGb: number;
  vramBudgetOverrideGb?: number | null;
  memoryPolicy: MemoryPolicy;
  allowFp8: boolean;
  vaeTiling: Toggle;
  smartBatching: boolean;
  idleUnloadMinutes: number;
  keepWorkerWarm: boolean;
  autoRetryOom: boolean;
  simulationMode: boolean;
  colorMatchSegments: boolean;
  videoCrf: number;
  theme: "dark" | "light" | "system";
  reduceMotion: boolean;
  telemetryIntervalMs: number;
  notifyOnComplete: boolean;
}

export interface LogLine {
  seq: number;
  ts: string;
  level: string;
  source: string;
  message: string;
}

export interface AppInfo {
  version: string;
  platform: string;
  arch: string;
  outputsDir: string;
  modelsDir?: string | null;
  debug: boolean;
  paths: {
    dataDir: string;
    configDir: string;
    logsDir: string;
    dbPath: string;
    runtimeDir: string;
    installsDir: string;
    defaultOutputsDir: string;
    workerDir: string;
    inputsDir: string;
  };
}

export interface TokenStatus {
  present: boolean;
  hint?: string | null;
}

export interface JobNotice {
  jobId?: string;
  kind: string;
  message: string;
}

export interface ExportReport {
  exported: { id: string; path: string }[];
  failed: { id: string; error: string }[];
}
