import { useEffect, useRef, useState } from "react";
import { rangeFor, withToken, type RangePreset } from "../lib/api";
import { Button, Icon } from "./ui";

const OPTIONS: { range: RangePreset; title: string; hint: string }[] = [
  { range: "today", title: "Daily", hint: "Today so far" },
  { range: "7d", title: "Weekly", hint: "Last 7 days, day by day" },
  { range: "30d", title: "Monthly", hint: "Last 30 days, day by day" },
];

/** Excel link for a range, in the browser's own day boundaries. */
export function reportUrl(range: RangePreset): string {
  const { from, to } = rangeFor(range);
  return withToken(`/api/report.xlsx?range=${range}&from=${from}&to=${to}&tz=${new Date().getTimezoneOffset()}`);
}

/** "Download Excel" button with Daily / Weekly / Monthly options (all stores, all pages). */
export function ExportMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button size="sm" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} data-testid="export-btn">
        {Icon.download}
        Download Excel
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-1.5 w-64 overflow-hidden rounded-xl border border-line bg-[var(--panel-solid)] p-1 shadow-[var(--shadow-lg)]">
          <p className="px-2.5 pb-1 pt-1.5 text-[11.5px] text-ink-3">Clicks, rage and dead clicks for all stores and pages</p>
          {OPTIONS.map((o) => (
            <a
              key={o.range}
              role="menuitem"
              href={reportUrl(o.range)}
              download
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface"
              data-testid={`export-${o.range}`}
            >
              <span className="text-good">{Icon.sheet}</span>
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-ink">{o.title}</span>
                <span className="block text-[11.5px] text-ink-3">{o.hint}</span>
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
