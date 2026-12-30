import { Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, pickFolder, pickSavePath, reveal, toAppError } from "../lib/api";
import { basename } from "../lib/format";
import type { AssetRecord } from "../lib/types";
import { useStore } from "../store";
import { cx } from "./ui";

const FORMATS: Record<string, { name: string; ext: string }[]> = {
  image: [
    { name: "PNG image", ext: "png" },
    { name: "JPEG image", ext: "jpg" },
    { name: "WebP image", ext: "webp" },
  ],
  audio: [
    { name: "WAV audio", ext: "wav" },
    { name: "FLAC audio", ext: "flac" },
    { name: "MP3 audio", ext: "mp3" },
  ],
  video: [{ name: "MP4 video", ext: "mp4" }],
};

export function splitName(path: string) {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot + 1) } : { stem: name, ext: "" };
}

export function folderOf(path: string) {
  const parts = path.split(/[\\/]/);
  parts.pop();
  return parts.join(path.includes("\\") ? "\\" : "/");
}

/** Rename / save a copy / move / copy path, with toasts for the outcome. */
export function useFileActions() {
  const toast = useStore((s) => s.toast);
  const changed = useStore((s) => s.assetFileChanged);
  const fail = (title: string, e: unknown) => toast({ tone: "bad", title, body: toAppError(e).message });

  return {
    async rename(asset: AssetRecord, name: string): Promise<AssetRecord | null> {
      if (name.trim() === splitName(asset.path).stem) return asset;
      try {
        const updated = await api.renameAsset(asset.id, name);
        changed(updated, asset.path);
        return updated;
      } catch (e) {
        fail("Couldn't rename", e);
        return null;
      }
    },
    async saveAs(asset: AssetRecord) {
      const { stem, ext } = splitName(asset.path);
      const all = FORMATS[asset.kind] ?? [];
      // The original format first, so Enter keeps it.
      const formats = [...all.filter((f) => f.ext === ext || (ext === "jpeg" && f.ext === "jpg")), ...all.filter((f) => f.ext !== ext && !(ext === "jpeg" && f.ext === "jpg"))];
      const sep = asset.path.includes("\\") ? "\\" : "/";
      const dest = await pickSavePath("Save a copy as", `${folderOf(asset.path)}${sep}${stem} copy.${ext}`, formats.length ? formats : [{ name: ext.toUpperCase(), ext }]);
      if (!dest) return;
      try {
        const path = await api.saveAssetAs(asset.id, dest);
        toast({ tone: "ok", title: "Saved a copy", body: path, action: { label: "Show in folder", run: () => reveal(path) } });
      } catch (e) {
        fail("Couldn't save", e);
      }
    },
    async moveTo(asset: AssetRecord) {
      const dir = await pickFolder("Move to folder");
      if (!dir) return;
      try {
        const updated = await api.moveAsset(asset.id, dir);
        changed(updated, asset.path);
        toast({ tone: "ok", title: "Moved", body: updated.path, action: { label: "Show in folder", run: () => reveal(updated.path) } });
      } catch (e) {
        fail("Couldn't move", e);
      }
    },
    copyPath(asset: AssetRecord) {
      navigator.clipboard.writeText(asset.path);
      toast({ tone: "info", title: "Path copied", body: asset.path });
    },
  };
}

/** A file name you can click (or press F2 on) to rename in place. The
 *  extension stays fixed; Enter or leaving the field saves, Esc cancels. */
export function FileName({
  asset,
  editing,
  onEditingChange,
  className,
}: {
  asset: AssetRecord;
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  className?: string;
}) {
  const { stem, ext } = splitName(asset.path);
  const [value, setValue] = useState(stem);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { rename } = useFileActions();

  useEffect(() => {
    if (!editing) return;
    setValue(stem);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [editing, stem]);

  const commit = async () => {
    if (busy) return;
    if (!value.trim() || value.trim() === stem) return onEditingChange(false);
    setBusy(true);
    const ok = await rename(asset, value);
    setBusy(false);
    if (ok) onEditingChange(false);
    else requestAnimationFrame(() => input.current?.focus());
  };

  if (editing) {
    return (
      <div className={cx("flex min-w-0 items-center rounded-[8px] border border-mode bg-surface px-2 shadow-[0_0_0_3px_color-mix(in_oklab,var(--mode)_15%,transparent)]", className)}>
        <input
          ref={input}
          value={value}
          disabled={busy}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit();
            if (e.key === "Escape") onEditingChange(false);
          }}
          onBlur={commit}
          onClick={(e) => e.stopPropagation()}
          aria-label="File name"
          spellCheck={false}
          className="h-7 min-w-0 flex-1 bg-transparent text-[12.5px] text-fg focus:outline-none"
        />
        {ext && <span className="shrink-0 pl-0.5 text-[12px] text-fg-3">.{ext}</span>}
      </div>
    );
  }
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onEditingChange(true);
      }}
      title={`${asset.path}\nClick or press F2 to rename`}
      className={cx("group/name flex min-w-0 items-center gap-1.5 rounded-[7px] text-left", className)}
    >
      <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">
        {stem}
        {ext && <span className="font-normal text-fg-3">.{ext}</span>}
      </span>
      <Pencil className="size-3 shrink-0 text-fg-3 opacity-0 transition-opacity group-hover/name:opacity-100" />
    </button>
  );
}
