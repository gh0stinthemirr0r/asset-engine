import {
  ArrowUpToLine,
  ChevronDown,
  Clapperboard,
  Copy,
  ImageIcon,
  ListOrdered,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { MediaThumb } from "../components/MediaThumb";
import { Badge, Button, cx, EmptyState, IconButton, ProgressBar } from "../components/ui";
import { api, toAppError } from "../lib/api";
import { formatClock, formatDuration, relativeTime, stageLabel, taskLabel } from "../lib/format";
import type { JobRecord } from "../lib/types";
import { useStore } from "../store";

const STATUS_TONE = { queued: "neutral", running: "accent", completed: "ok", failed: "bad", cancelled: "neutral" } as const;

export function QueueView() {
  const jobs = useStore((s) => s.jobs);
  const queue = useStore((s) => s.queue);
  const toast = useStore((s) => s.toast);
  const refreshJobs = useStore((s) => s.refreshJobs);
  const [filter, setFilter] = useState<"all" | "active" | "done" | "failed">("all");

  const list = useMemo(() => {
    const all = Object.values(jobs);
    const order = (j: JobRecord) => (j.status === "running" ? 0 : j.status === "queued" ? 1 : 2);
    return all
      .filter((j) =>
        filter === "all"
          ? true
          : filter === "active"
            ? j.status === "queued" || j.status === "running"
            : filter === "done"
              ? j.status === "completed"
              : j.status === "failed" || j.status === "cancelled",
      )
      .sort((a, b) => {
        const o = order(a) - order(b);
        if (o) return o;
        if (a.status === "queued") return b.priority - a.priority || a.createdAt.localeCompare(b.createdAt);
        return (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt);
      });
  }, [jobs, filter]);

  const counts = useMemo(() => {
    const v = Object.values(jobs);
    return {
      active: v.filter((j) => j.status === "queued" || j.status === "running").length,
      done: v.filter((j) => j.status === "completed").length,
      failed: v.filter((j) => j.status === "failed" || j.status === "cancelled").length,
    };
  }, [jobs]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-6">
        <h1 className="text-[15px] font-semibold tracking-tight">Queue</h1>
        <div className="ml-4 flex gap-1">
          {(
            [
              ["all", "All", Object.keys(jobs).length],
              ["active", "Active", counts.active],
              ["done", "Completed", counts.done],
              ["failed", "Failed", counts.failed],
            ] as const
          ).map(([id, label, n]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={cx(
                "h-7 rounded-[8px] px-2.5 text-[12px] font-medium",
                filter === id ? "bg-surface-2 text-fg" : "text-fg-3 hover:text-fg-2",
              )}
            >
              {label} <span className="ml-0.5 text-fg-3 tabular">{n}</span>
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <Button
          size="sm"
          variant={queue.paused ? "subtle" : "secondary"}
          icon={queue.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          onClick={() => api.setPaused(!queue.paused)}
        >
          {queue.paused ? "Resume queue" : "Pause queue"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 className="size-3.5" />}
          onClick={async () => {
            const n = await api.clearFinished();
            await refreshJobs();
            toast({ tone: "info", title: `Cleared ${n} finished job${n === 1 ? "" : "s"}` });
          }}
        >
          Clear finished
        </Button>
      </header>
      {queue.paused && (
        <div className="flex items-center gap-2 border-b border-line bg-warn-soft px-6 py-2 text-[12px] text-warn">
          <Pause className="size-3.5" /> The queue is paused. Running jobs finish, but new ones wait.
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {list.length === 0 ? (
          <EmptyState
            icon={<ListOrdered className="size-5" />}
            title="Nothing here yet"
            body="Jobs you start from Create appear here with live progress, retries and diagnostics."
          />
        ) : (
          <div className="mx-auto max-w-[1100px] space-y-2">
            {list.map((j) => (
              <JobRow
                key={j.id}
                job={j}
                onError={(e) => toast({ tone: "bad", title: "Action failed", body: toAppError(e).message })}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function JobRow({ job, onError }: { job: JobRecord; onError: (e: unknown) => void }) {
  const progress = useStore((s) => s.progress[job.id]);
  const assets = useStore((s) => s.assets);
  const models = useStore((s) => s.models);
  const setLightbox = useStore((s) => s.setLightbox);
  const [open, setOpen] = useState(false);
  const model = models.find((m) => m.id === job.modelId);
  const asset = assets.find((a) => job.assetIds.includes(a.id));
  const r = job.request;
  const fraction = progress?.fraction ?? job.progress;
  const running = job.status === "running";

  const act = (fn: () => Promise<unknown>) => () => fn().catch(onError);
  const duplicate = act(async () => {
    await api.submit({
      modelId: r.modelId,
      task: r.task,
      voice: r.voice,
      audio: r.audio,
      colorMatch: r.colorMatch,
      prompt: r.prompt,
      negativePrompt: r.negativePrompt,
      aspect: r.aspect === "custom" ? null : r.aspect,
      tier: r.tier,
      width: r.aspect === "custom" ? r.width : null,
      height: r.aspect === "custom" ? r.height : null,
      seconds: r.frames?.seconds ?? r.audioSeconds ?? null,
      steps: r.steps,
      guidance: r.guidance,
      guidance2: r.guidance2,
      seed: null,
      count: r.count,
      images: r.images,
      extendFromAsset: r.extendFrom?.assetId ?? null,
      strategy: r.strategy,
      music: r.music
        ? {
            ...r.music,
            cfgIntervalStart: r.music.cfgInterval?.[0] ?? null,
            cfgIntervalEnd: r.music.cfgInterval?.[1] ?? null,
            outputFormat: r.music.outputFormat as "wav" | "flac" | "mp3",
            // Songs rerun from their scaffolding; a section regen keeps its section.
            song: r.music.song?.request ?? null,
            songSection: r.music.song && r.music.sourceAudio ? (r.music.song.passes[0]?.section ?? null) : null,
          }
        : null,
    });
  });

  return (
    <div
      className={cx("card overflow-hidden transition-colors", running && "border-[color-mix(in_oklab,var(--accent)_35%,transparent)]")}
    >
      <div className="flex items-center gap-4 p-3">
        <button
          className="relative h-14 w-20 shrink-0 overflow-hidden rounded-[10px] border border-line bg-surface-2"
          onClick={() => asset && setLightbox(asset.id)}
          disabled={!asset}
        >
          {asset ? (
            <MediaThumb asset={asset} className="absolute inset-0" showMeta={false} />
          ) : (
            <div className="flex size-full items-center justify-center text-fg-3">
              {job.kind === "video" ? (
                <Clapperboard className="size-5" />
              ) : job.kind === "audio" ? (
                <Music2 className="size-5" />
              ) : (
                <ImageIcon className="size-5" />
              )}
            </div>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Badge tone={STATUS_TONE[job.status]}>
              {job.status === "running" ? stageLabel(progress?.stage ?? job.stage) : job.status}
            </Badge>
            <span className="truncate text-[13px] font-medium text-fg" title={job.prompt}>
              {job.prompt}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11.5px] text-fg-3">
            <span className="text-fg-2">{model?.name ?? job.modelId}</span>
            <span>·</span>
            <span>{taskLabel[job.task]}</span>
            <span>·</span>
            <span className="tabular">
              {job.kind === "audio"
                ? [formatClock(r.audioSeconds), r.music?.bpm ? `${r.music.bpm} BPM` : null, r.music?.keyscale]
                    .filter(Boolean)
                    .join(" · ")
                : `${r.width}×${r.height}`}
            </span>
            {r.frames && (
              <>
                <span>·</span>
                <span className="tabular">
                  {r.frames.seconds.toFixed(1)}s{r.frames.segments > 1 ? ` (${r.frames.segments} seg)` : ""}
                </span>
              </>
            )}
            <span>·</span>
            <span className="tabular">{r.steps} steps</span>
            {r.count > 1 && (
              <>
                <span>·</span>
                <span>×{r.count}</span>
              </>
            )}
            {job.plan && (
              <>
                <span>·</span>
                <span>{job.plan.summary}</span>
              </>
            )}
            {job.attempt > 0 && <Badge tone="warn">attempt {job.attempt + 1}</Badge>}
          </div>
          {running && (
            <div className="mt-2 flex items-center gap-3">
              <ProgressBar value={fraction} className="flex-1" />
              <span className="w-28 text-right font-mono text-[11px] tabular text-fg-2">
                {Math.round(fraction * 100)}%{progress?.etaSeconds != null ? ` · ${formatDuration(progress.etaSeconds)}` : ""}
              </span>
            </div>
          )}
          {job.status === "failed" && job.errorMessage && (
            <div className="mt-1.5 line-clamp-2 text-[12px] text-bad">{job.errorMessage}</div>
          )}
          {job.status === "queued" && job.message && <div className="mt-1 text-[11.5px] text-warn">{job.message}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <span className="mr-2 text-[11.5px] text-fg-3">
            {job.status === "completed" && job.durationS != null
              ? formatDuration(job.durationS)
              : relativeTime(job.finishedAt ?? job.createdAt)}
          </span>
          {job.status === "queued" && (
            <IconButton label="Move to top" onClick={act(() => api.setPriority(job.id, job.priority + 10))}>
              <ArrowUpToLine className="size-4" />
            </IconButton>
          )}
          {(job.status === "queued" || running) && (
            <IconButton label="Cancel" onClick={act(() => api.cancelJob(job.id))}>
              {running ? <Square className="size-3.5 fill-current" /> : <XCircle className="size-4" />}
            </IconButton>
          )}
          {(job.status === "failed" || job.status === "cancelled") && (
            <IconButton label="Retry" onClick={act(() => api.retryJob(job.id))}>
              <RotateCcw className="size-4" />
            </IconButton>
          )}
          <button className="text-xs text-accent-hi" title="Recall settings in Studio" onClick={() => useStore.getState().recall(r)}>
            Recall
          </button>
          <IconButton label="Run again" onClick={duplicate}>
            <Copy className="size-4" />
          </IconButton>
          {job.status !== "running" && (
            <IconButton
              label="Remove"
              onClick={act(async () => {
                await api.deleteJob(job.id);
                useStore.setState((s) => {
                  const jobs = { ...s.jobs };
                  delete jobs[job.id];
                  return { jobs };
                });
              })}
            >
              <Trash2 className="size-4" />
            </IconButton>
          )}
          <IconButton label="Details" onClick={() => setOpen(!open)}>
            <ChevronDown className={cx("size-4 transition-transform", open && "rotate-180")} />
          </IconButton>
        </div>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-4 border-t border-line bg-panel px-4 py-3 text-[12px]">
          <dl className="grid grid-cols-[110px_1fr] gap-y-1.5">
            <dt className="text-fg-3">Job</dt>
            <dd className="font-mono text-[11px] text-fg-2 select-text">{job.id}</dd>
            <dt className="text-fg-3">Seed</dt>
            <dd className="font-mono text-fg-2 select-text">{r.seed}</dd>
            <dt className="text-fg-3">Guidance</dt>
            <dd className="text-fg-2">
              {r.guidance}
              {r.guidance2 != null ? ` / ${r.guidance2}` : ""}
            </dd>
            <dt className="text-fg-3">Peak VRAM</dt>
            <dd className="text-fg-2">{job.peakVramGb != null ? `${job.peakVramGb.toFixed(2)} GB` : "-"}</dd>
            <dt className="text-fg-3">Created</dt>
            <dd className="text-fg-2">{new Date(job.createdAt).toLocaleString()}</dd>
          </dl>
          <div className="space-y-1.5">
            {job.plan?.notes.map((n) => (
              <div key={n} className="text-fg-3">
                {n}
              </div>
            ))}
            {job.errorDetail && (
              <pre className="max-h-48 overflow-auto rounded-[10px] border border-line bg-bg p-2.5 font-mono text-[10.5px] leading-relaxed text-fg-3 select-text">
                {job.errorDetail}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
