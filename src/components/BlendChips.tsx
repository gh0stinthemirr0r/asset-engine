import { BLEND_COLORS, cap } from "../lib/musicStyles";
import type { MusicStyle } from "../lib/types";
import { cx } from "./ui";

/** A track's genre blend as colored chips ("● Synthwave 60%"). */
export function BlendChips({ style, genres: list, className }: { style?: MusicStyle | null; genres?: { name: string; weight: number }[] | null; className?: string }) {
  const genres = list ?? style?.genres ?? [];
  if (!genres.length) return null;
  return (
    <span className={cx("contents", className)}>
      {genres.map((g, i) => (
        <span key={g.name} className="flex items-center gap-1.5 rounded-[7px] bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-2">
          <span className="size-1.5 rounded-full" style={{ background: BLEND_COLORS[i % BLEND_COLORS.length] }} />
          {cap(g.name)}
          {genres.length > 1 && <span className="font-mono text-fg-3 tabular">{g.weight}%</span>}
        </span>
      ))}
    </span>
  );
}

/** "nostalgic, dreamy · Rhodes, saxophone · 80s" for detail panes. */
export function styleTags(style?: MusicStyle | null): string | null {
  if (!style) return null;
  const parts = [style.moods, style.instruments, style.production, style.vocals].filter((l) => l?.length).map((l) => l.join(", "));
  return parts.length ? parts.join(" · ") : null;
}
