import type { Insight, InsightLevel, InsightsResponse } from "../../../shared/types";
import { fmtPct } from "../lib/format";
import { Badge, Card, Icon } from "./ui";

const LEVEL: Record<InsightLevel, { dot: string; chip: string; label: string }> = {
  high: { dot: "bg-rage", chip: "bg-rage/10 text-rage ring-rage/20", label: "Critical" },
  medium: { dot: "bg-warn", chip: "bg-warn/10 text-warn ring-warn/20", label: "High" },
  low: { dot: "bg-accent", chip: "bg-accent/10 text-accent ring-accent/20", label: "Low" },
  good: { dot: "bg-good", chip: "bg-good/10 text-good ring-good/20", label: "Working well" },
  info: { dot: "bg-ink-3", chip: "bg-surface text-ink-2 ring-line", label: "Note" },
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
  // Header counts cover page-specific items only; store-wide ones are listed separately.
  const counts = data ? data.insights.filter((i) => i.scope !== "store").reduce((m, i) => ((m[i.level] = (m[i.level] ?? 0) + 1), m), {} as Partial<Record<InsightLevel, number>>) : {};
  return (
    <Card
      title="CRO insights"
      subtitle="Recommendations for this page and device"
      right={
        data && (
          <span className="flex items-center gap-1.5">
            {(counts.high ?? 0) > 0 && <Badge tone="rage">{counts.high} critical</Badge>}
            {(counts.medium ?? 0) > 0 && <Badge tone="warn">{counts.medium} high</Badge>}
          </span>
        )
      }
      className="min-w-0"
    >
      {error && <p className="px-4 py-3 text-sm text-rage">Couldn't load insights: {error}</p>}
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
              <p className="text-[12px] font-medium text-ink-3">Page add-to-cart</p>
              <p className="tabular text-xl font-semibold tracking-tight text-ink">{fmtPct(data.atcRate)}</p>
            </div>
            <div>
              <p className="text-[12px] font-medium text-ink-3">Store average</p>
              <p className="tabular text-xl font-semibold tracking-tight text-ink-2">{data.storeAtcRate === null ? "-" : fmtPct(data.storeAtcRate)}</p>
            </div>
            <p className="col-span-2 text-[11.5px] text-ink-3">
              {data.sessions.toLocaleString()} sessions · confidence:{" "}
              <span className={data.confidence === "high" ? "text-good" : data.confidence === "medium" ? "text-accent" : "text-rage"}>
                {data.confidence}
              </span>
            </p>
          </div>
          {(() => {
            const pageList = data.insights.filter((i) => i.scope !== "store");
            const storeList = data.insights.filter((i) => i.scope === "store");
            const item = (i: Insight) => <InsightItem key={i.id} i={i} active={active} locatable={locatable} onShow={onShow} />;
            return (
              <>
                {storeList.length > 0 && (
                  <p className="border-b border-line px-4 pt-3 pb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">This page</p>
                )}
                <ol className="divide-y divide-line" data-testid="insights-list">
                  {pageList.map(item)}
                  {!pageList.length && (
                    <li className="px-4 py-4 text-[12.5px] leading-relaxed text-ink-3">
                      Nothing on this page stands out from the rest of the store. The issues below show up on every page, so they're fixed in the theme, not here.
                    </li>
                  )}
                </ol>
                {storeList.length > 0 && (
                  <details className="group border-t border-line" open={!pageList.length}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-surface">
                      <span className="min-w-0">
                        <span className="block text-[13px] font-semibold text-ink">Store-wide: fix once in the theme ({storeList.length})</span>
                        <span className="block text-[11.5px] text-ink-3">About the same on every page, so one theme change fixes all of them.</span>
                      </span>
                      <span className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden>
                        ▾
                      </span>
                    </summary>
                    <ol className="divide-y divide-line border-t border-line">{storeList.map(item)}</ol>
                  </details>
                )}
              </>
            );
          })()}
          <p className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-ink-3">
            These recommendations are estimates based on click and scroll data. After making a change, compare the add-to-cart rate over the following days.
          </p>
        </>
      )}
    </Card>
  );
}

function InsightItem({ i, active, locatable, onShow }: { i: Insight; active: string | null; locatable: Set<string>; onShow: (selector: string | null) => void }) {
  const lv = LEVEL[i.level];
  const canShow = !!i.selector && locatable.has(i.selector);
  const isActive = !!i.selector && active === i.selector;
  return (
    <li className={`relative px-4 py-3.5 transition-colors ${isActive ? "bg-accent/[0.06]" : ""}`}>
      <span className={`absolute inset-y-3.5 left-0 w-[2px] rounded-r-full ${lv.dot}`} aria-hidden />
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${lv.chip}`}>{lv.label}</span>
        {i.vsStore && (
          <span className="text-[11.5px] text-ink-3" title="Compared with every page of this store (same device and date range)">
            vs store: <span className={i.scope === "page" ? "font-semibold text-ink-2" : ""}>{i.vsStore}</span>
          </span>
        )}
      </div>
      <p className="text-[13.5px] font-semibold leading-snug text-ink">{i.title}</p>
      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">{i.evidence}</p>
      <p className="mt-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-[12.5px] leading-relaxed text-ink-2">
        <span className="font-semibold text-ink">Recommendation: </span>
        {i.fix}
      </p>
      {i.selector && (
        <button
          type="button"
          disabled={!canShow}
          onClick={() => onShow(isActive ? null : i.selector!)}
          title={canShow ? "Highlight this element on the heatmap" : "This element isn't on the current screenshot"}
          className={`mt-2 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[12px] font-medium transition-colors ${
            isActive ? "border-transparent bg-accent text-[var(--accent-ink)]" : "border-line-strong text-ink-2 hover:bg-surface hover:text-ink"
          } disabled:cursor-not-allowed disabled:opacity-40`}
        >
          {Icon.pin} {isActive ? "Clear highlight" : canShow ? "Show on page" : "Not on screenshot"}
        </button>
      )}
    </li>
  );
}
