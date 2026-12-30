import { AlertTriangle, ArrowUp, ChevronDown, Dices, Download, Eye, Info, KeyRound, LayoutTemplate, ListMusic, RotateCcw, Shuffle, SlidersHorizontal, Undo2, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, cx, Kbd, Popover, Segmented, Slider } from "../../components/ui";
import { api, toAppError } from "../../lib/api";
import { formatClock, formatDuration } from "../../lib/format";
import { INSTRUMENTS } from "../../lib/musicStyles";
import { ARCHETYPES, rollSong, rollVariant, type Complexity } from "../../lib/songgen";
import {
  MODES,
  PROGRESSIONS,
  randomizeStudio,
  randomKey,
  RECIPES,
  SECTION_COLORS,
  STUDIO_AREAS,
  STUDIO_OPTIONS,
  TEMPLATES,
  TONICS,
} from "../../lib/songs";
import type { PlanSection, SongPlan, SongRequest, SongStudio } from "../../lib/types";
import { useModel, useStore } from "../../store";
import { BlendChips } from "../../components/BlendChips";
import { addGenre, MAX_GENRES, removeGenre, setShare, type GenreWeight } from "../../lib/musicStyles";
import { GenreBlend, GenrePicker, TagRow } from "./StylePanel";

const EXCLUDE_SUGGESTIONS = ["vocals", "guitar", "drums", "synths", "orchestral instruments", "piano", "brass", "autotune", "distortion", "reverb wash", "spoken word", "rap"];

const fmtTime = (s: number) => formatClock(Math.round(s * 10) / 10);
const meterLabel = (s: PlanSection) =>
  s.meters.length > 1 ? s.meters.map((m) => `${m.num}/${m.den}`).join(" ↔ ") : `${s.meters[0].num}/${s.meters[0].den}${s.meters[0].groups.length > 1 ? ` (${s.meters[0].groups.join("+")})` : ""}`;

/** Live plan for the current scaffolding (debounced; never throws). */
function useSongPlan(song: SongRequest | undefined, modelId: string | undefined) {
  const [plan, setPlan] = useState<SongPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!song || !modelId || !song.structure.trim()) {
      setPlan(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .planSong(modelId, song)
        .then((p) => live && (setPlan(p), setError(null)))
        .catch((e) => live && setError(toAppError(e).message));
    }, 220);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [song, modelId]);
  return { plan, error };
}

export function SongBuilder() {
  const song = useStore((s) => s.create.params.audio?.music.song);
  const patchSong = useStore((s) => s.patchSong);
  const m = useModel();
  const { plan, error } = useSongPlan(song, m?.id);
  if (!song) return null;

  return (
    <div data-mode="audio" className="flex min-h-0 flex-1 flex-col px-4 pb-4">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] border border-line-strong bg-surface">
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <StructureColumn song={song} plan={plan} onChange={patchSong} maxSeconds={m?.audio?.maxSeconds ?? 600} />
            <SectionsColumn song={song} plan={plan} onChange={patchSong} lyricsAllowed={!!m?.features.lyrics} />
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <StyleFields song={song} onChange={patchSong} />
            <StudioPanel studio={song.studio} onChange={(studio) => patchSong({ studio })} />
          </div>
          <ModelReads plan={plan} error={error} />
        </div>
        <Footer plan={plan} song={song} />
      </div>
    </div>
  );
}

// ── Structure ───────────────────────────────────────────────────────────

const PREFS_KEY = "asset-engine.songbuilder.roll";

function loadRollPrefs(): { complexity: Complexity; family: string } {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return { complexity: ["straight", "rich", "wild"].includes(v.complexity) ? v.complexity : "rich", family: typeof v.family === "string" ? v.family : "" };
  } catch {
    return { complexity: "rich", family: "" };
  }
}

function StructureColumn({ song, plan, onChange, maxSeconds }: { song: SongRequest; plan: SongPlan | null; onChange: (p: Partial<SongRequest>) => void; maxSeconds: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const [prefs, setPrefs] = useState(loadRollPrefs);
  const [undo, setUndo] = useState<SongRequest | null>(null);
  const [rolled, setRolled] = useState<string | null>(null);
  const savePrefs = (p: typeof prefs) => {
    setPrefs(p);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* preference only */
    }
  };
  const label = (id: string | null) => ARCHETYPES.find((a) => a.id === id)?.label ?? null;
  const roll = (variant: boolean) => {
    setUndo(song);
    const opts = { complexity: prefs.complexity, family: prefs.family || null, maxSeconds };
    const r = variant ? rollVariant(song, opts) : rollSong(opts);
    onChange(r.song);
    setRolled(`${variant ? "Variant" : "New song"} · ${label(r.archetype)}${r.fusion ? ` × ${label(r.fusion)}` : ""} · ${prefs.complexity}`);
  };
  const lines = song.structure.split("\n").length;
  const issues = plan?.diagnostics.filter((d) => d.level !== "info") ?? [];
  const infos = plan?.diagnostics.filter((d) => d.level === "info") ?? [];

  const jumpTo = (line?: number | null) => {
    const el = ref.current;
    if (!el || !line) return;
    const all = song.structure.split("\n");
    const start = all.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + (all[line - 1]?.length ?? 0));
  };

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Heading icon={<ListMusic className="size-3.5" />}>Structure</Heading>
        <div className="flex-1" />
        <Templates onPick={(t) => onChange(t)} />
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-[12px] border border-line bg-surface-2/40 p-1.5">
        <Button size="sm" variant="primary" icon={<Dices className="size-3.5" />} title="A complete new song: genre blend, instruments, key, Studio and a full structure with meters, tempo changes and arrangement directions" onClick={() => roll(false)}>
          Randomize song
        </Button>
        <Button size="sm" icon={<Shuffle className="size-3.5" />} title="Keep the style, instruments, key and title; re-roll the form, meters, tempo changes and arrangement" onClick={() => roll(true)}>
          Variant
        </Button>
        <Segmented
          size="sm"
          value={prefs.complexity}
          onChange={(complexity) => savePrefs({ ...prefs, complexity })}
          options={[
            { value: "straight", label: "Straight", title: "One meter, steady tempo, light arrangement notes" },
            { value: "rich", label: "Rich", title: "Alternating and contrasting meters, a tempo shift, fusions, two directions per section" },
            { value: "wild", label: "Wild", title: "Odd global meters, meter sequences, several tempo changes, fusions, dense directions" },
          ]}
        />
        <select
          value={prefs.family}
          onChange={(e) => savePrefs({ ...prefs, family: e.target.value })}
          title="Style family for new songs"
          className="h-7 rounded-[8px] border border-line bg-surface-2 px-1.5 text-[11.5px] text-fg-2 focus:outline-none"
        >
          <option value="">Any style</option>
          {ARCHETYPES.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        {undo && (
          <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={() => (onChange(undo), setUndo(null), setRolled(null))}>
            Undo
          </Button>
        )}
        {rolled && <span className="ml-auto truncate pr-1 text-[11px] text-fg-3">{rolled}</span>}
      </div>
      <div className="flex overflow-hidden rounded-[12px] border border-line bg-bg focus-within:border-[color-mix(in_oklab,var(--mode)_45%,transparent)]">
        <div ref={gutter} aria-hidden className="select-none overflow-hidden border-r border-line bg-surface-2/40 py-2.5 pl-2 pr-1.5 text-right font-mono text-[11px] leading-[20px] text-fg-3/70">
          {Array.from({ length: Math.max(lines, 14) }, (_, i) => {
            const bad = issues.find((d) => d.line === i + 1);
            return (
              <div key={i} className={cx(bad?.level === "error" && "text-bad", bad?.level === "warning" && "text-warn")}>
                {i + 1}
              </div>
            );
          })}
        </div>
        <textarea
          ref={ref}
          value={song.structure}
          onChange={(e) => onChange({ structure: e.target.value })}
          onScroll={(e) => gutter.current && (gutter.current.scrollTop = e.currentTarget.scrollTop)}
          spellCheck={false}
          wrap="off"
          rows={14}
          placeholder={"[Global]\n[Tempo: 112 BPM; beat=quarter]\n[Meter: 4/4]\n[Tonal center: D Dorian]\n\n[Intro — 4 bars]\n[Pad and bass only]\n[Verse 1 — 8 bars — 7/8 grouped 2+2+3]\n[Chorus — 8 bars — 4/4]\n[Bridge — 4 bars — 5/4 grouped 3+2]\n[Tempo: 96 BPM; beat=quarter]\n[Outro — 4 bars]"}
          className="h-[300px] min-w-0 flex-1 resize-y overflow-x-auto whitespace-pre bg-transparent px-3 py-2.5 font-mono text-[12.5px] leading-[20px] text-fg placeholder:text-fg-3/60 focus:outline-none"
        />
      </div>
      {(issues.length > 0 || infos.length > 0) && (
        <div className="mt-2 space-y-1">
          {issues.map((d, i) => (
            <button
              key={i}
              onClick={() => jumpTo(d.line)}
              className={cx("flex w-full items-start gap-2 rounded-[8px] px-2 py-1 text-left text-[11.5px]", d.level === "error" ? "bg-bad-soft text-bad" : "bg-warn-soft text-warn")}
            >
              {d.level === "error" ? <XCircle className="mt-px size-3.5 shrink-0" /> : <AlertTriangle className="mt-px size-3.5 shrink-0" />}
              <span>
                {d.line ? <span className="font-mono">L{d.line} · </span> : null}
                {d.message}
              </span>
            </button>
          ))}
          {infos.map((d, i) => (
            <div key={`i${i}`} className="flex items-start gap-2 px-2 text-[11px] text-fg-3">
              <Info className="mt-px size-3 shrink-0" />
              {d.message}
            </div>
          ))}
        </div>
      )}
      {plan && plan.sections.length > 0 && <Timeline plan={plan} />}
      <p className="mt-2 text-[11px] leading-relaxed text-fg-3">
        SIGNATURE scaffolding: <code className="font-mono">[Section — bars — meter]</code>, <code className="font-mono">[Tempo: 96 BPM; beat=quarter]</code>,{" "}
        <code className="font-mono">[Meter sequence: 7/8, 11/16; repeat=4]</code>, <code className="font-mono">[Tonal center: D Dorian]</code>. Other bracketed or plain lines under a section are its directions.
      </p>
    </section>
  );
}

function Templates({ onPick }: { onPick: (t: Partial<SongRequest>) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="right"
      className="w-[360px]"
      trigger={
        <Button size="sm" variant="ghost" icon={<LayoutTemplate className="size-3.5" />} trailing={<ChevronDown className="size-3" />} onClick={() => setOpen(!open)}>
          Templates
        </Button>
      }
    >
      {TEMPLATES.map((t) => (
        <button
          key={t.name}
          onClick={() => {
            onPick({ title: "", lyrics: {}, key: null, include: [], exclude: [], studio: {}, genres: [], ...t.song });
            setOpen(false);
          }}
          className="block w-full rounded-[9px] px-2.5 py-2 text-left hover:bg-surface-2"
        >
          <div className="text-[12.5px] font-medium text-fg">{t.name}</div>
          <div className="text-[11px] text-fg-3">{t.blurb}</div>
        </button>
      ))}
    </Popover>
  );
}

function Timeline({ plan }: { plan: SongPlan }) {
  const total = plan.totalSeconds || 1;
  const passes = new Set(plan.passes.map((p) => p.section));
  return (
    <div className="mt-3">
      <div className="flex h-11 overflow-hidden rounded-[10px] border border-line">
        {plan.sections.map((s, i) => (
          <div
            key={i}
            title={`${s.name} · ${s.bars} bars · ${meterLabel(s)} · ${Math.round(s.bpm)} BPM · ${fmtTime(s.start)}–${fmtTime(s.end)}${passes.has(i) ? " · own pass" : ""}`}
            className="relative min-w-0 border-r border-bg/60 px-1.5 py-1 last:border-r-0"
            style={{ width: `${((s.end - s.start) / total) * 100}%`, background: `color-mix(in oklab, ${SECTION_COLORS[s.kind] ?? "var(--fg-3)"} 22%, var(--surface-2))` }}
          >
            <div className="truncate text-[10.5px] font-semibold text-fg">{s.name}</div>
            <div className="truncate font-mono text-[9.5px] text-fg-3">
              {s.bars}b · {meterLabel(s)}
            </div>
            {passes.has(i) && <span className="absolute right-1 top-1 size-1.5 rounded-full" style={{ background: SECTION_COLORS[s.kind] ?? "var(--fg-3)" }} />}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-fg-3 tabular">
        <span>0:00</span>
        <span>
          {plan.totalBars} bars · {plan.totalQuarters} ♩ · {fmtTime(total)}
        </span>
      </div>
    </div>
  );
}

// ── Sections & lyrics ───────────────────────────────────────────────────

function SectionsColumn({ song, plan, onChange, lyricsAllowed }: { song: SongRequest; plan: SongPlan | null; onChange: (p: Partial<SongRequest>) => void; lyricsAllowed: boolean }) {
  const sections = plan?.sections ?? [];
  const setLyrics = (name: string, text: string) => onChange({ lyrics: { ...song.lyrics, [name]: text } });
  const passes = new Set(plan?.passes.map((p) => p.section));
  return (
    <section className="min-w-0">
      <div className="mb-2 flex items-center gap-2">
        <Heading>Song title & lyrics</Heading>
      </div>
      <input
        value={song.title}
        onChange={(e) => onChange({ title: e.target.value })}
        placeholder="Song title"
        className="mb-3 h-9 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-[14px] font-semibold text-fg placeholder:font-normal placeholder:text-fg-3 focus:border-[color-mix(in_oklab,var(--mode)_45%,transparent)] focus:outline-none"
      />
      {sections.length === 0 ? (
        <div className="rounded-[12px] border border-dashed border-line-strong p-6 text-center text-[12px] text-fg-3">Sections from the structure appear here, each with its own lyrics.</div>
      ) : (
        <div className="space-y-2">
          {sections.map((s, i) => {
            const text = Object.entries(song.lyrics).find(([k]) => k.trim().toLowerCase() === s.name.trim().toLowerCase())?.[1] ?? "";
            return (
              <div key={`${s.name}-${i}`} className="rounded-[12px] border border-line bg-surface-2/40 p-2.5">
                <div className="flex items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: SECTION_COLORS[s.kind] ?? "var(--fg-3)" }} />
                  <span className="truncate text-[12.5px] font-semibold text-fg">{s.name}</span>
                  <span className="truncate font-mono text-[10.5px] text-fg-3">
                    {s.bars} bars · {meterLabel(s)} · {Math.round(s.bpm)} BPM · {fmtTime(s.start)}–{fmtTime(s.end)}
                  </span>
                  <div className="flex-1" />
                  {passes.has(i) && (
                    <span title="Rendered again with its own caption over its exact time window" className="shrink-0 rounded-[6px] bg-mode-soft px-1.5 py-0.5 text-[10px] font-medium text-mode">
                      own pass
                    </span>
                  )}
                </div>
                {s.directions.length > 0 && <div className="mt-1 text-[11px] leading-snug text-fg-3">{s.directions.join(" · ")}</div>}
                {plan && <SectionBlend song={song} plan={plan} index={i} onChange={onChange} />}
                {lyricsAllowed && (
                  <textarea
                    value={text}
                    onChange={(e) => setLyrics(s.name, e.target.value)}
                    rows={Math.min(8, Math.max(2, text.split("\n").length))}
                    placeholder="Lyrics for this section (leave empty for instrumental)"
                    className="mt-1.5 block w-full resize-y rounded-[8px] bg-bg/60 px-2 py-1.5 font-mono text-[12px] leading-relaxed text-fg placeholder:text-fg-3/60 focus:outline-none focus:ring-1 focus:ring-[color-mix(in_oklab,var(--mode)_45%,transparent)]"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ── Section blend shifts ────────────────────────────────────────────────

/** Write, replace or remove the [Blend: …] line under section `index`. */
function setSectionBlend(structure: string, plan: SongPlan, index: number, genres: GenreWeight[]): string | null {
  const lines = structure.split("\n");
  const s = plan.sections[index];
  const header = lines[s.line - 1] ?? "";
  if (!header.toLowerCase().includes(s.name.toLowerCase())) return null; // plan is stale
  const end = (plan.sections[index + 1]?.line ?? lines.length + 1) - 1;
  const directive = genres.length ? `[Blend: ${genres.map((g) => `${g.name} ${g.weight}`).join(", ")}]` : null;
  for (let i = s.line; i < end; i++) {
    if (/^\s*\[(blend|genres?)\s*:/i.test(lines[i] ?? "")) {
      if (directive) lines[i] = directive;
      else lines.splice(i, 1);
      return lines.join("\n");
    }
  }
  if (!directive) return structure;
  lines.splice(s.line, 0, directive);
  return lines.join("\n");
}

function SectionBlend({ song, plan, index, onChange }: { song: SongRequest; plan: SongPlan; index: number; onChange: (p: Partial<SongRequest>) => void }) {
  const own = plan.sections[index].blend ?? [];
  const write = (genres: GenreWeight[]) => {
    const next = setSectionBlend(song.structure, plan, index, genres);
    if (next !== null) onChange({ structure: next });
  };
  const toggle = (name: string) => {
    if (own.length) {
      const i = own.findIndex((g) => g.name.toLowerCase() === name.toLowerCase());
      return write(i >= 0 ? removeGenre(own, i) : addGenre(own, name));
    }
    // Start a shift from the song's blend, leaning into the picked genre.
    const base = (plan.genres ?? song.genres).map((g) => ({ ...g }));
    const i = base.findIndex((g) => g.name.toLowerCase() === name.toLowerCase());
    if (i >= 0) return write(setShare(base, i, 65));
    const next = addGenre(base, name);
    write(setShare(next, next.length - 1, 50));
  };
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="mr-0.5 text-[10.5px] font-medium text-fg-3">Blend</span>
      {own.length ? <BlendChips genres={own} /> : <span className="text-[10.5px] text-fg-3/80">{(plan.genres ?? []).length ? "song blend" : "none set"}</span>}
      <GenrePicker label={own.length ? "Edit shift" : "Shift genre"} selected={own.map((g) => g.name)} full={own.length >= MAX_GENRES} onToggle={toggle} />
      {own.length > 0 && (
        <button title="Back to the song's blend" onClick={() => write([])} className="flex size-5 items-center justify-center rounded-[5px] text-fg-3 hover:bg-surface-3 hover:text-fg">
          <XCircle className="size-3" />
        </button>
      )}
    </div>
  );
}

// ── Style, Include, Exclude, Key ────────────────────────────────────────

function StyleFields({ song, onChange }: { song: SongRequest; onChange: (p: Partial<SongRequest>) => void }) {
  return (
    <section className="space-y-3">
      <div className="rounded-[12px] border border-line bg-surface-2/30 p-3">
        <GenreBlend genres={song.genres} onChange={(genres) => onChange({ genres })} />
      </div>
      <div>
        <Heading>Style</Heading>
        <textarea
          value={song.style}
          onChange={(e) => onChange({ style: e.target.value })}
          rows={3}
          placeholder="Genre, mood, energy, groove and production direction, e.g. atmospheric progressive electronica, warm textures, a hypnotic groove, an expansive chorus"
          className="mt-1.5 block w-full resize-y rounded-[10px] border border-line bg-surface-2/50 px-3 py-2 text-[13px] leading-relaxed text-fg placeholder:text-fg-3/70 focus:border-[color-mix(in_oklab,var(--mode)_45%,transparent)] focus:outline-none"
        />
      </div>
      <div className="space-y-2 rounded-[12px] border border-line bg-surface-2/30 p-2.5">
        <TagRow label="Include" values={song.include} suggestions={INSTRUMENTS} onChange={(include) => onChange({ include })} placeholder="e.g. kick, sub-bass, Rhodes" />
        <TagRow label="Exclude" values={song.exclude} suggestions={EXCLUDE_SUGGESTIONS} onChange={(exclude) => onChange({ exclude })} placeholder="e.g. guitar, vocals" />
        <div className="flex items-center gap-2">
          <span className="w-[6.5rem] shrink-0 text-[11.5px] text-fg-3">Key</span>
          <select
            value={song.key?.tonic ?? ""}
            onChange={(e) => onChange({ key: e.target.value ? { tonic: e.target.value, mode: song.key?.mode ?? "major" } : null })}
            className="h-7 rounded-[8px] border border-line bg-surface-2 px-2 text-[12px] text-fg focus:outline-none"
            aria-label="Tonic"
          >
            <option value="">Auto</option>
            {TONICS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            value={song.key?.mode ?? "major"}
            disabled={!song.key}
            onChange={(e) => song.key && onChange({ key: { ...song.key, mode: e.target.value } })}
            className="h-7 rounded-[8px] border border-line bg-surface-2 px-2 text-[12px] text-fg focus:outline-none disabled:opacity-40"
            aria-label="Mode"
          >
            {MODES.map((mo) => (
              <option key={mo} value={mo}>
                {mo}
              </option>
            ))}
          </select>
          <button title="Randomize key" onClick={() => onChange({ key: randomKey(song.key) })} className="flex size-7 items-center justify-center rounded-[8px] text-fg-3 hover:bg-surface-3 hover:text-fg">
            <KeyRound className="size-3.5" />
          </button>
          <span className="text-[10.5px] text-fg-3">Overrides a [Tonal center] in Structure</span>
        </div>
      </div>
    </section>
  );
}

// ── Creative Studio ─────────────────────────────────────────────────────

function StudioPanel({ studio, onChange }: { studio: SongStudio; onChange: (s: SongStudio) => void }) {
  const set = (patch: Partial<SongStudio>) => onChange({ ...studio, ...patch });
  const areas: { id: keyof typeof STUDIO_AREAS; title: string; body: ReactNode }[] = [
    {
      id: "harmony",
      title: "Harmony",
      body: (
        <>
          <input
            list="progressions"
            value={studio.progression ?? ""}
            onChange={(e) => set({ progression: e.target.value || null })}
            placeholder="Roman degrees, e.g. i VI III VII"
            className="h-7 w-full rounded-[8px] border border-line bg-surface-2 px-2 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-fg-3 focus:outline-none"
          />
          <datalist id="progressions">
            {PROGRESSIONS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <Choice value={studio.chords} options={STUDIO_OPTIONS.chords} onChange={(chords) => set({ chords })} />
        </>
      ),
    },
    {
      id: "melody",
      title: "Melody & arps",
      body: (
        <>
          <Choice value={studio.melodyDensity} options={STUDIO_OPTIONS.melodyDensity} onChange={(melodyDensity) => set({ melodyDensity })} />
          <Choice value={studio.melodyContour} options={STUDIO_OPTIONS.melodyContour} onChange={(melodyContour) => set({ melodyContour })} />
        </>
      ),
    },
    {
      id: "bass",
      title: "Bass & 808",
      body: (
        <>
          <Choice value={studio.bass} options={STUDIO_OPTIONS.bass} onChange={(bass) => set({ bass })} />
          <Choice value={studio.bassRegister} options={STUDIO_OPTIONS.bassRegister} onChange={(bassRegister) => set({ bassRegister })} />
        </>
      ),
    },
    {
      id: "drums",
      title: "Drums",
      body: (
        <>
          <Choice value={studio.drums} options={STUDIO_OPTIONS.drums} onChange={(drums) => set({ drums })} />
          <Choice value={studio.fills} options={STUDIO_OPTIONS.fills} onChange={(fills) => set({ fills })} />
        </>
      ),
    },
    { id: "synth", title: "Synth sounds", body: <Choice value={studio.synth} options={STUDIO_OPTIONS.synth} onChange={(synth) => set({ synth })} /> },
    {
      id: "effects",
      title: "Effects",
      body: (
        <>
          <Choice value={studio.effects} options={STUDIO_OPTIONS.effects} onChange={(effects) => set({ effects })} />
          <div className="flex items-center gap-2 text-[10.5px] text-fg-3">
            Amount
            <Slider value={studio.effectAmount ?? 0.5} min={0} max={1} step={0.05} onChange={(effectAmount) => set({ effectAmount })} aria-label="Effect amount" />
          </div>
        </>
      ),
    },
  ];
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <Heading icon={<SlidersHorizontal className="size-3.5" />}>Creative Studio</Heading>
        <div className="flex-1" />
        {Object.keys(RECIPES).map((r) => (
          <button key={r} onClick={() => onChange({ ...RECIPES[r] })} className="h-6 rounded-[7px] bg-surface-2 px-2 text-[11px] text-fg-2 hover:bg-mode-soft hover:text-mode">
            {r}
          </button>
        ))}
        <button title="Randomize all" onClick={() => onChange(randomizeStudio(studio))} className="flex h-6 items-center gap-1 rounded-[7px] bg-surface-2 px-2 text-[11px] text-fg-2 hover:bg-mode-soft hover:text-mode">
          <Dices className="size-3" /> All
        </button>
        <button title="Clear the Studio" onClick={() => onChange({})} className="flex size-6 items-center justify-center rounded-[7px] text-fg-3 hover:bg-surface-2 hover:text-fg">
          <RotateCcw className="size-3" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 2xl:grid-cols-3">
        {areas.map((a) => (
          <div key={a.id} className="space-y-1.5 rounded-[12px] border border-line bg-surface-2/30 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-medium text-fg-2">{a.title}</span>
              <button title={`Randomize ${a.title.toLowerCase()}`} onClick={() => onChange(STUDIO_AREAS[a.id](studio))} className="text-fg-3 hover:text-mode">
                <Dices className="size-3.5" />
              </button>
            </div>
            {a.body}
          </div>
        ))}
      </div>
    </section>
  );
}

function Choice({ value, options, onChange }: { value?: string | null; options: readonly { value: string; label: string }[]; onChange: (v: string | null) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(value === o.value ? null : o.value)}
          className={cx("h-6 rounded-[7px] px-1.5 text-[11px]", value === o.value ? "bg-mode-soft font-medium text-mode" : "bg-surface-2 text-fg-3 hover:text-fg-2")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── What the model reads, footer ────────────────────────────────────────

function ModelReads({ plan, error }: { plan: SongPlan | null; error: string | null }) {
  const [open, setOpen] = useState(false);
  if (error) return <div className="mt-4 rounded-[10px] bg-bad-soft px-3 py-2 text-[12px] text-bad">{error}</div>;
  if (!plan || !plan.sections.length) return null;
  const pct = Math.min(100, (plan.captionTokens / 230) * 100);
  return (
    <section className="mt-4 rounded-[12px] border border-line bg-surface-2/30 p-3">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left">
        <Eye className="size-3.5 text-fg-3" />
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">Model reads</span>
        <span className="text-[11px] text-fg-3">
          · full song{plan.passes.length ? ` + ${plan.passes.length} section pass${plan.passes.length === 1 ? "" : "es"}` : ""}
        </span>
        <div className="flex-1" />
        <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-fg-3" title="Prompt budget (the model reads ~256 tokens)">
          <span className="h-1 w-16 overflow-hidden rounded-full bg-surface-3">
            <span className={cx("block h-full", pct > 95 ? "bg-warn" : "bg-mode")} style={{ width: `${pct}%` }} />
          </span>
          {plan.captionTokens}/230
        </span>
        <ChevronDown className={cx("size-3.5 text-fg-3 transition-transform", open && "rotate-180")} />
      </button>
      <p className={cx("mt-2 text-[12px] leading-relaxed text-fg-2 select-text", !open && "line-clamp-2")}>{plan.caption}</p>
      {open && (
        <div className="mt-3 space-y-2">
          {plan.passes.map((p, i) => (
            <div key={i} className="rounded-[9px] bg-bg/50 px-2.5 py-2">
              <div className="mb-0.5 font-mono text-[10.5px] text-fg-3">
                Pass {i + 2} · {plan.sections[p.section]?.name} · {fmtTime(p.start)}–{fmtTime(p.end)}
                {p.bpm ? ` · ${p.bpm} BPM` : ""}
              </div>
              <div className="text-[11.5px] leading-relaxed text-fg-2 select-text">{p.caption}</div>
            </div>
          ))}
          <pre className="max-h-48 overflow-auto rounded-[9px] bg-bg/50 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-fg-3 select-text">{plan.lyrics}</pre>
        </div>
      )}
    </section>
  );
}

function Footer({ plan, song }: { plan: SongPlan | null; song: SongRequest }) {
  const generate = useStore((s) => s.generate);
  const est = useStore((s) => s.create.estimate);
  const runtime = useStore((s) => s.runtime);
  const simulation = useStore((s) => s.settings?.simulationMode);
  const setView = useStore((s) => s.setView);
  const m = useModel();
  const [busy, setBusy] = useState(false);
  const errors = plan?.diagnostics.some((d) => d.level === "error");
  const ready = !!song.structure.trim() && !!plan?.sections.length && !errors;
  const runtimeReady = simulation || runtime?.state === "ready";
  const installed = simulation || m?.installed;
  const maxS = m?.audio?.maxSeconds ?? 600;
  const tooLong = !!plan && plan.totalSeconds > maxS;
  const submit = async () => {
    if (busy || !ready || tooLong) return;
    setBusy(true);
    try {
      await generate();
    } finally {
      setBusy(false);
    }
  };
  const summary = useMemo(() => {
    if (!plan || !plan.sections.length) return "Write or pick a structure to plan the song";
    return `${plan.sections.length} sections · ${plan.totalBars} bars · ${fmtTime(plan.totalSeconds)} · ${1 + plan.passes.length} pass${plan.passes.length ? "es" : ""}`;
  }, [plan]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex items-center gap-3 border-t border-line bg-surface px-4 py-2.5">
      <span className={cx("text-[12px] tabular", tooLong ? "text-bad" : "text-fg-2")}>{tooLong ? `${fmtTime(plan!.totalSeconds)} is longer than ${m?.name}'s ${fmtTime(maxS)} limit` : summary}</span>
      <div className="flex-1" />
      <span className="hidden text-[11.5px] text-fg-3 lg:inline">{est?.etaSeconds ? `≈ ${formatDuration(est.etaSeconds)}` : ""}</span>
      <span className="mr-1 hidden items-center gap-1 text-[11px] text-fg-3 md:flex">
        <Kbd>Ctrl</Kbd>
        <Kbd>↵</Kbd>
      </span>
      {!runtimeReady ? (
        <Button variant="primary" onClick={() => setView("settings")}>
          Set up runtime
        </Button>
      ) : !installed ? (
        <Button variant="primary" icon={<Download className="size-4" />} onClick={() => setView("models")}>
          Download model
        </Button>
      ) : (
        <Button variant="primary" loading={busy} disabled={!ready || tooLong} onClick={submit} trailing={<ArrowUp className="size-4" />} className="h-9 px-4">
          Generate song
        </Button>
      )}
    </div>
  );
}

function Heading({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">
      {icon}
      {children}
    </span>
  );
}
