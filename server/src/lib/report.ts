// Turns the grouped counts into the three sheets of the Excel download.

import type { ReportCounts, ReportData } from "../storage/types";
import type { Cell, Sheet } from "./xlsx";

export type ReportRange = "today" | "7d" | "30d";
export const RANGE_LABEL: Record<ReportRange, string> = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" };

const host = (s: string) => s.replace(/^www\./, "");
const rate = (n: number, of: number): Cell => ({ v: of ? n / of : 0, pct: true });
const metrics = (r: ReportCounts): Cell[] => [
  r.clicks,
  r.rage,
  r.dead,
  rate(r.rage, r.clicks),
  rate(r.dead, r.clicks),
  r.sessions,
  r.visitors,
  r.atcSessions,
  rate(r.atcSessions, r.sessions),
];
const METRIC_HEAD = ["Clicks", "Rage clicks", "Dead clicks", "Rage %", "Dead %", "Sessions", "Visitors", "Add-to-cart sessions", "Add-to-cart rate"];
const METRIC_W = [10, 12, 12, 9, 9, 10, 10, 20, 16];

export function reportSheets(data: ReportData, meta: { range: ReportRange; fromLabel: string; toLabel: string; generatedLabel: string }): Sheet[] {
  const total = data.byStore.reduce<ReportCounts>(
    (t, r) => ({
      clicks: t.clicks + r.clicks,
      rage: t.rage + r.rage,
      dead: t.dead + r.dead,
      sessions: t.sessions + r.sessions,
      visitors: t.visitors + r.visitors,
      atcSessions: t.atcSessions + r.atcSessions,
    }),
    { clicks: 0, rage: 0, dead: 0, sessions: 0, visitors: 0, atcSessions: 0 },
  );
  const summary: Sheet = {
    name: "Summary",
    widths: [22, ...METRIC_W],
    rows: [
      ["Store", ...METRIC_HEAD],
      ...(data.byStore.length ? [] : [["No data in this period"]]),
      ...data.byStore.map((r) => [host(r.store), ...metrics(r)]),
      ...(data.byStore.length > 1 ? [["All stores", ...metrics(total)]] : []),
      [],
      ["Report", `Heatmap report: ${RANGE_LABEL[meta.range]}`],
      ["Period", `${meta.fromLabel} to ${meta.toLabel}`],
      ["Generated", meta.generatedLabel],
      ["Note", "Rage = 3+ fast clicks in one spot. Dead = a click that changed nothing. Sessions and visitors are unique per store."],
    ],
  };
  const daily: Sheet = {
    name: "Daily",
    widths: [12, 22, ...METRIC_W],
    rows: [["Date", "Store", ...METRIC_HEAD], ...data.byDay.map((r) => [r.day, host(r.store), ...metrics(r)])],
  };
  const pages: Sheet = {
    name: "Pages",
    widths: [18, 46, 10, ...METRIC_W],
    rows: [["Store", "Page", "Device", ...METRIC_HEAD], ...data.byPage.map((r) => [host(r.store), r.handle, r.device, ...metrics(r)])],
  };
  return [summary, daily, pages];
}
