import { AlertTriangle, ChevronDown, Cpu, Gauge, Info } from "lucide-react";
import { useState } from "react";
import { Badge, cx, Label, Section, Segmented, Slider } from "../../components/ui";
import { formatDuration, levelLabel } from "../../lib/format";
import type { MemoryPlan, ModelView, OffloadLevel } from "../../lib/types";
import { useStore, type ModeParams } from "../../store";
export function DurationSection({ m, p }: { m: ModelView; p: ModeParams }) {
  const patch = useStore((s) => s.patchParams);
  const est = useStore((s) => s.create.estimate);
  const v = m.video!;
  const maxSeg = Math.floor((v.maxFramesPerSegment - 1) / 4) * 4 + 1;
  const max = v.chainable ? v.maxSeconds : (maxSeg - 1) / v.fps;
  const frames = est?.request.frames;
  const chips = [2, 3, 5, 8, 10, 15, 20, 30, 45, 60].filter((c) => c <= max + 0.01);

  return (
    <Section
      title="Duration"
      right={
        <span className="font-mono text-[18px] font-semibold tabular text-fg">
          {(frames?.seconds ?? p.seconds).toFixed(1)}
          <span className="ml-0.5 text-[12px] text-fg-3">s</span>
        </span>
      }
    >
      <Slider
        value={Math.min(p.seconds, max)}
        min={0.5}
        max={max}
        step={0.1}
        onChange={(seconds) => patch({ seconds })}
        aria-label="Duration in seconds"
      />
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button
            key={c}
            onClick={() => patch({ seconds: c })}
            className={cx(
              "h-6 rounded-[7px] px-2 text-[11px] font-medium tabular transition-colors",
              Math.abs(p.seconds - c) < 0.05 ? "bg-mode-soft text-mode" : "bg-surface-2 text-fg-3 hover:text-fg-2",
            )}
          >
            {c}s
          </button>
        ))}
      </div>
      {frames && (
        <div className="mt-3 rounded-[10px] border border-line bg-surface p-2.5">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-fg-2">
              <span className="font-mono tabular text-fg">{frames.totalFrames}</span> frames · {frames.fps} fps
            </span>
            <span className={cx("font-medium", frames.segments > 1 ? "text-mode" : "text-fg-3")}>
              {frames.segments > 1 ? `${frames.segments} chained segments` : "Single pass"}
            </span>
          </div>
          <div className="mt-2 flex gap-[3px]">
            {Array.from({ length: frames.segments }).map((_, i) => (
              <div
                key={i}
                className="h-1.5 flex-1 rounded-full bg-mode"
                style={{ opacity: 1 - i * (0.5 / Math.max(1, frames.segments)) }}
              />
            ))}
          </div>
          {!v.chainable && <div className="mt-2 text-[11px] text-fg-3">This model renders up to {max.toFixed(1)} s per clip.</div>}
          {v.chainable && frames.segments > 1 && (
            <div className="mt-2 text-[11px] leading-snug text-fg-3">
              Each segment continues from the previous last frame, with color matching to suppress drift.
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

const LEVELS: (OffloadLevel | "auto")[] = ["auto", "resident", "hybrid", "modelOffload", "groupOffload", "sequential"];

export function MemorySection({
  plan,
  eta,
  error,
  p,
  m,
  onStrategy,
}: {
  plan?: MemoryPlan;
  eta?: number | null;
  error: string | null;
  p: ModeParams;
  m: ModelView;
  onStrategy: (level: OffloadLevel | null, fp8: boolean | null) => void;
}) {
  const [open, setOpen] = useState(true);
  const gpuTotal = useStore((s) => s.gpu?.totalGb);
  const fp8Capable = !m.noFp8 && m.components.some((c) => c.role === "denoiser" && !c.quantized);

  if (error) {
    return (
      <Section title="Memory plan">
        <div className="flex gap-2 rounded-[10px] bg-bad-soft px-2.5 py-2 text-[11.5px] text-bad">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {error}
        </div>
      </Section>
    );
  }
  if (!plan) {
    return (
      <Section title="Memory plan">
        <div className="h-24 animate-pulse rounded-[12px] bg-surface-2" />
      </Section>
    );
  }
  const e = plan.estimate;
  const total = gpuTotal || e.totalGb;
  const peakPct = Math.min(100, (e.peakGb / total) * 100);
  const budgetPct = Math.min(100, (e.budgetGb / total) * 100);

  return (
    <Section title="Memory plan" right={plan.fits ? <Badge tone="ok">Fits</Badge> : <Badge tone="bad">Over budget</Badge>}>
      <div className="rounded-[12px] border border-line bg-surface p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="size-3.5 text-mode" />
            <span className="text-[12.5px] font-semibold text-fg">
              {levelLabel[plan.level]}
              {plan.fp8 && <span className="ml-1.5 text-mode">+ FP8</span>}
            </span>
          </div>
          <span className="font-mono text-[11.5px] tabular text-fg-2">
            {e.peakGb.toFixed(1)} <span className="text-fg-3">/ {e.budgetGb.toFixed(1)} GB</span>
          </span>
        </div>
        <div className="relative mt-2.5 h-2 overflow-hidden rounded-full bg-surface-3">
          <div
            className={cx("absolute inset-y-0 left-0 rounded-full transition-[width] duration-300", plan.fits ? "bg-mode" : "bg-bad")}
            style={{ width: `${peakPct}%` }}
          />
          <div className="absolute inset-y-[-2px] w-[2px] bg-fg/70" style={{ left: `${budgetPct}%` }} title="Budget" />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {e.phases.map((ph) => (
            <div key={ph.name}>
              <div className="text-[10px] uppercase tracking-wider text-fg-3">{ph.name}</div>
              <div className="mt-0.5 font-mono text-[11.5px] tabular text-fg-2">{ph.gb.toFixed(1)} GB</div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-3">
                <div className="h-full rounded-full bg-fg-3" style={{ width: `${Math.min(100, (ph.gb / total) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
        {e.hostGb > 0.5 && (
          <div className="mt-3 flex items-center justify-between text-[11.5px]">
            <span className="text-fg-3">System RAM {plan.pinMemory ? "(pinned)" : "(paged)"}</span>
            <span className={cx("font-mono tabular", e.hostBudgetGb != null && e.hostGb > e.hostBudgetGb ? "text-bad" : "text-fg-2")}>
              {e.hostGb.toFixed(1)}
              {e.hostBudgetGb != null && <span className="text-fg-3"> / {e.hostBudgetGb.toFixed(0)} GB</span>}
            </span>
          </div>
        )}
        <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[11.5px]">
          <span className="flex items-center gap-1.5 text-fg-3">
            <Gauge className="size-3.5" />
            {eta ? <span className="text-fg-2">≈ {formatDuration(eta)}</span> : "ETA after first run"}
          </span>
          <span className="text-fg-3 tabular">{(e.tokens / 1000).toFixed(1)}k tokens</span>
        </div>
      </div>

      <button
        className="mt-2.5 flex w-full items-center justify-between text-[11.5px] font-medium text-fg-3 hover:text-fg-2"
        onClick={() => setOpen(!open)}
      >
        Strategy &amp; details
        <ChevronDown className={cx("size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="mt-2.5 space-y-3">
          <div>
            <Label>Strategy</Label>
            <select
              value={p.strategy.level ?? "auto"}
              onChange={(ev) =>
                onStrategy(ev.target.value === "auto" ? null : (ev.target.value as OffloadLevel), p.strategy.fp8 ?? null)
              }
              className="h-8 w-full rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg focus:outline-none"
            >
              {LEVELS.filter((l) => l === "auto" || !m.allowedLevels?.length || m.allowedLevels.includes(l)).map((l) => (
                <option key={l} value={l}>
                  {l === "auto" ? "Automatic (recommended)" : levelLabel[l]}
                </option>
              ))}
            </select>
          </div>
          {fp8Capable && (
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-fg-2">FP8 weight storage</span>
              <Segmented
                size="sm"
                value={p.strategy.fp8 == null ? "auto" : p.strategy.fp8 ? "on" : "off"}
                onChange={(v) => onStrategy(p.strategy.level ?? null, v === "auto" ? null : v === "on")}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "on", label: "On" },
                  { value: "off", label: "Off" },
                ]}
              />
            </div>
          )}
          <ul className="space-y-1.5">
            {plan.notes.map((n) => (
              <li key={n} className="flex gap-2 text-[11.5px] leading-snug text-fg-3">
                <Info className="mt-0.5 size-3 shrink-0" />
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
