import { AnimatePresence, motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Copy,
  FolderInput,
  FolderOpen,
  ImagePlus,
  Layers,
  Link2,
  Music2,
  RefreshCcw,
  Repeat2,
  Save,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, confirmDialog, isTauri, mediaUrl, reveal, toAppError } from "../lib/api";
import { formatBytes, formatClock, formatDateTime, taskLabel } from "../lib/format";
import type { AssetRecord } from "../lib/types";
import { channel, labels } from "../lib/studio";
import { AudioPlayer } from "./AudioPlayer";
import { BlendChips, styleTags } from "./BlendChips";
import { FileName, folderOf, useFileActions } from "./FileActions";
import { useStore } from "../store";
import { FavButton, ScoreVideoButton } from "../views/create/Stage";
import { Button } from "./ui";

/** Pick one of your music tracks to lay under this video. */
function ScoreWithTrack({ video }: { video: AssetRecord }) {
  const assets = useStore((s) => s.assets);
  const toast = useStore((s) => s.toast);
  const setLightbox = useStore((s) => s.setLightbox);
  const [busy, setBusy] = useState(false);
  const [volume, setVolume] = useState(1);
  const tracks = assets.filter((a) => a.kind === "audio").slice(0, 30);
  if (!tracks.length) return null;
  return (
    <div data-mode="audio" className="rounded-[12px] border border-line bg-surface p-2.5">
      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">
        <span className="flex items-center gap-1.5">
          <Music2 className="size-3.5 text-pink" /> Score with a track
        </span>
        <span className="normal-case tracking-normal font-normal">vol {Math.round(volume * 100)}%</span>
      </div>
      <input
        type="range"
        className="range mb-2"
        min={0}
        max={1.5}
        step={0.05}
        value={volume}
        style={{ ["--pct" as string]: `${(volume / 1.5) * 100}%` }}
        onChange={(e) => setVolume(Number(e.target.value))}
        aria-label="Soundtrack volume"
      />
      <select
        disabled={busy}
        value=""
        onChange={async (e) => {
          const id = e.target.value;
          if (!id) return;
          setBusy(true);
          try {
            const scored = await api.addSoundtrack(video.id, id, volume, 2);
            toast({
              tone: "ok",
              title: "Soundtrack added",
              body: "Saved as a new video.",
              action: { label: "Open", run: () => setLightbox(scored.id) },
            });
            setLightbox(scored.id);
          } catch (err) {
            toast({ tone: "bad", title: "Couldn't add the soundtrack", body: toAppError(err).message });
          } finally {
            setBusy(false);
          }
        }}
        className="h-8 w-full rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg-2 focus:outline-none"
      >
        <option value="">{busy ? "Mixing…" : "Choose a track…"}</option>
        {tracks.map((t) => (
          <option key={t.id} value={t.id}>
            {(t.prompt ?? "Track").slice(0, 44)} · {formatClock(t.durationS)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Lightbox() {
  const id = useStore((s) => s.lightbox);
  const assets = useStore((s) => s.assets);
  const models = useStore((s) => s.models);
  const setLightbox = useStore((s) => s.setLightbox);
  const useAs = useStore((s) => s.useAssetAs);
  const toast = useStore((s) => s.toast);
  const index = useMemo(() => assets.findIndex((a) => a.id === id), [assets, id]);
  const asset = index >= 0 ? assets[index] : null;
  const [renaming, setRenaming] = useState(false);
  const files = useFileActions();

  useEffect(() => setRenaming(false), [id]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      // Typing in a field (e.g. renaming) never navigates or closes.
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "F2" && isTauri) {
        e.preventDefault();
        setRenaming(true);
      }
      if (e.key === "Escape") setLightbox(null);
      if (e.key === "ArrowRight" && index < assets.length - 1) setLightbox(assets[index + 1].id);
      if (e.key === "ArrowLeft" && index > 0) setLightbox(assets[index - 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, index, assets, setLightbox]);

  const model = asset ? models.find((m) => m.id === asset.modelId) : null;
  const r = asset?.request?.request;
  const url = asset ? mediaUrl(asset.path) : undefined;
  const playable = asset?.kind === "video" && url && !url.startsWith("data:");

  return (
    <AnimatePresence>
      {asset && (
        <motion.div
          className="asset-overlay fixed inset-0 z-[90] flex bg-black/80 backdrop-blur-md"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          <div className="relative flex min-w-0 flex-1 items-center justify-center p-10" onClick={() => setLightbox(null)}>
            <div onClick={(e) => e.stopPropagation()} className="flex max-h-full max-w-full items-center justify-center">
              {asset.kind === "audio" ? (
                <div data-mode="audio" className="w-[min(860px,calc(100vw-480px))] rounded-[16px] border border-line bg-panel p-5">
                  <AudioPlayer key={asset.id} asset={asset} autoPlay />
                </div>
              ) : playable ? (
                <video
                  key={asset.id}
                  src={url}
                  poster={mediaUrl(asset.thumbPath)}
                  controls
                  autoPlay
                  loop
                  className="max-h-[calc(100vh-80px)] max-w-full rounded-[12px]"
                />
              ) : (
                <img
                  src={asset.kind === "video" ? mediaUrl(asset.thumbPath) : url}
                  alt=""
                  className="max-h-[calc(100vh-80px)] max-w-full rounded-[12px] object-contain"
                  draggable={false}
                />
              )}
            </div>
            {index > 0 && (
              <button
                aria-label="Previous"
                onClick={(e) => (e.stopPropagation(), setLightbox(assets[index - 1].id))}
                className="absolute left-4 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <ChevronLeft className="size-5" />
              </button>
            )}
            {index < assets.length - 1 && (
              <button
                aria-label="Next"
                onClick={(e) => (e.stopPropagation(), setLightbox(assets[index + 1].id))}
                className="absolute right-4 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <ChevronRight className="size-5" />
              </button>
            )}
          </div>
          <aside className="flex w-[360px] shrink-0 flex-col border-l border-line bg-panel" data-mode={asset.kind}>
            <div className="flex h-12 items-center justify-between border-b border-line px-4">
              <span className="text-[12.5px] font-semibold">{labels[channel(asset.kind, asset.task)]} details</span>
              <div className="flex items-center gap-1">
                <FavButton asset={asset} />
                <button
                  aria-label="Close"
                  onClick={() => setLightbox(null)}
                  className="flex size-7.5 items-center justify-center rounded-[9px] text-fg-2 hover:bg-surface-2"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              <div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">File</div>
                {!isTauri ? (
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-fg-2">
                      {asset.kind === "audio"
                        ? "Silent WAV preview"
                        : asset.kind === "video"
                          ? "Simulation poster"
                          : "Simulated image"}
                    </span>
                    <a
                      className="text-xs font-medium text-accent-hi"
                      href={asset.path}
                      download={
                        asset.id + (asset.kind === "audio" ? ".wav" : asset.path.startsWith("data:image/png") ? ".png" : ".jpg")
                      }
                    >
                      Download
                    </a>
                  </div>
                ) : (
                  <>
                    <FileName asset={asset} editing={renaming} onEditingChange={setRenaming} className="w-full" />
                    <div className="mt-1 truncate text-[11.5px] text-fg-3" title={asset.path}>
                      {formatBytes(asset.fileSize)} · {folderOf(asset.path)}
                    </div>
                    <div className="mt-2.5 grid grid-cols-4 gap-1">
                      {[
                        {
                          label: "Save as…",
                          icon: <Save className="size-3.5" />,
                          title: "Save a copy anywhere, in another format if you like",
                          run: () => files.saveAs(asset),
                        },
                        {
                          label: "Move…",
                          icon: <FolderInput className="size-3.5" />,
                          title: "Move the file to another folder; the library follows it",
                          run: () => files.moveTo(asset),
                        },
                        {
                          label: "Show",
                          icon: <FolderOpen className="size-3.5" />,
                          title: "Show in folder",
                          run: () => reveal(asset.path),
                        },
                        {
                          label: "Path",
                          icon: <Link2 className="size-3.5" />,
                          title: "Copy the full path",
                          run: () => files.copyPath(asset),
                        },
                      ].map((a) => (
                        <button
                          key={a.label}
                          title={a.title}
                          onClick={a.run}
                          className="flex h-12 flex-col items-center justify-center gap-1 rounded-[9px] border border-line bg-surface text-[11px] text-fg-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-fg"
                        >
                          {a.icon}
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">Prompt</span>
                  <button
                    className="text-fg-3 hover:text-fg"
                    title="Copy prompt"
                    onClick={() => {
                      navigator.clipboard.writeText(asset.prompt ?? "");
                      toast({ tone: "info", title: "Prompt copied" });
                    }}
                  >
                    <Copy className="size-3.5" />
                  </button>
                </div>
                <p className="text-[13px] leading-relaxed text-fg select-text">{asset.prompt}</p>
              </div>
              <dl className="grid grid-cols-[96px_1fr] gap-y-2 text-[12px]">
                <dt className="text-fg-3">Model</dt>
                <dd className="text-fg-2">{model?.name ?? asset.modelId}</dd>
                <dt className="text-fg-3">Task</dt>
                <dd className="text-fg-2">{asset.task ? taskLabel[asset.task] : "-"}</dd>
                {asset.kind === "audio" ? (
                  <>
                    <dt className="text-fg-3">Length</dt>
                    <dd className="tabular text-fg-2">{formatClock(asset.durationS)}</dd>
                    {((r?.music?.style?.genres.length ?? 0) > 0 || (r?.music?.song?.genres?.length ?? 0) > 0) && (
                      <>
                        <dt className="text-fg-3">Blend</dt>
                        <dd className="flex flex-wrap gap-1">
                          <BlendChips style={r?.music?.style} genres={r?.music?.song?.genres?.length ? r.music.song.genres : null} />
                        </dd>
                      </>
                    )}
                    {styleTags(r?.music?.style) && (
                      <>
                        <dt className="text-fg-3">Style</dt>
                        <dd className="text-fg-2">{styleTags(r?.music?.style)}</dd>
                      </>
                    )}
                    {r?.voice && (
                      <>
                        <dt className="text-fg-3">Speech</dt>
                        <dd className="text-fg-2">
                          {r.voice.speaker} · {r.voice.language} · {r.voice.speed}×
                        </dd>
                      </>
                    )}
                    {r?.music && channel(asset.kind, asset.task) === "music" && (
                      <>
                        <dt className="text-fg-3">Musical</dt>
                        <dd className="text-fg-2">
                          {[
                            r.music.bpm ? `${r.music.bpm} BPM` : "auto tempo",
                            r.music.keyscale ?? "auto key",
                            r.music.timeSignature ? `${r.music.timeSignature}/4` : null,
                            r.music.instrumental ? "instrumental" : `vocals (${r.music.vocalLanguage})`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </dd>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <dt className="text-fg-3">Size</dt>
                    <dd className="font-mono tabular text-fg-2">
                      {asset.width} × {asset.height}
                    </dd>
                  </>
                )}
                {asset.kind === "video" && (
                  <>
                    <dt className="text-fg-3">Duration</dt>
                    <dd className="tabular text-fg-2">
                      {asset.durationS?.toFixed(2)} s · {asset.frames} frames · {asset.fps} fps
                    </dd>
                  </>
                )}
                <dt className="text-fg-3">Seed</dt>
                <dd className="font-mono tabular text-fg-2 select-text">{asset.seed}</dd>
                {r && !r.voice && (
                  <>
                    <dt className="text-fg-3">Steps</dt>
                    <dd className="tabular text-fg-2">{r.steps}</dd>
                    <dt className="text-fg-3">Guidance</dt>
                    <dd className="tabular text-fg-2">
                      {r.guidance}
                      {r.guidance2 != null ? ` / ${r.guidance2}` : ""}
                    </dd>
                  </>
                )}
                {asset.request?.plan && (
                  <>
                    <dt className="text-fg-3">Memory</dt>
                    <dd className="text-fg-2">{asset.request.plan}</dd>
                  </>
                )}
                <dt className="text-fg-3">Created</dt>
                <dd className="text-fg-2">{formatDateTime(asset.createdAt)}</dd>
              </dl>
            </div>
            <div className="space-y-2 border-t border-line p-4">
              <div className="grid grid-cols-3 gap-2">
                <Button icon={<RefreshCcw className="size-3.5" />} onClick={() => useAs(asset, "remix")}>
                  Remix
                </Button>
                {asset.kind === "audio" ? (
                  <>
                    <Button variant="subtle" icon={<Repeat2 className="size-3.5" />} onClick={() => useAs(asset, "cover")}>
                      Cover
                    </Button>
                    <Button icon={<Wand2 className="size-3.5" />} onClick={() => useAs(asset, "repaint")}>
                      Repaint
                    </Button>
                  </>
                ) : asset.kind === "image" ? (
                  <>
                    <Button
                      variant="subtle"
                      icon={<Clapperboard className="size-3.5" />}
                      onClick={() => useAs(asset, "animate")}
                      data-mode="video"
                    >
                      Animate
                    </Button>
                    <Button icon={<Wand2 className="size-3.5" />} onClick={() => useAs(asset, "edit")}>
                      Edit
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="subtle" icon={<Layers className="size-3.5" />} onClick={() => useAs(asset, "extend")}>
                      Extend
                    </Button>
                    <Button icon={<ImagePlus className="size-3.5" />} onClick={() => useAs(asset, "lastFrame")}>
                      Last frame
                    </Button>
                  </>
                )}
              </div>
              {asset.kind === "video" && <ScoreWithTrack video={asset} />}
              {asset.kind === "audio" && (
                <div className="flex justify-center">
                  <ScoreVideoButton track={asset} />
                </div>
              )}
              <Button
                variant="ghost"
                className="w-full text-bad hover:text-bad"
                icon={<Trash2 className="size-3.5" />}
                onClick={async () => {
                  const ok = await confirmDialog("Delete this asset and its file from disk? This cannot be undone.", "Delete asset");
                  if (!ok) return;
                  const next = assets[index + 1] ?? assets[index - 1];
                  await api.deleteAsset(asset.id, true);
                  useStore.setState((s) => ({ assets: s.assets.filter((a) => a.id !== asset.id) }));
                  setLightbox(next?.id ?? null);
                }}
              >
                Delete
              </Button>
            </div>
          </aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
