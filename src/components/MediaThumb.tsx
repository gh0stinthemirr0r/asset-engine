import { Film, ImageIcon, Music2, Play } from "lucide-react";
import { useState } from "react";
import { mediaUrl } from "../lib/api";
import { formatClock } from "../lib/format";
import type { AssetRecord } from "../lib/types";
import { cx } from "./ui";

/** Thumbnail that previews videos on hover (muted, looping). */
export function MediaThumb({
  asset,
  className,
  fit = "cover",
  showMeta = true,
  hoverPlay = true,
}: {
  asset: AssetRecord;
  className?: string;
  fit?: "cover" | "contain";
  showMeta?: boolean;
  hoverPlay?: boolean;
}) {
  const [hover, setHover] = useState(false);
  const [failed, setFailed] = useState(false);
  if (asset.kind === "audio") {
    const wave = mediaUrl(asset.thumbPath);
    return (
      <div data-mode="audio" className={cx(!/\b(absolute|fixed)\b/.test(className ?? "") && "relative", "overflow-hidden bg-[color-mix(in_oklab,var(--pink)_9%,var(--surface-2))]", className)}>
        {wave && <img src={wave} alt="" loading="lazy" draggable={false} className="absolute inset-x-0 top-1/2 h-3/4 w-full -translate-y-1/2 object-fill opacity-90" />}
        <div className="absolute left-1.5 top-1.5 flex size-5 items-center justify-center rounded-[6px] bg-black/45 text-pink backdrop-blur">
          <Music2 className="size-3" />
        </div>
        {showMeta && (
          <div className="absolute bottom-1.5 left-1.5 rounded-[6px] bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white tabular backdrop-blur">{formatClock(asset.durationS)}</div>
        )}
      </div>
    );
  }
  const thumb = mediaUrl(asset.thumbPath ?? (asset.kind === "image" ? asset.path : null));
  const isVideo = asset.kind === "video";
  const playable = isVideo && !asset.path.startsWith("data:");

  return (
    <div
      className={cx(!/\b(absolute|fixed)\b/.test(className ?? "") && "relative", "overflow-hidden bg-surface-2", className)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {thumb && !failed ? (
        <img
          src={thumb}
          alt={asset.prompt ?? ""}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className={cx("absolute inset-0 size-full", fit === "cover" ? "object-cover" : "object-contain")}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-fg-3">
          {isVideo ? <Film className="size-5" /> : <ImageIcon className="size-5" />}
        </div>
      )}
      {playable && hoverPlay && hover && (
        <video
          src={mediaUrl(asset.path)}
          muted
          autoPlay
          loop
          playsInline
          className={cx("absolute inset-0 size-full", fit === "cover" ? "object-cover" : "object-contain")}
        />
      )}
      {showMeta && isVideo && (
        <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-[6px] bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">
          <Play className="size-2.5 fill-current" />
          <span className="tabular">{formatClock(asset.durationS)}</span>
        </div>
      )}
    </div>
  );
}
