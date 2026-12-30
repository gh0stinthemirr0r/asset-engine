export function formatBytes(bytes?: number | null, digits = 1): string {
  if (bytes == null || !isFinite(bytes)) return "-";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export function formatGb(gb?: number | null, digits = 1): string {
  if (gb == null || !isFinite(gb)) return "-";
  return `${gb.toFixed(digits)} GB`;
}

export function formatDuration(seconds?: number | null): string {
  if (seconds == null || !isFinite(seconds) || seconds < 0) return "-";
  if (seconds < 1) return "<1s";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatClock(seconds?: number | null): string {
  if (seconds == null || !isFinite(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function relativeTime(iso?: string | null): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  const diff = (Date.now() - t) / 1000;
  if (diff < 45) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.round(diff / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function stageLabel(stage?: string | null): string {
  if (!stage) return "Waiting";
  const map: Record<string, string> = {
    queued: "Queued",
    preparing: "Preparing",
    "starting worker": "Starting worker",
    "loading model": "Loading model",
    "encoding prompt": "Encoding prompt",
    upscaling: "Upscaling ×2",
    denoising: "Denoising",
    decoding: "Decoding",
    encoding: "Encoding video",
    saving: "Saving",
    finalizing: "Finalizing",
    cancelling: "Cancelling",
    done: "Done",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
  };
  return map[stage] ?? stage.charAt(0).toUpperCase() + stage.slice(1);
}

export const levelLabel: Record<string, string> = {
  resident: "Fully resident",
  hybrid: "Resident denoiser",
  modelOffload: "Model offload",
  groupOffload: "Streamed weights",
  sequential: "Sequential offload",
};

export const taskLabel: Record<string, string> = {
  t2i: "Text → Image",
  edit: "Image edit",
  t2v: "Text → Video",
  i2v: "Image → Video",
  tts: "Text → Voice",
  sfx: "Sound FX",
  t2m: "Text → Music",
  cover: "Cover",
  repaint: "Repaint",
};
