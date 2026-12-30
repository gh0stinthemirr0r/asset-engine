import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mediaUrl } from "../lib/api";
import { formatClock } from "../lib/format";
import type { AssetRecord } from "../lib/types";
import { cx } from "./ui";

/** Waveform player: the rendered waveform doubles as a scrubber. */
export interface PlayerSection {
  name: string;
  kind: string;
  start: number;
  end: number;
}

export function AudioPlayer({
  asset,
  autoPlay = false,
  className,
  sections,
  compact = false,
}: {
  asset: AssetRecord;
  autoPlay?: boolean;
  className?: string;
  /** Song sections drawn over the waveform; click a label to jump there. */
  sections?: PlayerSection[];
  compact?: boolean;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(asset.durationS ?? 0);
  const [muted, setMuted] = useState(false);
  const src = mediaUrl(asset.path);
  const wave = mediaUrl(asset.thumbPath);

  useEffect(() => {
    setTime(0);
    setPlaying(false);
  }, [asset.id]);

  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => undefined);
    else a.pause();
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = ref.current;
    if (!a || !duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
  };

  const pct = duration ? (time / duration) * 100 : 0;
  return (
    <div className={cx("w-full", className)}>
      <audio
        ref={ref}
        src={src}
        autoPlay={autoPlay}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
        muted={muted}
      />
      <div className={cx("relative cursor-pointer overflow-hidden rounded-[12px] border border-line bg-[color-mix(in_oklab,var(--mode)_6%,var(--surface))]", compact ? "h-20" : "h-36")} onClick={seek} role="slider" aria-label="Seek" aria-valuenow={Math.round(time)}>
        {wave && <img src={wave} alt="" draggable={false} className="absolute inset-0 size-full object-fill opacity-45" />}
        <div className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${pct}%` }}>
          {wave && <img src={wave} alt="" draggable={false} className="absolute inset-y-0 left-0 h-full max-w-none object-fill" style={{ width: `${pct ? 10000 / pct : 100}%` }} />}
        </div>
        {sections &&
          duration > 0 &&
          sections.map((s, i) => {
            const active = time >= s.start && time < s.end;
            return (
              <div key={i} className="pointer-events-none absolute inset-y-0" style={{ left: `${(s.start / duration) * 100}%`, width: `${((s.end - s.start) / duration) * 100}%` }}>
                {i > 0 && <div className="absolute inset-y-0 left-0 w-px bg-fg/30" />}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (ref.current) ref.current.currentTime = s.start;
                  }}
                  title={`${s.name} · ${formatClock(s.start)}–${formatClock(s.end)}`}
                  className={cx(
                    "pointer-events-auto absolute left-1 top-1 max-w-[calc(100%-8px)] truncate rounded-[5px] px-1 text-[10px] font-medium backdrop-blur transition-colors",
                    active ? "bg-fg text-bg" : "bg-black/45 text-white/85 hover:bg-black/65",
                  )}
                >
                  {s.name}
                </button>
              </div>
            );
          })}
        <div className="absolute inset-y-0 w-px bg-fg/80" style={{ left: `${pct}%` }} />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button onClick={toggle} aria-label={playing ? "Pause" : "Play"} className="btn-primary flex size-10 items-center justify-center rounded-full">
          {playing ? <Pause className="size-4 fill-current" /> : <Play className="ml-0.5 size-4 fill-current" />}
        </button>
        <span className="font-mono text-[12px] tabular text-fg-2">
          {formatClock(time)} <span className="text-fg-3">/ {formatClock(duration)}</span>
        </span>
        <div className="flex-1" />
        <button aria-label={muted ? "Unmute" : "Mute"} onClick={() => setMuted(!muted)} className="text-fg-3 hover:text-fg">
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </button>
      </div>
    </div>
  );
}
