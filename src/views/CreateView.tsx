import { Image, Clapperboard, Music2, AudioLines, Mic, Plus, SlidersHorizontal, X, type LucideIcon } from "lucide-react";
import { useState, lazy, Suspense } from "react";
import { category, labels, type Channel } from "../lib/studio";
import { useModel, useStore } from "../store";
import { Composer } from "./create/Composer";
import { Inspector } from "./create/Parameters";
import { StudioCanvas } from "./create/StudioCanvas";
const SongBuilder = lazy(() => import("./create/SongBuilder").then((m) => ({ default: m.SongBuilder })));

const tools: [Channel, LucideIcon][] = [
  ["image", Image],
  ["video", Clapperboard],
  ["music", Music2],
  ["sfx", AudioLines],
  ["voice", Mic],
];

export function CreateView() {
  const m = useModel();
  const [settings, show] = useState(false);
  const switchTo = useStore((s) => s.switchChannel);
  const clear = useStore((s) => s.newGeneration);
  const music = useStore((s) => s.create.params.audio?.music);
  const patch = useStore((s) => s.patchMusic);
  const kind = m ? category(m) : "image";
  const advanced = kind === "music" && !!music?.advanced && !!m?.features.lyrics;
  return (
    <div className="studio" data-mode={m?.kind} data-channel={kind}>
      <section className="studio-main">
        <div className="studio-tools">
          <nav aria-label="Asset type">
            {tools.map(([key, Icon]) => (
              <button key={key} aria-pressed={key === kind} onClick={() => switchTo(key)}>
                <Icon size={17} />
                {labels[key]}
              </button>
            ))}
          </nav>
          <div className="flex-1" />
          <button className="new-canvas" onClick={clear} title="New generation">
            <Plus size={17} />
            <span>New</span>
          </button>
          <button className="mobile-params" aria-label="Show generation settings" onClick={() => show(true)}>
            <SlidersHorizontal size={17} />
          </button>
        </div>
        {kind === "music" && music && m?.features.lyrics && (
          <div className="song-switch">
            <button aria-pressed={!advanced} onClick={() => patch({ advanced: false })}>
              Track
            </button>
            <button
              aria-pressed={advanced}
              onClick={() =>
                patch({
                  advanced: true,
                  ...(!music.song.genres.length && music.style.genres.length
                    ? {
                        song: {
                          ...music.song,
                          genres: music.style.genres,
                          include: music.song.include.length ? music.song.include : music.style.instruments,
                          style: music.song.style || [...music.style.moods, ...music.style.production].join(", "),
                        },
                      }
                    : {}),
                })
              }
            >
              Song builder
            </button>
          </div>
        )}
        {advanced ? (
          <Suspense fallback={<div className="p-5">Loading song editor…</div>}>
            <SongBuilder />
          </Suspense>
        ) : (
          <>
            <StudioCanvas key={"canvas-" + kind} kind={kind} />
            <Composer key={"composer-" + kind} kind={kind} />
          </>
        )}
      </section>
      {settings && <button className="params-shade" onClick={() => show(false)} aria-label="Dismiss settings" />}
      <div className={"params-rail" + (settings ? " expanded" : "")}>
        <button className="params-close" onClick={() => show(false)} aria-label="Close generation settings">
          <X size={18} />
        </button>
        <Inspector key={kind} />
      </div>
    </div>
  );
}
