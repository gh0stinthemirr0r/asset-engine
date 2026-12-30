import { Check, Eye, Plus, Search, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { cx, Popover, Slider } from "../../components/ui";
import {
  addGenre,
  ALL_GENRES,
  BLEND_COLORS,
  cap,
  GENRE_FAMILIES,
  INSTRUMENTS,
  MAX_GENRES,
  MAX_TAGS,
  MOODS,
  POPULAR_GENRES,
  PRODUCTION,
  removeGenre,
  setShare,
  VOCALS,
  type GenreWeight,
} from "../../lib/musicStyles";
import type { MusicStyle } from "../../lib/types";
import { emptyStyle, hasStyle, useStore } from "../../store";

/** Genre blend + descriptor tags. The backend turns this into the caption the
 *  model reads; the footer previews that caption live. */
export function StylePanel() {
  const music = useStore((s) => s.create.params.audio?.music);
  const patchMusic = useStore((s) => s.patchMusic);
  if (!music) return null;
  // Sessions saved before styles existed have no `style` yet.
  const style = { ...emptyStyle(), ...music.style };
  const patchStyle = (p: Partial<MusicStyle>) => patchMusic({ style: { ...style, ...p } });

  return (
    <div className="mb-2 rounded-[12px] border border-line bg-surface-2/50 p-3">
      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <GenreBlend genres={style.genres} onChange={(genres) => patchStyle({ genres })} />
        <div className="space-y-2">
          <TagRow
            label={music.instrumental ? "Lead instruments" : "Instruments"}
            values={style.instruments}
            suggestions={INSTRUMENTS}
            onChange={(instruments) => patchStyle({ instruments })}
            placeholder="e.g. Rhodes, cello, 808s"
          />
          <TagRow label="Mood" values={style.moods} suggestions={MOODS} onChange={(moods) => patchStyle({ moods })} placeholder="e.g. nostalgic" />
          <TagRow label="Production" values={style.production} suggestions={PRODUCTION} onChange={(production) => patchStyle({ production })} placeholder="e.g. 80s, lo-fi" />
          {!music.instrumental && <TagRow label="Vocal style" values={style.vocals} suggestions={VOCALS} onChange={(vocals) => patchStyle({ vocals })} placeholder="e.g. breathy female vocals" />}
        </div>
      </div>
      <CaptionPreview />
    </div>
  );
}

export function GenreBlend({ genres, onChange }: { genres: GenreWeight[]; onChange: (g: GenreWeight[]) => void }) {
  const labels = useMemo(() => emphasisLabels(genres), [genres]);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-3">Genre blend</span>
        <GenrePicker
          selected={genres.map((g) => g.name)}
          full={genres.length >= MAX_GENRES}
          onToggle={(name) => {
            const i = genres.findIndex((g) => g.name.toLowerCase() === name.toLowerCase());
            onChange(i >= 0 ? removeGenre(genres, i) : addGenre(genres, name));
          }}
        />
      </div>
      {genres.length === 0 ? (
        <div>
          <div className="mb-2 text-[11.5px] text-fg-3">Pick one genre, or up to {MAX_GENRES} to blend. Drag the sliders to set how much of each.</div>
          <div className="flex flex-wrap gap-1.5">
            {POPULAR_GENRES.map((g) => (
              <button key={g} onClick={() => onChange(addGenre(genres, g))} className="h-6 rounded-[7px] border border-dashed border-line-strong px-2 text-[11.5px] text-fg-2 hover:border-mode hover:text-mode">
                + {cap(g)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="mb-2.5 flex h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
            {genres.map((g, i) => (
              <div key={g.name} className="h-full transition-[width] duration-200 first:rounded-l-full last:rounded-r-full" style={{ width: `${g.weight}%`, background: BLEND_COLORS[i % BLEND_COLORS.length], marginRight: i < genres.length - 1 ? 2 : 0 }} />
            ))}
          </div>
          <div className="space-y-1">
            {genres.map((g, i) => (
              <div key={g.name} className="grid grid-cols-[8px_minmax(0,7.5rem)_minmax(0,1fr)_2.6rem_4.2rem_18px] items-center gap-2" style={{ ["--mode" as string]: BLEND_COLORS[i % BLEND_COLORS.length] }}>
                <span className="size-2 rounded-full bg-mode" />
                <span className="truncate text-[12.5px] font-medium text-fg" title={g.name}>
                  {cap(g.name)}
                </span>
                {genres.length > 1 ? (
                  <Slider value={g.weight} min={0} max={100} onChange={(v) => onChange(setShare(genres, i, v))} aria-label={`${g.name} share`} />
                ) : (
                  <span className="text-[11px] text-fg-3">Add another genre to blend</span>
                )}
                <span className="text-right font-mono text-[11.5px] tabular text-fg-2">{g.weight}%</span>
                <span className="text-[10.5px] text-fg-3">{labels[i]}</span>
                <button aria-label={`Remove ${g.name}`} onClick={() => onChange(removeGenre(genres, i))} className="flex size-[18px] items-center justify-center rounded-[5px] text-fg-3 hover:bg-surface-3 hover:text-fg">
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Same reading the backend uses: genres within 7 points of the leader (and
 *  ≥ 20%) form an even fusion; the rest are strong / influence / touch. */
function emphasisLabels(genres: GenreWeight[]): string[] {
  if (genres.length < 2) return genres.map(() => "");
  const sorted = [...genres].sort((a, b) => b.weight - a.weight);
  const top = sorted[0].weight;
  let lead = 0;
  while (lead < sorted.length && top - sorted[lead].weight <= 7 && sorted[lead].weight >= 20) lead++;
  lead = Math.max(1, lead);
  const leaders = new Set(sorted.slice(0, lead).map((g) => g.name));
  return genres.map((g) => {
    if (leaders.has(g.name)) return lead > 1 ? "Even" : g.weight >= 60 ? "Primary" : "Lead";
    return g.weight >= 35 ? "Strong" : g.weight >= 15 ? "Influence" : "Touch";
  });
}

const POPULAR = "Popular";
const FAMILY_TABS = [{ family: POPULAR, genres: POPULAR_GENRES }, ...GENRE_FAMILIES];
/** Shorthand people type that plain matching wouldn't find. */
const ALIASES: Record<string, string[]> = { dnb: ["drum and bass", "liquid drum and bass"], rnb: ["R&B", "contemporary R&B", "alternative R&B"], dubstep: ["dubstep", "riddim", "brostep"] };

/** "Lo-Fi  Hip-Hop" ≈ "lofi hiphop", "R&B" ≈ "r and b", "norteño" ≈ "norteno". */
function norm(s: string) {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");
}

function searchGenres(q: string): string[] {
  const n = norm(q);
  if (!n) return [];
  const starts = ALL_GENRES.filter((g) => norm(g).startsWith(n));
  const contains = ALL_GENRES.filter((g) => !norm(g).startsWith(n) && norm(g).includes(n));
  const aliased = ALIASES[n] ?? [];
  return [...new Set([...aliased, ...starts, ...contains])].slice(0, 80);
}

export function GenrePicker({ selected, full, onToggle, label = "Add genre" }: { selected: string[]; full: boolean; onToggle: (g: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [family, setFamily] = useState(POPULAR);
  const input = useRef<HTMLInputElement>(null);
  const taken = new Set(selected.map((s) => s.toLowerCase()));
  const matches = useMemo(() => searchGenres(q), [q]);
  const exact = matches.some((g) => norm(g) === norm(q));
  const shown = q.trim() ? matches : FAMILY_TABS.find((f) => f.family === family)?.genres ?? [];
  const toggle = (g: string) => {
    const adding = !taken.has(g.toLowerCase());
    onToggle(g);
    setQ("");
    // A full blend can't take more; otherwise stay open to pick several.
    if (adding && selected.length + 1 >= MAX_GENRES) setOpen(false);
    requestAnimationFrame(() => input.current?.focus());
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="top"
      align="right"
      className="w-[min(700px,92vw)] p-0"
      trigger={
        <button
          disabled={full}
          title={full ? `Up to ${MAX_GENRES} genres` : undefined}
          onClick={() => {
            setOpen(!open);
            requestAnimationFrame(() => input.current?.focus());
          }}
          className="flex h-6 items-center gap-1 rounded-[7px] bg-surface-3 px-2 text-[11.5px] font-medium text-fg-2 hover:bg-mode-soft hover:text-mode disabled:opacity-40"
        >
          <Plus className="size-3" /> {label}
        </button>
      }
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Search className="size-3.5 text-fg-3" />
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && q.trim()) toggle(matches[0] && !taken.has(matches[0].toLowerCase()) ? matches[0] : q.trim());
          }}
          placeholder={`Search ${ALL_GENRES.length} genres, or type your own`}
          className="h-7 flex-1 bg-transparent text-[12.5px] text-fg placeholder:text-fg-3 focus:outline-none"
        />
        <span className="shrink-0 text-[11px] text-fg-3 tabular">
          {selected.length}/{MAX_GENRES} in blend
        </span>
      </div>
      <div className="grid h-[380px] max-h-[60vh] grid-cols-[176px_minmax(0,1fr)]">
        <nav className="overflow-y-auto border-r border-line p-1.5" aria-label="Genre families">
          {FAMILY_TABS.map((f) => {
            const active = !q.trim() && f.family === family;
            const picked = f.genres.filter((g) => taken.has(g.toLowerCase())).length;
            return (
              <button
                key={f.family}
                onClick={() => {
                  setFamily(f.family);
                  setQ("");
                }}
                className={cx(
                  "flex w-full items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px]",
                  active ? "bg-mode-soft font-medium text-mode" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
                )}
              >
                <span className="truncate">{f.family}</span>
                <span className={cx("shrink-0 text-[10.5px] tabular", picked ? "font-semibold text-mode" : "text-fg-3")}>{picked ? `${picked} ✓` : f.genres.length}</span>
              </button>
            );
          })}
        </nav>
        <div className="overflow-y-auto p-3">
          <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-3">
            {q.trim() ? (matches.length ? `${matches.length === 80 ? "80+" : matches.length} matches` : "No matches") : family}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {shown.map((g) => (
              <GenreChip key={g} name={g} taken={taken.has(g.toLowerCase())} disabled={full && !taken.has(g.toLowerCase())} onPick={toggle} />
            ))}
            {q.trim() && !exact && (
              <button
                disabled={full}
                onClick={() => toggle(q.trim())}
                className="h-6 rounded-[7px] border border-dashed border-mode px-2 text-[11.5px] text-mode disabled:opacity-40"
              >
                Add “{q.trim()}”
              </button>
            )}
          </div>
        </div>
      </div>
    </Popover>
  );
}

function GenreChip({ name, taken, disabled, onPick }: { name: string; taken: boolean; disabled?: boolean; onPick: (g: string) => void }) {
  return (
    <button
      disabled={disabled}
      onClick={() => onPick(name)}
      title={taken ? "In your blend · click to remove" : undefined}
      className={cx(
        "flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11.5px] disabled:opacity-40",
        taken ? "bg-mode-soft text-mode" : "bg-surface-2 text-fg-2 hover:bg-surface-3 hover:text-fg",
      )}
    >
      {taken && <Check className="size-3" />}
      {cap(name)}
    </button>
  );
}

export function TagRow({ label, values, suggestions, onChange, placeholder }: { label: string; values: string[]; suggestions: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const taken = new Set(values.map((v) => v.toLowerCase()));
  const needle = q.trim().toLowerCase();
  const list = suggestions.filter((s) => !taken.has(s.toLowerCase()) && (!needle || s.toLowerCase().includes(needle)));
  const full = values.length >= MAX_TAGS;
  const add = (v: string) => {
    const t = v.trim();
    if (!t || taken.has(t.toLowerCase()) || full) return;
    onChange([...values, t]);
    setQ("");
  };

  return (
    <div className="flex items-start gap-2">
      <span className="w-[6.5rem] shrink-0 pt-1 text-[11.5px] text-fg-3">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {values.map((v) => (
          <span key={v} className="flex h-6 items-center gap-1 rounded-[7px] bg-surface-3 pl-2 pr-1 text-[11.5px] text-fg">
            {cap(v)}
            <button aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="flex size-4 items-center justify-center rounded-[4px] text-fg-3 hover:text-fg">
              <X className="size-3" />
            </button>
          </span>
        ))}
        <Popover
          open={open}
          onOpenChange={setOpen}
          side="top"
          align="right"
          className="w-[340px] p-0"
          trigger={
            <button
              aria-label={`Add ${label.toLowerCase()}`}
              disabled={full}
              onClick={() => {
                setOpen(!open);
                requestAnimationFrame(() => input.current?.focus());
              }}
              className={cx(
                "flex h-6 items-center gap-1 rounded-[7px] text-[11.5px] text-fg-3 hover:bg-mode-soft hover:text-mode disabled:opacity-40",
                values.length ? "w-6 justify-center" : "border border-dashed border-line-strong px-2",
              )}
            >
              <Plus className="size-3" />
              {!values.length && "Add"}
            </button>
          }
        >
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <Search className="size-3.5 text-fg-3" />
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add(list[0] && needle && list[0].toLowerCase().startsWith(needle) ? list[0] : q);
              }}
              placeholder={placeholder}
              className="h-7 flex-1 bg-transparent text-[12.5px] text-fg placeholder:text-fg-3 focus:outline-none"
            />
          </div>
          <div className="flex max-h-[240px] flex-wrap gap-1 overflow-y-auto p-2.5">
            {list.map((s) => (
              <button key={s} onClick={() => add(s)} className="h-6 rounded-[7px] bg-surface-2 px-2 text-[11.5px] text-fg-2 hover:bg-surface-3 hover:text-fg">
                {cap(s)}
              </button>
            ))}
            {needle && !suggestions.some((s) => s.toLowerCase() === needle) && (
              <button onClick={() => add(q)} className="h-6 rounded-[7px] border border-dashed border-mode px-2 text-[11.5px] text-mode">
                Add “{q.trim()}”
              </button>
            )}
            {full && <div className="text-[11px] text-fg-3">Up to {MAX_TAGS}.</div>}
          </div>
        </Popover>
      </div>
    </div>
  );
}

function CaptionPreview() {
  const caption = useStore((s) => s.create.estimate?.request.music?.caption);
  const error = useStore((s) => s.create.estimateError);
  const empty = useStore((s) => !s.create.prompt.trim() && !hasStyle(s.create.params.audio?.music?.style));
  const [expanded, setExpanded] = useState(false);
  const text = error ?? caption;
  if (!text || empty) return null;
  return (
    <button onClick={() => setExpanded(!expanded)} className="mt-3 flex w-full items-start gap-2 border-t border-line pt-2.5 text-left" title="What the model reads, composed from the style and your description">
      <Eye className="mt-0.5 size-3.5 shrink-0 text-fg-3" />
      <span className="shrink-0 pt-px text-[11px] text-fg-3">Model reads</span>
      <span className={cx("min-w-0 flex-1 text-[11.5px] leading-relaxed", error ? "text-warn" : "text-fg-2", !expanded && "line-clamp-2")}>{text}</span>
    </button>
  );
}
