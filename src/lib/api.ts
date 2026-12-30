import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppError,
  AppInfo,
  AssetQuery,
  AssetRecord,
  EstimateView,
  ExportReport,
  SongPlan,
  SongRequest,
  GenerationRequest,
  GpuSnapshot,
  JobProgress,
  JobRecord,
  LogLine,
  ModelView,
  QueueState,
  RuntimeStatus,
  Settings,
  TokenStatus,
  WorkerStatus,
} from "./types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type MockModule = typeof import("./mock");
let mockPromise: Promise<MockModule> | null = null;
const mock = () => (mockPromise ??= import("./mock"));

export function toAppError(e: unknown): AppError {
  if (e && typeof e === "object" && "message" in e) {
    const o = e as { code?: string; message: string };
    return { code: o.code ?? "ERROR", message: o.message };
  }
  return { code: "ERROR", message: typeof e === "string" ? e : "Something went wrong" };
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    if (!isTauri) return (await mock()).invoke<T>(cmd, args);
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toAppError(e);
  }
}

export async function on<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  if (!isTauri) return (await mock()).listen<T>(event, cb);
  return listen<T>(event, (e) => cb(e.payload));
}

export function mediaUrl(path?: string | null): string | undefined {
  if (!path) return undefined;
  if (path.startsWith("data:") || path.startsWith("blob:") || path.startsWith("http")) return path;
  return isTauri ? convertFileSrc(path) : path;
}

export const api = {
  appInfo: () => call<AppInfo>("app_info"),
  gpu: () => call<GpuSnapshot>("gpu_snapshot"),

  workerStatus: () => call<WorkerStatus>("worker_status"),
  workerRestart: () => call<void>("worker_restart"),
  workerStop: () => call<void>("worker_stop"),
  workerUnload: () => call<void>("worker_unload"),

  runtimeStatus: () => call<RuntimeStatus>("runtime_status"),
  runtimeCheck: () => call<RuntimeStatus>("runtime_check"),
  runtimeSetup: () => call<void>("runtime_setup"),
  runtimeCancelSetup: () => call<void>("runtime_cancel_setup"),

  listModels: () => call<ModelView[]>("list_models"),
  downloadModel: (id: string) => call<void>("download_model", { id }),
  cancelDownload: (id: string) => call<void>("cancel_download", { id }),
  deleteModel: (id: string) => call<number>("delete_model", { id }),
  reloadCatalog: () => call<void>("reload_catalog"),

  estimate: (request: GenerationRequest) => call<EstimateView>("estimate_job", { request }),
  submit: (request: GenerationRequest) => call<JobRecord[]>("submit_job", { request }),
  cancelJob: (id: string) => call<void>("cancel_job", { id }),
  retryJob: (id: string) => call<void>("retry_job", { id }),
  deleteJob: (id: string) => call<void>("delete_job", { id }),
  clearFinished: () => call<number>("clear_finished_jobs"),
  setPriority: (id: string, priority: number) => call<void>("set_job_priority", { id, priority }),
  listJobs: (limit = 300) => call<JobRecord[]>("list_jobs", { limit }),
  jobProgress: () => call<JobProgress | null>("job_progress"),
  queueState: () => call<QueueState>("queue_state"),
  setPaused: (paused: boolean) => call<void>("set_queue_paused", { paused }),

  listAssets: (query: AssetQuery = {}) => call<AssetRecord[]>("list_assets", { query }),
  setFavorite: (id: string, favorite: boolean) => call<void>("set_favorite", { id, favorite }),
  deleteAsset: (id: string, deleteFile: boolean) => call<void>("delete_asset", { id, deleteFile }),
  planSong: (modelId: string, song: SongRequest) => call<SongPlan>("plan_song", { modelId, song }),
  renameAsset: (id: string, name: string) => call<AssetRecord>("rename_asset", { id, name }),
  moveAsset: (id: string, dir: string) => call<AssetRecord>("move_asset", { id, dir }),
  saveAssetAs: (id: string, dest: string) => call<string>("save_asset_as", { id, dest }),
  exportAssets: (ids: string[], dir: string, imageFormat?: string | null, audioFormat?: string | null) =>
    call<ExportReport>("export_assets", { ids, dir, imageFormat: imageFormat ?? null, audioFormat: audioFormat ?? null }),
  libraryStats: () => call<{ total: number; images: number; videos: number }>("library_stats"),
  extractFrame: (assetId: string, at: string) => call<string>("extract_frame", { assetId, at }),
  importImage: (path: string) => call<string>("import_image", { path }),
  importAudio: (path: string) => call<string>("import_audio", { path }),
  addSoundtrack: (videoId: string, audioId: string, volume = 1, fadeSeconds = 2) =>
    call<AssetRecord>("add_soundtrack", { videoId, audioId, volume, fadeSeconds }),
  promptHistory: (kind?: string) => call<string[]>("prompt_history", { kind }),

  getSettings: () => call<Settings>("get_settings"),
  updateSettings: (patch: Partial<Settings>) => call<Settings>("update_settings", { patch }),
  tokenStatus: () => call<TokenStatus>("hf_token_status"),
  setToken: (token: string) => call<TokenStatus>("set_hf_token", { token }),
  clearToken: () => call<TokenStatus>("clear_hf_token"),
  verifyToken: () => call<{ name?: string; fullname?: string; orgs?: string[] }>("verify_hf_token"),
  logs: (limit = 500, source?: string) => call<LogLine[]>("get_logs", { limit, source }),
};

/** Native folder/file pickers with a browser fallback. */
export async function pickImages(multiple = true): Promise<string[]> {
  if (!isTauri) return (await mock()).pickImages(multiple);
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({
    multiple,
    directory: false,
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
  });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

export async function pickAudio(): Promise<string | null> {
  if (!isTauri) return (await mock()).pickAudio();
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({
    multiple: false,
    directory: false,
    title: "Choose a source track",
    filters: [{ name: "Audio", extensions: ["wav", "mp3", "flac", "ogg", "m4a", "aac", "opus"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickFolder(title: string): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({ directory: true, multiple: false, title });
  return typeof res === "string" ? res : null;
}

/** Native "Save as" dialog. `formats` lists extensions, the first is the default. */
export async function pickSavePath(title: string, defaultPath: string, formats: { name: string; ext: string }[]): Promise<string | null> {
  if (!isTauri) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const res = await save({ title, defaultPath, filters: formats.map((f) => ({ name: f.name, extensions: [f.ext] })) });
  return typeof res === "string" ? res : null;
}

export async function pickFile(title: string, extensions: string[]): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({ directory: false, multiple: false, title, filters: [{ name: "File", extensions }] });
  return typeof res === "string" ? res : null;
}

export async function confirmDialog(message: string, title = "Asset Engine", kind: "warning" | "info" = "warning"): Promise<boolean> {
  if (!isTauri) return window.confirm(message);
  const { confirm } = await import("@tauri-apps/plugin-dialog");
  return confirm(message, { title, kind });
}

export async function reveal(path: string): Promise<void> {
  if (!isTauri) return;
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  await revealItemInDir(path);
}

export async function openPath(path: string): Promise<void> {
  if (!isTauri) return;
  const { openPath } = await import("@tauri-apps/plugin-opener");
  await openPath(path);
}

export async function openUrl(url: string): Promise<void> {
  if (!isTauri) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}
