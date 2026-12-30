import { useRef } from "react";
import { useStore } from "../../store";
const SECTIONS = ["Intro", "Verse", "Pre-Chorus", "Chorus", "Bridge", "Solo", "Instrumental", "Outro"];

/** Lyrics editor with one-click section tags and an instrumental switch. */
export function LyricsPanel() {
  const music = useStore((s) => s.create.params.audio?.music);
  const patchMusic = useStore((s) => s.patchMusic);
  const ref = useRef<HTMLTextAreaElement>(null);
  if (!music) return null;

  const insertTag = (tag: string) => {
    const el = ref.current;
    const text = music.lyrics;
    const at = el ? el.selectionStart : text.length;
    const before = text.slice(0, at);
    const prefix = before.length && !before.endsWith("\n") ? "\n" : "";
    const insert = `${prefix}[${tag}]\n`;
    const next = before + insert + text.slice(at);
    patchMusic({ lyrics: next, instrumental: false });
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = at + insert.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="mb-2 rounded-[12px] border border-line bg-surface-2/50 p-2">
      <div className="mb-1.5 flex flex-wrap items-center gap-1">
        {SECTIONS.map((s) => (
          <button
            key={s}
            disabled={music.instrumental}
            onClick={() => insertTag(s)}
            className="h-6 rounded-[7px] bg-surface-3 px-2 text-[11px] font-medium text-fg-2 hover:bg-mode-soft hover:text-mode disabled:opacity-40"
          >
            [{s}]
          </button>
        ))}
      </div>
      <textarea
        ref={ref}
        value={music.lyrics}
        onChange={(e) => patchMusic({ lyrics: e.target.value })}
        rows={5}
        placeholder={"[Verse]\nNeon rivers in the midnight rain\n[Chorus]\nWe are running on the light tonight"}
        className="block max-h-56 w-full resize-y bg-transparent px-1 font-mono text-[12.5px] leading-relaxed text-fg placeholder:text-fg-3/70 focus:outline-none"
        spellCheck
      />
      <div className="mt-1 flex justify-between px-1 text-[10.5px] text-fg-3">
        <span>Put each section tag on its own line.</span>
        <span className="tabular">{music.lyrics.length} / 6000</span>
      </div>
    </div>
  );
}
