import { describe, expect, it } from "vitest";
import type { ElementStat, StatsResponse } from "../shared/types";
import { buildInsights, classify, type InsightInput } from "../server/src/lib/insights";

const ATC = ["add to cart", "buy now", "add to bag", "buy it now"];
const el = (label: string, over: Partial<ElementStat> = {}): ElementStat => ({
  selector: `#${label.replace(/\W+/g, "-")}`,
  label,
  clicks: 20,
  sessions: 15,
  reach: 0.01,
  clicksPerSession: 1.3,
  rage: 0,
  dead: 0,
  ...over,
});
const stats = (over: Partial<StatsResponse> = {}): StatsResponse => ({
  clicks: 1000,
  sessions: 1000,
  visitors: 900,
  clicksPerVisitor: 1.1,
  rageClicks: 0,
  deadClicks: 0,
  atcClicks: 100,
  atcSessions: 100,
  atcRate: 0.1,
  scroll: [
    { depth: 25, sessions: 700, pct: 0.7 },
    { depth: 50, sessions: 500, pct: 0.5 },
    { depth: 75, sessions: 400, pct: 0.4 },
    { depth: 100, sessions: 300, pct: 0.3 },
  ],
  topElements: [],
  frustration: [],
  perDay: [],
  sources: [],
  ...over,
});
const input = (over: Partial<InsightInput> = {}): InsightInput => ({
  stats: stats(),
  device: "mobile",
  atcLabels: ATC,
  storeAtc: { sessions: 5000, atcSessions: 500 },
  bySource: [],
  layout: null,
  ...over,
});
const ids = (i: InsightInput) => buildInsights(i).insights.map((x) => x.id);

describe("CRO insights", () => {
  it("classifies common Shopify elements", () => {
    expect(classify({ label: "Add to cart", selector: "#x" }, ATC)).toBe("atc");
    expect(classify({ label: "Photo 3", selector: "div.media" }, ATC)).toBe("image");
    expect(classify({ label: "video", selector: "div" }, ATC)).toBe("video");
    expect(classify({ label: "Decrease quantity", selector: "button" }, ATC)).toBe("qtyDown");
    expect(classify({ label: "Free delivery & COD", selector: "p" }, ATC)).toBe("trust");
    expect(classify({ label: "Pack of 2", selector: "label" }, ATC)).toBe("variant");
    // label wins over section names in the selector
    expect(classify({ label: "div.media-swiper", selector: '[id$="__reviews_x"] > div.media-swiper' }, ATC)).toBe("image");
    expect(classify({ label: "Cart 4 Total items in cart: 4", selector: "a.header__icon" }, ATC)).toBe("nav");
  });

  it("only says 'too little data' below 30 sessions", () => {
    const r = buildInsights(input({ stats: stats({ sessions: 12 }) }));
    expect(r.insights.map((x) => x.id)).toEqual(["low-data"]);
    expect(r.confidence).toBe("low");
  });

  it("benchmarks the page against the store", () => {
    expect(ids(input({ stats: stats({ atcRate: 0.05 }) }))).toContain("atc-below-store");
    expect(ids(input({ stats: stats({ atcRate: 0.2 }) }))).toContain("atc-above-store");
    expect(ids(input({ storeAtc: { sessions: 50, atcSessions: 5 }, stats: stats({ atcRate: 0.01 }) }))).not.toContain("atc-below-store");
  });

  it("flags first-screen drop-off by severity", () => {
    const r = buildInsights(input({ stats: stats({ scroll: [25, 50, 75, 100].map((d) => ({ depth: d as 25, sessions: 0, pct: d === 25 ? 0.25 : 0.1 })) }) }));
    expect(r.insights.find((i) => i.id === "first-screen-drop")?.level).toBe("high");
  });

  it("finds dead clicks on photos, video, fake-clickable text and rage on the buy button", () => {
    const r = ids(
      input({
        stats: stats({
          rageClicks: 40,
          frustration: [
            el("Photo 2", { dead: 30 }),
            el("video", { dead: 9 }),
            el("Two Evil Eye Necklace | Divine Protector", { dead: 58, rage: 10 }),
            el("Buy it now", { rage: 12 }),
          ],
        }),
      }),
    );
    expect(r).toEqual(expect.arrayContaining(["image-dead", "video-dead", "atc-rage", "fake-click-#Two-Evil-Eye-Necklace-Divine-Protector"]));
  });

  it("warns when the add-to-cart button is below what most visitors scroll to, unless it's sticky", () => {
    const layout = { pageHeight: 6000, viewportH: 800, elements: { "#atc": { x: 0, y: 3000, w: 300, h: 50, label: "Add to cart" } } };
    expect(ids(input({ layout }))).toContain("atc-not-seen");
    const withSticky = { ...layout, elements: { ...layout.elements, "#sticky": { x: 0, y: 700, w: 300, h: 50, fixed: true, label: "Add to cart" } } };
    expect(ids(input({ layout: withSticky }))).not.toContain("atc-not-seen");
    const highUp = { ...layout, elements: { "#atc": { x: 0, y: 500, w: 300, h: 50, label: "Add to cart" } } };
    expect(ids(input({ layout: highUp }))).not.toContain("atc-not-seen");
  });

  it("compares ad traffic with the rest", () => {
    const bySource = [
      { source: "facebook", sessions: 400, atcSessions: 20 },
      { source: "direct", sessions: 200, atcSessions: 30 },
    ];
    expect(ids(input({ bySource }))).toContain("ad-mismatch");
  });

  it("puts the most urgent pointers first and gives selectors to highlight", () => {
    const r = buildInsights(input({ stats: stats({ atcRate: 0.04, frustration: [el("Photo 1", { dead: 12 })] }) }));
    expect(r.insights[0]!.level).toBe("high");
    expect(r.insights.find((i) => i.id === "image-dead")?.selector).toBe("#Photo-1");
  });

  it("says so when nothing stands out", () => {
    expect(ids(input())).toEqual(["all-good"]);
  });
});
