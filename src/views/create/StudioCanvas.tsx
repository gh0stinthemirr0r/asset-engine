import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Expand,
  Image as ImageIcon,
  LayoutGrid,
  Film,
  Heart,
  ZoomIn,
  ZoomOut,
  X,
  Sparkles,
  RefreshCcw,
  ImagePlus,
  Clapperboard,
  Layers,
} from "lucide-react";
import { isTauri, mediaUrl, api } from "../../lib/api";
import { channel, examples, type Channel } from "../../lib/studio";
import { useStore, useModel } from "../../store";
import { MediaThumb } from "../../components/MediaThumb";
import { useFileActions } from "../../components/FileActions";
import { JobProgressView, TrackView } from "./Stage";

function Empty({ kind }: { kind: Channel }) {
  const p = useStore((s) => s.create.params[s.create.mode]);
  const m = useModel();
  const audio = kind !== "image" && kind !== "video";
  const prompt = useStore((s) => s.create.prompt);
  const seconds = useStore((s) => s.create.estimate?.request.audioSeconds);
  const n = prompt.trim().split(/\s+/).filter(Boolean).length;
  const details =
    kind === "voice"
      ? [p?.voice.speaker, n + " words", seconds ? "≈ " + Math.ceil(seconds) + "s" : null]
      : kind === "music"
        ? [p?.seconds + "s", p?.music.bpm ? p.music.bpm + " BPM" : null, p?.music.instrumental ? "Instrumental" : "Vocals"]
        : kind === "sfx"
          ? [
              p?.seconds + "s",
              m?.audio?.sampleRate ? m.audio.sampleRate / 1000 + " kHz" : null,
              m?.audio?.channels === 2 ? "Stereo" : "Mono",
            ]
          : [];
  return (
    <div className="empty-studio">
      {audio ? (
        <div className="soundscape" aria-hidden="true">
          {Array.from({ length: 145 }, (_, i) => {
            const t = i / 145;
            const wave = (Math.sin(i * 0.7) + Math.cos(i * 1.68) + 3) / 5;
            const k =
              kind === "sfx"
                ? Math.exp(-Math.abs(t - 0.32) * 6)
                : kind === "music"
                  ? Math.sin(t * Math.PI)
                  : Math.abs(Math.sin(t * 18)) * Math.sin(t * Math.PI);
            return <i key={i} style={{ height: 2 + Math.pow(wave, 2) * k * 98 + "%" }} />;
          })}
        </div>
      ) : (
        <div className="empty-icon">{kind === "video" ? <Film size={35} /> : <ImageIcon size={35} />}</div>
      )}
      <strong>
        {
          {
            music: "Compose a track",
            voice: "Voice studio",
            sfx: "Design a sound",
            video: "Direct a shot",
            image: "Start a new image",
          }[kind]
        }
      </strong>
      <span>
        {audio
          ? details.filter(Boolean).join("   ·   ")
          : kind === "video"
            ? "Describe the motion or add a start frame."
            : "Write a prompt or choose an example."}
      </span>
    </div>
  );
}

function Viewer({ url, close, prompt }: { url: string; close: () => void; prompt: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [scale, zoom] = useState(1);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog className="example-viewer" ref={dialog} onCancel={close}>
      <div onClick={close}>
        <img
          src={url}
          alt={prompt}
          style={{ width: scale * 100 + "%", maxWidth: "none", height: scale * 100 + "%" }}
          onClick={(e) => {
            e.stopPropagation();
            zoom(scale === 1 ? 2 : 1);
          }}
        />
      </div>
      <section>
        <button title="Zoom out" disabled={scale <= 1} onClick={() => zoom(scale - 0.5)}>
          <ZoomOut />
        </button>
        {scale * 100}%
        <button title="Zoom in" disabled={scale >= 4} onClick={() => zoom(scale + 0.5)}>
          <ZoomIn />
        </button>
        <button title="Close preview" onClick={close}>
          <X />
        </button>
      </section>
    </dialog>
  );
}

export function StudioCanvas({ kind }: { kind: Channel }) {
  const assets = useStore((s) => s.assets);
  const current = useStore((s) => s.create.focusAssetId);
  const blank = useStore((s) => !!s.create.blank[s.create.mode]);
  const all = useStore((s) => s.jobs);
  const running = Object.values(all).filter((j) => channel(j.kind, j.task) === kind && ["queued", "running"].includes(j.status));
  const job = running.find((j) => j.status === "running") ?? running[0];
  const progress = useStore((s) => (job ? s.progress[job.id] : undefined));
  const focus = useStore((s) => s.focusAsset);
  const view = useStore((s) => s.setView);
  const setPrompt = useStore((s) => s.setPrompt);
  const lightbox = useStore((s) => s.setLightbox);
  const useAs = useStore((s) => s.useAssetAs);
  const toast = useStore((s) => s.toast);
  const files = useFileActions();
  const [enlarged, expand] = useState(false);
  const [starred, star] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("ae.example-stars") || "[]");
    } catch {
      return [];
    }
  });
  const [failed, setFailed] = useState("");
  const items = assets.filter((a) => channel(a.kind, a.task) === kind);
  const samples = kind === "image" ? examples : [];
  const showProgress = job && !current && !blank;
  const id = showProgress || blank ? null : (current ?? items[0]?.id ?? samples[0]?.id);
  const sample = samples.find((x) => x.id === id);
  const asset = items.find((a) => a.id === id);
  const url = sample?.url ?? mediaUrl(asset?.path);
  const alt = sample?.prompt ?? asset?.prompt ?? "";
  const favorite = asset?.favorite ?? starred.includes(id ?? "");
  const visual = asset?.kind === "image" || asset?.kind === "video" || sample;
  const video = asset?.kind === "video" && !url?.startsWith("data:image");
  const strip = [...items.slice(0, 30), ...samples];
  const stripEl = useRef<HTMLDivElement>(null);
  const select = (key: string) => {
    const ex = samples.find((x) => x.id === key);
    if (ex) setPrompt(ex.prompt);
    focus(key);
  };
  useEffect(() => {
    stripEl.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [id]);
  const toggle = async () => {
    try {
      if (asset) {
        await api.setFavorite(asset.id, !favorite);
        useStore.setState((s) => ({ assets: s.assets.map((a) => (a.id === asset.id ? { ...a, favorite: !favorite } : a)) }));
      } else if (sample) {
        const ids = favorite ? starred.filter((s) => s !== sample.id) : [...starred, sample.id];
        localStorage.setItem("ae.example-stars", JSON.stringify(ids));
        star(ids);
      }
    } catch {
      toast({ tone: "warn", title: "Couldn't update favorites" });
    }
  };
  const download = () => {
    if (asset && isTauri) {
      void files.saveAs(asset);
      return;
    }
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = sample
      ? sample.id + ".webp"
      : "asset-" + id + (url.startsWith("data:image/jpeg") ? ".jpg" : url.startsWith("data:image/png") ? ".png" : "");
    a.click();
  };
  const inspect = () => (asset ? lightbox(asset.id) : expand(true));
  return (
    <>
      <div className={"work-canvas" + (visual ? " visual" : "")}>
        {showProgress ? (
          <JobProgressView job={job} progress={progress} />
        ) : asset?.kind === "audio" ? (
          <div className="track-stage">
            <TrackView asset={asset} compact={false} />
          </div>
        ) : url && visual ? (
          <>
            {failed === url ? (
              <div role="alert" className="text-white">
                Media unavailable. Check the original file location.
              </div>
            ) : video ? (
              <video
                key={url}
                src={url}
                poster={mediaUrl(asset?.thumbPath)}
                autoPlay
                loop
                muted
                controls
                playsInline
                onError={() => setFailed(url)}
              />
            ) : (
              <img
                className={sample ? "sample-art" : "output-art"}
                key={url}
                src={url}
                alt={alt}
                draggable={false}
                onError={() => setFailed(url)}
                onDoubleClick={inspect}
              />
            )}
            <div className="canvas-actions">
              <button title={favorite ? "Remove from favorites" : "Add to favorites"} aria-pressed={favorite} onClick={toggle}>
                <Heart size={17} fill={favorite ? "currentColor" : "none"} />
              </button>
              {(!isTauri || asset) && (
                <button title="Download" onClick={download}>
                  <Download size={17} />
                </button>
              )}
              {isTauri && sample && (
                <button
                  title="Copy prompt"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(alt);
                      toast({ tone: "ok", title: "Prompt copied" });
                    } catch {
                      toast({ tone: "warn", title: "Can't access clipboard" });
                    }
                  }}
                >
                  <Copy size={16} />
                </button>
              )}
              <button title="Expand" onClick={inspect}>
                <Expand size={17} />
              </button>
            </div>
            {!video && (
              <div className="canvas-caption">
                {sample ? (
                  <>
                    Example
                    <i />
                  </>
                ) : !isTauri ? (
                  <>
                    {asset?.kind === "video" ? "Simulation poster" : "Preview"}
                    <i />
                  </>
                ) : null}
                {(sample ?? asset)?.width} × {(sample ?? asset)?.height}
              </div>
            )}
            {asset && (
              <div className={"asset-actions" + (video ? " above-player" : "")}>
                <button onClick={() => useAs(asset, "remix")}>
                  <RefreshCcw />
                  Remix
                </button>
                {asset.kind === "video" ? (
                  <>
                    <button onClick={() => useAs(asset, "extend")}>
                      <Layers />
                      Extend
                    </button>
                    <button onClick={() => useAs(asset, "lastFrame")}>
                      <ImagePlus />
                      Last frame
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => useAs(asset, "edit")}>
                      <Sparkles />
                      Edit
                    </button>
                    <button onClick={() => useAs(asset, "animate")}>
                      <Clapperboard />
                      Animate
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        ) : (
          <Empty kind={kind} />
        )}
        {job && !showProgress && (
          <button className="job-badge" onClick={() => focus(null)}>
            {job.status === "queued" ? "Queued" : "Rendering " + Math.round((progress?.fraction ?? 0) * 100) + "%"}
          </button>
        )}
      </div>
      {strip.length > 0 && (
        <div className="strip-holder">
          {strip.length > 7 && (
            <button title="Previous" onClick={() => stripEl.current?.scrollBy({ left: -360, behavior: "smooth" })}>
              <ChevronLeft size={17} />
            </button>
          )}
          <div className="sample-strip" ref={stripEl}>
            {strip.map((item) => (
              <button
                key={item.id}
                title={"url" in item ? "Use example prompt · " + item.prompt : (item.prompt ?? "Preview result")}
                aria-pressed={item.id === id}
                onClick={() => select(item.id)}
              >
                {"url" in item ? (
                  <img src={item.url} alt={item.prompt} draggable={false} />
                ) : (
                  <MediaThumb asset={item} className="absolute inset-0" hoverPlay={false} />
                )}
                {("url" in item ? starred.includes(item.id) : item.favorite) && (
                  <Heart className="absolute top-1 right-1 fill-white text-white" size={12} />
                )}
              </button>
            ))}
          </div>
          {strip.length > 7 && (
            <button title="Next" onClick={() => stripEl.current?.scrollBy({ left: 360, behavior: "smooth" })}>
              <ChevronRight size={17} />
            </button>
          )}
          <button className="library-button" title="Open asset library" onClick={() => view("library")}>
            <LayoutGrid size={19} />
          </button>
        </div>
      )}
      {enlarged && sample && <Viewer url={sample.url} close={() => expand(false)} prompt={alt} />}
    </>
  );
}
