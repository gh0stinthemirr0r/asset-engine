import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Minus,
  Square,
  X,
  Copy,
  SlidersHorizontal,
  Settings,
  Layers3,
  GalleryHorizontalEnd,
  Boxes,
  ListVideo,
  Command,
  Gpu,
  ChevronDown,
  Check,
  LoaderCircle,
  Search,
  Plus,
  SunMoon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isTauri } from "../lib/api";
import { useStore, type View } from "../store";
import { labels, type Channel } from "../lib/studio";
import { Popover, cx } from "./ui";

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="prism" x1="0" y1="0" x2=".65" y2="1">
          <stop stopColor="#e4baff" />
          <stop offset=".5" stopColor="#b185ff" />
          <stop offset="1" stopColor="#7852ff" />
        </linearGradient>
      </defs>
      <path
        fill="url(#prism)"
        fillRule="evenodd"
        d="M17.3 3.8q2.7-4.7 5.4 0L39 32q1.9 3.8-2.8 3.8h-5.6L19.9 16.6 8.9 35.8H3.7Q-.9 35.8 1 32Z"
      />
      <path fill="#cfadff" d="m20 23.4 7.1 12.4H12.8z" />
    </svg>
  );
}
const nav: [View, string, LucideIcon][] = [
  ["create", "Studio", Layers3],
  ["library", "Library", GalleryHorizontalEnd],
  ["models", "Models", Boxes],
  ["queue", "Queue", ListVideo],
];

function Profile() {
  const [open, setOpen] = useState(false);
  const settings = useStore((s) => s.settings);
  const save = useStore((s) => s.saveSettings);
  const gpu = useStore((s) => s.gpu);
  const budget = settings?.vramBudgetOverrideGb;
  const detected = gpu?.available ? gpu.totalGb : 0;
  const capacity = detected ? Math.round(detected) : 0;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="right"
      className="w-[316px]"
      trigger={
        <button className="vram-switch" onClick={() => setOpen(!open)} title="Choose a VRAM profile" aria-expanded={open}>
          <Gpu size={18} />
          <span>
            {(budget ?? capacity) ? (budget ?? capacity) + " GB" : "Auto"} <span>VRAM</span>
          </span>
          <ChevronDown size={14} />
        </button>
      }
    >
      <div className="p-3">
        <div className="mb-1 text-[14px] font-semibold">VRAM profile</div>
        <p className="mb-3 text-xs text-fg-2">
          {detected ? gpu?.name : "Automatic detection unavailable"}
          {!isTauri && " · Simulated"}
        </p>
        {!!detected && gpu && (
          <div className="mb-4 rounded-lg bg-surface-2 p-3 text-xs tabular">
            <div className="mb-2 flex justify-between text-fg-2">
              <span>VRAM used</span>
              <span>
                {gpu.usedGb.toFixed(1)} / {capacity} GB
              </span>
            </div>
            <div className="h-1 rounded-full bg-surface-3">
              <div className="h-full rounded-full bg-ok" style={{ width: Math.min(100, (gpu.usedGb * 100) / detected) + "%" }} />
            </div>
            <div className="mt-3 flex justify-between text-fg-2">
              <span>GPU {gpu.utilPct ?? "–"}%</span>
              <span>{gpu.tempC ?? "–"} °C</span>
              <span>{gpu.powerW == null ? "–" : Math.round(gpu.powerW)} W</span>
            </div>
            <div className="mt-2 flex justify-between text-fg-2">
              <span>System RAM</span>
              <span>
                {gpu.ramUsedGb.toFixed(1)} / {gpu.ramTotalGb.toFixed(1)} GB
              </span>
            </div>
          </div>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          {[0, 8, 16, 20, 24, 32, 48, 64, 80].map((gb) => (
            <button
              key={gb}
              aria-pressed={gb === (budget ?? 0)}
              onClick={() => {
                void save({ vramBudgetOverrideGb: gb || null });
                setOpen(false);
              }}
              className={cx(
                "flex h-10 items-center justify-center gap-1 rounded-lg border text-xs font-medium",
                gb === (budget ?? 0) ? "border-mode bg-mode-soft text-accent-hi" : "border-line bg-surface-2 hover:border-line-strong",
              )}
            >
              {gb === (budget ?? 0) && <Check size={12} />}
              {gb ? gb + " GB" : "Auto"}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-fg-2">
          Auto uses detected memory. Profiles adjust offload and precision within your hardware limit. The planner reserves{" "}
          {settings?.vramReserveGb} GB for other apps.
        </p>
        {budget && capacity && budget > capacity ? (
          <p className="mt-2 text-xs text-warn">Limited to {capacity} GB on this device.</p>
        ) : null}
        <button
          className="mt-3 flex items-center gap-1.5 text-xs text-accent-hi"
          onClick={() => {
            setOpen(false);
            useStore.getState().setView("settings", "performance");
          }}
        >
          <SlidersHorizontal size={13} /> Memory settings
        </button>
      </div>
    </Popover>
  );
}
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const [palette, setPalette] = useState(false);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const worker = useStore((s) => s.worker);
  const sim = useStore((s) => s.settings?.simulationMode);
  const active = useStore((s) => Object.values(s.jobs).filter((j) => ["running", "queued"].includes(j.status)).length);
  const down = useStore(
    (s) => Object.values(s.downloads).filter((j) => ["queued", "starting", "downloading", "verifying"].includes(j.phase)).length,
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!isTauri) return;
    const w = getCurrentWindow();
    w.isMaximized().then(setMaximized);
    const un = w.onResized(() => w.isMaximized().then(setMaximized));
    return () => {
      void un.then((f) => f());
    };
  }, []);
  const win = isTauri ? getCurrentWindow() : null;
  const error = worker?.state === "halted" || worker?.state === "crashed";
  return (
    <header className="appbar drag-region" data-tauri-drag-region>
      <div className="wordmark" data-tauri-drag-region>
        <Logo />
        <span>Asset Engine</span>
      </div>
      <nav aria-label="Main">
        {nav.map(([id, title, Icon]) => {
          const badge = id === "queue" ? active : id === "models" ? down : 0;
          return (
            <button
              key={id}
              title={title}
              aria-label={title}
              aria-current={view === id ? "page" : undefined}
              onClick={() => setView(id)}
            >
              <Icon size={17} />
              <span>{title}</span>
              {badge > 0 && <b>{badge}</b>}
            </button>
          );
        })}
      </nav>
      <div className="h-full flex-1" data-tauri-drag-region />
      <button
        title={
          sim || !isTauri
            ? "Preview mode uses simulated output. Run the desktop app with installed models for inference."
            : (worker?.message ?? "Local engine")
        }
        className="engine-indicator"
        onClick={() => setView("settings", "diagnostics")}
      >
        {active ? <LoaderCircle size={14} className="spin" /> : <i className={error ? "issue" : ""} />}
        {!isTauri ? "Preview mode" : sim ? "Simulation" : error ? "Check worker" : active ? "Generating" : "Local engine"}
      </button>
      <Profile />
      <button className="icon-button command" title="Commands (Ctrl+K)" aria-label="Commands" onClick={() => setPalette(true)}>
        <Command size={18} />
      </button>
      <button
        className="icon-button"
        aria-label="Settings"
        title="Settings"
        aria-current={view === "settings" ? "page" : undefined}
        onClick={() => setView("settings")}
      >
        <Settings size={19} />
      </button>
      {win && (
        <div className="win-actions">
          <button title="Minimize" onClick={() => win.minimize()}>
            <Minus size={14} />
          </button>
          <button title="Maximize" onClick={() => win.toggleMaximize()}>
            {maximized ? <Copy size={12} /> : <Square size={12} />}
          </button>
          <button title="Close" onClick={() => win.close()}>
            <X size={16} />
          </button>
        </div>
      )}
      {palette && <CommandMenu onClose={() => setPalette(false)} />}
    </header>
  );
}

function CommandMenu({ onClose }: { onClose: () => void }) {
  const [value, search] = useState("");
  const [idx, select] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const s = useStore.getState();
  const actions = [
    ...nav.map(([id, title]) => ({ title, run: () => s.setView(id) })),
    { title: "Settings", run: () => s.setView("settings") },
    ...(Object.keys(labels) as Channel[]).map((ch) => ({
      title: labels[ch] + " studio",
      run: () => {
        s.setView("create");
        s.switchChannel(ch);
      },
    })),
    {
      title: "New generation",
      run: () => {
        s.newGeneration();
        s.setView("create");
      },
    },
    {
      title: "Toggle light / dark theme",
      run: () => s.saveSettings({ theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" }),
    },
    ...s.models.map((model) => ({
      title: "Use " + model.name,
      run: () => {
        s.setModel(model.kind, model.id);
        s.setView("create");
      },
    })),
  ]
    .filter((a) => a.title.toLowerCase().includes(value.toLowerCase()))
    .slice(0, 12);
  const choose = (i: number) => {
    if (actions[i]) {
      actions[i].run();
      onClose();
    }
  };
  return (
    <dialog
      className="commands"
      ref={dialog}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div>
        <label>
          <Search size={18} />
          <input
            autoFocus
            placeholder="Find a model or command…"
            value={value}
            onChange={(e) => {
              search(e.target.value);
              select(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                choose(idx);
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next = Math.min(actions.length - 1, Math.max(0, idx + (e.key === "ArrowDown" ? 1 : -1)));
                select(Math.max(0, next));
                dialog.current?.querySelectorAll("button")[next]?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
          <kbd>Esc</kbd>
        </label>
        {actions.map((a, i) => (
          <button key={a.title} className={idx === i ? "chosen" : ""} onClick={() => choose(i)}>
            {a.title.includes("theme") ? <SunMoon size={15} /> : <Plus size={15} />}
            {a.title}
          </button>
        ))}
        {!actions.length && <p className="p-3 text-fg-2">No matches</p>}
      </div>
    </dialog>
  );
}
