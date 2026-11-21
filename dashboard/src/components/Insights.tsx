import type { InsightLevel, InsightsResponse } from "../../../shared/types";
import { fmtPct } from "../lib/format";
import { Card } from "./ui";

const LEVEL: Record<InsightLevel, { dot: string; chip: string; label: string }> = {
  high: { dot: "bg-rage", chip: "bg-rage/15 text-rage", label: "Zaroori" },
  medium: { dot: "bg-accent", chip: "bg-accent/15 text-accent", label: "Dhyan do" },
  low: { dot: "bg-[#ffd23d]", chip: "bg-[#ffd23d]/15 text-ink-2", label: "Chhota" },
  good: { dot: "bg-good", chip: "bg-good/15 text-good", label: "Achha" },
  info: { dot: "bg-ink-3", chip: "bg-surface text-ink-2", label: "Note" },
};

/** CRO pointers for the current page+device, next to the screenshot. */
export function InsightsPanel({
  data,
  error,
  active,
  locatable,
  onShow,
}: {
  data: InsightsResponse | null;
  error: string | null;
  active: string | null;
  /** selectors that can be highlighted on the current screenshot */
  locatable: Set<string>;
  onShow: (selector: string | null) => void;
}) {
  const counts = data ? data.insights.reduce((m, i) => ((m[i.level] = (m[i.level] ?? 0) + 1), m), {} as Partial<Record<InsightLevel, number>>) : {};
  return (
    <Card
      title="CRO Insights"
      right={
        data && (
          <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-ink-3">
            {(counts.high ?? 0) > 0 && <span className="rounded-full bg-rage/15 px-1.5 text-rage">{counts.high} zaroori</span>}
            {(counts.medium ?? 0) > 0 && <span className="rounded-full bg-accent/15 px-1.5 text-accent">{counts.medium}</span>}
          </span>
        )
      }
      className="min-w-0"
    >
      {error && <p className="px-4 py-3 text-sm text-rage">Insights load nahi hue: {error}</p>}
      {!data && !error && (
        <div className="space-y-2 p-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-20 rounded-xl" />
          ))}
        </div>
      )}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3" data-testid="insights-summary">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">Is page ka ATC</p>
              <p className="tabular font-display text-xl font-bold text-ink">{fmtPct(data.atcRate)}</p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">Store average</p>
              <p className="tabular font-display text-xl font-bold text-ink-2">{data.storeAtcRate === null ? "-" : fmtPct(data.storeAtcRate)}</p>
            </div>
            <p className="col-span-2 font-mono text-[10.5px] text-ink-3">
              {data.sessions.toLocaleString()} sessions · bharosa:{" "}
              <span className={data.confidence === "high" ? "text-good" : data.confidence === "medium" ? "text-accent" : "text-rage"}>
                {data.confidence === "high" ? "zyada" : data.confidence === "medium" ? "theek" : "kam"}
              </span>
            </p>
          </div>
          <ol className="divide-y divide-line" data-testid="insights-list">
            {data.insights.map((i) => {
              const lv = LEVEL[i.level];
              const canShow = !!i.selector && locatable.has(i.selector);
              const isActive = !!i.selector && active === i.selector;
              return (
                <li key={i.id} className={`relative px-4 py-3 transition-colors ${isActive ? "bg-accent/10" : ""}`}>
                  <span className={`absolute inset-y-3 left-0 w-[3px] rounded-r-full ${lv.dot}`} aria-hidden />
                  <div className="mb-1 flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${lv.chip}`}>{lv.label}</span>
                  </div>
                  <p className="text-[13.5px] font-semibold leading-snug text-ink">{i.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-3">{i.evidence}</p>
                  <p className="mt-2 rounded-lg bg-surface px-2.5 py-2 text-xs leading-relaxed text-ink-2">
                    <span className="font-semibold text-ink">Kya karein: </span>
                    {i.fix}
                  </p>
                  {i.selector && (
                    <button
                      type="button"
                      disabled={!canShow}
                      onClick={() => onShow(isActive ? null : i.selector!)}
                      title={canShow ? "Heatmap par ye element highlight karo" : "Ye element is screenshot par nahi mila"}
                      className={`mt-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        isActive ? "border-transparent bg-hot text-[#1a0a02]" : "border-line text-ink-2 hover:border-accent hover:text-accent"
                      } disabled:cursor-not-allowed disabled:opacity-40`}
                    >
                      📍 {isActive ? "Highlight hata do" : canShow ? "Page par dikhao" : "Screenshot par nahi mila"}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-ink-3">
            Ye pointers click data par based andaze hain. Badlav karke kuch din baad ATC rate compare karo.
          </p>
        </>
      )}
    </Card>
  );
}
