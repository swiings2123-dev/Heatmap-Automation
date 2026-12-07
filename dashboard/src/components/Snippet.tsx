import { useState } from "react";
import { Button, Card } from "./ui";

const KEY = "hm_endpoint";

/** Theme snippet: loads the tracker on product pages and the home page. */
export function snippetFor(endpoint: string) {
  const base = endpoint.replace(/\/+$/, "");
  return `<script>
(function(){var p=location.pathname;if(p!=="/"&&p.indexOf("/products/")<0)return;var e="${base}";window.HEATMAP_ENDPOINT=e;var s=document.createElement("script");s.src=e+"/tracker.js";s.async=true;document.head.appendChild(s)})();
</script>`;
}

export function SnippetBox({ endpoint }: { endpoint: string }) {
  const [copied, setCopied] = useState(false);
  const code = snippetFor(endpoint);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-line bg-[#0f1014] p-4 pr-24 font-mono text-xs leading-relaxed text-[#d4d6dd]" data-testid="snippet">
        {code}
      </pre>
      <Button
        className="absolute right-2 top-2" size="sm"
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "✓ Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function SnippetTab({ publicUrl }: { publicUrl: string }) {
  const [endpoint, setEndpoint] = useState(() => {
    try {
      return localStorage.getItem(KEY) || publicUrl;
    } catch {
      return publicUrl;
    }
  });
  const [test, setTest] = useState<{ state: "idle" | "testing" | "ok" | "fail"; msg?: string }>({ state: "idle" });

  const save = (v: string) => {
    setEndpoint(v);
    setTest({ state: "idle" });
    try {
      localStorage.setItem(KEY, v);
    } catch {}
  };

  async function testConnection() {
    setTest({ state: "testing" });
    const base = endpoint.replace(/\/+$/, "");
    try {
      const t0 = performance.now();
      const res = await fetch(`${base}/api/health`, { cache: "no-store" });
      const js = res.ok ? await res.json() : null;
      const tr = await fetch(`${base}/tracker.js`, { cache: "no-store" });
      if (!js?.ok) throw new Error(`health returned HTTP ${res.status}`);
      if (!tr.ok) throw new Error("tracker.js not served (run npm run build:tracker)");
      setTest({ state: "ok", msg: `Reachable in ${Math.round(performance.now() - t0)} ms · ${js.mode} mode` });
    } catch (e) {
      setTest({ state: "fail", msg: (e as Error).message });
    }
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      <div className="rise pb-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">Install the tracker</h1>
        <p className="mt-1 text-sm text-ink-3">Add one snippet to each Shopify theme to start collecting clicks and scroll depth on product pages.</p>
      </div>
      <Card title="1. Paste this into your Shopify theme">
        <div className="space-y-3 px-4 py-4 text-sm text-ink-2">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-ink-3">Collector URL</span>
            <input
              value={endpoint}
              onChange={(e) => save(e.target.value)}
              className="min-h-10 w-full rounded-lg border border-line-strong bg-panel px-3 font-mono text-sm text-ink transition focus:border-accent focus:outline-none"
              spellCheck={false}
            />
          </label>
          <SnippetBox endpoint={endpoint} />
          <ol className="list-decimal space-y-1.5 pl-5 marker:text-ink-3">
            <li>Shopify admin → Online Store → Themes → ⋯ on your theme → <b>Edit code</b> (use a duplicate theme for testing).</li>
            <li>
              Open <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink">layout/theme.liquid</code> and paste the tag just before{" "}
              <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink">&lt;/head&gt;</code>. It tracks product pages (<code>/products/…</code>) and the home page.
            </li>
            <li>Preview the theme, open a product page, click around. Clicks show up here within ~3 seconds.</li>
          </ol>
        </div>
      </Card>
      <Card title="2. Test the connection">
        <div className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm">
          <Button variant="primary" onClick={testConnection} disabled={test.state === "testing"}>
            {test.state === "testing" ? "Testing…" : "Test connection"}
          </Button>
          {test.state === "ok" && <span className="inline-flex items-center gap-2 font-medium text-good"><span className="pulse-dot size-2 rounded-full bg-good" aria-hidden />✓ {test.msg}</span>}
          {test.state === "fail" && <span className="font-medium text-rage">✕ Not reachable: {test.msg}</span>}
        </div>
        <p className="border-t border-line px-4 py-3 text-xs text-ink-3">
          Testing on your real store with <code>http://localhost</code>: works only in Chrome on this same computer. Chrome may ask to allow
          the store to access devices on your local network: click Allow. For real visitor traffic, expose the collector over https
          (a deploy or a tunnel) and put that URL above. See README → "Testing on your real store".
        </p>
      </Card>
      <Card title="Optional attributes">
        <ul className="space-y-1.5 px-4 py-4 text-sm text-ink-2">
          <li>
            <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink">data-all-pages="true"</code>: also track every other page (collections, cart, blog…).
          </li>
          <li>
            <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink">data-heatmap-label="…"</code> on any element: give it a friendly name.
          </li>
          <li>
            <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink">data-heatmap-atc</code> on a custom button: count it as add-to-cart.
          </li>
          <li>
            <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink">window.HEATMAP_OPTOUT = true</code>: disable tracking (e.g. until cookie consent).
          </li>
        </ul>
      </Card>
    </div>
  );
}
