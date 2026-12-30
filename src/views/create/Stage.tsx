import { Expand, Film, FolderOpen, Music2, RefreshCcw, Repeat2, Square, Heart, Wand2, Mic, AudioLines, Download } from "lucide-react";
import { useState } from "react";
import { AudioPlayer } from "../../components/AudioPlayer";
import { BlendChips } from "../../components/BlendChips";
import { MediaThumb } from "../../components/MediaThumb";
import { Button, cx, Popover } from "../../components/ui";
import { api, isTauri, reveal, toAppError } from "../../lib/api";
import { useFileActions } from "../../components/FileActions";
import { formatClock, formatDuration, stageLabel } from "../../lib/format";
import type { AssetRecord, JobProgress, JobRecord } from "../../lib/types";
import { useStore } from "../../store";

export function JobProgressView({ job, progress }: { job: JobRecord; progress?: JobProgress }) {
  const jobs = useStore((s) => s.jobs);
  const r = job.request;
  const ratio = r.width && r.height ? r.width / r.height : 3.2;
  const fraction = progress?.fraction ?? (job.status === "running" ? job.progress : 0);
  const queuedAhead =
    job.status === "queued"
      ? Object.values(jobs).filter((j) => (j.status === "queued" || j.status === "running") && j.createdAt < job.createdAt).length
      : 0;
  const stage = job.status === "queued" ? "queued" : (progress?.stage ?? job.stage ?? "preparing");

  return (
    <div className="relative flex max-h-full w-full max-w-[min(100%,1100px)] flex-col items-center">
      <div
        className="relative w-full overflow-hidden rounded-[16px] border border-line-strong bg-surface"
        style={{ aspectRatio: `${ratio}`, maxHeight: "calc(100vh - 380px)", maxWidth: `calc((100vh - 380px) * ${ratio})` }}
      >
        <div
          className="absolute inset-0 opacity-70"
          style={{
            background: `radial-gradient(60% 80% at ${30 + fraction * 40}% 40%, color-mix(in oklab, var(--mode) 35%, transparent), transparent 70%), radial-gradient(50% 60% at ${70 - fraction * 30}% 70%, color-mix(in oklab, var(--accent) 22%, transparent), transparent 70%)`,
            filter: "blur(30px)",
            transition: "background 1.2s ease",
          }}
        />
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
          <Ring fraction={fraction} active={job.status === "running"} />
          <div className="text-center">
            <div className="text-[15px] font-semibold text-fg">{stageLabel(stage)}</div>
            <div className="mt-1 max-w-md truncate px-6 text-[12px] text-fg-3">
              {job.status === "queued"
                ? queuedAhead
                  ? `${queuedAhead} job${queuedAhead > 1 ? "s" : ""} ahead`
                  : "Starting shortly"
                : (progress?.message ?? job.message ?? r.prompt)}
            </div>
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-1 bg-surface-3">
          <div className="h-full bg-mode transition-[width] duration-500" style={{ width: `${fraction * 100}%` }} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-[12px] text-fg-3">
        {progress?.steps ? <Stat label="Step" value={`${progress.step ?? 0}/${progress.steps}`} /> : null}
        {(progress?.segments ?? 1) > 1 && <Stat label="Segment" value={`${progress?.segment}/${progress?.segments}`} />}
        {(progress?.items ?? 1) > 1 && <Stat label="Image" value={`${progress?.item}/${progress?.items}`} />}
        {progress?.itPerSec ? (
          <Stat
            label="Speed"
            value={progress.itPerSec >= 1 ? `${progress.itPerSec.toFixed(2)} it/s` : `${(1 / progress.itPerSec).toFixed(1)} s/it`}
          />
        ) : null}
        {progress?.etaSeconds != null && <Stat label="Remaining" value={formatDuration(progress.etaSeconds)} />}
        {progress && <Stat label="Elapsed" value={formatDuration(progress.elapsedSeconds)} />}
        <Button
          size="sm"
          variant="ghost"
          icon={<Square className="size-3 fill-current" />}
          onClick={() => api.cancelJob(job.id)}
          disabled={stage === "cancelling"}
        >
          {stage === "cancelling" ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span>
      {label} <span className="font-mono tabular text-fg-2">{value}</span>
    </span>
  );
}

function Ring({ fraction, active }: { fraction: number; active: boolean }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-[84px]">
      <svg viewBox="0 0 80 80" className={cx("size-full -rotate-90", active && fraction === 0 && "spin")}>
        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="5" />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="var(--mode)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={fraction === 0 && active ? c * 0.75 : c * (1 - fraction)}
          style={{
            transition: "stroke-dashoffset 0.5s ease",
            filter: "drop-shadow(0 0 6px color-mix(in oklab, var(--mode) 60%, transparent))",
          }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center font-mono text-[15px] font-semibold tabular text-fg">
        {Math.round(fraction * 100)}%
      </div>
    </div>
  );
}

export function TrackView({ asset, compact }: { asset: AssetRecord; compact?: boolean }) {
  const files = useFileActions();
  const song = asset.task !== "tts" && asset.task !== "sfx";
  const useAs = useStore((s) => s.useAssetAs);
  const regenerate = useStore((s) => s.regenerateSection);
  const setLightbox = useStore((s) => s.setLightbox);
  const models = useStore((s) => s.models);
  const mu = asset.request?.request?.music;
  const model = models.find((m) => m.id === asset.modelId);
  const plan = mu?.song;
  const canRepaint = models.some((m) => m.kind === "audio" && m.tasks.includes("repaint"));
  const chips = [
    plan ? `${plan.sections.length} sections · ${plan.totalBars} bars` : null,
    formatClock(asset.durationS),
    mu?.bpm ? `${mu.bpm} BPM` : null,
    plan?.key ? `${plan.key.tonic} ${plan.key.mode}` : (mu?.keyscale ?? null),
    mu?.timeSignature ? `${mu.timeSignature}/4` : null,
    asset.task === "tts"
      ? asset.request?.request?.voice?.speaker
      : asset.task === "sfx"
        ? "Sound FX"
        : mu?.instrumental
          ? "Instrumental"
          : mu?.vocalLanguage
            ? `Vocals · ${mu.vocalLanguage.toUpperCase()}`
            : null,
    asset.path.startsWith("data:") || asset.path.startsWith("blob:")
      ? "PREVIEW"
      : (asset.path.split(".").pop()?.toUpperCase() ?? null),
  ].filter((c): c is string => !!c);
  return (
    <div className="w-full max-w-[920px]">
      <div className={cx("card", compact ? "p-4" : "p-5")}>
        <div className="flex items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-mode-soft text-mode">
            {song ? <Music2 className="size-5" /> : asset.task === "tts" ? <Mic size={20} /> : <AudioLines size={20} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="line-clamp-2 text-[14px] font-semibold text-fg">{asset.prompt}</div>
            <div className="mt-0.5 text-[11.5px] text-fg-3">{model?.name ?? asset.modelId}</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <BlendChips style={mu?.style} genres={plan?.genres?.length ? plan.genres : null} />
          {chips.map((c) => (
            <span key={c} className="rounded-[7px] bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-2">
              {c}
            </span>
          ))}
        </div>
        <AudioPlayer asset={asset} className={compact ? "mt-3" : "mt-4"} compact={compact} sections={plan?.sections} />
        {plan && plan.request && canRepaint && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-3">Regenerate</span>
            {plan.sections.map((s, i) => (
              <button
                key={i}
                title={`New take of ${s.name} (${formatClock(s.start)}–${formatClock(s.end)}); the rest of the song is kept`}
                onClick={() => regenerate(asset, i)}
                className="flex h-6 items-center gap-1 rounded-[7px] bg-surface-2 px-2 text-[11px] text-fg-2 hover:bg-mode-soft hover:text-mode"
              >
                <RefreshCcw className="size-3" />
                {s.name}
              </button>
            ))}
          </div>
        )}
        {mu?.lyrics && !compact && !plan && (
          <details className="mt-4 rounded-[10px] border border-line bg-surface-2/50 px-3 py-2">
            <summary className="cursor-pointer text-[12px] font-medium text-fg-2">Lyrics</summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-fg-2 select-text">
              {mu.lyrics}
            </pre>
          </details>
        )}
      </div>
      <div className="mx-auto mt-3 flex w-fit items-center gap-1.5 rounded-[12px] border border-line bg-surface/90 p-1 shadow-card backdrop-blur">
        <ActionBtn icon={<RefreshCcw className="size-3.5" />} label="Remix" onClick={() => useAs(asset, "remix")} />
        {song && <ActionBtn icon={<Repeat2 className="size-3.5" />} label="Cover" onClick={() => useAs(asset, "cover")} />}
        {song && <ActionBtn icon={<Wand2 className="size-3.5" />} label="Repaint" onClick={() => useAs(asset, "repaint")} />}
        <ScoreVideoButton track={asset} />
        <div className="mx-1 h-5 w-px bg-line" />
        <FavButton asset={asset} />
        {isTauri && (
          <ActionBtn icon={<FolderOpen className="size-3.5" />} label="Reveal" iconOnly onClick={() => reveal(asset.path)} />
        )}
        {isTauri && (
          <ActionBtn icon={<Download className="size-3.5" />} label="Save as" iconOnly onClick={() => files.saveAs(asset)} />
        )}
        <ActionBtn icon={<Expand className="size-3.5" />} label="Inspect" iconOnly onClick={() => setLightbox(asset.id)} />
      </div>
    </div>
  );
}

/** Lay a music track under one of your videos (trimmed to the clip, faded out). */
export function ScoreVideoButton({ track }: { track: AssetRecord }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const assets = useStore((s) => s.assets);
  const toast = useStore((s) => s.toast);
  const setLightbox = useStore((s) => s.setLightbox);
  const videos = assets.filter((a) => a.kind === "video").slice(0, 12);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="top"
      className="w-[340px]"
      trigger={<ActionBtn icon={<Film className="size-3.5" />} label="Score a video" onClick={() => setOpen(!open)} />}
    >
      <div className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">Add this track to…</div>
      {videos.length === 0 && <div className="p-2 text-[12px] text-fg-3">Generate a video first.</div>}
      <div className="max-h-72 overflow-y-auto">
        {videos.map((v) => (
          <button
            key={v.id}
            disabled={!!busy}
            onClick={async () => {
              setBusy(v.id);
              try {
                const scored = await api.addSoundtrack(v.id, track.id, 1, 2);
                toast({
                  tone: "ok",
                  title: "Soundtrack added",
                  body: "Saved as a new video in your library.",
                  action: { label: "Open", run: () => setLightbox(scored.id) },
                });
                setOpen(false);
              } catch (e) {
                toast({ tone: "bad", title: "Couldn't add the soundtrack", body: toAppError(e).message });
              } finally {
                setBusy(null);
              }
            }}
            className="flex w-full items-center gap-2.5 rounded-[9px] p-1.5 text-left hover:bg-surface-2 disabled:opacity-50"
          >
            <MediaThumb asset={v} className="h-10 w-16 shrink-0 rounded-[7px]" showMeta={false} hoverPlay={false} />
            <span className="min-w-0 flex-1 truncate text-[12px] text-fg-2">{v.prompt}</span>
            <span className="text-[11px] tabular text-fg-3">{busy === v.id ? "…" : formatClock(v.durationS)}</span>
          </button>
        ))}
      </div>
    </Popover>
  );
}

function ActionBtn({
  icon,
  label,
  onClick,
  iconOnly,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  iconOnly?: boolean;
  accent?: boolean;
}) {
  return (
    <button
      title={label}
      onClick={onClick}
      className={cx(
        "flex h-7.5 items-center gap-1.5 rounded-[9px] text-[12px] font-medium transition-colors",
        iconOnly ? "w-7.5 justify-center" : "px-2.5",
        accent ? "text-cyan hover:bg-cyan-soft" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
      )}
    >
      {icon}
      {!iconOnly && label}
    </button>
  );
}

export function FavButton({ asset }: { asset: AssetRecord }) {
  const toggle = async () => {
    await api.setFavorite(asset.id, !asset.favorite);
    useStore.setState((s) => ({ assets: s.assets.map((a) => (a.id === asset.id ? { ...a, favorite: !a.favorite } : a)) }));
  };
  return (
    <button
      title={asset.favorite ? "Unfavorite" : "Favorite"}
      onClick={toggle}
      className={cx(
        "flex size-7.5 items-center justify-center rounded-[9px] transition-colors hover:bg-surface-2",
        asset.favorite ? "text-bad" : "text-fg-2",
      )}
    >
      <Heart className={cx("size-3.5", asset.favorite && "fill-current")} />
    </button>
  );
}
