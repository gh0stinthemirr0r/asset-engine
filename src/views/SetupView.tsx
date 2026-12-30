import { motion } from "motion/react";
import { ArrowRight, Check, Cpu, Download, FlaskConical, Sparkles } from "lucide-react";
import { Logo } from "../components/TitleBar";
import { Button, cx } from "../components/ui";
import { formatGb } from "../lib/format";
import { useStore } from "../store";
import { RuntimePanel } from "./SettingsView";

/** First-run onboarding: detect hardware, install the runtime, pick models. */
export function SetupView({ onClose }: { onClose: () => void }) {
  const gpu = useStore((s) => s.gpu);
  const runtime = useStore((s) => s.runtime);
  const models = useStore((s) => s.models);
  const save = useStore((s) => s.saveSettings);
  const setView = useStore((s) => s.setView);
  const ready = runtime?.state === "ready";
  const recommended = models.filter((m) => m.tier === "recommended");
  const vram = gpu?.totalGb ?? 0;

  const steps = [
    { label: "Hardware", done: !!gpu?.available },
    { label: "Runtime", done: ready },
    { label: "Models", done: recommended.some((m) => m.installed) },
  ];

  return (
    <motion.div className="absolute inset-0 z-[80] overflow-y-auto bg-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-60"
        style={{ background: "radial-gradient(60% 100% at 50% 0%, color-mix(in oklab, var(--accent) 28%, transparent), transparent 70%)" }}
      />
      <div className="relative mx-auto max-w-[760px] px-8 py-14">
        <div className="flex flex-col items-center text-center">
          <Logo className="size-14" />
          <h1 className="mt-5 text-[26px] font-semibold tracking-tight">Welcome to Asset Engine</h1>
          <p className="mt-2 max-w-lg text-[13.5px] leading-relaxed text-fg-2">
            Create images, video, music, voice and sound effects on this device. Choose your models and let the planner fit each job to available memory.
          </p>
          <div className="mt-6 flex items-center gap-2">
            {steps.map((s, i) => (
              <div key={s.label} className="flex items-center gap-2">
                <span className={cx("flex size-6 items-center justify-center rounded-full text-[11px] font-semibold", s.done ? "bg-ok text-black" : "bg-surface-3 text-fg-3")}>
                  {s.done ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className={cx("text-[12px] font-medium", s.done ? "text-fg" : "text-fg-3")}>{s.label}</span>
                {i < steps.length - 1 && <span className="mx-1 h-px w-8 bg-line-strong" />}
              </div>
            ))}
          </div>
        </div>

        <div className="mt-10 space-y-5">
          <div className="card flex items-center gap-4 p-4">
            <div className="flex size-10 items-center justify-center rounded-[12px] bg-accent-soft text-accent-hi">
              <Cpu className="size-5" />
            </div>
            <div className="flex-1">
              <div className="text-[13.5px] font-semibold">{gpu?.available ? gpu.name : "No NVIDIA GPU detected"}</div>
              <div className="text-[12px] text-fg-3">
                {gpu?.available
                  ? `${formatGb(vram)} VRAM · ${formatGb(gpu.ramTotalGb, 0)} system RAM · driver ${gpu.driver} (CUDA ${gpu.cudaDriver})`
                  : "Kokoro narration runs on CPU. For visual models and the other audio models, use a compatible NVIDIA GPU."}
              </div>
            </div>
            {gpu?.available && (
              <span className={cx("rounded-full px-2.5 py-1 text-[11px] font-semibold", vram >= 15 ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn")}>
                {vram >= 15 ? "Great fit" : vram >= 11 ? "Workable" : "Tight"}
              </span>
            )}
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-fg-3">Python runtime</div>
            <RuntimePanel />
            {!ready && (
              <p className="mt-2 text-[11.5px] leading-relaxed text-fg-3">
                The installer creates an isolated Python 3.11 environment with CUDA PyTorch, diffusers, transformers and ffmpeg (about 6 GB). It
                uses <span className="font-mono">uv</span> when available and never touches your system Python.
              </p>
            )}
          </div>

          {ready && (
            <div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-fg-3">Starting points by medium</div>
              <div className="grid grid-cols-2 gap-3">
                {recommended.map((m) => (
                  <div key={m.id} className="card p-3.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold">
                      <Sparkles className={cx("size-3.5", m.kind === "video" ? "text-cyan" : "text-accent-hi")} />
                      {m.name}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11.5px] text-fg-3">{m.summary}</div>
                    <div className="mt-2 text-[11.5px] font-medium text-fg-2">{m.installed ? "Installed ✓" : `${formatGb(m.downloadGb, 1)} download`}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <Button
              variant="ghost"
              icon={<FlaskConical className="size-4" />}
              onClick={async () => {
                await save({ simulationMode: true });
                onClose();
              }}
            >
              Explore in simulation mode
            </Button>
            {ready ? (
              <Button
                variant="primary"
                size="lg"
                trailing={recommended.some((m) => m.installed) ? <ArrowRight className="size-4" /> : <Download className="size-4" />}
                onClick={() => {
                  setView(recommended.some((m) => m.installed) ? "create" : "models");
                  onClose();
                }}
              >
                {recommended.some((m) => m.installed) ? "Start creating" : "Choose models"}
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose}>
                Skip for now
              </Button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
