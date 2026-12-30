import clsx from "clsx";
import { Loader2 } from "lucide-react";
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export const cx = clsx;

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  trailing?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading, icon, trailing, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-[10px] font-medium whitespace-nowrap transition-[background,color,box-shadow,filter,opacity] duration-150 select-none",
        "disabled:opacity-45 disabled:cursor-not-allowed",
        size === "sm" && "h-7 px-2.5 text-[12px]",
        size === "md" && "h-8.5 px-3.5 text-[13px]",
        size === "lg" && "h-11 px-5 text-[14px]",
        variant === "primary" && "btn-primary",
        variant === "secondary" && "bg-surface-2 text-fg border border-line hover:bg-surface-3 hover:border-line-strong",
        variant === "ghost" && "text-fg-2 hover:text-fg hover:bg-surface-2",
        variant === "subtle" && "bg-mode-soft text-mode hover:brightness-110",
        variant === "danger" && "bg-bad-soft text-bad border border-[color-mix(in_oklab,var(--bad)_25%,transparent)] hover:brightness-110",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 spin" /> : icon}
      {children}
      {trailing}
    </button>
  );
});

export function IconButton({
  label,
  children,
  className,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex size-8 items-center justify-center rounded-[9px] text-fg-2 transition-colors duration-150",
        "hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:pointer-events-none",
        active && "bg-mode-soft text-mode",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = "md",
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean; title?: string }[];
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div className={cx("inline-flex rounded-[11px] bg-surface-2 p-[3px] border border-line", className)} role="radiogroup">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cx(
              "relative inline-flex flex-1 items-center justify-center gap-1.5 rounded-[8px] font-medium transition-all duration-150 whitespace-nowrap",
              size === "sm" ? "h-6.5 px-2.5 text-[11.5px]" : "h-7.5 px-3 text-[12.5px]",
              active ? "bg-surface-3 text-fg shadow-[0_1px_2px_rgb(0_0_0/0.35),0_0_0_1px_var(--line-strong)]" : "text-fg-3 hover:text-fg-2",
              o.disabled && "opacity-40 cursor-not-allowed",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <input
      type="range"
      className={cx("range", className)}
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ ["--pct" as string]: `${pct}%` }}
      onChange={(e) => onChange(Number(e.target.value))}
      {...rest}
    />
  );
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200",
        checked ? "bg-mode" : "bg-surface-3",
        disabled && "opacity-40 cursor-not-allowed",
      )}
    >
      <span
        className={cx(
          "inline-block size-4 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.4)] transition-transform duration-200",
          checked ? "translate-x-[18px]" : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
  icon,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "cyan" | "ok" | "warn" | "bad" | "mode";
  className?: string;
  icon?: ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-[6px] px-1.5 h-5 text-[10.5px] font-semibold tracking-wide uppercase whitespace-nowrap",
        tone === "neutral" && "bg-surface-3 text-fg-2",
        tone === "accent" && "bg-accent-soft text-accent-hi",
        tone === "cyan" && "bg-cyan-soft text-cyan",
        tone === "mode" && "bg-mode-soft text-mode",
        tone === "ok" && "bg-ok-soft text-ok",
        tone === "warn" && "bg-warn-soft text-warn",
        tone === "bad" && "bg-bad-soft text-bad",
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}

export function Label({ children, hint, right }: { children: ReactNode; hint?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2">
      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">
        {children}
        {hint && <span className="ml-1.5 normal-case tracking-normal font-normal text-fg-3/80">{hint}</span>}
      </span>
      {right}
    </div>
  );
}

export function Section({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("px-4 py-4 border-b border-line last:border-b-0", className)}>
      <Label right={right}>{title}</Label>
      {children}
    </section>
  );
}

export function ProgressBar({ value, className, tone = "mode", indeterminate }: { value: number; className?: string; tone?: "mode" | "ok" | "bad" | "warn"; indeterminate?: boolean }) {
  return (
    <div className={cx("relative h-1.5 overflow-hidden rounded-full bg-surface-3", className)}>
      <div
        className={cx(
          "absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ease-out overflow-hidden",
          tone === "mode" && "bg-mode",
          tone === "ok" && "bg-ok",
          tone === "bad" && "bg-bad",
          tone === "warn" && "bg-warn",
          (indeterminate || (value > 0 && value < 1)) && "shimmer",
        )}
        style={{ width: `${indeterminate ? 100 : Math.max(0, Math.min(1, value)) * 100}%`, opacity: indeterminate ? 0.5 : 1 }}
      />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("size-4 spin text-fg-3", className)} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-line-strong bg-surface-2 px-1 font-mono text-[10px] text-fg-3">
      {children}
    </kbd>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-3 py-16 px-6">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-2 border border-line text-fg-3">{icon}</div>
      <div className="text-[14px] font-semibold text-fg">{title}</div>
      {body && <div className="max-w-sm text-fg-3 text-[12.5px]">{body}</div>}
      {action}
    </div>
  );
}

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cx(
        "h-8.5 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-[13px] text-fg placeholder:text-fg-3",
        "focus:border-[color-mix(in_oklab,var(--mode)_55%,transparent)] focus:outline-none transition-colors",
        className,
      )}
      {...rest}
    />
  );
}

export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  className,
  suffix,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (!isFinite(n)) return setText(String(value));
    let v = step >= 1 ? Math.round(n/step)*step : +n.toFixed(3);
    if (min != null) v = Math.max(min, v);
    if (max != null) v = Math.min(max, v);
    onChange(v);
    setText(String(v));
  };
  return (
    <div className={cx("relative", className)}>
      <input
        inputMode="decimal"
        className="h-7 w-full rounded-[8px] border border-line bg-surface-2 pl-2 pr-6 text-right font-mono text-[12px] text-fg tabular focus:outline-none focus:border-[color-mix(in_oklab,var(--mode)_55%,transparent)]"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "ArrowUp") onChange(Math.min(max ?? Infinity, +(value + step).toFixed(4)));
          if (e.key === "ArrowDown") onChange(Math.max(min ?? -Infinity, +(value - step).toFixed(4)));
        }}
      />
      {suffix && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10.5px] text-fg-3">{suffix}</span>}
    </div>
  );
}

/** Lightweight popover anchored below its trigger; closes on outside click / Escape. */
function sameBox(a: CSSProperties, b: CSSProperties) {
  const keys = ["left", "top", "bottom", "maxWidth", "maxHeight", "visibility"] as const;
  return keys.every((k) => a[k] === b[k]);
}

/** Floating panel anchored to its trigger. It renders in a portal so no
 *  `overflow-hidden` ancestor can clip it, stays inside the window (shifting
 *  sideways and flipping above/below as needed) and carries the trigger's
 *  `data-mode` so mode colors still apply. */
export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  align = "left",
  side = "bottom",
  className,
}: {
  trigger: ReactNode;
  children: ReactNode;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  align?: "left" | "right";
  side?: "top" | "bottom";
  className?: string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const [mode, setMode] = useState<string | undefined>();
  const placeRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => !!t && (anchor.current?.contains(t as Node) || panel.current?.contains(t as Node));
    const onDown = (e: MouseEvent) => {
      if (!inside(e.target)) onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOpenChange(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    if (!open) {
      setStyle({ visibility: "hidden" });
      return;
    }
    setMode(anchor.current?.closest<HTMLElement>("[data-mode]")?.dataset.mode);
    const MARGIN = 8;
    const GAP = 6;
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const p = panel.current;
      if (!a || !p) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(p.offsetWidth, vw - 2 * MARGIN);
      const preferred = align === "right" ? a.right - width : a.left;
      const left = Math.max(MARGIN, Math.min(preferred, vw - MARGIN - width));
      const above = a.top - GAP - MARGIN;
      const below = vh - a.bottom - GAP - MARGIN;
      const need = Math.min(p.scrollHeight, 260);
      const up = side === "top" ? above >= need || above >= below : !(below >= need || below >= above);
      const next: CSSProperties = up
        ? { left, bottom: vh - a.top + GAP, maxWidth: vw - 2 * MARGIN, maxHeight: above }
        : { left, top: a.bottom + GAP, maxWidth: vw - 2 * MARGIN, maxHeight: below };
      // Only update on a real move, so re-placing after each render can't loop.
      setStyle((prev) => (sameBox(prev, next) ? prev : next));
    };
    placeRef.current = place;
    place();
    const ro = new ResizeObserver(place);
    if (panel.current) ro.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, align, side]);

  // Content changes can move the trigger (e.g. a growing composer); re-anchor.
  useLayoutEffect(() => {
    if (open) placeRef.current();
  });

  return (
    <div className="relative" ref={anchor}>
      {trigger}
      {open &&
        createPortal(
          <div
            ref={panel}
            data-mode={mode}
            style={style}
            className={cx("fixed z-[100] overflow-y-auto rounded-[14px] border border-line-strong bg-surface p-1.5 text-fg shadow-pop", className)}
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function Meter({ value, max, className, danger = 0.92 }: { value: number; max: number; className?: string; danger?: number }) {
  const r = max > 0 ? value / max : 0;
  return (
    <div className={cx("relative h-1.5 overflow-hidden rounded-full bg-surface-3", className)}>
      <div
        className={cx("absolute inset-y-0 left-0 rounded-full transition-[width] duration-500", r > danger ? "bg-bad" : r > 0.78 ? "bg-warn" : "bg-mode")}
        style={{ width: `${Math.min(1, r) * 100}%` }}
      />
    </div>
  );
}
