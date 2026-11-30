import { memo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ElementStat, StatsResponse } from "../../../shared/types";
import { fmtDec, fmtInt, fmtPct } from "../lib/format";
import { Badge, Card, Segmented } from "./ui";

/** Change vs the previous period. `better` says which direction is good. */
function Delta({ now, prev, kind, better = "up" }: { now: number; prev: number | undefined; kind: "count" | "rate"; better?: "up" | "down" }) {
  if (prev === undefined) return null;
  let diff: number;
  let text: string;
  if (kind === "rate") {
    diff = now - prev;
    if (Math.abs(diff) < 0.0005) return <span className="text-[11.5px] font-medium text-ink-3">no change</span>;
    text = `${(Math.abs(diff) * 100).toFixed(1)} pts`;
  } else {
    if (!prev) return null;
    diff = (now - prev) / prev;
    if (Math.abs(diff) < 0.005) return <span className="text-[11.5px] font-medium text-ink-3">no change</span>;
    text = `${Math.abs(diff * 100).toFixed(Math.abs(diff) < 0.1 ? 1 : 0)}%`;
  }
  const good = better === "up" ? diff > 0 : diff < 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11.5px] font-semibold ${good ? "text-good" : "text-rage"}`} title="vs previous period">
      {diff > 0 ? "▲" : "▼"} {text}
    </span>
  );
}

const share = (n: number, of: number) => (of ? n / of : 0);

function Tile({ label, value, sub, delta, i = 0 }: { label: string; value: string; sub?: string; delta?: React.ReactNode; i?: number }) {
  return (
    <div className="card rise min-w-0 rounded-xl px-4 py-3.5" style={{ animationDelay: `${i * 30}ms` }}>
      <p className="truncate text-[12px] font-medium text-ink-3">{label}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <p className="tabular text-[22px] font-semibold leading-tight tracking-tight text-ink">{value}</p>
        {delta}
      </div>
      {sub && <p className="tabular mt-0.5 truncate text-[11.5px] text-ink-3">{sub}</p>}
    </div>
  );
}

export const StatTiles = memo(function StatTiles({ s, prev }: { s: StatsResponse; prev?: StatsResponse | null }) {
  // Too little traffic in the previous window (e.g. tracking started recently): no comparison.
  const p = prev && prev.sessions >= 30 ? prev : undefined;
  return (
    <div className="grid min-w-0 grid-cols-2 gap-3 @md:grid-cols-3 @6xl:grid-cols-6" data-testid="stat-tiles">
      <Tile i={0} label="Visitors" value={fmtInt(s.visitors)} sub={`${fmtInt(s.sessions)} sessions`} delta={<Delta now={s.visitors} prev={p?.visitors} kind="count" />} />
      <Tile i={1} label="Clicks" value={fmtInt(s.clicks)} delta={<Delta now={s.clicks} prev={p?.clicks} kind="count" />} />
      <Tile i={2} label="Clicks per visitor" value={fmtDec(s.clicksPerVisitor, 1)} delta={<Delta now={s.clicksPerVisitor} prev={p?.clicksPerVisitor} kind="count" />} />
      <Tile
        i={3}
        label="Add-to-cart rate"
        value={fmtPct(s.atcRate)}
        sub={`${fmtInt(s.atcSessions)} of ${fmtInt(s.sessions)} sessions`}
        delta={<Delta now={s.atcRate} prev={p?.atcRate} kind="rate" />}
      />
      <Tile
        i={4}
        label="Rage clicks"
        value={fmtInt(s.rageClicks)}
        sub={s.clicks ? `${fmtPct(share(s.rageClicks, s.clicks))} of clicks` : undefined}
        delta={p && <Delta now={share(s.rageClicks, s.clicks)} prev={share(p.rageClicks, p.clicks)} kind="rate" better="down" />}
      />
      <Tile
        i={5}
        label="Dead clicks"
        value={fmtInt(s.deadClicks)}
        sub={s.clicks ? `${fmtPct(share(s.deadClicks, s.clicks))} of clicks` : undefined}
        delta={p && <Delta now={share(s.deadClicks, s.clicks)} prev={share(p.deadClicks, p.clicks)} kind="rate" better="down" />}
      />
    </div>
  );
});

export const ScrollFunnel = memo(function ScrollFunnel({ s }: { s: StatsResponse }) {
  return (
    <Card title="Scroll depth" subtitle="Share of sessions that reached each point of the page">
      <ul className="space-y-2.5 px-4 py-4">
        {s.scroll.map((d) => {
          const w = Math.max(d.pct * 100, d.pct > 0 ? 1.5 : 0);
          return (
            <li key={d.depth} className="grid grid-cols-[2.75rem_1fr_3rem] items-center gap-3 text-sm">
              <span className="tabular text-xs text-ink-3">{d.depth}%</span>
              <span className="relative h-2 overflow-hidden rounded-full bg-surface" title={`${fmtInt(d.sessions)} sessions`}>
                <span className="block h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${w}%`, opacity: 0.35 + d.pct * 0.65 }} />
              </span>
              <span className="tabular text-right text-[13px] font-semibold text-ink">{fmtPct(d.pct, 0)}</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
});

function ElementRow({ e, onHover, active, right, share: bar }: { e: ElementStat; onHover: (s: string | null) => void; active: boolean; right: React.ReactNode; share?: number }) {
  return (
    <li
      onMouseEnter={() => onHover(e.selector)}
      onMouseLeave={() => onHover(null)}
      className={`relative cursor-default px-4 py-2.5 text-sm transition-colors ${active ? "bg-accent/[0.07]" : "hover:bg-surface"}`}
      title={e.selector}
    >
      {active && <span className="absolute inset-y-1.5 left-0 w-[2px] rounded-r-full bg-accent" aria-hidden />}
      <div className="flex items-center justify-between gap-3">
        <span className={`min-w-0 truncate ${e.label ? "font-medium text-ink" : "italic text-ink-3"}`}>{e.label || "Unlabelled element"}</span>
        <span className="tabular shrink-0 text-[12.5px] text-ink-2">{right}</span>
      </div>
      {bar !== undefined && (
        <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-surface">
          <span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(bar * 100, 2)}%` }} />
        </span>
      )}
    </li>
  );
}

export function TopElements({ s, highlight, onHover }: { s: StatsResponse; highlight: string | null; onHover: (sel: string | null) => void }) {
  const [sort, setSort] = useState<"clicks" | "cps">("clicks");
  const rows = [...s.topElements].sort((a, b) => (sort === "clicks" ? b.clicks - a.clicks : b.clicksPerSession - a.clicksPerSession)).slice(0, 10);
  const max = Math.max(1e-9, ...rows.map((r) => (sort === "clicks" ? r.clicks : r.clicksPerSession)));
  return (
    <Card
      title="Top elements"
      right={<Segmented label="Sort top elements" value={sort} onChange={setSort} options={[{ value: "clicks", label: "Clicks" }, { value: "cps", label: "Per session" }]} />}
    >
      {rows.length ? (
        <ol className="divide-y divide-line">
          {rows.map((e) => (
            <ElementRow
              key={e.selector}
              e={e}
              onHover={onHover}
              active={highlight === e.selector}
              share={(sort === "clicks" ? e.clicks : e.clicksPerSession) / max}
              right={
                sort === "clicks" ? (
                  <>
                    <b className="font-semibold text-ink">{fmtInt(e.clicks)}</b> <span className="text-ink-3">· {fmtPct(e.reach, 0)} of visitors</span>
                  </>
                ) : (
                  <>
                    <b className="font-semibold text-ink">{fmtDec(e.clicksPerSession)}</b> <span className="text-ink-3">· {fmtInt(e.sessions)} sessions</span>
                  </>
                )
              }
            />
          ))}
        </ol>
      ) : (
        <p className="px-4 py-6 text-sm text-ink-3">No clicks in this range.</p>
      )}
    </Card>
  );
}

export function Frustration({ s, highlight, onHover }: { s: StatsResponse; highlight: string | null; onHover: (sel: string | null) => void }) {
  const rows = s.frustration.slice(0, 8);
  return (
    <Card title="Friction points" subtitle="Elements with rage or dead clicks">
      {rows.length ? (
        <>
          <ul className="divide-y divide-line">
            {rows.map((e) => (
              <ElementRow
                key={e.selector}
                e={e}
                onHover={onHover}
                active={highlight === e.selector}
                right={
                  <span className="flex items-center gap-1.5">
                    {e.rage > 0 && <Badge tone="rage">{fmtInt(e.rage)} rage</Badge>}
                    {e.dead > 0 && <Badge tone="dead">{fmtInt(e.dead)} dead</Badge>}
                  </span>
                }
              />
            ))}
          </ul>
          <p className="border-t border-line px-4 py-2.5 text-xs leading-relaxed text-ink-3">
            <b className="font-semibold text-ink-2">Rage</b>: 3+ fast clicks in the same spot. <b className="font-semibold text-ink-2">Dead</b>: a click that did nothing, often a
            non-zoomable image, text that looks like a link, or a broken button.
          </p>
        </>
      ) : (
        <p className="px-4 py-6 text-sm text-ink-3">No rage or dead clicks in this range.</p>
      )}
    </Card>
  );
}

export const ClicksChart = memo(function ClicksChart({ s }: { s: StatsResponse }) {
  const data = s.perDay.map((d) => ({
    ...d,
    label: new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  }));
  return (
    <Card title="Clicks per day">
      <div className="h-48 px-2 py-3">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -18 }} barCategoryGap={3}>
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--ink-3)" }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={16} />
            <YAxis tick={{ fontSize: 11, fill: "var(--ink-3)" }} tickLine={false} axisLine={false} allowDecimals={false} />
            <Tooltip
              cursor={{ fill: "var(--accent)", fillOpacity: 0.06 }}
              contentStyle={{ background: "var(--panel-solid)", border: "1px solid var(--line)", borderRadius: 10, fontSize: 12, color: "var(--ink)", boxShadow: "var(--shadow-lg)" }}
              labelStyle={{ color: "var(--ink-3)", fontSize: 11 }}
              itemStyle={{ color: "var(--ink)" }}
              formatter={(v) => [fmtInt(Number(v)), "Clicks"]}
            />
            <Bar dataKey="clicks" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
});
