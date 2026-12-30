import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  Dices,
  LockKeyhole,
  LockKeyholeOpen,
  RotateCcw,
  SlidersHorizontal,
  Cpu,
  Ellipsis,
  Minus,
  Plus,
  CircleHelp,
  Check,
  Gauge,
  Save,
  Trash2,
  Bookmark,
  Zap,
  Gem,
  Settings2,
} from "lucide-react";
import { category, choices } from "../../lib/studio";
import { modelDefaults, useModel, useStore, type ModeParams } from "../../store";
import { cx, NumberField, Popover, Slider, Switch } from "../../components/ui";
import { ModelPicker } from "../../components/ModelPicker";
import { MusicInspector } from "./MusicInspector";
import { DurationSection, MemorySection } from "./Inspector";
import type { ModelView } from "../../lib/types";
import { levelLabel } from "../../lib/format";

type Pair = { m: ModelView; p: ModeParams };
type Snapshot = { name: string; modelId: string; params: ModeParams };
function readPresets(): Snapshot[] {
  try {
    const items = JSON.parse(localStorage.getItem("ae.presets") || "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}
function Presets({ m, p }: Pair) {
  const [list, setList] = useState(readPresets);
  const [name, setName] = useState("");
  const [open, show] = useState(false);
  const patch = useStore((s) => s.patchParams);
  const toast = useStore((s) => s.toast);
  const save = (items: Snapshot[]) => {
    try {
      localStorage.setItem("ae.presets", JSON.stringify(items));
      setList(items);
    } catch {
      toast({ tone: "bad", title: "Could not save presets" });
    }
  };
  const filtered = list.filter((v) => m.id === v.modelId);
  return (
    <Popover
      open={open}
      onOpenChange={show}
      className="w-[300px]"
      align="right"
      trigger={
        <button title="Save or load a settings preset" className="icon-button" onClick={() => show(!open)}>
          <Bookmark size={16} />
        </button>
      }
    >
      <div className="p-2">
        <h3 className="mb-1 font-semibold">Presets for {m.name}</h3>
        <p className="mb-3 text-xs leading-relaxed text-fg-3">
          Save model settings locally. Your prompt, lyrics and source files stay separate.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim();
            if (!n) return;
            const clean = {
              ...p,
              music: { ...p.music, source: null, task: "t2m" as const, lyrics: "", song: modelDefaults(m).music.song },
            };
            save([{ name: n, modelId: m.id, params: clean }, ...list.filter((v) => v.modelId !== m.id || v.name !== n)]);
            setName("");
          }}
        >
          <input
            className="flex-1 rounded-lg bg-surface-2 p-2"
            placeholder="Preset name"
            aria-label="Preset name"
            maxLength={56}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            title={filtered.some((v) => v.name === name.trim()) ? "Update preset" : "Save preset"}
            disabled={!name.trim()}
            className="icon-button text-mode"
          >
            <Save size={16} />
          </button>
        </form>
        {filtered.map((v) => (
          <div key={v.name} className="mt-2 flex items-center gap-2">
            <button
              className="min-w-0 flex-1 truncate rounded-md p-1.5 text-left hover:bg-surface-2"
              onClick={() => {
                patch({
                  ...v.params,
                  music: { ...v.params.music, song: p.music.song, lyrics: p.music.lyrics, source: p.music.source, task: p.music.task },
                });
                show(false);
              }}
            >
              {v.name}
            </button>
            <button title="Delete preset" className="icon-button" onClick={() => save(list.filter((x) => x !== v))}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </Popover>
  );
}

function Field({ name, children, right, info }: { name: string; children: ReactNode; right?: ReactNode; info?: string }) {
  return (
    <div className="param-field">
      <div className="field-label">
        {name}
        {info && (
          <span title={info} tabIndex={0} aria-label={info}>
            <CircleHelp size={13} />
          </span>
        )}
        {right && <div className="ml-auto">{right}</div>}
      </div>
      {children}
    </div>
  );
}
function Dropdown({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (v: string) => void;
}) {
  return (
    <div className="param-select">
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </div>
  );
}
function Frame({ m, p }: Pair) {
  const patch = useStore((s) => s.patchParams);
  const [more, show] = useState(false);
  const est = useStore((s) => s.create.estimate);
  const canMatch = useStore((s) => !!s.create.refs[m.kind].length || (m.kind === "video" && !!s.create.extendFrom));
  const setPreset = useStore((s) => s.applyPreset);
  const list = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"].filter((a) => m.resolutions.some((r) => r.aspect === a));
  if (canMatch) list.push("auto");
  const selected = p.aspect === "auto" && !canMatch ? m.defaults.aspect : p.aspect;
  const featured = list.slice(0, 5);
  const res = (id: string) =>
    m.resolutions.find((r) => r.aspect === (selected === "auto" ? m.defaults.aspect : selected) && r.tier === id);
  const custom = p.custom;
  const current = est?.request ?? res(p.tier);
  const item = (a: string) => {
    const [w, h] = a.split(":").map(Number);
    return (
      <button
        key={a}
        onClick={() => {
          patch({ aspect: a, custom: null });
          show(false);
        }}
        aria-pressed={!custom && a === selected}
      >
        <span>
          {a === "auto" ? <Check size={14} /> : <i style={{ width: (18 * w) / Math.max(w, h), height: (18 * h) / Math.max(w, h) }} />}
        </span>
        {a === "auto" ? "Match" : a}
      </button>
    );
  };
  return (
    <>
      {!!m.presets.length && (
        <Field name="Quality">
          <div className="quality-row">
            {m.presets.map((pr, i) => {
              const Icon = [Zap, Gauge, Gem][i];
              return (
                <button
                  key={pr.id}
                  aria-pressed={!custom && p.preset === pr.id}
                  onClick={() => setPreset(pr.id)}
                  title={pr.steps + " steps"}
                >
                  {Icon && <Icon size={14} />}
                  {pr.label}
                </button>
              );
            })}
          </div>
        </Field>
      )}
      <Field
        name="Aspect ratio"
        right={
          (!featured.includes(selected) || custom) && (
            <span className="text-xs text-mode">{custom ? "Custom" : selected === "auto" ? "Match" : selected}</span>
          )
        }
      >
        <div className="aspect-row">
          {featured.map(item)}
          <Popover
            open={more}
            onOpenChange={show}
            align="right"
            trigger={
              <button
                title="More aspect ratios"
                aria-expanded={more}
                aria-pressed={!featured.includes(selected)}
                onClick={() => show(!more)}
              >
                <Ellipsis size={17} />
              </button>
            }
          >
            <div className="aspect-row w-[224px] p-1">{list.slice(5).map(item)}</div>
          </Popover>
        </div>
      </Field>
      <Field
        name="Resolution"
        right={
          <button
            className="edit-size"
            onClick={() => patch({ custom: custom ? null : { width: current?.width ?? 1024, height: current?.height ?? 1024 } })}
          >
            {custom ? "Use preset" : "Custom"}
          </button>
        }
      >
        {custom ? (
          <div className="flex items-center gap-2">
            <NumberField
              value={custom.width}
              min={m.constraints.minSide}
              max={m.constraints.maxSide}
              step={m.constraints.multiple}
              suffix="W"
              onChange={(width) => patch({ custom: { ...custom, width } })}
            />{" "}
            ×
            <NumberField
              value={custom.height}
              min={m.constraints.minSide}
              max={m.constraints.maxSide}
              step={m.constraints.multiple}
              suffix="H"
              onChange={(height) => patch({ custom: { ...custom, height } })}
            />
          </div>
        ) : (
          <Dropdown
            label="Resolution"
            value={p.tier}
            change={(tier) => patch({ tier, preset: m.presets.find((pr) => pr.tier === tier && pr.steps === p.steps)?.id ?? null })}
            options={m.tiers.map((t) => {
              const dim = selected === "auto" && p.tier === t.id ? current : res(t.id);
              return [t.id, (dim ? dim.width + " × " + dim.height + "   ·   " : "") + t.label];
            })}
          />
        )}
      </Field>
    </>
  );
}

function Range({
  name,
  value,
  min,
  max,
  step = 1,
  change,
  info,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  change: (n: number) => void;
  info?: string;
}) {
  return (
    <Field
      name={name}
      info={info}
      right={<NumberField value={value} className="numeric" min={min} max={max} step={step} onChange={change} />}
    >
      <Slider aria-label={name} min={min} max={max} step={step} value={value} onChange={change} />
    </Field>
  );
}

function Speech({ m, p }: Pair) {
  const patch = useStore((s) => s.patchParams);
  const display = new Intl.DisplayNames(["en"], { type: "language" });
  const v = p.voice;
  const opts = (k: "languages" | "speakers") =>
    choices(m, k).map((x) => [x, k === "languages" ? (display.of(x) ?? x) : x] as [string, string]);
  return (
    <>
      <Field name="Speaker">
        <Dropdown
          label="Speaker"
          options={opts("speakers")}
          value={v.speaker}
          change={(speaker) => patch({ voice: { ...v, speaker } })}
        />
      </Field>
      <Field name="Pronunciation">
        <Dropdown
          label="Pronunciation"
          options={opts("languages")}
          value={v.language}
          change={(language) => patch({ voice: { ...v, language } })}
        />
      </Field>
      <Range
        name="Playback speed"
        min={0.5}
        max={2}
        step={0.05}
        value={v.speed}
        change={(speed) => patch({ voice: { ...v, speed } })}
      />
    </>
  );
}
function Parameters({ m, p }: Pair) {
  const patch = useStore((s) => s.patchParams);
  const music = useStore((s) => s.patchMusic);
  const c = m.constraints;
  const kind = category(m);
  const countLimit = kind === "video" ? 4 : kind === "image" ? 8 : 4;
  return (
    <>
      {(m.kind === "image" || m.kind === "video") && <Frame m={m} p={p} />}
      {m.video && <DurationSection m={m} p={p} />}
      {kind === "voice" && <Speech m={m} p={p} />}
      {kind === "sfx" && m.audio && (
        <Range
          name="Duration (seconds)"
          value={p.seconds}
          min={m.audio.minSeconds}
          max={m.audio.maxSeconds}
          step={0.1}
          change={(seconds) => patch({ seconds })}
        />
      )}
      {m.features.audio && (
        <div className="inline-param">
          Generate soundtrack
          <Switch label="Generate soundtrack" checked={p.audio} onChange={(audio) => patch({ audio })} />
        </div>
      )}
      {!m.features.fixedSchedule && (c.minSteps < c.maxSteps || c.minGuidance < c.maxGuidance) && (
        <div className="sampling-controls">
          {c.minSteps < c.maxSteps && (
            <Range
              name="Steps"
              info="More denoising passes take longer. Distilled models often work best at their default."
              min={c.minSteps}
              max={c.maxSteps}
              value={p.steps}
              change={(steps) => patch({ steps, preset: null })}
            />
          )}
          {c.minGuidance < c.maxGuidance && (
            <Range
              name={m.features.guidance2 ? "Guidance · high noise" : "Guidance scale"}
              info={
                m.defaults.guidance <= 1
                  ? "This model uses little or no guidance at its defaults."
                  : "A higher value follows the prompt more closely. Too much can introduce artifacts."
              }
              min={c.minGuidance}
              max={c.maxGuidance}
              step={0.1}
              value={p.guidance}
              change={(guidance) => patch({ guidance })}
            />
          )}
          {m.features.guidance2 && (
            <Range
              name="Guidance · low noise"
              min={c.minGuidance}
              max={c.maxGuidance}
              step={0.1}
              value={p.guidance2 ?? p.guidance}
              change={(guidance2) => patch({ guidance2 })}
            />
          )}
        </div>
      )}
      {m.features.seed && (
        <Field name="Seed">
          <div className="seed-row">
            <div>
              <input
                aria-label="Seed"
                type="text"
                inputMode="numeric"
                placeholder="Random"
                value={p.seedLocked ? p.seed : ""}
                onChange={(e) => {
                  const n = e.target.value;
                  if (/^\d{0,10}$/.test(n) && Number(n) < 2 ** 32) patch({ seed: Number(n), seedLocked: !!n });
                }}
              />
              <button
                aria-pressed={p.seedLocked}
                title={p.seedLocked ? "Use a random seed" : "Lock seed"}
                onClick={() => patch({ seedLocked: !p.seedLocked })}
              >
                {p.seedLocked ? <LockKeyhole size={15} /> : <LockKeyholeOpen size={15} />}
              </button>
            </div>
            <button title="Roll a new seed" onClick={() => patch({ seed: Math.floor(Math.random() * 2 ** 32), seedLocked: true })}>
              <Dices size={17} />
            </button>
          </div>
        </Field>
      )}
      {kind !== "voice" && (
        <div className="inline-param">
          {m.kind === "image" ? "Batch size" : "Takes"}
          <div className="stepper">
            <button title="Decrease quantity" disabled={p.count <= 1} onClick={() => patch({ count: p.count - 1 })}>
              <Minus size={14} />
            </button>
            <span>{p.count}</span>
            <button title="Increase quantity" disabled={p.count >= countLimit} onClick={() => patch({ count: p.count + 1 })}>
              <Plus size={14} />
            </button>
          </div>
        </div>
      )}
      {m.audio && (
        <Field
          name="Output format"
          right={
            <span className="text-xs text-fg-3">
              {m.audio.sampleRate / 1000} kHz · {m.audio.channels === 2 ? "Stereo" : "Mono"}
            </span>
          }
        >
          <div className="quality-row">
            {(["wav", "flac", "mp3"] as const).map((f) => (
              <button key={f} aria-pressed={p.music.outputFormat === f} onClick={() => music({ outputFormat: f })}>
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        </Field>
      )}
      {m.features.negativePrompt && (
        <Field
          name="Negative prompt"
          right={<Switch checked={p.useNegative} onChange={(useNegative) => patch({ useNegative })} label="Use negative prompt" />}
        >
          {p.useNegative && (
            <textarea
              aria-label="Negative prompt"
              rows={3}
              placeholder="What to avoid…"
              className="negative"
              value={p.negativePrompt}
              onChange={(e) => patch({ negativePrompt: e.target.value })}
            />
          )}
        </Field>
      )}
    </>
  );
}

export function Inspector() {
  const m = useModel();
  const p = useStore((s) => s.create.params[s.create.mode]);
  const est = useStore((s) => s.create.estimate);
  const error = useStore((s) => s.create.estimateError);
  const patch = useStore((s) => s.patchParams);
  const toast = useStore((s) => s.toast);
  const [advanced, show] = useState(false);
  const gpu = useStore((s) => s.gpu);
  if (!m || !p) return <aside className="p-4">Choose a model in Models to start.</aside>;
  const plan = est?.plan;
  const e = plan?.estimate;
  const primary = category(m) === "music";
  const cpu = m.adapter === "kokoro";
  return (
    <aside className="params">
      <div className="settings-head">
        <SlidersHorizontal size={17} />
        <h2>Generation settings</h2>
        <Presets m={m} p={p} />
        <button
          title="Reset to model defaults"
          className="icon-button"
          onClick={() => {
            const d = modelDefaults(m);
            patch({
              ...d,
              music: {
                ...d.music,
                task: p.music.task,
                source: p.music.source,
                lyrics: p.music.lyrics,
                advanced: p.music.advanced,
                song: p.music.song,
                style: p.music.style,
              },
            });
            toast({
              title: "Model defaults restored",
              tone: "info",
              action: {
                label: "Undo",
                run: () => {
                  if (useStore.getState().create.params[useStore.getState().create.mode]?.modelId === m.id) patch(p);
                },
              },
            });
          }}
        >
          <RotateCcw size={15} />
        </button>
      </div>
      <div className="params-scroll" key={m.id}>
        <div className="param-group">
          <Field
            name="Model"
            right={
              <button className="edit-size" onClick={() => useStore.getState().setView("models")}>
                Browse all
              </button>
            }
          >
            <ModelPicker kind={m.kind} />
          </Field>
          {!primary && <Parameters m={m} p={p} />}
        </div>
        {primary && <MusicInspector m={m} p={p} />}
        {primary && m.features.negativePrompt && (
          <div className="px-4 pb-4">
            <Field name="Negative prompt">
              <textarea
                className="negative"
                aria-label="Negative prompt"
                rows={2}
                value={p.negativePrompt}
                onChange={(e) => patch({ useNegative: true, negativePrompt: e.target.value })}
              />
            </Field>
          </div>
        )}
        <button className="advanced-trigger" aria-expanded={advanced} onClick={() => show(!advanced)}>
          <Settings2 size={16} />
          Advanced settings
          <ChevronDown className={cx("ml-auto", advanced && "rotate-180")} size={15} />
        </button>
        {advanced && (
          <MemorySection
            m={m}
            p={p}
            plan={plan}
            eta={est?.etaSeconds}
            error={error}
            onStrategy={(level, fp8) => patch({ strategy: { level, fp8 } })}
          />
        )}
        {error && !advanced && (
          <p role="alert" className="mx-4 mb-3 rounded-lg bg-bad-soft p-3 text-xs text-bad">
            {error}
          </p>
        )}
        {est?.warnings.map((w) => (
          <div key={w} className="mx-4 mb-3 rounded-lg bg-warn-soft p-3 text-xs text-warn">
            {w}
          </div>
        ))}
      </div>
      <button
        className={"memory-meter" + (plan && !plan.fits ? " exceeded" : "")}
        title={gpu?.name ?? "Memory plan"}
        onClick={() => {
          show(true);
          requestAnimationFrame(() => document.querySelector(".advanced-trigger")?.scrollIntoView({ block: "start" }));
        }}
      >
        <div>
          <Cpu size={15} />
          {cpu ? "CPU inference" : "Estimated VRAM"}
          <span>
            {cpu ? (
              "Kokoro ONNX"
            ) : e ? (
              <>
                <strong>{e.peakGb.toFixed(1)}</strong> / {e.budgetGb.toFixed(1)} GB
              </>
            ) : (
              "Planning…"
            )}
          </span>
        </div>
        {!cpu && (
          <div className="meter-line">
            <i style={{ width: e ? Math.min(100, (e.peakGb / Math.max(0.01, e.budgetGb)) * 100) + "%" : "0%" }} />
          </div>
        )}
        {plan && (
          <small>
            {cpu
              ? "No GPU required"
              : plan.fits
                ? levelLabel[plan.level] + (plan.fp8 ? " · FP8" : "")
                : "Over budget · Adjust settings"}
            <span>{gpu?.available && !cpu ? gpu.name?.replace(/NVIDIA GeForce | Laptop GPU/g, "") : ""}</span>
          </small>
        )}
      </button>
    </aside>
  );
}
