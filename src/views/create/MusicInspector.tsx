import { AudioLines, FileAudio, FolderOpen, Info, Music2, Repeat2, Wand2, X } from "lucide-react";
import { useMemo } from "react";
import { cx, Label, NumberField, Section, Segmented, Slider, Switch } from "../../components/ui";
import { api, pickAudio, toAppError } from "../../lib/api";
import { formatClock } from "../../lib/format";
import type { ModelView } from "../../lib/types";
import { useStore, type ModeParams, type MusicTask } from "../../store";

const NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const KEYS = NOTES.flatMap((n) => [`${n} major`, `${n} minor`]);
export const LANGUAGES: [string, string][] = [
  ["en", "English"],
  ["zh", "Chinese"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["es", "Spanish"],
  ["fr", "French"],
  ["de", "German"],
  ["it", "Italian"],
  ["pt", "Portuguese"],
  ["ru", "Russian"],
  ["ar", "Arabic"],
  ["hi", "Hindi"],
];

function fmtLen(s: number) {
  return s >= 60 ? `${Math.floor(s / 60)}m${s % 60 ? ` ${Math.round(s % 60)}s` : ""}` : `${Math.round(s)}s`;
}

export function MusicInspector({ m, p }: { m: ModelView; p: ModeParams }) {
  const mu = p.music;

  return (
    <div>
      {mu.advanced ? (
        <SongSection m={m} p={p} />
      ) : (
        <>
          <TaskSection m={m} p={p} />
          {mu.task !== "t2m" && <SourceSection p={p} />}
          {mu.task !== "repaint" && <LengthSection m={m} p={p} />}
          <MusicalSection m={m} p={p} />
        </>
      )}
      <SamplingSection m={m} p={p} />
      <OutputSection p={p} />
    </div>
  );
}

function SongSection({ m, p }: { m: ModelView; p: ModeParams }) {
  const patchSong = useStore((s) => s.patchSong);
  const patchMusic = useStore((s) => s.patchMusic);
  const plan = useStore((s) => s.create.estimate?.request.music?.song);
  const canRepaint = m.tasks.includes("repaint");
  const song = p.music.song;
  return (
    <Section
      title="Song"
      right={plan && <span className="font-mono text-[18px] font-semibold tabular text-fg">{formatClock(plan.totalSeconds)}</span>}
    >
      {plan ? (
        <div className="mb-3 grid grid-cols-3 gap-2 text-center">
          {[
            [plan.sections.length, "sections"],
            [plan.totalBars, "bars"],
            [1 + plan.passes.length, plan.passes.length ? "passes" : "pass"],
          ].map(([v, l]) => (
            <div key={String(l)} className="rounded-[9px] bg-surface-2 py-1.5">
              <div className="font-mono text-[15px] font-semibold tabular text-fg">{v}</div>
              <div className="text-[10.5px] text-fg-3">{l}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mb-3 text-[11.5px] text-fg-3">Length, tempo, meter and key come from the Structure.</div>
      )}
      <div className="flex items-center justify-between">
        <span className="text-[12px] text-fg-2">Section passes</span>
        <Switch
          checked={song.sectionPasses && canRepaint}
          disabled={!canRepaint}
          onChange={(sectionPasses) => patchSong({ sectionPasses })}
          label="Section passes"
        />
      </div>
      <div className="mt-1 text-[11px] leading-relaxed text-fg-3">
        {canRepaint
          ? "After the full song, each section with its own directions, tempo or meter is rendered again over its exact time window with its own caption. Each pass costs about as much as the full song."
          : `${m.name} can't repaint, so songs render in a single pass. Use ACE-Step for per-section passes.`}
      </div>
      {m.features.lyrics && (
        <div className="mt-4">
          <Label>Vocal language</Label>
          <select
            value={p.music.vocalLanguage}
            onChange={(e) => patchMusic({ vocalLanguage: e.target.value })}
            className="h-8 w-full rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg focus:outline-none"
          >
            {LANGUAGES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
    </Section>
  );
}

function TaskSection({ m, p }: { m: ModelView; p: ModeParams }) {
  const patchMusic = useStore((s) => s.patchMusic);
  const options: { value: MusicTask; label: string; icon: React.ReactNode; title: string }[] = [
    { value: "t2m", label: "Create", icon: <Music2 className="size-3.5" />, title: "Write a new track from a description and lyrics" },
    { value: "cover", label: "Cover", icon: <Repeat2 className="size-3.5" />, title: "Re-imagine an existing track in a new style" },
    { value: "repaint", label: "Repaint", icon: <Wand2 className="size-3.5" />, title: "Regenerate a section of an existing track" },
  ];
  return (
    <Section title="Mode">
      <Segmented
        className="w-full"
        value={p.music.task}
        onChange={(task) => patchMusic({ task })}
        options={options.map((o) => ({
          ...o,
          disabled: !m.tasks.includes(o.value),
          title: m.tasks.includes(o.value) ? o.title : `${m.name} doesn't support ${o.label.toLowerCase()}`,
        }))}
      />
    </Section>
  );
}

function SourceSection({ p }: { p: ModeParams }) {
  const patchMusic = useStore((s) => s.patchMusic);
  const assets = useStore((s) => s.assets);
  const toast = useStore((s) => s.toast);
  const tracks = useMemo(() => assets.filter((a) => a.kind === "audio").slice(0, 20), [assets]);
  const mu = p.music;
  const src = mu.source;
  const dur = src?.duration ?? null;

  const browse = async () => {
    const path = await pickAudio();
    if (!path) return;
    try {
      const stored = await api.importAudio(path);
      patchMusic({ source: { path: stored, name: path.split(/[\\/]/).pop() ?? "Track", duration: null } });
    } catch (e) {
      toast({ tone: "bad", title: "Couldn't use that file", body: toAppError(e).message });
    }
  };

  return (
    <Section title="Source track">
      {src ? (
        <div className="flex items-center gap-2.5 rounded-[10px] border border-line bg-surface p-2">
          <FileAudio className="size-4 shrink-0 text-mode" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-medium text-fg">{src.name}</div>
            {dur != null && <div className="text-[11px] text-fg-3 tabular">{formatClock(dur)}</div>}
          </div>
          <button aria-label="Clear source" className="text-fg-3 hover:text-fg" onClick={() => patchMusic({ source: null })}>
            <X className="size-3.5" />
          </button>
        </div>
      ) : (
        <div className="text-[11.5px] text-fg-3">Pick one of your tracks or import an audio file.</div>
      )}
      <div className="mt-2 flex gap-2">
        <select
          value=""
          onChange={(e) => {
            const a = tracks.find((t) => t.id === e.target.value);
            if (a)
              patchMusic({
                source: { path: a.path, name: a.prompt?.slice(0, 48) || "Track", duration: a.durationS, assetId: a.id },
                repaintEnd: Math.min(mu.repaintEnd, a.durationS ?? mu.repaintEnd),
              });
          }}
          className="h-8 min-w-0 flex-1 rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg-2 focus:outline-none"
        >
          <option value="">From library…</option>
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {(t.prompt ?? "Track").slice(0, 40)} · {formatClock(t.durationS)}
            </option>
          ))}
        </select>
        <button
          onClick={browse}
          className="flex h-8 items-center gap-1.5 rounded-[9px] border border-line bg-surface-2 px-2.5 text-[12px] text-fg-2 hover:text-fg"
        >
          <FolderOpen className="size-3.5" /> Import
        </button>
      </div>

      {mu.task === "cover" && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[12px] text-fg-2">Cover strength</span>
            <span className="font-mono text-[11.5px] tabular text-fg-2">{mu.coverStrength.toFixed(2)}</span>
          </div>
          <Slider
            value={mu.coverStrength}
            min={0}
            max={1}
            step={0.05}
            onChange={(coverStrength) => patchMusic({ coverStrength })}
            aria-label="Cover strength"
          />
          <div className="mt-1 flex justify-between text-[10.5px] text-fg-3">
            <span>Follow the source</span>
            <span>Reinvent</span>
          </div>
        </div>
      )}
      {mu.task === "repaint" && (
        <div className="mt-4">
          <Label hint="seconds">Repaint range</Label>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <NumberField
              value={mu.repaintStart}
              min={0}
              max={dur ?? 600}
              step={0.5}
              suffix="s"
              onChange={(repaintStart) => patchMusic({ repaintStart: Math.min(repaintStart, mu.repaintEnd - 0.5) })}
            />
            <span className="text-fg-3">→</span>
            <NumberField
              value={mu.repaintEnd}
              min={0.5}
              max={dur ?? 600}
              step={0.5}
              suffix="s"
              onChange={(repaintEnd) => patchMusic({ repaintEnd: Math.max(repaintEnd, mu.repaintStart + 0.5) })}
            />
          </div>
          {dur != null && (
            <div className="relative mt-2.5 h-2 overflow-hidden rounded-full bg-surface-3">
              <div
                className="absolute inset-y-0 rounded-full bg-mode"
                style={{ left: `${(mu.repaintStart / dur) * 100}%`, width: `${((mu.repaintEnd - mu.repaintStart) / dur) * 100}%` }}
              />
            </div>
          )}
          <div className="mt-1.5 text-[11px] text-fg-3">
            Everything outside the range is kept; the prompt and lyrics steer the new section.
          </div>
        </div>
      )}
    </Section>
  );
}

function LengthSection({ m, p }: { m: ModelView; p: ModeParams }) {
  const patch = useStore((s) => s.patchParams);
  const a = m.audio!;
  const chips = [1, 3, 5, 10, 15, 30, 60, 120, 180, 240, 300, 480, 600].filter((c) => c >= a.minSeconds && c <= a.maxSeconds);
  return (
    <Section
      title="Length"
      right={<span className="font-mono text-[18px] font-semibold tabular text-fg">{formatClock(p.seconds)}</span>}
    >
      <Slider
        value={p.seconds}
        min={a.minSeconds}
        max={a.maxSeconds}
        step={1}
        onChange={(seconds) => patch({ seconds })}
        aria-label="Track length"
      />
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button
            key={c}
            onClick={() => patch({ seconds: c })}
            className={cx(
              "h-6 rounded-[7px] px-2 text-[11px] font-medium tabular",
              Math.abs(p.seconds - c) < 1 ? "bg-mode-soft text-mode" : "bg-surface-2 text-fg-3 hover:text-fg-2",
            )}
          >
            {fmtLen(c)}
          </button>
        ))}
      </div>
      <div className="mt-2 text-[11px] text-fg-3">
        {a.sampleRate / 1000} kHz · {a.channels === 2 ? "stereo" : `${a.channels} ch`} · up to {fmtLen(a.maxSeconds)}
      </div>
    </Section>
  );
}

function MusicalSection({ m, p }: { m: ModelView; p: ModeParams }) {
  const patchMusic = useStore((s) => s.patchMusic);
  const mu = p.music;
  const native = !!m.features.nativeMusicControls;
  return (
    <Section title="Musical" right={!native && <span className="text-[10.5px] text-fg-3">sent as caption</span>}>
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[12px] text-fg-2">Tempo</span>
            <div className="flex items-center gap-2">
              {mu.bpm != null && (
                <NumberField
                  className="w-16"
                  value={mu.bpm}
                  min={30}
                  max={300}
                  suffix="bpm"
                  onChange={(bpm) => patchMusic({ bpm: Math.round(bpm) })}
                />
              )}
              <Switch checked={mu.bpm != null} onChange={(on) => patchMusic({ bpm: on ? 110 : null })} label="Set tempo" />
            </div>
          </div>
          {mu.bpm != null ? (
            <Slider value={mu.bpm} min={40} max={220} onChange={(bpm) => patchMusic({ bpm })} aria-label="BPM" />
          ) : (
            <div className="text-[11px] text-fg-3">Automatic, inferred from the style.</div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label>Key</Label>
            <select
              value={mu.keyscale ?? ""}
              onChange={(e) => patchMusic({ keyscale: e.target.value || null })}
              className="h-8 w-full rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg focus:outline-none"
            >
              <option value="">Auto</option>
              {KEYS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>Vocals</Label>
            <select
              value={mu.vocalLanguage}
              disabled={mu.instrumental}
              onChange={(e) => patchMusic({ vocalLanguage: e.target.value })}
              className="h-8 w-full rounded-[9px] border border-line bg-surface-2 px-2 text-[12px] text-fg focus:outline-none disabled:opacity-40"
            >
              {LANGUAGES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <Label>Time signature</Label>
          <Segmented
            size="sm"
            className="w-full"
            value={String(mu.timeSignature ?? "auto")}
            onChange={(v) => patchMusic({ timeSignature: v === "auto" ? null : Number(v) })}
            options={[
              { value: "auto", label: "Auto" },
              { value: "2", label: "2/4" },
              { value: "3", label: "3/4" },
              { value: "4", label: "4/4" },
              { value: "6", label: "6/8" },
            ]}
          />
        </div>
      </div>
    </Section>
  );
}

function SamplingSection({ m, p }: { m: ModelView; p: ModeParams }) {
  const patch = useStore((s) => s.patchParams);
  const patchMusic = useStore((s) => s.patchMusic);
  const c = m.constraints;
  const mu = p.music;
  return (
    <Section title="Sampling">
      <div className="space-y-4">
        {c.minSteps !== c.maxSteps && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] text-fg-2">Steps</span>
              <NumberField className="w-16" value={p.steps} min={c.minSteps} max={c.maxSteps} onChange={(steps) => patch({ steps })} />
            </div>
            <Slider value={p.steps} min={c.minSteps} max={c.maxSteps} onChange={(steps) => patch({ steps })} aria-label="Steps" />
          </div>
        )}
        {c.minGuidance !== c.maxGuidance ? (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] text-fg-2">Guidance</span>
              <NumberField
                className="w-16"
                value={p.guidance}
                min={c.minGuidance}
                max={c.maxGuidance}
                step={0.1}
                onChange={(guidance) => patch({ guidance })}
              />
            </div>
            <Slider
              value={p.guidance}
              min={c.minGuidance}
              max={c.maxGuidance}
              step={0.1}
              onChange={(guidance) => patch({ guidance })}
              aria-label="Guidance"
            />
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-[10px] border border-line bg-surface px-2.5 py-2 text-[11.5px] text-fg-3">
            <Info className="mt-0.5 size-3.5 shrink-0 text-mode" />
            Guidance is distilled into this model;{" "}
            {c.minSteps === c.maxSteps ? "the schedule is fixed" : `${m.defaults.steps} steps is the sweet spot`}.
          </div>
        )}
        {m.features.shift && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] text-fg-2">Flow shift</span>
              <span className="font-mono text-[11.5px] tabular text-fg-2">{mu.shift.toFixed(1)}</span>
            </div>
            <Slider value={mu.shift} min={1} max={6} step={0.1} onChange={(shift) => patchMusic({ shift })} aria-label="Flow shift" />
            <div className="mt-1 text-[11px] text-fg-3">Higher values spend more steps on structure, lower on detail.</div>
          </div>
        )}
        {m.features.cfgInterval && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] text-fg-2">Guidance window</span>
              <span className="font-mono text-[11.5px] tabular text-fg-2">
                {Math.round(mu.cfgStart * 100)}–{Math.round(mu.cfgEnd * 100)}%
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Slider
                value={mu.cfgStart}
                min={0}
                max={1}
                step={0.05}
                onChange={(cfgStart) => patchMusic({ cfgStart: Math.min(cfgStart, mu.cfgEnd) })}
                aria-label="Guidance start"
              />
              <Slider
                value={mu.cfgEnd}
                min={0}
                max={1}
                step={0.05}
                onChange={(cfgEnd) => patchMusic({ cfgEnd: Math.max(cfgEnd, mu.cfgStart) })}
                aria-label="Guidance end"
              />
            </div>
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="text-[12px] text-fg-2">Seed</span>
          <div className="flex items-center gap-2">
            <Switch checked={p.seedLocked} onChange={(seedLocked) => patch({ seedLocked })} label="Lock seed" />
            <NumberField
              className="w-[104px]"
              value={p.seed}
              min={0}
              max={2 ** 32 - 1}
              onChange={(seed) => patch({ seed, seedLocked: true })}
            />
          </div>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[12px] text-fg-2">Takes</span>
          <Segmented
            size="sm"
            value={String(p.count)}
            onChange={(v) => patch({ count: Number(v) })}
            options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))}
          />
        </div>
      </div>
    </Section>
  );
}

function OutputSection({ p }: { p: ModeParams }) {
  const patchMusic = useStore((s) => s.patchMusic);
  return (
    <Section title="Output" right={<AudioLines className="size-3.5 text-fg-3" />}>
      <Segmented
        className="w-full"
        value={p.music.outputFormat}
        onChange={(outputFormat) => patchMusic({ outputFormat })}
        options={[
          { value: "wav", label: "WAV", title: "Lossless 16-bit PCM" },
          { value: "flac", label: "FLAC", title: "Lossless, compressed" },
          { value: "mp3", label: "MP3", title: "320 kbps" },
        ]}
      />
    </Section>
  );
}
