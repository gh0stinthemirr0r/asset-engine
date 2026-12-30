import { category } from "../lib/studio";
import { Box, Search, Check, ChevronDown, Download, Lock } from "lucide-react";
import { useState } from "react";
import { formatGb } from "../lib/format";
import type { MediaKind, ModelView } from "../lib/types";
import { useModel, useStore } from "../store";
import { Badge, cx, Popover } from "./ui";

export function TierBadge({ tier }: { tier: string }) {
  if (tier === "recommended") return <Badge tone="ok">Recommended</Badge>;
  if (tier === "advanced") return <Badge tone="accent">Advanced</Badge>;
  if (tier === "experimental") return <Badge tone="warn">New</Badge>;
  return null;
}

export function ModelPicker({ kind }: { kind: MediaKind }) {
  const [open, setOpen] = useState(false);
  const current = useModel(kind);
  const [q, search] = useState("");
  const models = useStore((s) => s.models)
    .filter((m) => (current ? category(m) === category(current) : m.kind === kind))
    .filter((m) => [m.name, m.vendor, m.summary].join(" ").toLowerCase().includes(q.toLowerCase()));
  const setModel = useStore((s) => s.setModel);
  const downloads = useStore((s) => s.downloads);

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="right"
      className="w-[420px]"
      trigger={
        <button
          className="model-select"
          aria-expanded={open}
          onClick={() => {
            search("");
            setOpen(!open);
          }}
        >
          <span className="model-symbol">
            <Box size={19} />
          </span>
          <span className="model-title">
            {current?.name ?? "Choose a model"}
            <small>{current?.vendor}</small>
          </span>
          <ChevronDown size={16} />
        </button>
      }
    >
      <label className="flex items-center gap-2 px-3 py-2 text-fg-3">
        <Search size={15} />
        <input
          autoFocus
          className="flex-1 text-fg"
          value={q}
          onChange={(e) => search(e.target.value)}
          placeholder="Search models by name or strength…"
        />
      </label>
      <div className="max-h-[min(440px,50vh)] overflow-y-auto">
        {!models.length && <p className="p-3 text-fg-2">No matching models.</p>}
        {models.map((m) => (
          <ModelRow
            key={m.id}
            m={m}
            active={m.id === current?.id}
            downloading={downloads[m.id]?.phase === "downloading"}
            onPick={() => {
              setModel(kind, m.id);
              setOpen(false);
            }}
          />
        ))}
      </div>
      <button
        className="w-full p-2 text-xs font-semibold text-accent-hi hover:bg-surface-2"
        onClick={() => useStore.getState().setView("models")}
      >
        Compare all models →
      </button>
    </Popover>
  );
}

function ModelRow({ m, active, onPick, downloading }: { m: ModelView; active: boolean; onPick: () => void; downloading: boolean }) {
  return (
    <button
      onClick={onPick}
      className={cx(
        "flex w-full gap-3 rounded-[10px] p-2.5 text-left transition-colors",
        active ? "bg-mode-soft" : "hover:bg-surface-2",
      )}
    >
      <div className="mt-0.5 flex size-4 items-center justify-center">{active && <Check className="size-4 text-mode" />}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-fg">{m.name}</span>
          <TierBadge tier={m.tier} />
          {m.gated && <Lock className="size-3 text-fg-3" aria-label="Gated" />}
        </div>
        <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-fg-3">{m.summary}</div>
        <div className="mt-1.5 flex items-center gap-2 text-[11px]">
          {m.installed ? (
            <span className={cx("font-medium", m.loaded ? "text-ok" : "text-fg-2")}>{m.loaded ? "Loaded in VRAM" : "Installed"}</span>
          ) : (
            <span className="flex items-center gap-1 text-warn">
              <Download className="size-3" />
              {downloading ? "Downloading…" : `${formatGb(m.downloadGb, 0)} download`}
            </span>
          )}
          <span className="text-fg-3">·</span>
          <span className="text-fg-3">{m.license.commercial ? m.license.name : `${m.license.name} (non-commercial)`}</span>
        </div>
      </div>
    </button>
  );
}
