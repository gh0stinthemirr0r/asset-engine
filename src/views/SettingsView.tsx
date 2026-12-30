import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FolderOpen,
  HardDrive,
  KeyRound,
  Monitor,
  RefreshCw,
  Stethoscope,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { LogConsole } from "../components/LogConsole";
import { Badge, Button, cx, NumberField, Segmented, Slider, Switch, TextInput } from "../components/ui";
import { api, isTauri, openPath, pickFile, pickFolder, toAppError } from "../lib/api";
import type { MemoryPolicy, Settings, Toggle } from "../lib/types";
import { useStore } from "../store";

type Tab = "runtime" | "performance" | "storage" | "access" | "interface" | "diagnostics";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "runtime", label: "Runtime", icon: <Wrench className="size-4" /> },
  { id: "performance", label: "Performance", icon: <Cpu className="size-4" /> },
  { id: "storage", label: "Storage", icon: <HardDrive className="size-4" /> },
  { id: "access", label: "Access", icon: <KeyRound className="size-4" /> },
  { id: "interface", label: "Interface", icon: <Monitor className="size-4" /> },
  { id: "diagnostics", label: "Diagnostics", icon: <Stethoscope className="size-4" /> },
];

export function SettingsView() {
  const tab = useStore((s) => s.settingsTab);
  const setTab = (settingsTab: Tab) => useStore.setState({ settingsTab });
  const settings = useStore((s) => s.settings);
  if (!settings) return null;
  return (
    <div className="prefs flex h-full">
      <nav className="w-[200px] shrink-0 border-r border-line p-3">
        <h1 className="px-2 pb-3 pt-1 text-[15px] font-semibold tracking-tight">Settings</h1>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cx(
              "flex h-8.5 w-full items-center gap-2.5 rounded-[9px] px-2.5 text-[12.5px] font-medium",
              tab === t.id ? "bg-surface-2 text-fg" : "text-fg-3 hover:text-fg-2",
            )}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[760px] px-8 py-7">
          {tab === "runtime" && <RuntimeTab s={settings} />}
          {tab === "performance" && <PerformanceTab s={settings} />}
          {tab === "storage" && <StorageTab s={settings} />}
          {tab === "access" && <AccessTab />}
          {tab === "interface" && <InterfaceTab s={settings} />}
          {tab === "diagnostics" && <DiagnosticsTab />}
        </div>
      </div>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-line py-4 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-fg">{title}</div>
        {desc && <div className="mt-0.5 text-[12px] leading-relaxed text-fg-3">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Card({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-fg-3">{title}</h2>
        {right}
      </div>
      <div className="card px-4">{children}</div>
    </section>
  );
}

export function RuntimePanel() {
  const runtime = useStore((s) => s.runtime);
  const logs = useStore((s) => s.logs);
  const toast = useStore((s) => s.toast);
  const doc = (runtime?.doctor ?? {}) as Record<string, unknown>;
  const setup = runtime?.setup;
  const state = runtime?.state ?? "unknown";

  const start = async () => {
    try {
      await api.runtimeSetup();
    } catch (e) {
      toast({ tone: "bad", title: "Setup could not start", body: toAppError(e).message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {state === "ready" ? (
              <CheckCircle2 className="size-5 text-ok" />
            ) : state === "installing" ? (
              <RefreshCw className="size-5 spin text-accent-hi" />
            ) : (
              <AlertTriangle className="size-5 text-warn" />
            )}
            <div>
              <div className="text-[13.5px] font-semibold">
                {state === "ready"
                  ? "Runtime ready"
                  : state === "installing"
                    ? setup?.label || "Installing…"
                    : state === "missing"
                      ? "Runtime not installed"
                      : state === "broken"
                        ? "Runtime needs repair"
                        : "Checking runtime…"}
              </div>
              <div className="text-[12px] text-fg-3 select-text">{runtime?.message}</div>
            </div>
          </div>
          <div className="flex gap-2">
            {setup?.running ? (
              <Button variant="danger" size="sm" onClick={() => api.runtimeCancelSetup()}>
                Cancel
              </Button>
            ) : (
              <>
                <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => api.runtimeCheck()}>
                  Re-check
                </Button>
                {runtime?.managed && (
                  <Button size="sm" variant={state === "ready" ? "secondary" : "primary"} onClick={start}>
                    {state === "ready" ? "Repair / update" : "Install runtime"}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        {setup?.running && (
          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[11.5px] text-fg-3">
              <span>
                Step {setup.step} of {setup.total}
              </span>
              <span>{setup.label}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
              <div
                className="relative h-full overflow-hidden rounded-full bg-accent shimmer transition-[width] duration-500"
                style={{ width: `${(Math.max(0.5, setup.step) / setup.total) * 100}%` }}
              />
            </div>
          </div>
        )}
        {setup?.error && !setup.running && (
          <div className="mt-3 rounded-[10px] bg-bad-soft p-2.5 text-[12px] text-bad select-text">{setup.error}</div>
        )}
        {state === "ready" && (
          <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-3 text-[11.5px]">
            {[
              ["PyTorch", doc.torch],
              ["CUDA", doc.cuda],
              ["diffusers", doc.diffusers],
              ["transformers", doc.transformers],
              ["Kokoro ONNX", doc.kokoro_onnx],
              ["GPU", doc.device],
              ["VRAM", doc.vramTotalGb ? `${doc.vramTotalGb} GB` : "-"],
            ].map(([k, v]) => (
              <div key={String(k)}>
                <dt className="text-fg-3">{String(k)}</dt>
                <dd className="mt-0.5 truncate font-mono text-fg-2" title={String(v ?? "-")}>
                  {String(v ?? "-")}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {Array.isArray(doc.warnings) && doc.warnings.length > 0 && (
        <div className="space-y-1 rounded-lg border border-warn/20 bg-warn-soft p-3 text-xs text-warn">
          {doc.warnings.map((v, i) => (
            <p key={i}>{String(v)}</p>
          ))}
        </div>
      )}
      {(setup?.running || setup?.error || state !== "ready") && (
        <LogConsole lines={logs.filter((l) => l.source === "setup")} height={220} sources={false} />
      )}
    </div>
  );
}

function RuntimeTab({ s }: { s: Settings }) {
  const save = useStore((st) => st.saveSettings);
  const runtime = useStore((st) => st.runtime);
  return (
    <>
      <Card title="Python runtime">
        <div className="py-4">
          <RuntimePanel />
        </div>
      </Card>
      <Card title="Installer">
        <Row
          title="PyTorch wheel index"
          desc="CUDA 12.8 wheels cover RTX 20 through 50 series. Use cu130 for the newest drivers, or a mirror inside your network."
        >
          <TextInput
            className="w-80 font-mono text-[11.5px]"
            defaultValue={s.torchIndexUrl}
            onBlur={(e) => e.target.value !== s.torchIndexUrl && save({ torchIndexUrl: e.target.value })}
          />
        </Row>
        <Row title="diffusers source" desc="Git main ships new pipelines such as FLUX.2 and FLUX.3 first. PyPI is the stable release.">
          <Segmented
            value={s.diffusersSource}
            onChange={(v) => save({ diffusersSource: v })}
            options={[
              { value: "git", label: "Git main" },
              { value: "pypi", label: "PyPI" },
            ]}
          />
        </Row>
        <Row
          title="Custom Python interpreter"
          desc={
            s.pythonPath ? (
              <span className="font-mono select-text">{s.pythonPath}</span>
            ) : (
              `Managed runtime: ${runtime?.pythonPath ?? ""}`
            )
          }
        >
          <div className="flex gap-2">
            {s.pythonPath && (
              <Button size="sm" variant="ghost" onClick={() => save({ pythonPath: null })}>
                Use managed
              </Button>
            )}
            <Button
              size="sm"
              onClick={async () => {
                const p = await pickFile("Choose python.exe", ["exe", ""]);
                if (p) save({ pythonPath: p });
              }}
            >
              Choose…
            </Button>
          </div>
        </Row>
      </Card>
    </>
  );
}

function PerformanceTab({ s }: { s: Settings }) {
  const save = useStore((st) => st.saveSettings);
  const gpu = useStore((st) => st.gpu);
  return (
    <>
      <Card title="VRAM">
        <Row
          title="Memory policy"
          desc="Auto picks the fastest strategy that fits. Speed prefers FP8 over offloading. Quality never reduces precision. Low VRAM always streams weights."
        >
          <Segmented
            value={s.memoryPolicy}
            onChange={(v: MemoryPolicy) => save({ memoryPolicy: v })}
            options={[
              { value: "auto", label: "Auto" },
              { value: "speed", label: "Speed" },
              { value: "quality", label: "Quality" },
              { value: "lowVram", label: "Low VRAM" },
            ]}
          />
        </Row>
        <Row
          title="Reserved VRAM"
          desc={`Headroom left for Windows, the desktop and other apps. Budget is ${Math.max(0, Math.min(s.vramBudgetOverrideGb ?? Infinity, gpu?.totalGb || s.vramBudgetOverrideGb || 16) - s.vramReserveGb).toFixed(1)} GB.`}
        >
          <div className="flex w-56 items-center gap-3">
            <Slider value={s.vramReserveGb} min={0} max={6} step={0.25} onChange={(v) => save({ vramReserveGb: v })} />
            <span className="w-14 text-right font-mono text-[12px] tabular">{s.vramReserveGb.toFixed(2)} GB</span>
          </div>
        </Row>
        <Row
          title="Budget override"
          desc="Set a custom VRAM ceiling before reserve. Enter 0 for automatic detection. The selected ceiling cannot exceed physical capacity."
        >
          <div className="flex items-center gap-2">
            <NumberField
              className="w-24"
              value={s.vramBudgetOverrideGb ?? 0}
              min={0}
              max={256}
              step={1}
              suffix="GB"
              onChange={(v) => save({ vramBudgetOverrideGb: v > 1 ? v : null })}
            />
          </div>
        </Row>
        <Row
          title="FP8 weight storage"
          desc="Stores transformer weights in FP8 and computes in BF16. That halves their memory with a minor quality cost."
        >
          <Switch checked={s.allowFp8} onChange={(v) => save({ allowFp8: v })} />
        </Row>
        <Row title="Tiled VAE decoding" desc="Auto turns tiling on for video and very large images.">
          <Segmented
            value={s.vaeTiling}
            onChange={(v: Toggle) => save({ vaeTiling: v })}
            options={[
              { value: "auto", label: "Auto" },
              { value: "on", label: "On" },
              { value: "off", label: "Off" },
            ]}
          />
        </Row>
        <Row title="Recover from out-of-memory" desc="Automatically retries a job with the next, more frugal strategy.">
          <Switch checked={s.autoRetryOom} onChange={(v) => save({ autoRetryOom: v })} />
        </Row>
      </Card>
      <Card title="Scheduling">
        <Row title="Smart batching" desc="Runs queued jobs for the model already in VRAM first, which avoids reloading weights.">
          <Switch checked={s.smartBatching} onChange={(v) => save({ smartBatching: v })} />
        </Row>
        <Row title="Keep worker warm" desc="Start the inference worker with the app so the first job starts sooner.">
          <Switch checked={s.keepWorkerWarm} onChange={(v) => save({ keepWorkerWarm: v })} />
        </Row>
        <Row title="Unload when idle" desc="Free VRAM after this many idle minutes. 0 means never.">
          <NumberField
            className="w-20"
            value={s.idleUnloadMinutes}
            min={0}
            max={1440}
            suffix="min"
            onChange={(v) => save({ idleUnloadMinutes: Math.round(v) })}
          />
        </Row>
        <Row title="GPU index" desc="For multi-GPU systems.">
          <NumberField className="w-16" value={s.gpuIndex} min={0} max={15} onChange={(v) => save({ gpuIndex: Math.round(v) })} />
        </Row>
      </Card>
      <Card title="Video output">
        <Row
          title="Chained segment color matching"
          desc="Matches each new segment's color statistics to the previous one, which suppresses drift in long clips."
        >
          <Switch checked={s.colorMatchSegments} onChange={(v) => save({ colorMatchSegments: v })} />
        </Row>
        <Row title="H.264 quality (CRF)" desc="Lower means higher quality and larger files. 17 is visually lossless.">
          <div className="flex w-56 items-center gap-3">
            <Slider value={s.videoCrf} min={10} max={35} onChange={(v) => save({ videoCrf: v })} />
            <span className="w-8 text-right font-mono text-[12px] tabular">{s.videoCrf}</span>
          </div>
        </Row>
      </Card>
    </>
  );
}

function StorageTab({ s }: { s: Settings }) {
  const save = useStore((st) => st.saveSettings);
  const info = useStore((st) => st.appInfo);
  const PathRow = ({
    title,
    desc,
    value,
    fallback,
    onPick,
    onReset,
  }: {
    title: string;
    desc: string;
    value?: string | null;
    fallback: string;
    onPick: () => void;
    onReset: () => void;
  }) => (
    <Row title={title} desc={<span className="font-mono text-[11.5px] select-text">{value || fallback}</span>}>
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" icon={<FolderOpen className="size-3.5" />} onClick={() => openPath(value || fallback)}>
          Open
        </Button>
        {value && (
          <Button size="sm" variant="ghost" onClick={onReset}>
            Reset
          </Button>
        )}
        <Button size="sm" onClick={onPick}>
          Change…
        </Button>
      </div>
      <div className="sr-only">{desc}</div>
    </Row>
  );
  return (
    <Card title="Locations">
      <PathRow
        title="Outputs"
        desc="Where images and videos are written"
        value={s.outputsDir}
        fallback={info?.paths.defaultOutputsDir ?? ""}
        onPick={async () => {
          const p = await pickFolder("Choose an output folder");
          if (p) save({ outputsDir: p });
        }}
        onReset={() => save({ outputsDir: null })}
      />
      <PathRow
        title="Model cache (HF_HOME)"
        desc="Hugging Face cache root"
        value={s.modelsDir}
        fallback="%USERPROFILE%\\.cache\\huggingface (default)"
        onPick={async () => {
          const p = await pickFolder("Choose a model cache folder");
          if (p) save({ modelsDir: p });
        }}
        onReset={() => save({ modelsDir: null })}
      />
      <Row title="App data" desc={<span className="font-mono text-[11.5px] select-text">{info?.paths.dataDir}</span>}>
        <Button
          size="sm"
          variant="ghost"
          icon={<FolderOpen className="size-3.5" />}
          onClick={() => info && openPath(info.paths.dataDir)}
        >
          Open
        </Button>
      </Row>
      <Row title="Configuration" desc={<span className="font-mono text-[11.5px] select-text">{info?.paths.configDir}</span>}>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => api.reloadCatalog()}>
            Reload catalog
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<FolderOpen className="size-3.5" />}
            onClick={() => info && openPath(info.paths.configDir)}
          >
            Open
          </Button>
        </div>
      </Row>
    </Card>
  );
}

function AccessTab() {
  const token = useStore((s) => s.token);
  const toast = useStore((s) => s.toast);
  const [value, setValue] = useState("");
  const [who, setWho] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const saveToken = async () => {
    setBusy(true);
    try {
      const t = await api.setToken(value);
      useStore.setState({ token: t });
      setValue("");
      toast({ tone: "ok", title: "Token saved to the system credential store" });
    } catch (e) {
      toast({ tone: "bad", title: "Token not saved", body: toAppError(e).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Hugging Face">
      <Row
        title="Access token"
        desc={
          <>
            Required for gated models such as LTX-2.5, FLUX.2 [klein] 9B and FLUX.3. Accept each model's license on its Hugging Face
            page first. The token is stored in the OS credential vault and is never written to disk or logs.
          </>
        }
      >
        {token.present ? <Badge tone="ok">Stored · {token.hint}</Badge> : <Badge tone="warn">Not set</Badge>}
      </Row>
      <div className="flex gap-2 pb-4">
        <TextInput
          type="password"
          placeholder="hf_…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
        />
        <Button variant="primary" disabled={!value.trim()} loading={busy} onClick={saveToken}>
          Save
        </Button>
        {token.present && (
          <>
            <Button
              onClick={async () => {
                try {
                  const r = await api.verifyToken();
                  setWho(`${r.name}${r.orgs?.length ? ` · ${r.orgs.join(", ")}` : ""}`);
                } catch (e) {
                  toast({ tone: "bad", title: "Verification failed", body: toAppError(e).message });
                }
              }}
            >
              Verify
            </Button>
            <Button variant="ghost" onClick={async () => useStore.setState({ token: await api.clearToken() })}>
              Remove
            </Button>
          </>
        )}
      </div>
      {who && <div className="pb-4 text-[12px] text-ok">Signed in as {who}</div>}
    </Card>
  );
}

function InterfaceTab({ s }: { s: Settings }) {
  const save = useStore((st) => st.saveSettings);
  return (
    <Card title="Appearance">
      <Row title="Theme">
        <Segmented
          value={s.theme}
          onChange={(v) => save({ theme: v })}
          options={[
            { value: "dark", label: "Dark" },
            { value: "light", label: "Light" },
            { value: "system", label: "System" },
          ]}
        />
      </Row>
      <Row title="Reduce motion" desc="Minimise animations and transitions.">
        <Switch checked={s.reduceMotion} onChange={(v) => save({ reduceMotion: v })} />
      </Row>
      <Row title="Completion notifications" desc="Show a toast when a job finishes.">
        <Switch checked={s.notifyOnComplete} onChange={(v) => save({ notifyOnComplete: v })} />
      </Row>
      <Row title="Telemetry refresh" desc="How often GPU stats update.">
        <NumberField
          className="w-24"
          value={s.telemetryIntervalMs}
          min={250}
          max={10000}
          step={250}
          suffix="ms"
          onChange={(v) => save({ telemetryIntervalMs: Math.round(v) })}
        />
      </Row>
    </Card>
  );
}

function DiagnosticsTab() {
  const worker = useStore((s) => s.worker);
  const settings = useStore((s) => s.settings)!;
  const save = useStore((s) => s.saveSettings);
  const logs = useStore((s) => s.logs);
  const info = useStore((s) => s.appInfo);
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api.logs(1500).then((l) => useStore.setState({ logs: l }));
  }, []);

  const run = (name: string, fn: () => Promise<unknown>) => async () => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast({ tone: "bad", title: `${name} failed`, body: toAppError(e).message });
    } finally {
      setBusy(null);
    }
  };

  const i = worker?.info;
  return (
    <>
      <Card
        title="Inference worker"
        right={
          <Badge
            tone={worker?.state === "ready" ? "ok" : worker?.state === "crashed" || worker?.state === "halted" ? "bad" : "neutral"}
          >
            {worker?.state ?? "unknown"}
          </Badge>
        }
      >
        <dl className="grid grid-cols-3 gap-3 py-4 text-[11.5px]">
          {[
            ["Process", i?.pid ? `pid ${i.pid}` : "not running"],
            ["Python", i?.python],
            ["PyTorch", i?.torch],
            ["CUDA", i?.cuda],
            ["Device", i?.device],
            ["Loaded", i?.loadedModel ? `${i.loadedModel} (${i.loadedLevel})` : "none"],
            ["Restarts", String(i?.restarts ?? 0)],
            ["Mode", i?.simulation ? "simulation" : "GPU"],
            ["Version", info?.version],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-fg-3">{k}</dt>
              <dd className="mt-0.5 truncate font-mono text-fg-2" title={v ?? ""}>
                {v ?? "-"}
              </dd>
            </div>
          ))}
        </dl>
        {worker?.message && (
          <div className="mb-3 rounded-[10px] bg-bad-soft p-2.5 text-[12px] text-bad select-text">{worker.message}</div>
        )}
        <div className="flex flex-wrap gap-2 border-t border-line py-3">
          <Button
            size="sm"
            loading={busy === "Restart"}
            icon={<RefreshCw className="size-3.5" />}
            onClick={run("Restart", api.workerRestart)}
          >
            Restart worker
          </Button>
          <Button size="sm" loading={busy === "Unload"} onClick={run("Unload", api.workerUnload)}>
            Free VRAM
          </Button>
          <Button size="sm" variant="ghost" loading={busy === "Stop"} onClick={run("Stop", api.workerStop)}>
            Stop worker
          </Button>
          <div className="flex-1" />
          <Button
            size="sm"
            variant="ghost"
            icon={<Terminal className="size-3.5" />}
            onClick={() => info && openPath(info.paths.logsDir)}
          >
            Log files
          </Button>
        </div>
      </Card>
      <Card title="Simulation mode">
        <Row
          title="Simulate generation"
          desc="Runs the full pipeline (queue, progress, encoding, library) with procedural renders and no model weights. Useful for demos, CI and support."
        >
          <Switch disabled={!isTauri} checked={settings.simulationMode} onChange={(v) => save({ simulationMode: v })} />
        </Row>
      </Card>
      <section>
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-fg-3">Logs</h2>
        <LogConsole lines={logs} height={360} />
      </section>
    </>
  );
}
