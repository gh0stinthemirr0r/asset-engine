import { useEffect, useRef, useState } from "react";
import { Columns3, X, LoaderCircle } from "lucide-react";
import { api, toAppError } from "../../lib/api";
import { axes, suggested, variations } from "../../lib/variations";
import type { EstimateView, GenerationRequest, ModelView } from "../../lib/types";
import { useStore } from "../../store";
import { levelLabel } from "../../lib/format";

type Trial = { value: number; request: GenerationRequest; estimate: EstimateView };
export function Variations({ model, onClose }: { model: ModelView; onClose: () => void }) {
  const d = useRef<HTMLDialogElement>(null);
  const [req] = useState(() => {
    const r = useStore.getState().buildRequest()!;
    return { ...r, seed: r.seed ?? Math.floor(Math.random() * 4294967296) };
  });
  const [available] = useState(() => axes(model, req));
  const [axis, choose] = useState(available[0]);
  const [values, change] = useState(() => suggested(axis));
  const [results, update] = useState<Trial[]>([]);
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    const modal = d.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const trials = variations(req, axis, values);
        const estimates = await Promise.all(trials.map(async (t) => ({ ...t, estimate: await api.estimate(t.request) })));
        if (active) update(estimates);
      } catch (e) {
        if (active) report(toAppError(e).message);
      }
    }, 175);
    return () => {
      window.clearTimeout(timeout);
      active = false;
    };
  }, [axis, values, req]);
  function reset(value: string) {
    update([]);
    report("");
    change(value);
  }
  const canSubmit = results.length >= 2 && results.every((t) => t.estimate.plan.fits) && !busy;
  const submit = async () => {
    if (!canSubmit) return;
    wait(true);
    const s = useStore.getState();
    let count = 0;
    try {
      for (const t of results) {
        const jobs = await api.submit(t.request);
        count += jobs.length;
        useStore.setState((st) => ({ jobs: { ...st.jobs, ...Object.fromEntries(jobs.map((j) => [j.id, j])) } }));
      }
      s.focusAsset(null);
      s.toast({
        tone: "ok",
        title: count + " variations queued",
        body: "Select two results in Library to compare them.",
        action: { label: "Queue", run: () => s.setView("queue") },
      });
    } catch (e) {
      s.toast({ tone: "bad", title: count + " of " + results.length + " variations queued", body: toAppError(e).message });
    } finally {
      onClose();
    }
  };
  return (
    <dialog
      className="test-variants"
      ref={d}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="flex items-center gap-2">
        <Columns3 size={18} className="text-accent-hi" />
        <h2 className="flex-1 text-base font-semibold">Compare variations</h2>
        <button title="Close" className="icon-button" disabled={busy} onClick={onClose}>
          <X size={17} />
        </button>
      </div>
      <p className="mb-5 mt-2 text-xs leading-relaxed text-fg-2">
        Queue one output per value using {model.name}.{" "}
        {axis.id === "seed"
          ? "Only the seed will change."
          : req.voice
            ? "Each take uses the same script."
            : "The prompt and seed (" + req.seed + ") stay the same."}
      </p>
      <div className="flex flex-wrap gap-3">
        <label className="text-xs">
          Parameter
          <select
            className="block"
            disabled={busy}
            value={axis.id}
            onChange={(e) => {
              const a = available.find((opt) => opt.id === e.target.value)!;
              choose(a);
              reset(suggested(a));
            }}
          >
            {available.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex-1 text-xs">
          Values
          <input
            className="block w-full"
            aria-label="Variation values"
            disabled={busy}
            value={values}
            onChange={(e) => reset(e.target.value)}
          />
        </label>
      </div>
      <div className="my-4 rounded-lg bg-surface p-3">
        {results.map(({ value, estimate: { plan } }) => (
          <div className="flex items-center justify-between gap-3 py-2 text-xs" key={value}>
            <strong className="flex-1 text-accent-hi">{value}</strong>
            <span className="text-fg-2">{model.adapter === "kokoro" ? "CPU" : levelLabel[plan.level]}</span>
            <span className={plan.fits ? "text-ok" : "text-bad"}>
              {plan.fits ? "Fits" : "Over budget"} · {plan.estimate.peakGb.toFixed(1)} GB
            </span>
          </div>
        ))}
        {error && (
          <span role="alert" className="text-warn">
            {error}
          </span>
        )}
        {!results.length && !error && <span className="text-fg-2">Checking memory…</span>}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-fg-3">2–4 values · separate with commas</span>
        <button className="render-button" disabled={!canSubmit} onClick={submit}>
          {busy && <LoaderCircle size={16} className="spin" />}Queue variations
        </button>
      </div>
    </dialog>
  );
}
