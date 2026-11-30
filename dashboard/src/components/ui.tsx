import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import type { Theme } from "../lib/theme";

export function Card({
  title,
  subtitle,
  right,
  children,
  className = "",
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  /** kept for older call sites; no visual effect */
  hud?: boolean;
}) {
  return (
    <section className={`card rise rounded-xl ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-xs text-ink-3">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Button({ variant = "default", size = "md", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "ghost"; size?: "sm" | "md" }) {
  const styles = {
    default: "border border-line-strong bg-panel text-ink shadow-[var(--shadow)] hover:bg-surface",
    primary: "bg-accent font-semibold text-[var(--accent-ink)] shadow-[var(--shadow)] hover:brightness-110",
    ghost: "text-ink-2 hover:bg-surface hover:text-ink",
  }[variant];
  const sizes = size === "sm" ? "min-h-7 px-2.5 text-[12.5px]" : "min-h-8 px-3.5 text-[13px]";
  return (
    <button
      type="button"
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${sizes} ${styles} ${className}`}
      {...props}
    />
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg border border-line bg-surface p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[12.5px] font-medium transition-colors duration-150 ${
            value === o.value ? "bg-panel text-ink shadow-[var(--shadow)] ring-1 ring-line" : "text-ink-3 hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select({ label, className = "", children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className={`relative flex min-w-0 shrink-0 items-center text-sm text-ink-2 ${className}`}>
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        className="min-h-8 w-full min-w-0 cursor-pointer truncate rounded-lg border border-line-strong bg-panel px-3 text-[13px] font-medium text-ink shadow-[var(--shadow)] transition-colors hover:bg-surface focus:outline-none"
        {...props}
      >
        {children}
      </select>
    </label>
  );
}

export function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="inline-flex shrink-0 cursor-pointer select-none items-center gap-2 text-[13px] font-medium text-ink-2 transition-colors hover:text-ink">
      <input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "rage" | "dead" | "good" | "warn"; children: ReactNode }) {
  const t = {
    neutral: "bg-surface text-ink-2 ring-line",
    accent: "bg-accent/10 text-accent ring-accent/20",
    rage: "bg-rage/10 text-rage ring-rage/20",
    dead: "bg-dead/10 text-dead ring-dead/20",
    good: "bg-good/10 text-good ring-good/20",
    warn: "bg-warn/10 text-warn ring-warn/20",
  }[tone];
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${t}`}>{children}</span>;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      {icon && <div className="grid size-12 place-items-center rounded-xl border border-line bg-surface text-xl">{icon}</div>}
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      <div className="max-w-md text-sm text-ink-2">{children}</div>
    </div>
  );
}

/** Small inline icons (Lucide-style strokes). */
export const Icon = {
  heatmap: (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="9" cy="10" r="2.5" />
      <circle cx="15.5" cy="15" r="1.6" />
    </svg>
  ),
  pages: (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  ),
  install: (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />
    </svg>
  ),
  refresh: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  ),
  search: (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  ),
  external: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
    </svg>
  ),
  download: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
    </svg>
  ),
  sheet: (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 9h16M4 15h16M10 3v18" />
    </svg>
  ),
  pin: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  ),
};

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  system: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  ),
  dark: (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  ),
};

/** Light / system / dark switch. */
export function ThemeSwitch({ value, onChange }: { value: Theme; onChange: (t: Theme) => void }) {
  const order: Theme[] = ["light", "system", "dark"];
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex shrink-0 rounded-lg border border-line bg-surface p-0.5">
      {order.map((t) => (
        <button
          key={t}
          type="button"
          role="radio"
          aria-checked={value === t}
          aria-label={`${t[0]!.toUpperCase()}${t.slice(1)} theme`}
          title={`${t[0]!.toUpperCase()}${t.slice(1)} theme`}
          onClick={() => onChange(t)}
          className={`grid h-6 w-7 place-items-center rounded-md transition-colors ${value === t ? "bg-panel text-ink shadow-[var(--shadow)] ring-1 ring-line" : "text-ink-3 hover:text-ink"}`}
        >
          {THEME_ICONS[t]}
        </button>
      ))}
    </div>
  );
}
