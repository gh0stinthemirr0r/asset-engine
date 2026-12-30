import { useEffect, useMemo, useRef, useState } from "react";
import type { LogLine } from "../lib/types";
import { cx, Segmented } from "./ui";

export function LogConsole({ lines, height = 300, sources = true }: { lines: LogLine[]; height?: number; sources?: boolean }) {
  const [source, setSource] = useState<string>("all");
  const [follow, setFollow] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => (source === "all" ? lines : lines.filter((l) => l.source === source)), [lines, source]);

  useEffect(() => {
    if (follow && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [filtered, follow]);

  return (
    <div className="overflow-hidden rounded-[12px] border border-line bg-bg">
      {sources && (
        <div className="flex items-center justify-between border-b border-line px-2 py-1.5">
          <Segmented
            size="sm"
            value={source}
            onChange={setSource}
            options={["all", "app", "worker", "setup", "download", "models"].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))}
          />
          <label className="flex items-center gap-1.5 text-[11px] text-fg-3">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-[var(--accent)]" />
            Follow
          </label>
        </div>
      )}
      <div
        ref={ref}
        style={{ height }}
        className="overflow-y-auto p-2.5 font-mono text-[11px] leading-[1.6] select-text"
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
      >
        {filtered.length === 0 && <div className="text-fg-3">No log output yet.</div>}
        {filtered.map((l) => (
          <div key={`${l.source}-${l.seq}`} className="flex gap-2 whitespace-pre-wrap break-all">
            <span className="shrink-0 text-fg-3/70">{new Date(l.ts).toLocaleTimeString(undefined, { hour12: false })}</span>
            <span className={cx("shrink-0 w-14 uppercase", l.source === "worker" ? "text-cyan/80" : l.source === "setup" ? "text-accent-hi/80" : "text-fg-3")}>{l.source}</span>
            <span className={cx(l.level === "error" || l.level === "critical" ? "text-bad" : l.level === "warning" ? "text-warn" : "text-fg-2")}>{l.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
