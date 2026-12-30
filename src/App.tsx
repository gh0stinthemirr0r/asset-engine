import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, motion } from "motion/react";
import { ImagePlus } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Lightbox } from "./components/Lightbox";
import { TitleBar } from "./components/TitleBar";
import { Toasts } from "./components/Toasts";
import { isTauri } from "./lib/api";
import { useStore, type View } from "./store";
import { CreateView } from "./views/CreateView";
const LibraryView = lazy(() => import("./views/LibraryView").then((m) => ({ default: m.LibraryView })));
const ModelsView = lazy(() => import("./views/ModelsView").then((m) => ({ default: m.ModelsView })));
const QueueView = lazy(() => import("./views/QueueView").then((m) => ({ default: m.QueueView })));
const SettingsView = lazy(() => import("./views/SettingsView").then((m) => ({ default: m.SettingsView })));
const SetupView = lazy(() => import("./views/SetupView").then((m) => ({ default: m.SetupView })));

const VIEWS: View[] = ["create", "queue", "library", "models", "settings"];
const IMAGE_EXT = /\.(png|jpe?g|webp|bmp)$/i;

function useTheme() {
  const theme = useStore((s) => s.settings?.theme ?? "dark");
  const reduce = useStore((s) => s.settings?.reduceMotion ?? false);
  useEffect(() => {
    const apply = () => {
      const t = theme === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : theme;
      document.documentElement.dataset.theme = t;
    };
    apply();
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.dataset.reduceMotion = String(reduce);
  }, [reduce]);
}

function useShortcuts() {
  const setView = useStore((s) => s.setView);
  const setMode = useStore((s) => s.setMode);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement;
      const typing = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
      if (e.ctrlKey && !e.shiftKey && /^[1-5]$/.test(e.key)) {
        e.preventDefault();
        setView(VIEWS[Number(e.key) - 1]);
      } else if (e.ctrlKey && e.key.toLowerCase() === "i" && !typing) {
        e.preventDefault();
        setView("create");
        setMode("image");
      } else if (e.ctrlKey && e.key.toLowerCase() === "m" && !typing) {
        e.preventDefault();
        setView("create");
        setMode("video");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setView, setMode]);
}

/** Native file drops (Tauri gives real paths) become references / start frames. */
function useFileDrop() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!isTauri) return;
    const un = getCurrentWebview().onDragDropEvent((e) => {
      const t = e.payload.type;
      if (t === "enter" || t === "over") setOver(useStore.getState().create.mode !== "audio");
      else if (t === "leave") setOver(false);
      else if (t === "drop") {
        setOver(false);
        const paths = e.payload.paths.filter((p) => IMAGE_EXT.test(p));
        if (!paths.length) return;
        const s = useStore.getState();
        if (s.create.mode === "audio") return;
        s.setView("create");
        s.addRefs(s.create.mode, paths);
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, []);
  return over;
}

export default function App() {
  const booted = useStore((s) => s.booted);
  const boot = useStore((s) => s.boot);
  const view = useStore((s) => s.view);
  const runtime = useStore((s) => s.runtime);
  const simulation = useStore((s) => s.settings?.simulationMode);
  const mode = useStore((s) => s.create.mode);
  const [bootError, setBootError] = useState<string | null>(null);
  const [setupDismissed, setSetupDismissed] = useState(() => sessionStorage.getItem("ae.setup.dismissed") === "1");
  useTheme();
  useShortcuts();
  const dropping = useFileDrop();

  useEffect(() => {
    boot()
      .catch((e) => setBootError(e?.message ?? String(e)))
      .finally(() => {
        if (isTauri) requestAnimationFrame(() => getCurrentWindow().show());
      });
  }, [boot]);

  // Once onboarding appears it stays until dismissed, so it can walk the user
  // from "install runtime" through "choose models" after the runtime turns ready.
  const [setupOpen, setSetupOpen] = useState(false);
  const runtimeIncomplete = runtime?.state === "missing" || runtime?.state === "broken" || runtime?.state === "installing";
  useEffect(() => {
    if (booted && !simulation && runtimeIncomplete && !setupDismissed) setSetupOpen(true);
  }, [booted, simulation, runtimeIncomplete, setupDismissed]);
  const needsSetup = setupOpen && !setupDismissed && !simulation;

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TitleBar />
      <div className="relative flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 overflow-hidden">
          <Suspense fallback={<div className="p-6 text-fg-3">Loading workspace…</div>}>
            {!booted ? (
              <div className="flex h-full items-center justify-center text-[13px] text-fg-3">
                {bootError ? `Failed to start: ${bootError}` : "Starting…"}
              </div>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={view}
                  className="h-full"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                >
                  {view === "create" && <CreateView />}
                  {view === "queue" && <QueueView />}
                  {view === "library" && <LibraryView />}
                  {view === "models" && <ModelsView />}
                  {view === "settings" && <SettingsView />}
                </motion.div>
              </AnimatePresence>
            )}
            <AnimatePresence>
              {needsSetup && (
                <SetupView
                  onClose={() => {
                    sessionStorage.setItem("ae.setup.dismissed", "1");
                    setSetupDismissed(true);
                  }}
                />
              )}
            </AnimatePresence>
          </Suspense>
        </main>
        {dropping && (
          <div
            data-mode={mode}
            className="pointer-events-none absolute inset-3 z-[95] flex items-center justify-center rounded-[22px] border-2 border-dashed border-mode bg-bg/70 backdrop-blur-sm"
          >
            <div className="flex flex-col items-center gap-2 text-mode">
              <ImagePlus className="size-8" />
              <div className="text-[14px] font-semibold">
                {mode === "video" ? "Drop to use as the start frame" : "Drop to add as a reference"}
              </div>
            </div>
          </div>
        )}
      </div>
      <Lightbox />
      <Toasts />
    </div>
  );
}
