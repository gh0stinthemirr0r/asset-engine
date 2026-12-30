import {
  Check,
  CheckSquare,
  Columns2,
  Copy,
  Download,
  FolderInput,
  FolderOpen,
  Heart,
  LayoutGrid,
  Link2,
  Maximize2,
  Pencil,
  Save,
  Search,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FileName, splitName, useFileActions } from "../components/FileActions";
import { MediaThumb } from "../components/MediaThumb";
import { Button, cx, EmptyState, Popover, Segmented, Slider, TextInput } from "../components/ui";
import { api, confirmDialog, isTauri, openPath, pickFolder, reveal, toAppError } from "../lib/api";
import { basename, formatClock, relativeTime } from "../lib/format";
import type { AssetRecord } from "../lib/types";
import { useStore } from "../store";

import { channel, labels, type Channel } from "../lib/studio";
import { AssetComparison, assetName, downloadPreview } from "./AssetComparison";
import "./library.css";
type Filter = "all" | Channel | "favorites";
const NAMES_KEY = "asset-engine.library.fileNames";

function loadNamesPref() {
  try {
    return localStorage.getItem(NAMES_KEY) === "1";
  } catch {
    return false;
  }
}

const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]");

export function LibraryView() {
  const assets = useStore((s) => s.assets);
  const models = useStore((s) => s.models);
  const lightbox = useStore((s) => s.lightbox);
  const setLightbox = useStore((s) => s.setLightbox);
  const refreshAssets = useStore((s) => s.refreshAssets);
  const toast = useStore((s) => s.toast);
  const changed = useStore((s) => s.assetFileChanged);
  const outputsDir = useStore((s) => s.appInfo?.outputsDir);
  const files = useFileActions();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [model, setModel] = useState("");
  const [size, setSize] = useState(220);
  const [showNames, setShowNames] = useState(loadNamesPref);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);

  useEffect(() => {
    refreshAssets();
  }, [refreshAssets]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return assets.filter(
      (a) =>
        (filter === "all" || (filter === "favorites" ? a.favorite : channel(a.kind, a.task) === filter)) &&
        (!model || a.modelId === model) &&
        (!needle ||
          (a.prompt ?? "").toLowerCase().includes(needle) ||
          assetName(a).toLowerCase().includes(needle) ||
          String(a.seed ?? "").includes(needle)),
    );
  }, [assets, filter, q, model]);

  // Drop selections that left the view (deleted, filtered out).
  const visible = useMemo(() => new Map(list.map((a) => [a.id, a])), [list]);
  useEffect(() => {
    setSelected((sel) => (sel.every((id) => visible.has(id)) ? sel : sel.filter((id) => visible.has(id))));
    if (anchor && !visible.has(anchor)) setAnchor(null);
  }, [visible, anchor]);

  const selecting = selectMode || selected.length > 0;
  const selectedAssets = useMemo(
    () => selected.map((id) => visible.get(id)).filter((a): a is AssetRecord => !!a),
    [visible, selected],
  );
  useEffect(() => {
    if (selectedAssets.length !== 2) setComparing(false);
  }, [selectedAssets]);

  const toggleNames = () => {
    setShowNames((v) => {
      try {
        localStorage.setItem(NAMES_KEY, v ? "0" : "1");
      } catch {
        /* preference only */
      }
      return !v;
    });
  };

  const clearSelection = useCallback(() => {
    setSelected([]);
    setSelectMode(false);
    setAnchor(null);
  }, []);

  const onCardClick = (e: React.MouseEvent, a: AssetRecord) => {
    if (e.shiftKey && anchor) {
      const i = list.findIndex((x) => x.id === anchor);
      const j = list.findIndex((x) => x.id === a.id);
      if (i >= 0 && j >= 0) setSelected(list.slice(Math.min(i, j), Math.max(i, j) + 1).map((x) => x.id));
      return;
    }
    if (e.ctrlKey || e.metaKey || selecting) {
      setSelected((sel) => (sel.includes(a.id) ? sel.filter((x) => x !== a.id) : [...sel, a.id]));
      setAnchor(a.id);
      return;
    }
    setLightbox(a.id);
  };

  const deleteMany = useCallback(
    async (items: AssetRecord[]) => {
      if (!items.length) return;
      const ok = await confirmDialog(
        `Delete ${items.length === 1 ? "“" + assetName(items[0]) + "”" : items.length + " items"} from the library${isTauri ? " and from disk" : ""}? This cannot be undone.`,
        "Delete",
      );
      if (!ok) return;
      const gone: string[] = [];
      const failed: string[] = [];
      for (const a of items) {
        try {
          await api.deleteAsset(a.id, true);
          gone.push(a.id);
        } catch (e) {
          failed.push(`${assetName(a)}: ${toAppError(e).message}`);
        }
      }
      useStore.setState((s) => ({ assets: s.assets.filter((a) => !gone.includes(a.id)) }));
      setSelected((sel) => sel.filter((id) => !gone.includes(id)));
      if (failed.length) toast({ tone: "bad", title: `${failed.length} couldn't be deleted`, body: failed.slice(0, 3).join("\n") });
    },
    [toast],
  );

  const moveMany = async (items: AssetRecord[]) => {
    if (items.length === 1) return files.moveTo(items[0]);
    const dir = await pickFolder(`Move ${items.length} items to folder`);
    if (!dir) return;
    let moved = 0;
    const failed: string[] = [];
    for (const a of items) {
      try {
        changed(await api.moveAsset(a.id, dir), a.path);
        moved++;
      } catch (e) {
        failed.push(`${basename(a.path)}: ${toAppError(e).message}`);
      }
    }
    toast({
      tone: failed.length ? "warn" : "ok",
      title: `Moved ${moved} of ${items.length}`,
      body: failed.length ? failed.slice(0, 3).join("\n") : dir,
      action: { label: "Open folder", run: () => openPath(dir) },
    });
  };

  const exportMany = async (items: AssetRecord[], imageFormat: string | null, audioFormat: string | null) => {
    if (!isTauri) {
      items.forEach(downloadPreview);
      return;
    }
    const dir = await pickFolder(`Export ${items.length} item${items.length === 1 ? "" : "s"} to folder`);
    if (!dir) return;
    try {
      const r = await api.exportAssets(
        items.map((a) => a.id),
        dir,
        imageFormat,
        audioFormat,
      );
      toast({
        tone: r.failed.length ? "warn" : "ok",
        title: `Exported ${r.exported.length} of ${items.length}`,
        body: r.failed.length
          ? r.failed
              .slice(0, 3)
              .map((f) => f.error)
              .join("\n")
          : dir,
        action: { label: "Open folder", run: () => openPath(dir) },
      });
    } catch (e) {
      toast({ tone: "bad", title: "Export failed", body: toAppError(e).message });
    }
  };

  // Keyboard: Ctrl+A, Delete, F2, Escape (not while typing or in the lightbox).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (lightbox || comparing || typing(e)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && list.length) {
        e.preventDefault();
        setSelected(list.map((a) => a.id));
      } else if (e.key === "Escape" && (selecting || menu)) {
        setMenu(null);
        clearSelection();
      } else if (e.key === "Delete" && selectedAssets.length) {
        deleteMany(selectedAssets);
      } else if (isTauri && e.key === "F2" && selectedAssets.length === 1) {
        e.preventDefault();
        setRenamingId(selectedAssets[0].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox, comparing, list, selecting, menu, selectedAssets, clearSelection, deleteMany]);

  const menuAsset = menu ? (assets.find((a) => a.id === menu.id) ?? null) : null;
  const menuBulk = !!menuAsset && selected.length > 1 && selected.includes(menuAsset.id);

  return (
    <div className="library-panel relative flex h-full flex-col">
      <header className="library-heading">
        <div className="library-title">
          <h1>Library</h1>
          <span className="text-[12px] text-fg-2 tabular">
            {list.length} {list.length === 1 ? "item" : "items"}
          </span>
        </div>
        <div className="library-filters">
          <Segmented
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "image", label: "Images" },
              { value: "video", label: "Videos" },
              { value: "music", label: "Music" },
              { value: "sfx", label: "Sound FX" },
              { value: "voice", label: "Voice" },
              { value: "favorites", label: "Favorites", icon: <Heart className="size-3" /> },
            ]}
          />
        </div>
        <select
          aria-label="Filter assets by model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className="h-8 rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg-2 focus:outline-none"
        >
          <option value="">All models</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <div className="library-search relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-3" />
          <TextInput
            aria-label="Search assets"
            placeholder="Search prompts, files, seeds…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-8 pl-8"
          />
        </div>
        <div className="library-options">
          <HeaderToggle
            active={showNames}
            onClick={toggleNames}
            title={showNames ? "Showing file names · click for prompts" : "Showing prompts · click for file names"}
          >
            <Type className="size-4" />
          </HeaderToggle>
          <div className="flex w-24 items-center gap-2 text-fg-3">
            <LayoutGrid className="size-3.5 shrink-0" />
            <Slider value={size} min={140} max={360} step={10} onChange={setSize} aria-label="Thumbnail size" />
          </div>
          {isTauri && outputsDir && (
            <HeaderToggle onClick={() => openPath(outputsDir)} title="Open output folder">
              <FolderOpen className="size-4" />
            </HeaderToggle>
          )}
        </div>
        <Button
          className="library-select"
          variant={selecting ? "subtle" : "secondary"}
          aria-pressed={selecting}
          title="Select two items to compare, or select several to export"
          disabled={!list.length && !selecting}
          icon={<CheckSquare size={15} />}
          onClick={() => (selecting ? clearSelection() : setSelectMode(true))}
        >
          {selecting ? "Done" : "Select"}
        </Button>
      </header>
      <div className="library-items min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 ? (
          <EmptyState
            icon={<LayoutGrid className="size-5" />}
            title={assets.length ? "No matches" : "Your library is empty"}
            body={
              assets.length
                ? "Try a different filter or search."
                : "Everything you generate is saved here with full metadata, so you can remix, animate or extend it."
            }
          />
        ) : (
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size}px), 1fr))` }}>
            {list.map((a) => (
              <LibraryCard
                key={a.id}
                asset={a}
                showName={showNames}
                selecting={selecting}
                selected={selected.includes(a.id)}
                renaming={renamingId === a.id}
                onRenamingChange={(v) => setRenamingId(v ? a.id : null)}
                onClick={(e) => onCardClick(e, a)}
                onToggle={() => {
                  setSelected((sel) => (sel.includes(a.id) ? sel.filter((x) => x !== a.id) : [...sel, a.id]));
                  setAnchor(a.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, id: a.id });
                }}
              />
            ))}
          </div>
        )}
      </div>

      {selecting && (
        <SelectionBar
          items={selectedAssets}
          total={list.length}
          onSelectAll={() => setSelected(list.map((a) => a.id))}
          onClear={clearSelection}
          onCompare={() => setComparing(true)}
          onExport={(img, aud) => exportMany(selectedAssets, img, aud)}
          onMove={() => moveMany(selectedAssets)}
          onDelete={() => deleteMany(selectedAssets)}
        />
      )}

      {comparing && selectedAssets.length === 2 && (
        <AssetComparison assets={[selectedAssets[0], selectedAssets[1]]} onClose={() => setComparing(false)} />
      )}

      {menu && menuAsset && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menuBulk ? (
            <>
              <MenuLabel>{selected.length} selected</MenuLabel>
              {selectedAssets.length === 2 && (
                <MenuItem icon={<Columns2 size={14} />} onClick={() => setComparing(true)}>
                  Compare results
                </MenuItem>
              )}
              <MenuItem icon={<Download className="size-3.5" />} onClick={() => exportMany(selectedAssets, null, null)}>
                Export originals…
              </MenuItem>
              {isTauri && (
                <MenuItem icon={<FolderInput className="size-3.5" />} onClick={() => moveMany(selectedAssets)}>
                  Move to…
                </MenuItem>
              )}
              <MenuSep />
              <MenuItem danger icon={<Trash2 className="size-3.5" />} onClick={() => deleteMany(selectedAssets)}>
                Delete {selected.length} items
              </MenuItem>
            </>
          ) : (
            <>
              <MenuLabel>{assetName(menuAsset)}</MenuLabel>
              <MenuItem icon={<Maximize2 className="size-3.5" />} onClick={() => setLightbox(menuAsset.id)}>
                Open
              </MenuItem>
              {isTauri ? (
                <>
                  <MenuItem icon={<Pencil className="size-3.5" />} hint="F2" onClick={() => setRenamingId(menuAsset.id)}>
                    Rename
                  </MenuItem>
                  <MenuItem icon={<Save className="size-3.5" />} onClick={() => files.saveAs(menuAsset)}>
                    Save a copy as…
                  </MenuItem>
                  <MenuItem icon={<FolderInput className="size-3.5" />} onClick={() => files.moveTo(menuAsset)}>
                    Move to…
                  </MenuItem>
                  <MenuSep />
                  <MenuItem icon={<FolderOpen className="size-3.5" />} onClick={() => reveal(menuAsset.path)}>
                    Show in folder
                  </MenuItem>
                  <MenuItem icon={<Link2 className="size-3.5" />} onClick={() => files.copyPath(menuAsset)}>
                    Copy path
                  </MenuItem>
                </>
              ) : (
                <MenuItem icon={<Download size={14} />} onClick={() => downloadPreview(menuAsset)}>
                  Download preview
                </MenuItem>
              )}
              <MenuItem icon={<Copy className="size-3.5" />} onClick={() => navigator.clipboard.writeText(menuAsset.prompt ?? "")}>
                Copy prompt
              </MenuItem>
              <MenuItem
                icon={<Heart className={cx("size-3.5", menuAsset.favorite && "fill-current text-bad")} />}
                onClick={async () => {
                  await api.setFavorite(menuAsset.id, !menuAsset.favorite);
                  useStore.setState((s) => ({
                    assets: s.assets.map((x) => (x.id === menuAsset.id ? { ...x, favorite: !x.favorite } : x)),
                  }));
                }}
              >
                {menuAsset.favorite ? "Remove from favorites" : "Add to favorites"}
              </MenuItem>
              <MenuSep />
              <MenuItem danger icon={<Trash2 className="size-3.5" />} hint="Del" onClick={() => deleteMany([menuAsset])}>
                Delete
              </MenuItem>
            </>
          )}
        </ContextMenu>
      )}
    </div>
  );
}

function HeaderToggle({
  active,
  onClick,
  title,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "flex size-8 shrink-0 items-center justify-center rounded-[9px] transition-colors",
        active ? "bg-accent-soft text-accent-hi" : "text-fg-3 hover:bg-surface-2 hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

function LibraryCard({
  asset: a,
  showName,
  selecting,
  selected,
  renaming,
  onRenamingChange,
  onClick,
  onToggle,
  onContextMenu,
}: {
  asset: AssetRecord;
  showName: boolean;
  selecting: boolean;
  selected: boolean;
  renaming: boolean;
  onRenamingChange: (v: boolean) => void;
  onClick: (e: React.MouseEvent) => void;
  onToggle: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const { stem, ext } = splitName(assetName(a));
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selecting ? selected : undefined}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) onClick(e as unknown as React.MouseEvent);
      }}
      title={isTauri ? a.path : assetName(a)}
      className={cx(
        "group relative cursor-pointer overflow-hidden rounded-[14px] border bg-surface text-left outline-none transition-all hover:-translate-y-0.5 hover:shadow-pop focus-visible:ring-2 focus-visible:ring-accent",
        selected ? "border-accent shadow-[0_0_0_2px_var(--accent)]" : "border-line hover:border-line-strong",
      )}
    >
      <MediaThumb asset={a} className="aspect-[4/3] w-full" />
      <button
        aria-label={selected ? "Deselect" : "Select"}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={cx(
          "absolute left-2 top-2 flex size-5.5 items-center justify-center rounded-[6px] border backdrop-blur transition-opacity",
          selected
            ? "border-accent bg-accent text-white opacity-100"
            : "border-white/50 bg-black/45 text-transparent hover:text-white/70",
          selecting || selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
        )}
      >
        <Check className="size-3.5" strokeWidth={3} />
      </button>
      {a.favorite && (
        <span className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-black/55 text-bad backdrop-blur">
          <Heart className="size-3 fill-current" />
        </span>
      )}
      <div className="p-2.5">
        {renaming ? (
          <FileName asset={a} editing onEditingChange={onRenamingChange} className="-mx-1 -my-0.5" />
        ) : showName ? (
          <div className="line-clamp-1 text-[12px] font-medium text-fg-2 group-hover:text-fg">
            {stem}
            <span className="font-normal text-fg-3">.{ext}</span>
          </div>
        ) : (
          <div className="line-clamp-1 text-[12px] font-medium text-fg-2 group-hover:text-fg">{a.prompt}</div>
        )}
        <div className="mt-1 flex items-center justify-between text-[10.5px] text-fg-3">
          <span
            className={cx(
              "font-semibold uppercase tracking-wider",
              a.kind === "video" ? "text-cyan" : a.kind === "audio" ? "text-pink" : "text-accent-hi",
            )}
          >
            {labels[channel(a.kind, a.task)]}
          </span>
          <span className="tabular">
            {a.kind === "audio" ? formatClock(a.durationS) : `${a.width}×${a.height}`} · {relativeTime(a.createdAt)}
          </span>
        </div>
      </div>
    </div>
  );
}

const IMAGE_EXPORT = ["original", "png", "jpg", "webp"] as const;
const AUDIO_EXPORT = ["original", "wav", "flac", "mp3"] as const;

function SelectionBar({
  items,
  total,
  onSelectAll,
  onClear,
  onCompare,
  onExport,
  onMove,
  onDelete,
}: {
  items: AssetRecord[];
  total: number;
  onSelectAll: () => void;
  onClear: () => void;
  onCompare: () => void;
  onExport: (imageFormat: string | null, audioFormat: string | null) => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [img, setImg] = useState<(typeof IMAGE_EXPORT)[number]>("original");
  const [aud, setAud] = useState<(typeof AUDIO_EXPORT)[number]>("original");
  const kinds = new Set(items.map((a) => a.kind));
  const n = items.length;
  return (
    <div className="library-selection">
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <span className="mr-1.5 text-[12.5px] font-medium tabular text-fg">{n ? `${n} selected` : "Click items to select"}</span>
        <Button
          size="sm"
          variant="primary"
          title={n === 2 ? "Compare these results" : "Select exactly two results to compare"}
          icon={<Columns2 size={15} />}
          disabled={n !== 2}
          onClick={onCompare}
        >
          Compare
        </Button>
        {isTauri ? (
          <Popover
            open={open}
            onOpenChange={setOpen}
            side="top"
            className="w-[300px] p-3"
            trigger={
              <Button size="sm" icon={<Download className="size-3.5" />} disabled={!n} onClick={() => setOpen(!open)}>
                Export…
              </Button>
            }
          >
            <div className="space-y-3">
              <div className="text-[12px] text-fg-2">Copies go to a folder you choose. Originals stay in the library.</div>
              {kinds.has("image") && (
                <div>
                  <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-3">Images as</div>
                  <Segmented
                    size="sm"
                    className="w-full"
                    value={img}
                    onChange={setImg}
                    options={IMAGE_EXPORT.map((f) => ({ value: f, label: f === "original" ? "Original" : f.toUpperCase() }))}
                  />
                </div>
              )}
              {kinds.has("audio") && (
                <div>
                  <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-3">Audio as</div>
                  <Segmented
                    size="sm"
                    className="w-full"
                    value={aud}
                    onChange={setAud}
                    options={AUDIO_EXPORT.map((f) => ({ value: f, label: f === "original" ? "Original" : f.toUpperCase() }))}
                  />
                </div>
              )}
              {kinds.has("video") && <div className="text-[11px] text-fg-3">Videos are exported as MP4.</div>}
              <Button
                variant="primary"
                className="w-full"
                icon={<FolderOpen className="size-3.5" />}
                onClick={() => {
                  setOpen(false);
                  onExport(img === "original" ? null : img, aud === "original" ? null : aud);
                }}
              >
                Choose folder & export
              </Button>
            </div>
          </Popover>
        ) : (
          <Button size="sm" icon={<Download size={14} />} disabled={!n} onClick={() => onExport(null, null)}>
            Download
          </Button>
        )}
        {isTauri && (
          <Button size="sm" icon={<FolderInput className="size-3.5" />} disabled={!n} onClick={onMove}>
            Move to…
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-bad hover:text-bad"
          icon={<Trash2 className="size-3.5" />}
          disabled={!n}
          onClick={onDelete}
        >
          Delete
        </Button>
        <span className="mx-1 h-5 w-px bg-line" />
        <Button size="sm" variant="ghost" disabled={n === total} onClick={onSelectAll}>
          Select all
        </Button>
        <button
          aria-label="Done selecting"
          title="Done (Esc)"
          onClick={onClear}
          className="flex size-7 items-center justify-center rounded-[8px] text-fg-3 hover:bg-surface-2 hover:text-fg"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Right-click menu at the pointer, kept inside the window. */
function ContextMenu({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, visibility: "hidden" as "hidden" | "visible" });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const left = Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8));
    setPos({ left, top, visibility: "visible" });
  }, [x, y]);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={pos}
      onClick={onClose}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[100] min-w-[220px] max-w-[300px] rounded-[12px] border border-line-strong bg-surface p-1 text-fg shadow-pop"
    >
      {children}
    </div>,
    document.body,
  );
}

function MenuItem({
  icon,
  hint,
  danger,
  onClick,
  children,
}: {
  icon: ReactNode;
  hint?: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className={cx(
        "flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px]",
        danger ? "text-bad hover:bg-bad-soft" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
      )}
    >
      <span className="flex size-4 items-center justify-center">{icon}</span>
      <span className="flex-1">{children}</span>
      {hint && <span className="text-[10.5px] text-fg-3">{hint}</span>}
    </button>
  );
}

function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="truncate px-2.5 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-fg-3">{children}</div>
  );
}

function MenuSep() {
  return <div className="my-1 h-px bg-line" />;
}
