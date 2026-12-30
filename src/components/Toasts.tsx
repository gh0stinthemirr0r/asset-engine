import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useStore } from "../store";
import { cx } from "./ui";

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[360px] flex-col gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24, transition: { duration: 0.15 } }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="pointer-events-auto flex gap-3 rounded-[14px] border border-line-strong bg-surface/95 p-3 shadow-pop backdrop-blur-xl"
          >
            <div
              className={cx(
                "mt-0.5",
                t.tone === "ok" && "text-ok",
                t.tone === "bad" && "text-bad",
                t.tone === "warn" && "text-warn",
                t.tone === "info" && "text-accent-hi",
              )}
            >
              {t.tone === "ok" ? <CheckCircle2 className="size-4" /> : t.tone === "bad" ? <XCircle className="size-4" /> : t.tone === "warn" ? <AlertTriangle className="size-4" /> : <Info className="size-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-fg">{t.title}</div>
              {t.body && <div className="mt-0.5 line-clamp-3 text-[12px] text-fg-2 select-text">{t.body}</div>}
              {t.action && (
                <button
                  className="mt-1.5 text-[12px] font-semibold text-accent-hi hover:underline"
                  onClick={() => {
                    t.action!.run();
                    dismiss(t.id);
                  }}
                >
                  {t.action.label}
                </button>
              )}
            </div>
            <button aria-label="Dismiss" className="self-start text-fg-3 hover:text-fg" onClick={() => dismiss(t.id)}>
              <X className="size-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
