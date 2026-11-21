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
}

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
  const add = (i: Insight) => out.push(i);
  const storeAtcRate = input.storeAtc.sessions >= 200 ? input.storeAtc.atcSessions / input.storeAtc.sessions : null;
  const confidence = s.sessions >= 300 ? "high" : s.sessions >= 100 ? "medium" : "low";
  const base = { insights: out, sessions: s.sessions, atcRate: s.atcRate, storeAtcRate, confidence } as InsightsResponse;

  if (s.sessions < 30) {
    add({
      id: "low-data",
      level: "info",
      title: "Abhi data bahut kam hai",
      evidence: `Is page par sirf ${s.sessions} sessions (${device}).`,
      fix: "100+ sessions ke baad pointers bharosemand honge. Tab tak koi bada badlav mat karo.",
    });
    return base;
  }
  if (s.sessions < 100) {
    add({
      id: "some-data",
      level: "info",
      title: "Data thoda kam hai, pointers ko andaza samjho",
      evidence: `${s.sessions} sessions. 100+ hone par zyada pakke nateeje.`,
      fix: "Neeche ke pointers dhyan mein rakho, lekin bade badlav se pehle thoda aur data aane do.",
    });
  }

  // One entry per element, from both lists.
  const els = new Map<string, ElementStat>();
  for (const e of [...s.topElements, ...s.frustration]) if (!els.has(e.selector)) els.set(e.selector, e);
  const all = [...els.values()];
  const of = (k: Kind) => all.filter((e) => classify(e, atcLabels) === k);
  const minSignal = (n: number) => Math.max(n, Math.round(s.clicks * 0.01));

  // 1. Benchmark against the store.
  if (storeAtcRate !== null && s.sessions >= 50) {
    if (s.atcRate < storeAtcRate * 0.7)
      add({
        id: "atc-below-store",
        level: "high",
        title: "ATC rate store average se kaafi kam hai",
        evidence: `Is page par ${pct(s.atcRate)} vs store average ${pct(storeAtcRate)} (${device}).`,
        fix: "Neeche ke laal/narangi pointers is page ke liye sabse zaroori hain. Store ke sabse achhe page ka layout aur offer yahan bhi try karo.",
      });
    else if (s.atcRate > storeAtcRate * 1.3)
      add({
        id: "atc-above-store",
        level: "good",
        title: "Ye page store average se behtar convert kar raha hai",
        evidence: `ATC ${pct(s.atcRate)} vs store average ${pct(storeAtcRate)}.`,
        fix: "Is page ki pehli screen, offer aur photos ka tareeka baaki pages par bhi try karo.",
      });
  }

  // 2. Drop-off on the first screen.
  const p25 = s.scroll.find((d) => d.depth === 25)?.pct ?? 0;
  const p50 = s.scroll.find((d) => d.depth === 50)?.pct ?? 0;
  if (p25 < 0.45)
    add({
      id: "first-screen-drop",
      level: p25 < 0.3 ? "high" : "medium",
      title: "Zyada log pehli screen ke baad hi nikal ja rahe hain",
      evidence: `Sirf ${pct(p25)} visitors page ke 25% tak scroll karte hain, yaani ${pct(1 - p25)} upar ke hisse mein hi ruk jaate hain.`,
      fix: "Price, offer, 'Add to cart' aur 2-3 trust points (COD, free delivery, easy return) pehli screen mein rakho. Upar ka banner/hero chhota karo aur sabse achhi photo pehle dikhao.",
    });

  // 3. Is the add-to-cart button seen at all?
  if (layout) {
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
          title: "Bahut log 'Add to cart' button tak pahunchte hi nahi",
          evidence: `Button page par ~${Math.round(main.r.y)}px neeche hai; andazan sirf ${pct(seen)} visitors wahan tak scroll karte hain.`,
          fix: "Neeche chipka hua (sticky) 'Add to cart' bar lagao, ya button ko pehli screen mein le aao.",
          selector: main.selector,
        });
    }
    if (sticky.length) {
      const stickyClicks = sum(sticky.map((x) => els.get(x.selector)).filter((e): e is ElementStat => !!e), (e) => e.clicks);
      const atcClicks = sum(of("atc"), (e) => e.clicks);
      if (atcClicks >= 20 && stickyClicks / atcClicks >= 0.25)
        add({
          id: "sticky-atc-works",
          level: "good",
          title: "Sticky 'Add to cart' bar kaam kar raha hai",
          evidence: `ATC clicks ka ${pct(stickyClicks / atcClicks)} chipke hue bar se aata hai.`,
          fix: "Ise rakho. Baaki pages par bhi lagao jahan ye nahi hai.",
          selector: sticky[0]!.selector,
        });
    }
  }

  // 4. Rage on the buy button.
  const atcEls = of("atc");
  const atcRage = sum(atcEls, (e) => e.rage);
  if (atcRage >= 5) {
    const worst = top(atcEls, (e) => e.rage)!;
    add({
      id: "atc-rage",
      level: "high",
      title: "'Add to cart / Buy now' par log baar-baar daba rahe hain",
      evidence: `${atcRage} rage clicks (sabse zyada: "${name(worst)}", ${worst.rage}).`,
      fix: "Button dabate hi loader ya 'Added ✓' dikhao, page/cart ki speed check karo, aur variant na chuna ho to saaf error dikhao.",
      selector: worst.selector,
    });
  }

  // 5. Photos that don't zoom.
  const imgs = of("image");
  const imgDead = sum(imgs, (e) => e.dead);
  if (imgDead >= minSignal(8)) {
    const worst = top(imgs, (e) => e.dead)!;
    add({
      id: "image-dead",
      level: imgDead >= 30 ? "high" : "medium",
      title: "Photo par tap karne se kuch nahi hota",
      evidence: `Photos/gallery par ${imgDead} dead clicks. Log photo bada karke dekhna chahte hain.`,
      fix: "Photo tap karne par full-screen zoom/gallery khule aur swipe kaam kare.",
      selector: worst.selector,
    });
  }

  // 6. Video that doesn't play.
  const vids = of("video");
  const vidDead = sum(vids, (e) => e.dead);
  if (vidDead >= 5) {
    const worst = top(vids, (e) => e.dead)!;
    add({
      id: "video-dead",
      level: "medium",
      title: "Video tap karne par nahi chalta",
      evidence: `Video par ${vidDead} dead clicks.`,
      fix: "Tap par video play ho, saaf play icon dikhao, ya mute-autoplay rakho.",
      selector: worst.selector,
    });
  }

  // 7. Pack / variant confusion.
  const variants = of("variant");
  const varDead = sum(variants, (e) => e.dead);
  const varRepeat = variants.filter((e) => e.sessions >= 10 && e.clicksPerSession >= 2);
  if (varDead >= minSignal(8) || varRepeat.length) {
    const worst = top(variants, (e) => e.dead + e.rage + (e.clicksPerSession >= 2 ? e.clicks : 0))!;
    add({
      id: "variant-confusion",
      level: "medium",
      title: "Pack/variant chunne mein confusion",
      evidence: varDead
        ? `Options par ${varDead} dead clicks.`
        : `"${name(worst)}" ek visit mein ${worst.clicksPerSession.toFixed(1)} baar dabaya jaata hai.`,
      fix: "Har option par final price aur bachat likho, best-value pehle se select rakho, aur select hone par saaf highlight dikhao.",
      selector: worst.selector,
    });
  }

  // 8. Things that look clickable but aren't (text, badges, cards).
  const fake = all
    .filter((e) => ["other", "offer", "review", "trust"].includes(classify(e, atcLabels)) && e.dead >= minSignal(8))
    .sort((a, b) => b.dead - a.dead)
    .slice(0, 2);
  for (const e of fake) {
    const k = classify(e, atcLabels);
    add({
      id: `fake-click-${e.selector}`,
      level: e.dead >= 25 ? "high" : "medium",
      title: `"${name(e)}" clickable lagta hai par tap karne par kuch nahi hota`,
      evidence: `${e.dead} dead clicks${e.rage ? `, ${e.rage} rage clicks` : ""}.`,
      fix:
        k === "offer"
          ? "Tap par batao offer kya hai (popup/expand), ya isse clickable jaisa look hatao."
          : k === "review"
            ? "Tap par reviews section par le jao."
            : k === "trust"
              ? "Tap par delivery/COD/return ki details dikhao."
              : "Log yahan kuch expect kar rahe hain: ise link/option/expand bana do, ya button jaisa look hatao.",
      selector: e.selector,
    });
  }

  // 9. People looking for reviews.
  const reviews = of("review");
  const reviewReach = sum(reviews, (e) => e.reach);
  if (reviewReach >= 0.03)
    add({
      id: "wants-reviews",
      level: "medium",
      title: "Log reviews/ratings dhoondh rahe hain",
      evidence: `${pct(reviewReach)} visitors ne reviews/stars par tap kiya.`,
      fix: "Star rating aur 2-3 top reviews (photo ke saath) title ke paas aur ATC se upar dikhao.",
      selector: top(reviews, (e) => e.clicks)!.selector,
    });

  // 10. Trust questions (delivery, COD, returns).
  const trust = of("trust");
  const trustReach = sum(trust, (e) => e.reach);
  if (trustReach >= 0.02)
    add({
      id: "wants-trust",
      level: "medium",
      title: "Delivery/COD/return ki jaankari dhoondhi ja rahi hai",
      evidence: `${pct(trustReach)} visitors ne iske liye tap kiya.`,
      fix: "COD, delivery time aur easy return ATC button ke theek neeche icons ke saath likho.",
      selector: top(trust, (e) => e.clicks)!.selector,
    });

  // 11. Quantity being lowered.
  const qty = of("qtyDown");
  const qtyReach = sum(qty, (e) => e.reach);
  if (qtyReach >= 0.02)
    add({
      id: "qty-down",
      level: "medium",
      title: "Log quantity kam kar rahe hain",
      evidence: `${pct(qtyReach)} visitors ne "quantity kam karo" dabaya.`,
      fix: "Default quantity 1 rakho, ya pack aur quantity ki pricing saaf dikhao.",
      selector: top(qty, (e) => e.clicks)!.selector,
    });

  // 12. Offer interest.
  const offers = of("offer").filter((e) => e.dead < e.clicks / 2);
  const offerReach = sum(offers, (e) => e.reach);
  if (offerReach >= 0.03)
    add({
      id: "offer-interest",
      level: "good",
      title: "Offer par log dhyan de rahe hain",
      evidence: `${pct(offerReach)} visitors ne offer par tap kiya ("${name(top(offers, (e) => e.clicks)!)}").`,
      fix: "Is offer ko ATC button ke paas aur bada dikhao, aur checkout tak yaad dilao.",
      selector: top(offers, (e) => e.clicks)!.selector,
    });

  // 13. Photo interest: which picture to lead with.
  const imgClicks = sum(imgs, (e) => e.clicks);
  if (s.clicks >= 50 && imgClicks / s.clicks >= 0.3) {
    const best = top(imgs, (e) => e.clicks)!;
    add({
      id: "photo-interest",
      level: "low",
      title: "Photos is page ka sabse bada interest hain",
      evidence: `${pct(imgClicks / s.clicks)} clicks photos par; sabse zyada "${name(best)}" (${best.clicks}).`,
      fix: `"${name(best)}" ko pehli photo banao, aur real customer photos ya size/scale dikhane wali photo jodo.`,
      selector: best.selector,
    });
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
  if (P.n >= 50 && R.n >= 50 && P.r < R.r * 0.7)
    add({
      id: "ad-mismatch",
      level: "medium",
      title: "Ad se aaye log kam Add to cart karte hain",
      evidence: `Ads: ${pct(P.r)} (${P.n} sessions) vs baaki: ${pct(R.r)} (${R.n} sessions).`,
      fix: "Ad ka message aur page ki pehli screen same rakho: wahi photo, wahi price/offer, wahi baat.",
    });

  // 15. General frustration.
  if (s.rageClicks >= 10 && s.clicks && s.rageClicks / s.clicks > 0.03)
    add({
      id: "rage-high",
      level: "medium",
      title: "Page par frustration zyada hai",
      evidence: `${pct(s.rageClicks / s.clicks)} clicks rage clicks hain (${s.rageClicks}).`,
      fix: "Heatmap par 'Rage + dead' layer on karo aur laal gol ghere wale elements pehle theek karo.",
    });

  // 16. Bottom half rarely seen.
  if (p50 < 0.3 && p25 >= 0.3)
    add({
      id: "bottom-unseen",
      level: "low",
      title: "Page ka neeche ka aadha hissa bahut kam log dekhte hain",
      evidence: `Sirf ${pct(p50)} visitors page ke beech (50%) tak pahunchte hain.`,
      fix: "Reviews, guarantee aur FAQ jaisi zaroori cheezein upar laao; lambi description chhoti karo.",
    });

  if (!out.some((i) => i.level !== "info"))
    add({
      id: "all-good",
      level: "good",
      title: "Koi badi dikkat nahi dikh rahi",
      evidence: `ATC ${pct(s.atcRate)}, ${s.sessions} sessions, rage/dead clicks kam.`,
      fix: "Naye offers ya photos test karo aur 'Clicks per day' se asar dekho.",
    });

  out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  return base;
}
