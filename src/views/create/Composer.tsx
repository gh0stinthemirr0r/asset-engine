import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  ChevronDown,
  Dices,
  Download,
  History,
  ImagePlus,
  LoaderCircle,
  Mic2,
  Palette,
  Sparkles,
  SquareTerminal,
  WandSparkles,
  X,
  Plus,
  CornerDownLeft,
  Piano,
  AudioLines,
  Trash2,
} from "lucide-react";
import { api, isTauri, mediaUrl, pickImages } from "../../lib/api";
import { prompts, type Channel } from "../../lib/studio";
import { hasStyle, useModel, useStore } from "../../store";
import { Popover } from "../../components/ui";
import { LyricsPanel } from "./LyricsPanel";
import { StylePanel } from "./StylePanel";
import { MediaThumb } from "../../components/MediaThumb";
import { Columns3 } from "lucide-react";
import { Variations } from "./Variations";

const styles = {
  image: {
    Cinematic: "cinematic composition, atmospheric depth, dramatic rim light, anamorphic lens",
    Photography: "editorial photography, natural textures, 50mm lens, shallow depth of field",
    Anime: "hand-painted backgrounds, cel shading, expressive line art",
    "Analog film": "subtle grain, soft halation, gentle highlight roll-off",
    "3D render": "physical materials, global illumination, finely detailed 3D render",
    Watercolor: "flowing watercolor washes, fine ink outlines, cold-pressed paper",
    "Pixel art": "pixel art, deliberately limited palette, crisp sprite shading",
    Minimal: "minimal geometric composition, soft light, clean negative space",
  },
  video: {
    "Dolly in": "smooth dolly toward the subject, subtle parallax",
    Orbit: "camera arcs slowly around the subject",
    Drone: "sweeping aerial tracking shot",
    Handheld: "documentary handheld camera, slight natural movement",
    "Locked shot": "stationary camera, motion only within the scene",
    "Slow motion": "slow motion, smooth movement, sharp details",
  },
  sfx: {
    Foley: "close-mic sound, isolated, detailed transient, dry room",
    Ambience: "diffuse stereo field, evolving natural ambience, no music",
    Impact: "sharp attack, weighty body, fast decay",
    Spatial: "broad stereo motion, realistic distance and reflections",
    Loop: "consistent level and texture, no prominent start or end",
    "UI sound": "short polished feedback sound, clean, no background noise",
  },
  voice: { "Short pause": ", ", "Sentence break": ". ", Paragraph: "\n\n", Question: "? ", Emphasis: "! " },
};
function stored(key: string): string[] {
  try {
    const a = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(a) ? a.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function Composer({ kind }: { kind: Channel }) {
  const m = useModel();
  const p = useStore((s) => s.create.params[s.create.mode]);
  const prompt = useStore((s) => s.create.prompt);
  const set = useStore((s) => s.setPrompt);
  const estimate = useStore((s) => s.create.estimate);
  const generate = useStore((s) => s.generate);
  const add = useStore((s) => s.addRefs);
  const setRefs = useStore((s) => s.setRefs);
  const refs = useStore((s) => s.create.refs[s.create.mode]);
  const extend = useStore((s) => s.create.extendFrom);
  const patchMusic = useStore((s) => s.patchMusic);
  const toast = useStore((s) => s.toast);
  const simulation = useStore((s) => s.settings?.simulationMode);
  const ready = useStore((s) => s.runtime?.state === "ready");
  const setView = useStore((s) => s.setView);
  const key = "ae.saved." + kind;
  const [library, openLibrary] = useState(false);
  const [history, update] = useState<string[]>([]);
  const [saved, save] = useState(() => stored(key));
  const [show, setShow] = useState(false);
  const [busy, wait] = useState(false);
  const [trials, setTrials] = useState(false);
  const [panel, openPanel] = useState<"style" | "lyrics" | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const music = kind === "music";
  const speech = kind === "voice";
  const extension = kind === "video" && extend;
  const installed = simulation || m?.installed;
  const runtime = simulation || ready;
  const locked = !simulation && estimate?.plan.fits === false;
  const needImage = kind === "video" && !!m && !m.tasks.includes("t2v") && !refs.length && !extension;
  const needSource = music && p?.music.task !== "t2m" && !p?.music.source;
  const limit = speech ? Number(m?.options.maxTextChars ?? 2000) : undefined;
  const canRun =
    !!m &&
    !!p &&
    !busy &&
    !locked &&
    !needImage &&
    !needSource &&
    (!limit || prompt.length <= limit) &&
    (!!prompt.trim() || (music && hasStyle(p.music.style)));
  const submit = async () => {
    if (busy) return;
    if (!runtime) return setView("settings");
    if (!installed) return setView("models", m?.id);
    if (!canRun) return;
    wait(true);
    try {
      await generate();
    } finally {
      wait(false);
    }
  };
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        e.key === "Enter" &&
        !e.repeat &&
        (e.ctrlKey || e.metaKey) &&
        !document.querySelector("dialog[open]") &&
        !useStore.getState().lightbox
      ) {
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  if (!p || !m) return null;
  const toggle = (value: string) => {
    const next = saved.includes(value) ? saved.filter((v) => v !== value) : [value, ...saved].slice(0, 100);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      save(next);
    } catch {
      toast({ tone: "bad", title: "Unable to save prompt" });
    }
  };
  const replace = (v: string) => {
    const before = prompt;
    set(v);
    if (before && before !== v)
      toast({
        tone: "info",
        title: speech ? "Script updated" : "Prompt updated",
        action: {
          label: "Undo",
          run: () => {
            if (useStore.getState().create.prompt === v) set(before);
          },
        },
      });
  };
  const insert = (text: string) => {
    const el = input.current;
    if (speech && el) {
      const pos = el.selectionStart;
      set(prompt.slice(0, pos) + text + prompt.slice(el.selectionEnd));
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(pos + text.length, pos + text.length);
      });
    } else replace(prompt.trimEnd() + (prompt.trim() ? (/[.!?]$/.test(prompt.trim()) ? " " : ", ") : "") + text);
    setShow(false);
  };
  const pick = async () => {
    const paths = await pickImages(kind === "image");
    if (paths.length) await add(m.kind, paths);
  };
  const suggestions = prompts[kind].filter((v) => v !== prompt);
  return (
    <div className="composer">
      <div className="composer-top">
        <SquareTerminal size={16} />
        <label htmlFor="prompt">{speech ? "Script" : "Prompt"}</label>
        <div className="flex-1" />
        {limit && (
          <small className={prompt.length > limit ? "text-warn" : ""}>
            {prompt.length} / {limit}
          </small>
        )}
        <button
          aria-label="Random prompt"
          title="Try an example"
          onClick={() => replace(suggestions[Math.floor(Math.random() * suggestions.length)])}
        >
          <Dices />
        </button>
        <button
          aria-label="Save prompt"
          disabled={!prompt.trim()}
          title={saved.includes(prompt) ? "Unsave prompt" : "Save prompt"}
          onClick={() => toggle(prompt)}
        >
          <Bookmark className={saved.includes(prompt) ? "fill-mode text-mode" : ""} />
        </button>
        <Popover
          side="top"
          align="right"
          className="w-[410px]"
          open={library}
          onOpenChange={openLibrary}
          trigger={
            <button
              title="Saved prompts and history"
              onClick={async () => {
                openLibrary(!library);
                if (!library) update(await api.promptHistory(kind).catch(() => []));
              }}
            >
              <History />
            </button>
          }
        >
          <div className="max-h-[320px] overflow-y-auto p-1">
            {["Saved", "Recent"].map((title, i) => (
              <section key={title}>
                <h4 className="p-2 text-xs font-semibold text-fg-2">{title}</h4>
                {(i === 0 ? saved : history).length === 0 && (
                  <div className="p-2 text-xs text-fg-3">
                    {i ? "Run a generation to start your history." : "Bookmark a prompt to find it here."}
                  </div>
                )}
                {(i === 0 ? saved : history).map((t) => (
                  <div key={t} className="flex items-center rounded-lg hover:bg-surface-2">
                    <button
                      className="line-clamp-2 flex-1 p-2 text-left text-xs"
                      onClick={() => {
                        replace(t);
                        openLibrary(false);
                      }}
                    >
                      {t}
                    </button>
                    {!i && (
                      <button title="Unsave" className="icon-button" onClick={() => toggle(t)}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </section>
            ))}
          </div>
        </Popover>
      </div>
      <div className="composer-content">
        {!!(extension || refs.length) && (
          <div className="references">
            {extension ? (
              <button onClick={() => useStore.getState().setExtendFrom(null)}>
                <MediaThumb asset={extension} className="absolute inset-0" />
                <X size={14} />
              </button>
            ) : (
              refs.map((r, i) => (
                <button
                  title="Remove reference"
                  key={i}
                  onClick={() =>
                    setRefs(
                      m.kind,
                      refs.filter((_, j) => i !== j),
                    )
                  }
                >
                  <img src={mediaUrl(r)} alt="Reference" />
                  <X size={14} />
                </button>
              ))
            )}
            <span>
              {extension
                ? "Extending clip"
                : kind === "video"
                  ? "Start frame"
                  : refs.length + " / " + m.features.maxRefImages + " references"}
            </span>
          </div>
        )}
        <textarea
          id="prompt"
          rows={speech ? 5 : 2}
          spellCheck
          value={prompt}
          onChange={(e) => set(e.target.value)}
          placeholder={
            speech
              ? "Type the words to speak…"
              : music
                ? "Describe a track, or add a genre…"
                : kind === "video"
                  ? "Describe the subject, motion and camera…"
                  : kind === "sfx"
                    ? "Describe the sound, timing and space…"
                    : "Describe an image, its lighting and style…"
          }
        />
        {music && panel === "style" && <StylePanel />}
        {music && panel === "lyrics" && m.features.lyrics && !p.music.instrumental && <LyricsPanel />}
      </div>
      <div className="composer-foot">
        {m.features.maxRefImages > 0 && !extension && (
          <button className="prompt-chip" title="Add a reference image" onClick={pick}>
            <ImagePlus size={16} />
            {kind === "video" ? "Start frame" : "Reference"}
          </button>
        )}
        {music ? (
          <>
            {m.features.lyrics && (
              <button className="prompt-chip" onClick={() => patchMusic({ instrumental: !p.music.instrumental })}>
                {p.music.instrumental ? <Piano size={15} /> : <Mic2 size={15} />}
                {p.music.instrumental ? "Instrumental" : "Vocals"}
              </button>
            )}
            <button
              className="prompt-chip"
              aria-pressed={panel === "style"}
              onClick={() => openPanel(panel === "style" ? null : "style")}
            >
              <Palette size={15} />
              Style
            </button>
            {m.features.lyrics && !p.music.instrumental && (
              <button
                className="prompt-chip"
                aria-pressed={panel === "lyrics"}
                onClick={() => openPanel(panel === "lyrics" ? null : "lyrics")}
              >
                <Plus size={15} />
                Lyrics
              </button>
            )}
          </>
        ) : (
          <Popover
            side="top"
            className="w-[320px]"
            open={show}
            onOpenChange={setShow}
            trigger={
              <button className="prompt-chip" onClick={() => setShow(!show)}>
                {kind === "sfx" ? <AudioLines size={16} /> : <Palette size={16} />}
                {speech ? "Pacing" : kind === "video" ? "Camera" : kind === "sfx" ? "Texture" : "Styles"}
                <ChevronDown size={13} />
              </button>
            }
          >
            <div className="p-1.5">
              <h3 className="mb-1 p-1 text-xs font-medium text-fg-3">{speech ? "Insert punctuation" : "Add to prompt"}</h3>
              {Object.entries(styles[kind]).map(([title, text]) => (
                <button
                  key={title}
                  className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-xs hover:bg-surface-2"
                  onClick={() => insert(text)}
                >
                  <WandSparkles size={14} className="shrink-0 text-mode" />
                  <span>
                    {title}
                    {!speech && <span className="ml-1 text-fg-3"> · {text}</span>}
                  </span>
                </button>
              ))}
            </div>
          </Popover>
        )}
        {runtime && installed && (
          <button className="prompt-chip variations" title="Compare variations" disabled={!canRun} onClick={() => setTrials(true)}>
            <Columns3 size={15} />
            <span>Variations</span>
          </button>
        )}
        {trials && <Variations model={m} onClose={() => setTrials(false)} />}
        <div className="flex-1" />
        {(needImage || needSource || locked) && (
          <span className="text-xs text-warn">
            {needImage ? "Add a start frame" : needSource ? "Choose source audio" : "Over budget"}
          </span>
        )}
        <button
          className="render-button"
          disabled={!!installed && !!runtime && !canRun}
          onClick={submit}
          title={
            (!isTauri || simulation) && installed
              ? "Simulated output · Use the desktop app for model inference"
              : "Generate (Ctrl + Enter)"
          }
        >
          {busy ? <LoaderCircle className="spin" size={18} /> : !installed ? <Download size={18} /> : <Sparkles size={18} />}
          {!runtime ? "Set up runtime" : !installed ? "Get model" : "Generate" + (p.count > 1 ? " × " + p.count : "")}
          {runtime && installed && (
            <kbd>
              Ctrl <CornerDownLeft size={12} />
            </kbd>
          )}
        </button>
      </div>
    </div>
  );
}
