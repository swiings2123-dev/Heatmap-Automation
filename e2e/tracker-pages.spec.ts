import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Which storefront pages the tracker reports, and under which page name.
// A fake store is served by request interception; nothing reaches the real collector.
const tracker = readFileSync(path.join(process.cwd(), "dist", "tracker.js"), "utf8");
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: MOBILE_UA });

async function pageNameFor(page: import("@playwright/test").Page, url: string): Promise<string | null> {
  await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  const sent: string[] = [];
  await page.route("https://collector.test/**", async (route) => {
    sent.push(route.request().postData() ?? "");
    await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
  });
  await page.route("https://shop.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><script>window.HEATMAP_ENDPOINT="https://collector.test";</script><script>${tracker}</script></head>
             <body style="height:3000px"><a id="cta" href="#">Shop now</a></body></html>`,
    }),
  );
  await page.goto(url);
  await page.click("#cta");
  await page.evaluate(() => (window as unknown as { __hm?: { flush(): void } }).__hm?.flush());
  await page.waitForTimeout(300);
  const tracked = await page.evaluate(() => !!(window as unknown as { __hm?: unknown }).__hm);
  if (!tracked) return null;
  expect(sent.length).toBeGreaterThan(0);
  return JSON.parse(sent[0]!).page as string;
}

test("home page is tracked as 'home'", async ({ page }) => {
  expect(await pageNameFor(page, "https://shop.test/")).toBe("home");
});

test("product pages are tracked by handle", async ({ page }) => {
  expect(await pageNameFor(page, "https://shop.test/products/Kids-Phone?variant=1")).toBe("kids-phone");
});

test("other pages are not tracked", async ({ page }) => {
  expect(await pageNameFor(page, "https://shop.test/collections/all")).toBeNull();
});
