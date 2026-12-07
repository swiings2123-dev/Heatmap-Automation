// CRO pointers for one product page + device, derived only from click/scroll data.
// Pure function (no I/O) so every rule is unit-testable. Pointers are hypotheses to test,
// not guarantees: each one carries the numbers it is based on.

import type { Device, ElementStat, Insight, InsightLevel, InsightsResponse, LayoutElement, StatsResponse } from "../../../shared/types";

export interface InsightInput {
  stats: StatsResponse;
  device: Device;
  atcLabels: string[];
  /** store-wide sessions / ATC sessions for the same device and range */
  storeAtc: { sessions: number; atcSessions: number };
  /** this page's ATC per traffic source */
  bySource: { source: string; sessions: number; atcSessions: number }[];
  /** active screenshot layout: where elements sit on the page */
  layout: { pageHeight: number; viewportH: number; elements: Record<string, LayoutElement> } | null;
  /** "home" swaps the product-page rules (variants, ATC position...) for home-page ones. Default "product". */
  pageType?: "product" | "home";
  /** The same stats over every page of the store (same device/range), to tell page problems from theme-wide ones. */
  storeStats?: StatsResponse | null;
}

const perSession = (n: number, x: StatsResponse | null) => (x && x.sessions ? n / x.sessions : undefined);
/** Share of sessions that reached a scroll depth (undefined without stats). */
const depth = (x: StatsResponse | null, d: number) => (x ? (x.scroll.find((r) => r.depth === d)?.pct ?? 0) : undefined);
const scopeRank = (i: Insight) => (i.scope === "store" ? 1 : 0);

/** A rule's number on this page and across the store. `bad` says which direction is a problem. */
interface Cmp {
  page: number;
  store: number | undefined;
  bad: "high" | "low";
}

/**
 * Page-specific when this page is clearly worse (or, for good signals, clearly better) than the store;
 * otherwise the same thing happens on every page, which usually means the theme.
 */
function compare({ page, store, bad }: Cmp): Pick<Insight, "scope" | "vsStore"> {
  if (store === undefined || !(store > 0)) return { scope: "page" };
  if (bad === "low") {
    return { scope: page <= store * 0.8 ? "page" : "store", vsStore: `${pct(page)} here vs ${pct(store)} store average` };
  }
  const r = page / store;
  const vsStore =
    r >= 1.15 ? `${r.toFixed(1)}× the store average` : r <= 0.87 ? `lower than the store average (${r.toFixed(1)}×)` : "about the same as the store average";
  return { scope: r >= 1.3 ? "page" : "store", vsStore };
}

/** The tracker files a store's home page under this handle. */
export const HOME_HANDLE = "home";

const LEVEL_ORDER: Record<InsightLevel, number> = { info: 0, high: 1, medium: 2, low: 3, good: 4 };
const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
const short = (s: string, n = 48) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const name = (e: { label: string; selector: string }) => short(e.label || "Unlabelled element");

const sum = (list: ElementStat[], f: (e: ElementStat) => number) => list.reduce((a, e) => a + f(e), 0);
const top = (list: ElementStat[], f: (e: ElementStat) => number) => [...list].sort((a, b) => f(b) - f(a))[0];

type Kind = "atc" | "video" | "image" | "review" | "trust" | "qtyDown" | "variant" | "offer" | "nav" | "other";

const RULES: [Kind, RegExp][] = [
  ["video", /video|youtube|vimeo|\bplay\b/],
  ["qtyDown", /decrease|minus|quantity.*(down|-)/],
  ["review", /review|rating|\bstars?\b|★|testimonial|judge|loox|yotpo/],
  ["trust", /shipping|delivery|\bcod\b|cash on delivery|return|refund|replace|guarantee|warranty|secure|dispatch/],
  ["image", /\bphoto|image|\bimg\b|gallery|media|swiper|slide|thumbnail|thumb|picture|zoom/],
  ["variant", /\bpack\b|\bsize\b|colou?r|variant|swatch|combo|bundle|\bpcs\b|set of|option/],
  ["offer", /% ?off|offer|discount|coupon|\bsave\b|\bfree\b|prepaid|pay online|cashback|\bdeal\b/],
  ["nav", /\bcart\b|\bmenu\b|search|\blogo\b|\bclose\b|account|wishlist|header|drawer|\bhome\b/],
];
const ATC_RE = /add.?to.?(cart|bag)|buy.?(it.?)?now|addtocart|productsubmit|product-form__submit/;

/** What an element is, judged by its visible label first (selectors carry section names like "reviews"). */
export function classify(e: { label: string; selector: string }, atcLabels: string[]): Kind {
  const label = (e.label || "").toLowerCase();
  const sel = (e.selector || "").toLowerCase();
  if (atcLabels.some((l) => label.includes(l)) || ATC_RE.test(label) || ATC_RE.test(sel)) return "atc";
  for (const text of [label, sel]) {
    if (!text) continue;
    for (const [kind, re] of RULES) if (re.test(text)) return kind;
  }
  return "other";
}

/** Share of sessions that scrolled far enough to see a point `y` px down the page. */
function reachAt(y: number, scroll: StatsResponse["scroll"], pageHeight: number, viewportH: number): number {
  if (y <= viewportH * 0.9) return 1; // visible without scrolling
  const f = Math.min(1, y / Math.max(1, pageHeight));
  const pts: [number, number][] = [[0, 1], ...scroll.map((d) => [d.depth / 100, d.pct] as [number, number])];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    if (f <= x1) return y0 + ((y1 - y0) * (f - x0)) / Math.max(1e-9, x1 - x0);
  }
  return pts[pts.length - 1]![1];
}

export function buildInsights(input: InsightInput): InsightsResponse {
  const { stats: s, device, atcLabels, layout } = input;
  const out: Insight[] = [];
  // Store totals to compare with: only when the store has clearly more traffic than this page alone.
  const st = input.storeStats && input.storeStats.sessions >= 200 && input.storeStats.sessions >= s.sessions * 1.5 ? input.storeStats : null;
  const stEls = new Map<string, ElementStat>();
  if (st) for (const e of [...st.topElements, ...st.frustration]) if (!stEls.has(e.selector)) stEls.set(e.selector, e);
  const stOf = (k: Kind) => [...stEls.values()].filter((e) => classify(e, atcLabels) === k);
  const add =(i: Insight, c?: Cmp) => {
    if (st && !i.scope && i.level !== "info") Object.assign(i, c ? compare(c) : { scope: "page" });
    out.push(i);
  };
  const storeAtcRate = input.storeAtc.sessions >= 200 ? input.storeAtc.atcSessions / input.storeAtc.sessions : null;
  const confidence = s.sessions >= 300 ? "high" : s.sessions >= 100 ? "medium" : "low";
  const base = { insights: out, sessions: s.sessions, atcRate: s.atcRate, storeAtcRate, confidence } as InsightsResponse;

  if (s.sessions < 30) {
    add({
      id: "low-data",
      level: "info",
      title: "Not enough data yet",
      evidence: `Only ${s.sessions} sessions on this page (${device}).`,
      fix: "Recommendations become reliable after about 100 sessions. Hold off on major changes until then.",
    });
    return base;
  }
  if (s.sessions < 100) {
    add({
      id: "some-data",
      level: "info",
      title: "Limited data: treat these as early signals",
      evidence: `${s.sessions} sessions so far. Results firm up after 100+.`,
      fix: "Keep the recommendations below in mind, but collect more data before making major changes.",
    });
  }

  // One entry per element, from both lists.
  const els = new Map<string, ElementStat>();
  for (const e of [...s.topElements, ...s.frustration]) if (!els.has(e.selector)) els.set(e.selector, e);
  const all = [...els.values()];
  const of = (k: Kind) => all.filter((e) => classify(e, atcLabels) === k);
  const minSignal = (n: number) => Math.max(n, Math.round(s.clicks * 0.01));
  const home = input.pageType === "home";

  // 1. Benchmark against the store (product pages only: the home page isn't where people add to cart).
  if (!home && storeAtcRate !== null && s.sessions >= 50) {
    if (s.atcRate < storeAtcRate * 0.7)
      add({
        id: "atc-below-store",
        level: "high",
        title: "Add-to-cart rate is well below the store average",
        evidence: `${pct(s.atcRate)} on this page vs ${pct(storeAtcRate)} store average (${device}).`,
        fix: "Start with the critical and high-priority items below. Try the layout and offer from your best-converting page here.",
      });
    else if (s.atcRate > storeAtcRate * 1.3)
      add({
        id: "atc-above-store",
        level: "good",
        title: "This page converts better than the store average",
        evidence: `Add-to-cart ${pct(s.atcRate)} vs ${pct(storeAtcRate)} store average.`,
        fix: "Reuse this page's above-the-fold layout, offer and photo order on other product pages.",
      });
  }

  // 2. Drop-off on the first screen.
  const p25 = depth(s, 25)!;
  const p50 = depth(s, 50)!;
  if (p25 < 0.45)
    add(
      {
      id: "first-screen-drop",
      level: p25 < 0.3 ? "high" : "medium",
      title: home ? "Most visitors leave the home page after the first screen" : "Most visitors leave after the first screen",
      evidence: `Only ${pct(p25)} of visitors scroll past 25% of the page; ${pct(1 - p25)} never get beyond the top section.`,
      fix: home
        ? "Put shop-by-category tiles and bestsellers right below the hero, give the hero one clear Shop now button, and keep the main offer visible."
        : "Put the price, offer, Add to cart and 2–3 trust points (COD, free delivery, easy returns) above the fold. Shrink the hero banner and lead with your strongest photo.",
      },
      { page: p25, store: depth(st, 25), bad: "low" },
    );

  // 3. Is the add-to-cart button seen at all?
  if (layout && !home) {
    const atcLayout = Object.entries(layout.elements)
      .map(([selector, r]) => ({ selector, r, label: r.label || els.get(selector)?.label || "" }))
      .filter((x) => classify({ label: x.label, selector: x.selector }, atcLabels) === "atc");
    const sticky = atcLayout.filter((x) => x.r.fixed);
    const main = atcLayout.filter((x) => !x.r.fixed).sort((a, b) => a.r.y - b.r.y)[0];
    if (main && !sticky.length) {
      const seen = reachAt(main.r.y, s.scroll, layout.pageHeight, layout.viewportH);
      if (seen < 0.6)
        add({
          id: "atc-not-seen",
          level: seen < 0.4 ? "high" : "medium",
          title: "Many visitors never reach the Add to cart button",
          evidence: `The button sits ~${Math.round(main.r.y)}px down the page; an estimated ${pct(seen)} of visitors scroll that far.`,
          fix: "Add a sticky Add to cart bar, or move the button into the first screen.",
          selector: main.selector,
        });
    }
    if (sticky.length) {
      // Every add-to-cart element (sticky ones too, whatever their label classifies as), each counted once.
      const stickyEls = sticky.map((x) => els.get(x.selector)).filter((e): e is ElementStat => !!e);
      const atcAll = new Map([...of("atc"), ...stickyEls].map((e) => [e.selector, e]));
      const stickyClicks = sum(stickyEls, (e) => e.clicks);
      const atcClicks = sum([...atcAll.values()], (e) => e.clicks);
      if (atcClicks >= 20 && stickyClicks / atcClicks >= 0.25)
        add({
          id: "sticky-atc-works",
          level: "good",
          title: "The sticky Add to cart bar is working",
          evidence: `${pct(stickyClicks / atcClicks)} of add-to-cart clicks come from the sticky bar.`,
          fix: "Keep it, and add it to product pages that don't have one yet.",
          selector: sticky[0]!.selector,
          // the bar comes from the theme, so it's the same story on every page that has it
          ...(st ? { scope: "store" as const } : {}),
        });
    }
  }

  // 4. Rage on the buy button.
  const atcEls = of("atc");
  const atcRage = sum(atcEls, (e) => e.rage);
  if (atcRage >= 5) {
    const worst = top(atcEls, (e) => e.rage)!;
    add(
      {
        id: "atc-rage",
        level: "high",
        title: "Visitors are repeatedly tapping Add to cart / Buy now",
        evidence: `${atcRage} rage clicks (most on "${name(worst)}", ${worst.rage}).`,
        fix: "Show a loading state or an \"Added ✓\" confirmation on tap, check page and cart speed, and show a clear message when no variant is selected.",
        selector: worst.selector,
      },
      { page: perSession(atcRage, s)!, store: perSession(sum(stOf("atc"), (e) => e.rage), st), bad: "high" },
    );
  }

  // 5. Photos that don't zoom.
  const imgs = of("image");
  const imgDead = sum(imgs, (e) => e.dead);
  if (imgDead >= minSignal(8)) {
    const worst = top(imgs, (e) => e.dead)!;
    add(
      {
        id: "image-dead",
        level: imgDead >= 30 ? "high" : "medium",
        title: home ? "Tapping a banner or image does nothing" : "Tapping a product photo does nothing",
        evidence: home
          ? `${imgDead} dead clicks on banners and images: visitors expect them to open something.`
          : `${imgDead} dead clicks on photos and the gallery: visitors want a closer look.`,
        fix: home ? "Link every banner, slide and image to its collection or product." : "Open a full-screen zoomable gallery on tap, with swipe between photos.",
        selector: worst.selector,
      },
      { page: perSession(imgDead, s)!, store: perSession(sum(stOf("image"), (e) => e.dead), st), bad: "high" },
    );
  }

  // 6. Video that doesn't play.
  const vids = of("video");
  const vidDead = sum(vids, (e) => e.dead);
  if (vidDead >= 5) {
    const worst = top(vids, (e) => e.dead)!;
    add(
      {
        id: "video-dead",
        level: "medium",
        title: "The video doesn't play on tap",
        evidence: `${vidDead} dead clicks on the video.`,
        fix: "Make the video play on tap, show a clear play icon, or use muted autoplay.",
        selector: worst.selector,
      },
      { page: perSession(vidDead, s)!, store: perSession(sum(stOf("video"), (e) => e.dead), st), bad: "high" },
    );
  }

  // 7. Pack / variant confusion.
  const variants = of("variant");
  const varDead = sum(variants, (e) => e.dead);
  const varRepeat = variants.filter((e) => e.sessions >= 10 && e.clicksPerSession >= 2);
  if (!home && (varDead >= minSignal(8) || varRepeat.length)) {
    const worst = top(variants, (e) => e.dead + e.rage + (e.clicksPerSession >= 2 ? e.clicks : 0))!;
    add(
      {
        id: "variant-confusion",
        level: "medium",
        title: "Visitors seem unsure which pack or variant to pick",
        evidence: varDead
          ? `${varDead} dead clicks on the options.`
          : `"${name(worst)}" is tapped ${worst.clicksPerSession.toFixed(1)} times per visit on average.`,
        fix: "Show the final price and savings on each option, preselect the best-value option, and clearly highlight the selected one.",
        selector: worst.selector,
      },
      varDead ? { page: perSession(varDead, s)!, store: perSession(sum(stOf("variant"), (e) => e.dead), st), bad: "high" } : undefined,
    );
  }

  // 8. Things that look clickable but aren't (text, badges, cards).
  const fake = all
    .filter((e) => ["other", "offer", "review", "trust"].includes(classify(e, atcLabels)) && e.dead >= minSignal(8))
    .sort((a, b) => b.dead - a.dead)
    .slice(0, 2);
  for (const e of fake) {
    const k = classify(e, atcLabels);
    const same = stEls.get(e.selector);
    add(
      {
      id: `fake-click-${e.selector}`,
      level: e.dead >= 25 ? "high" : "medium",
      title: `"${name(e)}" looks clickable but does nothing`,
      evidence: `${e.dead} dead clicks${e.rage ? `, ${e.rage} rage clicks` : ""}.`,
      fix:
        k === "offer"
          ? "Reveal the offer details on tap (popup or expand), or remove the clickable styling."
          : k === "review"
            ? "Scroll to the reviews section on tap."
            : k === "trust"
              ? "Show delivery, COD and return details on tap."
              : "Visitors expect something here: turn it into a link, option or expandable section, or remove the button-like styling.",
      selector: e.selector,
      },
      // the same element (same selector) across the store: a theme badge/bar shows up on every page
      { page: perSession(e.dead, s)!, store: same ? perSession(same.dead, st) : undefined, bad: "high" },
    );
  }

  // 9. People looking for reviews.
  const reviews = of("review");
  const reviewReach = sum(reviews, (e) => e.reach);
  const reach = (k: Kind) => (st ? sum(stOf(k), (e) => e.reach) : undefined);
  if (reviewReach >= 0.03)
    add({
      id: "wants-reviews",
      level: "medium",
      title: "Visitors are looking for reviews and ratings",
      evidence: `${pct(reviewReach)} of visitors tapped reviews or star ratings.`,
      fix: home
        ? "Add a reviews strip (star rating plus 2–3 customer photos) right below the hero, and show ratings on product cards."
        : "Show the star rating and 2–3 top reviews (with photos) near the title, above Add to cart.",
      selector: top(reviews, (e) => e.clicks)!.selector,
    }, { page: reviewReach, store: reach("review"), bad: "high" });

  // 10. Trust questions (delivery, COD, returns).
  const trust = of("trust");
  const trustReach = sum(trust, (e) => e.reach);
  if (trustReach >= 0.02)
    add({
      id: "wants-trust",
      level: "medium",
      title: "Visitors are looking for delivery, COD and return details",
      evidence: `${pct(trustReach)} of visitors tapped for this information.`,
      fix: home
        ? "Show COD, delivery time and easy returns as an icon strip right below the hero, and repeat it on product pages."
        : "List COD, delivery time and easy returns with icons directly below the Add to cart button.",
      selector: top(trust, (e) => e.clicks)!.selector,
    }, { page: trustReach, store: reach("trust"), bad: "high" });

  // 11. Quantity being lowered.
  const qty = of("qtyDown");
  const qtyReach = sum(qty, (e) => e.reach);
  if (!home && qtyReach >= 0.02)
    add({
      id: "qty-down",
      level: "medium",
      title: "Visitors are lowering the quantity",
      evidence: `${pct(qtyReach)} of visitors tapped "decrease quantity".`,
      fix: "Default the quantity to 1, or make pack and quantity pricing clearer.",
      selector: top(qty, (e) => e.clicks)!.selector,
    }, { page: qtyReach, store: reach("qtyDown"), bad: "high" });

  // 12. Offer interest.
  const offers = of("offer").filter((e) => e.dead < e.clicks / 2);
  const offerReach = sum(offers, (e) => e.reach);
  if (offerReach >= 0.03)
    add({
      id: "offer-interest",
      level: "good",
      title: "The offer is getting attention",
      evidence: `${pct(offerReach)} of visitors tapped the offer ("${name(top(offers, (e) => e.clicks)!)}").`,
      fix: home
        ? "Put this offer in the hero or a top banner, and repeat it on product pages and through checkout."
        : "Make this offer bigger and place it next to Add to cart, and repeat it through checkout.",
      selector: top(offers, (e) => e.clicks)!.selector,
    }, { page: offerReach, store: st ? sum(stOf("offer").filter((e) => e.dead < e.clicks / 2), (e) => e.reach) : undefined, bad: "high" });

  // 13. Photo interest: which picture to lead with.
  const imgClicks = sum(imgs, (e) => e.clicks);
  if (!home && s.clicks >= 50 && imgClicks / s.clicks >= 0.3) {
    const best = top(imgs, (e) => e.clicks)!;
    add({
      id: "photo-interest",
      level: "low",
      title: "Photos draw the most interest on this page",
      evidence: `${pct(imgClicks / s.clicks)} of clicks are on photos; the most-tapped is "${name(best)}" (${best.clicks}).`,
      fix: `Make "${name(best)}" the first photo, and add real customer photos or a size/scale shot.`,
      selector: best.selector,
    }, { page: imgClicks / s.clicks, store: st && st.clicks ? sum(stOf("image"), (e) => e.clicks) / st.clicks : undefined, bad: "high" });
  }

  // 14. Ad traffic vs the rest.
  const paid = input.bySource.filter((x) => /facebook|instagram|meta|\bfb\b|\big\b|google|cpc|ads?\b/i.test(x.source));
  const rest = input.bySource.filter((x) => !paid.includes(x));
  const rate = (l: typeof paid) => {
    const n = l.reduce((a, x) => a + x.sessions, 0);
    return { n, r: n ? l.reduce((a, x) => a + x.atcSessions, 0) / n : 0 };
  };
  const P = rate(paid);
  const R = rate(rest);
  if (!home && P.n >= 50 && R.n >= 50 && P.r < R.r * 0.7)
    add({
      id: "ad-mismatch",
      level: "medium",
      title: "Ad traffic adds to cart less often than other traffic",
      evidence: `Ads: ${pct(P.r)} (${P.n} sessions) vs other sources: ${pct(R.r)} (${R.n} sessions).`,
      fix: "Match the first screen to the ad: same photo, same price and offer, same message.",
    });

  // Home page only: how visitors find their way to products.
  if (home) {
    const nav = of("nav");
    const navReach = sum(nav, (e) => e.reach);
    if (navReach >= 0.15)
      add({
        id: "home-nav-heavy",
        level: "medium",
        title: "Many visitors head straight to the menu or search",
        evidence: `${pct(navReach)} of visitors tapped the menu, search or header icons.`,
        fix: "Show your top categories as large tappable tiles and a visible search bar near the top, so visitors find products without opening the menu.",
        selector: top(nav, (e) => e.clicks)!.selector,
      });

    if (s.sessions >= 100 && s.clicksPerVisitor < 0.6)
      add({
        id: "home-low-engagement",
        level: "medium",
        title: "Many visitors don't tap anything on the home page",
        evidence: `${s.clicksPerVisitor.toFixed(2)} clicks per visitor across ${s.sessions} sessions.`,
        fix: "Lead with one clear offer and a Shop now button, and show bestsellers with prices in the first screen.",
      });

    const tapped = all
      .filter((e) => classify(e, atcLabels) !== "nav" && e.clicks >= 10)
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, 3);
    if (tapped.length)
      add({
        id: "home-top-clicks",
        level: "low",
        title: "What home-page visitors tap most",
        evidence: tapped.map((e) => `"${name(e)}" (${e.clicks})`).join(", ") + ".",
        fix: "Keep these near the top and easy to tap. Move sections that get few taps lower, or remove them.",
        selector: tapped[0]!.selector,
      });
  }

  // 15. General frustration.
  if (s.rageClicks >= 10 && s.clicks && s.rageClicks / s.clicks > 0.03)
    add({
      id: "rage-high",
      level: "medium",
      title: "High frustration on this page",
      evidence: `${pct(s.rageClicks / s.clicks)} of clicks are rage clicks (${s.rageClicks}).`,
      fix: "Switch the heatmap to the Rage + dead layer and fix the circled elements first.",
    }, { page: s.rageClicks / s.clicks, store: st && st.clicks ? st.rageClicks / st.clicks : undefined, bad: "high" });

  // 16. Bottom half rarely seen.
  if (p50 < 0.3 && p25 >= 0.3)
    add({
      id: "bottom-unseen",
      level: "low",
      title: "Few visitors see the bottom half of the page",
      evidence: `Only ${pct(p50)} of visitors reach the middle (50%) of the page.`,
      fix: "Move key content such as reviews, guarantees and FAQs higher, and shorten long descriptions.",
    }, { page: p50, store: depth(st, 50), bad: "low" });

  if (!out.some((i) => i.level !== "info"))
    add({
      id: "all-good",
      level: "good",
      title: "No major issues found",
      evidence: `Add-to-cart ${pct(s.atcRate)}, ${s.sessions} sessions, low rage and dead clicks.`,
      fix: "Test new offers or photos and track the impact in Clicks per day.",
    });

  // Page-specific first, theme-wide after; by urgency within each.
  out.sort((a, b) => scopeRank(a) - scopeRank(b) || LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  return base;
}
