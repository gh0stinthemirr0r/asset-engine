import { ArrowLeftRight, ChevronLeft, ChevronRight, Download, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFileActions } from "../components/FileActions";
import { Button, IconButton, Segmented } from "../components/ui";
import { isTauri, mediaUrl } from "../lib/api";
import { basename, formatBytes, taskLabel } from "../lib/format";
import { channel, labels } from "../lib/studio";
import type { AssetRecord, ModelView, NormalizedRequest } from "../lib/types";
import { useStore } from "../store";

type Pair = [AssetRecord, AssetRecord];
type Field = string | number | boolean | null | undefined;

export function assetName(a: AssetRecord) {
  if (!/^(blob:|data:)/.test(a.path)) return basename(a.path);
  const ext = a.path.startsWith("data:image/jpeg")
    ? "jpg"
    : a.path.startsWith("data:image/png")
      ? "png"
      : a.kind === "audio"
        ? "wav"
        : a.kind === "video"
          ? "mp4"
          : "webp";
  return `${channel(a.kind, a.task)}-${a.id.slice(0, 8)}.${ext}`;
}

export function downloadPreview(a: AssetRecord) {
  const link = document.createElement("a");
  link.download = assetName(a);
  link.href = a.path;
  link.click();
}

function parameters(a: AssetRecord, request: NormalizedRequest | undefined, models: ModelView[]): Record<string, Field> {
  const r = request;
  const modelId = r?.modelId ?? a.modelId;
  const m = models.find((x) => x.id === modelId);
  const task = a.task ?? r?.task;
  const music = r?.music;
  const track = channel(a.kind, task) === "music" ? music : undefined;
  const w = a.width || r?.width;
  const h = a.height || r?.height;
  const duration = a.durationS ?? r?.frames?.seconds ?? r?.audioSeconds;
  return {
    Model: m?.name ?? modelId,
    Seed: a.seed ?? r?.seed,
    Prompt: r?.prompt || a.prompt,
    "Negative prompt": r?.negativePrompt,
    Task: task ? (taskLabel[task] ?? task) : labels[channel(a.kind, task)],
    Steps: r?.steps,
    Guidance: r?.guidance,
    "Second guidance": r?.guidance2,
    Resolution: w && h ? `${w} × ${h}` : null,
    Aspect: r?.aspect,
    Duration: duration != null ? `${+duration.toFixed(3)} s` : null,
    Frames: a.frames ?? r?.frames?.totalFrames,
    "Frame rate": a.fps ?? r?.frames?.fps,
    Soundtrack: a.kind === "video" ? r?.audio : null,
    "Color matching": a.kind === "video" ? r?.colorMatch : null,
    References: r?.images?.map((file, i) => (file.startsWith("data:") ? `Embedded image ${i + 1}` : basename(file))).join(", "),
    "Continues from": r?.extendFrom && basename(r.extendFrom.path),
    Speaker: r?.voice?.speaker,
    Language: r?.voice?.language || track?.vocalLanguage,
    Speed: r?.voice && `${r.voice.speed}×`,
    Format: music?.outputFormat?.toUpperCase(),
    Instrumental: track?.instrumental,
    Tempo: track?.bpm,
    Key: track?.keyscale,
    Meter: track?.timeSignature,
    Lyrics: track?.lyrics,
    Caption: track?.caption,
    Structure: track?.song?.request?.structure,
    "Flow shift": track?.shift,
    "Guidance window": track?.cfgInterval?.join(" – "),
    "Source audio": track?.sourceAudio && basename(track.sourceAudio),
    "Cover strength": track?.coverStrength,
    "Repaint range": track?.repaintStart != null ? `${track.repaintStart} – ${track.repaintEnd} s` : null,
    "Batch size": r?.count,
    "Memory plan": a.request?.plan,
    "File size": a.fileSize != null ? formatBytes(a.fileSize) : null,
  };
}

function Preview({ asset, side }: { asset: AssetRecord; side: string }) {
  const [failed, setFailed] = useState(false);
  const src = mediaUrl(asset.path);
  const poster = mediaUrl(asset.thumbPath);
  const still = asset.kind === "video" && src?.startsWith("data:image/");
  const error = () => setFailed(true);
  if (failed || !src) return <div className="ab-preview text-fg-2">Preview unavailable</div>;
  const label = `${side} · ${assetName(asset)}`;
  return (
    <div className="ab-preview">
      {asset.kind === "audio" ? (
        <>
          {poster && <img className="ab-wave" src={poster} alt="" />}
          <audio controls preload="metadata" src={src} aria-label={label} onError={error} />
        </>
      ) : asset.kind === "video" && !still ? (
        <video controls playsInline preload="metadata" src={src} poster={poster} aria-label={label} onError={error} />
      ) : (
        <img src={src} alt={label} onError={error} />
      )}
      {still && <span className="ab-sim">Simulation poster</span>}
    </div>
  );
}

function Wipe({ assets }: { assets: Pair }) {
  const [position, setPosition] = useState(50);
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="ab-preview text-fg-2">Image unavailable</div>;
  return (
    <div className="ab-wipe">
      <img src={mediaUrl(assets[1].path)} alt="Result B" onError={() => setFailed(true)} />
      <img
        src={mediaUrl(assets[0].path)}
        alt="Result A"
        onError={() => setFailed(true)}
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      />
      <div className="ab-seam" style={{ left: position + "%" }}>
        <span>
          <ChevronLeft size={15} />
          <ChevronRight size={15} />
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={position}
        aria-label="Image wipe position"
        aria-valuetext={`${position}% result A, ${100 - position}% result B`}
        onChange={(e) => setPosition(Number(e.target.value))}
      />
    </div>
  );
}

const display = (v: Field) => (v === true ? "On" : v === false ? "Off" : v == null || v === "" ? "—" : String(v));

export function AssetComparison({ assets, onClose }: { assets: Pair; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [swap, setSwap] = useState(false);
  const [changesOnly, setChangesOnly] = useState(false);
  const [mode, setMode] = useState<"split" | "wipe">("split");
  const files = useFileActions();
  const recall = useStore((s) => s.recall);
  const models = useStore((s) => s.models);
  const jobs = useStore((s) => s.jobs);
  const pair: Pair = swap ? [assets[1], assets[0]] : assets;
  const requests = pair.map((a) => a.request?.request ?? (a.jobId ? jobs[a.jobId]?.request : undefined));
  const [a, b] = pair.map((item, i) => parameters(item, requests[i], models));
  const fields = Object.keys(a).filter((k) => display(a[k]) !== "—" || display(b[k]) !== "—");
  const differing = fields.filter((k) => display(a[k]) !== display(b[k]));
  const rows = changesOnly ? differing : fields;

  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => {
      d.querySelectorAll<HTMLMediaElement>("video, audio").forEach((el) => el.pause());
      d.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="ab-dialog"
      aria-labelledby="ab-heading"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPlayCapture={(e) => {
        dialog.current?.querySelectorAll<HTMLMediaElement>("video, audio").forEach((el) => {
          if (el !== e.target) el.pause();
        });
      }}
    >
      <div className="ab-body">
        <header>
          <h2 id="ab-heading">Compare results</h2>
          {pair.every((item) => item.kind === "image") && (
            <Segmented
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: "split", label: "Side by side" },
                { value: "wipe", label: "Wipe" },
              ]}
            />
          )}
          <IconButton label="Swap results" onClick={() => setSwap(!swap)}>
            <ArrowLeftRight size={16} />
          </IconButton>
          <IconButton label="Close comparison" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </header>
        <div className="ab-content">
          <div className="ab-pair">
            {pair.map((item, i) => {
              const side = i ? "B" : "A";
              const r = requests[i];
              const canRecall = !!r && models.some((m) => m.id === r.modelId);
              return (
                <div className="ab-title" key={item.id}>
                  <span className="ab-letter">{side}</span>
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate" title={assetName(item)}>
                      {assetName(item)}
                    </strong>
                    <small>{labels[channel(item.kind, item.task)]}</small>
                  </div>
                  <IconButton label={`Download result ${side}`} onClick={() => (isTauri ? files.saveAs(item) : downloadPreview(item))}>
                    <Download size={15} />
                  </IconButton>
                  <Button
                    size="sm"
                    variant="subtle"
                    icon={<RotateCcw size={13} />}
                    aria-label={`Recall result ${side}`}
                    disabled={!canRecall}
                    title={canRecall ? "Restore settings and seed in the studio" : "Original model or settings unavailable"}
                    onClick={() => {
                      if (!r) return;
                      // An individual take may have a different seed from the first image in the batch.
                      recall({ ...r, seed: item.seed ?? r.seed });
                      onClose();
                    }}
                  >
                    Recall
                  </Button>
                </div>
              );
            })}
          </div>

          {mode === "wipe" ? (
            <Wipe assets={pair} />
          ) : (
            <div className="ab-pair">
              {pair.map((item, i) => (
                <Preview key={item.id} asset={item} side={i ? "B" : "A"} />
              ))}
            </div>
          )}

          <div className="ab-options">
            <h3>Generation settings</h3>
            <label>
              <input type="checkbox" checked={changesOnly} onChange={(e) => setChangesOnly(e.target.checked)} />
              Differences only ({differing.length})
            </label>
          </div>
          <dl className="ab-data">
            {rows.map((k) => (
              <div key={k} data-different={differing.includes(k)}>
                <dt>{k}</dt>
                <dd>
                  <span className="sr-only">Result A </span>
                  {display(a[k])}
                </dd>
                <dd>
                  <span className="sr-only">Result B </span>
                  {display(b[k])}
                </dd>
              </div>
            ))}
          </dl>
          {rows.length === 0 && <p className="py-5 text-center text-fg-2">No differences in the saved settings.</p>}
        </div>
      </div>
    </dialog>
  );
}
