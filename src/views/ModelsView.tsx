import {
  ArrowUpDown,
  ArrowUpRight,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  Columns3,
  Download,
  ExternalLink,
  HardDrive,
  ImageIcon,
  KeyRound,
  LayoutGrid,
  List,
  Lock,
  Mic2,
  Music2,
  Search,
  SearchX,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button, EmptyState, IconButton, ProgressBar, cx } from "../components/ui";
import { api, confirmDialog, isTauri, openUrl, toAppError } from "../lib/api";
import { formatBytes, formatDuration, formatGb, levelLabel } from "../lib/format";
import {
  categories,
  categoryLabels,
  modelLanguages,
  rankModels,
  type ModelCategory,
  type RankBy,
  type RankedModel,
} from "../lib/rankings";
import type { EstimateView, ModelView } from "../lib/types";
import { useStore } from "../store";
import "./models.css";

const categoryIcons = { all: LayoutGrid, image: ImageIcon, video: Clapperboard, music: Music2, voice: Mic2, sfx: AudioLines };
const rankOptions: Record<RankBy, [string, string]> = {
  capability: ["Capabilities", "Each task or feature counts once. Ties favor more references, then resolution or sample rate."],
  memory: ["Lowest weight size", "Smaller component totals rank first. Open a model to estimate peak VRAM with your settings."],
  speed: ["Fewest steps", "Fewer default steps can speed up diffusion. Timing varies by architecture and hardware."],
  output: ["Highest output", "Larger resolution presets or higher audio sample rates rank first."],
  download: ["Smallest download", "Smaller total downloads rank first, before any cache savings."],
};

const activePhases = new Set(["queued", "starting", "downloading", "verifying"]);
const isActive = (phase?: string) => !!phase && activePhases.has(phase);
const size = (gb: number) => (gb < 1 ? formatBytes(gb * 1e9, 0) : formatGb(gb));

function openCard(url: string) {
  // Custom catalog entries can supply their own license and documentation URLs.
  if (!/^https?:\/\//i.test(url)) return;
  openUrl(url).catch((e) => useStore.getState().toast({ tone: "bad", title: "Could not open link", body: toAppError(e).message }));
}

export function ModelsView() {
  const models = useStore((s) => s.models);
  const token = useStore((s) => s.token);
  const setView = useStore((s) => s.setView);
  // Byte progress updates only the affected action row. The catalog needs phase transitions.
  const phases = useStore(
    useShallow((s) => Object.fromEntries(Object.entries(s.downloads).map(([id, transfer]) => [id, transfer.phase]))),
  );
  const [query, setQuery] = useState(() => useStore.getState().modelFilter);
  const [category, setCategory] = useState<ModelCategory | "all">("all");
  const [status, setStatus] = useState("all");
  const [commercial, setCommercial] = useState(false);
  const [by, setBy] = useState<RankBy>("capability");
  const [layout, setLayout] = useState(() => (localStorage.getItem("ae.models.layout") === "list" ? "list" : "grid"));
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [details, setDetails] = useState<string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const ranked = useMemo(() => rankModels(models, by), [models, by]);
  const selected = ranked.filter((e) => compareIds.includes(e.model.id));
  const inspected = ranked.filter((e) => details.includes(e.model.id));
  const words = query.trim().toLowerCase().split(/\s+/);
  const results = ranked.filter(({ model: m, searchText }) => {
    if (commercial && !m.license.commercial) return false;
    if (!words.every((word) => searchText.includes(word))) return false;
    const phase = phases[m.id] ?? m.download?.phase;
    switch (status) {
      case "installed":
        return m.installed;
      case "available":
        return !m.installed && !isActive(phase);
      case "downloading":
        return isActive(phase);
      case "interrupted":
        return phase === "failed" || phase === "cancelled";
      case "open":
        return !m.gated;
      default:
        return true;
    }
  });
  const groups = categories.map((key) => ({ key, entries: results.filter((e) => e.category === key) }));
  const visible = groups.filter((g) => g.entries.length && (category === "all" || category === g.key));
  const total = models.reduce((sum, m) => sum + (m.install?.sizeBytes ?? 0), 0);
  const installed = models.filter((m) => m.installed).length;
  const transfers = models.filter((m) => isActive(phases[m.id] ?? m.download?.phase)).length;
  const toggle = (id: string) =>
    setCompareIds(
      selected.some((e) => e.model.id === id) ? compareIds.filter((i) => i !== id) : [...selected.map((e) => e.model.id), id],
    );
  const reset = () => {
    setQuery("");
    setCategory("all");
    setStatus("all");
    setCommercial(false);
  };

  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
  }, [query, category, status, commercial, by]);
  useEffect(() => {
    localStorage.setItem("ae.models.layout", layout);
  }, [layout]);

  return (
    <div className="mc-root">
      <div ref={scroll} className="mc-scroll">
        <header className="mc-wrap mc-heading">
          <div>
            <h1>Model library</h1>
            <div className="mc-overview">
              {models.length} models <span>·</span> {installed} installed <span>·</span>
              <span title="Sum of installed model sizes. Shared files may count more than once.">
                <HardDrive size={14} /> {formatBytes(total)} {isTauri ? "installed" : "simulated"}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {transfers > 0 && (
              <Button
                variant="subtle"
                icon={<Download size={15} />}
                onClick={() => {
                  reset();
                  setStatus("downloading");
                }}
              >
                {transfers} active
              </Button>
            )}
            <Button
              onClick={() => setView("settings", "access")}
              icon={<KeyRound size={15} />}
              title="Manage Hugging Face access in Settings"
            >
              {token.present ? `Hugging Face ${token.hint ?? "connected"}` : "Add Hugging Face token"}
            </Button>
          </div>
        </header>

        <div className="mc-sticky">
          <div className="mc-wrap">
            <div className="mc-tabs" role="group" aria-label="Filter by medium">
              {(["all", ...categories] as const).map((key) => {
                const Icon = categoryIcons[key];
                const count = key === "all" ? results.length : groups.find((g) => g.key === key)?.entries.length;
                return (
                  <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>
                    <Icon size={15} />
                    {key === "all" ? "All" : categoryLabels[key]} <span>{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="mc-controls">
              <label className="mc-input mc-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Search models"
                  placeholder="Search models, tasks, languages…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <label className="mc-input">
                <select aria-label="Filter model availability" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="installed">Installed</option>
                  <option value="available">Not installed</option>
                  <option value="downloading">Downloading</option>
                  <option value="interrupted">Interrupted</option>
                  <option value="open">Ungated</option>
                </select>
                <ChevronDown size={14} />
              </label>
              <label className="mc-check" title="Check each model’s license for credit, revenue and other conditions.">
                <input type="checkbox" checked={commercial} onChange={(e) => setCommercial(e.target.checked)} />
                Commercial use
              </label>
              <label className="mc-input mc-sort">
                <ArrowUpDown size={15} />
                <select aria-label="Rank by" value={by} onChange={(e) => setBy(e.target.value as RankBy)}>
                  {Object.entries(rankOptions).map(([key, [label]]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </label>
              <div className="mc-layout" role="group" aria-label="Model layout">
                <IconButton label="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}>
                  <LayoutGrid size={16} />
                </IconButton>
                <IconButton label="List view" aria-pressed={layout === "list"} onClick={() => setLayout("list")}>
                  <List size={17} />
                </IconButton>
              </div>
            </div>
          </div>
        </div>

        <div className="mc-wrap mc-results">
          <div className="mc-note">
            <CircleHelp size={14} /> <span>Ranked within each medium. {rankOptions[by][1]} Equal results share a rank.</span>
          </div>
          {visible.length === 0 && (
            <EmptyState
              icon={<SearchX />}
              title="No models match"
              body="Try a different task or language, or broaden your filters."
              action={<Button onClick={reset}>Clear filters</Button>}
            />
          )}
          {visible.map(({ key, entries }) => {
            const Icon = categoryIcons[key];
            return (
              <section key={key} aria-label={categoryLabels[key]} data-category={key}>
                <h2 className="mc-section">
                  <Icon size={17} />
                  {categoryLabels[key]} <span>{entries.length}</span>
                </h2>
                <div className={cx("mc-grid", layout === "list" && "mc-list")}>
                  {entries.map((e) => (
                    <ModelCard
                      key={e.model.id}
                      entry={e}
                      by={by}
                      selected={compareIds.includes(e.model.id)}
                      full={selected.length === 3}
                      onCompare={() => toggle(e.model.id)}
                      onInspect={() => setDetails([e.model.id])}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {selected.length > 0 && (
        <div className="mc-tray">
          <div className="mc-wrap">
            <span className="whitespace-nowrap text-fg-2" aria-live="polite">
              {selected.length} of 3
            </span>
            <div className="mc-chips">
              {selected.map(({ model: m }) => (
                <button key={m.id} aria-label={`Remove ${m.name} from comparison`} onClick={() => toggle(m.id)}>
                  <span className="truncate">{m.name}</span>
                  <X size={13} />
                </button>
              ))}
            </div>
            <Button variant="ghost" onClick={() => setCompareIds([])}>
              Clear
            </Button>
            <Button variant="primary" icon={<Columns3 size={15} />} onClick={() => setDetails(compareIds)}>
              {selected.length > 1 ? "Compare" : "See details"}
            </Button>
          </div>
        </div>
      )}
      {inspected.length > 0 && <Comparison entries={inspected} by={by} onDismiss={() => setDetails([])} />}
    </div>
  );
}

function ModelCard({
  entry,
  by,
  selected,
  full,
  onCompare,
  onInspect,
}: {
  entry: RankedModel;
  by: RankBy;
  selected: boolean;
  full: boolean;
  onCompare: () => void;
  onInspect: () => void;
}) {
  const { model: m, rank, strengths, outputLabel, weightsGb, steps } = entry;
  const ram = useStore((s) => s.gpu?.ramTotalGb);
  const ramShort = m.minSystemRamGb && ram && ram + 0.5 < m.minSystemRamGb;
  const extra = strengths.length - 2;
  return (
    <article className={cx("mc-card", selected && "mc-selected")}>
      <div className="mc-identity">
        <button className="mc-name" onClick={onInspect} aria-label={`Details for ${m.name}`}>
          <span className="mc-position" data-first={rank === 1}>
            #{rank}
          </span>
          <span className="min-w-0">
            <strong>{m.name}</strong>
            <small>{m.vendor}</small>
          </span>
        </button>
        <button
          className="mc-add"
          title={full && !selected ? "Compare up to three models" : "Select for comparison"}
          aria-pressed={selected}
          aria-label={`Compare ${m.name}`}
          disabled={!selected && full}
          onClick={onCompare}
        >
          {selected ? <Check size={14} /> : <Columns3 size={14} />} {selected ? "Added" : "Compare"}
        </button>
      </div>
      <div className="mc-description">
        <button onClick={onInspect} className="mc-summary" title={m.summary}>
          {m.summary}
        </button>
        <div className="mc-tags">
          {strengths.slice(0, 2).map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
          {extra > 0 && (
            <button onClick={onInspect} title={strengths.slice(2).join(" · ")}>
              +{extra}
            </button>
          )}
        </div>
      </div>
      <dl className="mc-specs">
        <div data-active={by === "memory"} title="All model components combined. Open details for the VRAM estimate.">
          <dt>Weights</dt>
          <dd>{size(weightsGb)}</dd>
        </div>
        <div data-active={by === "speed"} title="Default step count">
          <dt>Steps</dt>
          <dd>{steps}</dd>
        </div>
        <div data-active={by === "output"}>
          <dt>Max output</dt>
          <dd>{outputLabel}</dd>
        </div>
      </dl>
      <div className="mc-access">
        <button onClick={() => openCard(m.license.url)} title={m.license.name} className={cx(!m.license.commercial && "text-warn")}>
          <span className="truncate">{m.license.commercial ? m.license.name : "Restricted license"}</span>
          <ArrowUpRight size={12} />
        </button>
        {m.installed ? (
          <span className={m.loaded ? "text-ok" : "text-fg-2"}>
            <CheckCircle2 size={13} />
            {m.loaded ? "Loaded" : "Installed"}
          </span>
        ) : (
          m.gated && (
            <button className="text-warn" onClick={() => openCard(m.homepage)}>
              <Lock size={12} />
              Request access
            </button>
          )
        )}
      </div>
      {!!ramShort && (
        <div className="mc-warning text-warn">
          Requires {m.minSystemRamGb} GB system RAM. Detected {ram?.toFixed(0)} GB.
        </div>
      )}
      <ModelActions model={m} />
    </article>
  );
}

function ModelActions({ model: m }: { model: ModelView }) {
  const dl = useStore((s) => s.downloads[m.id] ?? m.download);
  const hasToken = useStore((s) => s.token.present);
  const missingRuntime = useStore((s) => isTauri && s.runtime?.state !== "ready");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { toast, refreshModels, setModel, setView } = useStore.getState();
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = () =>
    run(async () => {
      if (!(await confirmDialog(`Remove ${m.name} (${formatBytes(m.install?.sizeBytes)}) from disk?`, "Delete model"))) return;
      const freed = await api.deleteModel(m.id);
      toast({ tone: "info", title: `${m.name} removed`, body: `Freed ${formatBytes(freed)}` });
      await refreshModels();
    });
  const select = () => {
    setModel(m.kind, m.id);
    setView("create");
  };
  const phase = dl?.phase;
  const retry = phase === "failed" ? "Retry" : phase === "cancelled" ? "Resume" : "Download";
  const failure = error || (phase === "failed" && !m.installed && dl?.message);

  return (
    <div className="mc-actions">
      {dl && isActive(phase) ? (
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex flex-wrap justify-between gap-1 text-[11px] tabular text-fg-2" role="status">
              <span>
                {phase === "verifying"
                  ? "Verifying…"
                  : phase === "queued"
                    ? "Queued"
                    : phase === "starting"
                      ? "Preparing…"
                      : `${formatBytes(dl.downloadedBytes)} / ${formatBytes(dl.totalBytes)}`}
              </span>
              <span>
                {dl.bytesPerSec > 0 && `${formatBytes(dl.bytesPerSec)}/s`}
                {dl.etaSeconds ? ` · ${formatDuration(dl.etaSeconds)}` : ""}
              </span>
            </div>
            <ProgressBar
              value={dl.totalBytes ? dl.downloadedBytes / dl.totalBytes : 0}
              indeterminate={phase !== "downloading" || !dl.totalBytes}
            />
          </div>
          <IconButton label={`Cancel download of ${m.name}`} disabled={busy} onClick={() => run(() => api.cancelDownload(m.id))}>
            <Square size={14} className="fill-current" />
          </IconButton>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          {m.installed ? (
            <>
              <Button className="mc-use flex-1" onClick={select} trailing={<ArrowUpRight size={15} />}>
                Use model
              </Button>
              <IconButton disabled={busy} label={`Delete ${m.name}`} onClick={remove}>
                <Trash2 size={15} />
              </IconButton>
            </>
          ) : m.gated && !hasToken ? (
            <Button className="flex-1" icon={<KeyRound size={14} />} onClick={() => setView("settings", "access")}>
              Add access token
            </Button>
          ) : missingRuntime ? (
            <Button className="flex-1" onClick={() => setView("settings")}>
              Set up runtime
            </Button>
          ) : (
            <Button className="flex-1" loading={busy} icon={<Download size={15} />} onClick={() => run(() => api.downloadModel(m.id))}>
              {retry} {size(m.downloadGb)}
            </Button>
          )}
          <IconButton label={`Open model card for ${m.name}`} onClick={() => openCard(m.homepage)}>
            <ExternalLink size={15} />
          </IconButton>
        </div>
      )}
      {!!failure && (
        <div role="alert" className="mt-1 text-[11px] break-words text-bad select-text">
          {failure}
        </div>
      )}
    </div>
  );
}

// Only ask the local planner for models the user opens, never for the entire catalog.
function DefaultPlan({ model }: { model: ModelView }) {
  const [estimate, setEstimate] = useState<EstimateView | null>(null);
  const [error, setError] = useState("");
  const task = model.tasks.find((t) => !["edit", "i2v", "cover", "repaint"].includes(t));
  useEffect(() => {
    if (!task) return;
    let active = true;
    api
      .estimate({ modelId: model.id, prompt: "A quiet morning by the sea.", task, seed: 0, count: 1, images: [], strategy: {} })
      .then((value) => {
        if (active) setEstimate(value);
      })
      .catch((e) => {
        if (active) setError(toAppError(e).message);
      });
    return () => {
      active = false;
    };
  }, [model.id, task]);
  if (!task) return <>Add a reference in the studio to estimate.</>;
  if (error) return <span className="text-warn">{error}</span>;
  if (!estimate) return <>Estimating…</>;
  const { plan, request: r } = estimate;
  const output = model.audio
    ? formatDuration(r.audioSeconds)
    : `${r.width} × ${r.height}${r.frames ? ` · ${formatDuration(r.frames.seconds)}` : ""}`;
  return (
    <>
      <strong className={plan.fits ? "text-ok" : "text-warn"}>
        {formatGb(plan.estimate.peakGb)} / {formatGb(plan.estimate.budgetGb)}
      </strong>
      <div>
        {output} · {levelLabel[plan.level]}
        {plan.fp8 ? " · FP8" : ""}
      </div>
      {!plan.fits && <span className="text-warn">{plan.notes.at(-1) ?? "The default job exceeds the memory budget."}</span>}
    </>
  );
}

function Comparison({ entries, by, onDismiss }: { entries: RankedModel[]; by: RankBy; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const jobs = useStore((s) => s.jobs);
  const simulation = useStore((s) => !isTauri || s.settings?.simulationMode);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const rows: [string, (entry: RankedModel) => ReactNode][] = [
    [`Rank · ${rankOptions[by][0]}`, (e) => `#${e.rank} · ${categoryLabels[e.category]}`],
    ["Overview", (e) => e.model.summary],
    ["Capabilities", (e) => <span>{e.strengths.join(" · ")}</span>],
    [
      "Maximum output",
      ({ model: m, outputLabel }) =>
        m.audio
          ? `${outputLabel} · ${m.audio.channels === 2 ? "Stereo" : "Mono"}`
          : `${outputLabel}${m.video ? ` · ${m.video.fps} fps` : ""}`,
    ],
    ["Default steps", (e) => e.steps],
    ["Total weights", (e) => size(e.weightsGb)],
    ["VRAM peak / budget", (e) => <DefaultPlan model={e.model} />],
    ["Minimum RAM", (e) => (e.model.minSystemRamGb ? size(e.model.minSystemRamGb) : "Unspecified")],
    ["Download", (e) => size(e.model.downloadGb)],
    [
      "Installation",
      ({ model: m }) =>
        m.installed ? `${m.loaded ? "Loaded" : "Installed"} · ${formatBytes(m.install?.sizeBytes)}` : "Not installed",
    ],
    [
      "Last completed job",
      ({ model }) => {
        const latest = Object.values(jobs)
          .filter((j) => j.modelId === model.id && j.status === "completed" && j.durationS != null)
          .sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt))[0];
        if (!latest) return "No timed runs";
        return (
          <>
            {formatDuration(latest.durationS)} · {latest.request.count} output{latest.request.count === 1 ? "" : "s"}
            {!!latest.peakVramGb && <div>{formatGb(latest.peakVramGb)} peak VRAM</div>}
          </>
        );
      },
    ],
    [
      "License",
      ({ model: m }) => (
        <>
          <button className="mc-link" onClick={() => openCard(m.license.url)}>
            {m.license.name} <ArrowUpRight size={13} />
          </button>
          <div className={m.license.commercial ? "text-fg-2" : "text-warn"}>
            {m.license.commercial ? "Commercial use subject to terms" : "Commercial use restricted"}
          </div>
        </>
      ),
    ],
    [
      "Model card",
      ({ model: m }) => (
        <button className="mc-link" onClick={() => openCard(m.homepage)}>
          {m.gated ? "Request access" : m.vendor} <ExternalLink size={13} />
        </button>
      ),
    ],
    ["", (e) => <ModelActions model={e.model} />],
  ];
  if (entries.some((e) => e.model.audio || e.model.video)) {
    rows.splice(4, 0, [
      "Max length",
      ({ model: m, category }) =>
        category === "voice" ? "Script dependent" : formatDuration(m.audio?.maxSeconds ?? m.video?.maxSeconds),
    ]);
  }
  if (entries.some((e) => modelLanguages(e.model).length)) {
    rows.splice(3, 0, ["Languages", (e) => modelLanguages(e.model).join(", ") || "—"]);
  }
  return (
    <dialog
      ref={dialog}
      className="mc-dialog"
      onCancel={onDismiss}
      aria-labelledby="mc-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div>
        <header>
          <h2 id="mc-dialog-title">{entries.length > 1 ? "Compare models" : "Model details"}</h2>
          <IconButton label="Close details" onClick={onDismiss}>
            <X size={18} />
          </IconButton>
        </header>
        <div className="mc-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Model</th>
                {entries.map(({ model: m }) => (
                  <th key={m.id} scope="col">
                    {m.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, cell]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {entries.map((e) => (
                    <td key={e.model.id}>{cell(e)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Peak VRAM uses one default job with a sample prompt. Timings reflect individual jobs with varying settings
          {simulation ? " in simulation mode" : " and may include simulations"}.
        </p>
      </div>
    </dialog>
  );
}
