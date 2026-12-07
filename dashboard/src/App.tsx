import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ActivityItem, ActivityResponse, Device, HeatmapResponse, InsightsResponse, PageInfo, StatsResponse } from "../../shared/types";
import { Heatmap, type Layers } from "./components/Heatmap";
import { ExportMenu } from "./components/Export";
import { InsightsPanel } from "./components/Insights";
import { ClicksChart, Frustration, ScrollFunnel, StatTiles, TopElements } from "./components/Panels";
import { SnippetBox, SnippetTab } from "./components/Snippet";
import { Badge, Button, Card, Empty, Icon, Segmented, Select, ThemeSwitch, Toggle } from "./components/ui";
import { AuthError, api, filterParams, setToken, type Filters, type RangePreset } from "./lib/api";
import { fmtDate, fmtPct } from "./lib/format";
import { HEAT_STOPS } from "./lib/heat";
import { useTheme } from "./lib/theme";

interface AppConfig {
  publicUrl: string;
  production: boolean;
  authRequired: boolean;
  demo: boolean;
}
interface CaptureJob {
  id: string;
  status: "queued" | "running" | "done" | "error";
  errors: string[];
}

type Tab = "heatmap" | "pages" | "snippet";
const NAV: { value: Tab; label: string; icon: React.ReactNode }[] = [
  { value: "heatmap", label: "Heatmap", icon: Icon.heatmap },
  { value: "pages", label: "Pages", icon: Icon.pages },
  { value: "snippet", label: "Install", icon: Icon.install },
];
const host = (s: string) => s.replace(/^www\./, "");
/** The tracker files each store's home page under this handle. */
const HOME = "home";
const pageName = (handle: string) => (handle === HOME ? "Home page" : handle);

const PREFS = "hm_prefs";
function loadPrefs(): Partial<Filters> {
  try {
    return JSON.parse(localStorage.getItem(PREFS) || "{}");
  } catch {
    return {};
  }
}

/** Fetch with optional polling; keeps the previous data while refetching (no flicker). */
function useData<T>(key: string | null, fn: () => Promise<T>, pollMs: number | null, onAuth: () => void) {
  // Results are stored with the key they belong to, so a filter change shows the skeleton
  // (no stale data from another page) while a poll of the same key keeps the old data.
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null; at: number }>({ key: "", data: null, error: null, at: 0 });
  const fnRef = useRef(fn);
  useLayoutEffect(() => {
    fnRef.current = fn;
  });
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!key) return;
    const my = ++seq.current;
    try {
      const d = await fnRef.current();
      if (my === seq.current) setState({ key, data: d, error: null, at: Date.now() });
    } catch (e) {
      if (e instanceof AuthError) onAuth();
      else if (my === seq.current) setState((s) => ({ key, data: s.key === key ? s.data : null, error: (e as Error).message, at: s.key === key ? s.at : 0 }));
    }
  }, [key, onAuth]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!pollMs || !key) return;
    const t = setInterval(() => void load(), pollMs);
    return () => clearInterval(t);
  }, [pollMs, key, load]);
  const current = state.key === key;
  return { data: current ? state.data : null, error: current ? state.error : null, reload: load, updatedAt: current ? state.at : 0 };
}

export function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [needToken, setNeedToken] = useState(false);
  const [tab, setTab] = useState<Tab>("heatmap");
  const prefs = loadPrefs();
  const [storePref, setStore] = useState(prefs.store ?? "");
  const [pagePref, setPage] = useState(prefs.page ?? "");
  const [device, setDevice] = useState<Device>(prefs.device ?? "mobile");
  const [preset, setPreset] = useState<RangePreset>(prefs.preset ?? "30d");
  const [source, setSource] = useState("");
  const [auto, setAutoState] = useState(() => {
    try {
      // On by default (also on a fresh device); off only if the viewer switched it off.
      return localStorage.getItem("hm_live") !== "0";
    } catch {
      return true;
    }
  });
  const setAuto = (v: boolean) => {
    setAutoState(v);
    try {
      localStorage.setItem("hm_live", v ? "1" : "0");
    } catch {}
  };
  const [layers, setLayers] = useState<Layers>({ clicks: true, frustration: false, scroll: false });
  const [highlight, setHighlight] = useState<string | null>(null);
  const [capture, setCapture] = useState<CaptureJob | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const onAuth = useCallback(() => setNeedToken(true), []);
  const [theme, setTheme] = useTheme();
  // The heatmap panel sticks below the top bar on wide screens; track that bar's height and the breakpoint.
  const headerRef = useRef<HTMLElement>(null);
  const [hdrH, setHdrH] = useState(120);
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onMq = () => setWide(mq.matches);
    mq.addEventListener("change", onMq);
    const ro = new ResizeObserver(() => setHdrH(headerRef.current?.offsetHeight ?? 120));
    if (headerRef.current) ro.observe(headerRef.current);
    return () => {
      mq.removeEventListener("change", onMq);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    api<AppConfig>("/api/config").then(setConfig, () => setConfig({ publicUrl: location.origin, production: false, authRequired: false, demo: false }));
  }, []);
  const pages = useData<PageInfo[]>("pages", () => api<PageInfo[]>("/api/pages"), auto ? 10_000 : null, onAuth);
  // Where clicks are landing right now, so a viewer can jump to the page being tested/used.
  const activity = useData<ActivityResponse>(auto && tab === "heatmap" ? "activity" : null, () => api<ActivityResponse>("/api/activity"), auto ? 3000 : null, onAuth);
  const reloadPages = pages.reload;
  const jumpTo = useCallback(
    (a: ActivityItem) => {
      setStore(a.store);
      setPage(a.handle);
      setDevice(a.device);
      void reloadPages(); // a brand-new page may not be in the list yet
    },
    [reloadPages],
  );
  const stores = [...new Set((pages.data ?? []).map((p) => p.store))];
  // The saved preference wins when it still exists; otherwise fall back to the most recent page.
  const store = stores.includes(storePref) ? storePref : (stores[0] ?? "");
  // Home page first in the picker, then products as the API orders them.
  const storePages = (pages.data ?? []).filter((p) => p.store === store).sort((a, b) => Number(b.handle === HOME) - Number(a.handle === HOME));
  const page = storePages.some((p) => p.handle === pagePref) ? pagePref : (storePages[0]?.handle ?? "");

  useEffect(() => {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ store, page, device, preset }));
    } catch {}
  }, [store, page, device, preset]);

  const filters: Filters = { store, page, device, preset, source };
  const key = store && page ? JSON.stringify(filters) : null;
  // Live: a tiny "anything new?" probe every 2 s; the big heatmap + stats requests only run when
  // a new event arrived (plus a slow 30 s safety refresh). Fast updates, ~99% less bandwidth over the tunnel.
  const poll = auto ? 30_000 : null;
  const heat = useData<HeatmapResponse>(key, () => api<HeatmapResponse>("/api/heatmap", filterParams(filters)), poll, onAuth);
  const reloadHeat = heat.reload;
  const stats = useData<StatsResponse>(key, () => api<StatsResponse>("/api/stats", filterParams(filters)), poll, onAuth);
  const reloadStats = stats.reload;
  // CRO pointers (slower to change; refresh with the 30 s safety poll).
  const insights = useData<InsightsResponse>(key, () => api<InsightsResponse>("/api/insights", filterParams(filters)), poll, onAuth);
  // Same-length window just before the current one, for the "vs previous period" deltas.
  const prevStats = useData<StatsResponse>(
    key ? `prev:${key}` : null,
    () => {
      const p = filterParams(filters);
      const span = p.to - p.from;
      return api<StatsResponse>("/api/stats", { ...p, from: Math.max(0, p.from - span), to: p.from });
    },
    auto ? 300_000 : null,
    onAuth,
  );
  const latest = useData<{ id: number }>(
    auto && key ? `latest:${key}` : null,
    () => api<{ id: number }>("/api/latest", { store, page, device }),
    auto ? 2000 : null,
    onAuth,
  );
  const latestId = latest.data?.id;
  const seen = useRef<{ key: string | null; id: number | undefined }>({ key: null, id: undefined });
  useEffect(() => {
    if (latestId === undefined) return;
    const prev = seen.current;
    if (prev.key === key && prev.id !== undefined && prev.id !== latestId) {
      void reloadHeat();
      void reloadStats();
    }
    seen.current = { key, id: latestId };
  }, [key, latestId, reloadHeat, reloadStats]);

  // No screenshot yet: watch for an automatic capture (first traffic triggers one on the server).
  const noShot = !!heat.data && !heat.data.screenshot;
  const autoJob = useData<CaptureJob | null>(
    noShot && key ? `job:${key}` : null,
    () => api<CaptureJob | null>("/api/capture/status", { store, page }),
    noShot ? 3000 : null,
    onAuth,
  );
  const autoRunning = autoJob.data?.status === "queued" || autoJob.data?.status === "running";
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !autoRunning) void reloadHeat();
    wasRunning.current = autoRunning;
  }, [autoRunning, reloadHeat]);

  // Poll a running capture job.
  useEffect(() => {
    if (!capture || capture.status === "done" || capture.status === "error") return;
    const t = setInterval(async () => {
      const job = await api<CaptureJob | null>("/api/capture/status", { store, page }).catch(() => null);
      if (job && job.id === capture.id) {
        setCapture(job);
        if (job.status === "done" || job.status === "error") void reloadHeat();
      }
    }, 1500);
    return () => clearInterval(t);
  }, [capture, store, page, reloadHeat]);

  async function startCapture() {
    try {
      const job = await api<CaptureJob>("/api/capture", undefined, { method: "POST", body: JSON.stringify({ store, page, device }) });
      setCapture(job);
    } catch (e) {
      setCapture({ id: "", status: "error", errors: [(e as Error).message] });
    }
  }

  async function seed() {
    setBusy("seed");
    try {
      await api("/api/seed", undefined, { method: "POST", body: JSON.stringify(store && page ? { store, page } : {}) });
      await pages.reload();
      await Promise.all([heat.reload(), stats.reload()]);
    } finally {
      setBusy(null);
    }
  }

  if (needToken) return <TokenGate onSave={() => location.reload()} theme={<ThemeSwitch value={theme} onChange={setTheme} />} />;

  const capturing = (capture && (capture.status === "queued" || capture.status === "running")) || autoRunning;
  const pageInfo = storePages.find((p) => p.handle === page);
  const h = heat.data;
  const s = stats.data;

  const liveError = latest.error || heat.error || stats.error;
  const pickPage = (st: string, handle: string) => {
    setStore(st);
    setPage(handle);
    setTab("heatmap");
  };
  const hasPages = (pages.data?.length ?? 0) > 0;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[228px_minmax(0,1fr)]">
      {/* ── Sidebar (desktop) ── */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-panel lg:flex">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <span className="logo-mark size-7 shrink-0 rounded-lg" aria-hidden />
          <div className="min-w-0 leading-tight">
            <p className="text-[14px] font-semibold text-ink">Heatmaps</p>
            <p className="truncate text-[11.5px] text-ink-3">{stores.length ? stores.map(host).join(" · ") : "Click analytics"}</p>
          </div>
        </div>
        <nav className="flex flex-col gap-0.5 px-2" aria-label="Main">
          {NAV.map((n) => (
            <button
              key={n.value}
              type="button"
              onClick={() => setTab(n.value)}
              aria-current={tab === n.value ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium transition-colors ${
                tab === n.value ? "bg-surface text-ink" : "text-ink-2 hover:bg-surface hover:text-ink"
              }`}
            >
              <span className={tab === n.value ? "text-accent" : "text-ink-3"}>{n.icon}</span>
              {n.label}
              {n.value === "pages" && hasPages && <span className="tabular ml-auto text-[11.5px] text-ink-3">{pages.data!.length}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-auto space-y-3 border-t border-line px-4 py-4">
          <div className="flex items-center justify-between">
            <Toggle checked={auto} onChange={setAuto}>
              <span className="flex items-center gap-1.5">
                {auto && <span className={`pulse-dot size-1.5 rounded-full ${liveError ? "bg-rage" : "bg-good"}`} aria-hidden />}
                Live updates
              </span>
            </Toggle>
          </div>
          {auto && (
            <p className="-mt-1">
              <LiveStatus updatedAt={latest.updatedAt} error={liveError} />
            </p>
          )}
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-ink-3">Theme</span>
            <ThemeSwitch value={theme} onChange={setTheme} />
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        {/* ── Top bar ── */}
        <header ref={headerRef} className="sticky top-0 z-40 border-b border-line bg-[var(--bg)]/85 backdrop-blur-md">
          {/* Mobile brand + nav */}
          <div className="flex items-center gap-2 px-4 pt-3 lg:hidden">
            <span className="logo-mark size-7 shrink-0 rounded-lg" aria-hidden />
            <p className="text-[14px] font-semibold text-ink">Heatmaps</p>
            <div className="ml-auto flex items-center gap-2">
              <ThemeSwitch value={theme} onChange={setTheme} />
            </div>
          </div>
          <div className="px-4 pt-3 lg:hidden">
            <Segmented label="View" value={tab} onChange={setTab} options={NAV.map((n) => ({ value: n.value, label: n.label }))} />
          </div>

          {tab === "heatmap" && hasPages && (
            <div className="flex items-center gap-2 overflow-x-auto px-4 py-3 lg:flex-wrap lg:overflow-visible lg:px-6">
              {stores.length > 1 && (
                <Select label="Store" value={store} onChange={(e) => setStore(e.target.value)} className="w-40">
                  {stores.map((st) => (
                    <option key={st} value={st}>
                      {host(st)}
                    </option>
                  ))}
                </Select>
              )}
              <Select label="Page" value={page} onChange={(e) => setPage(e.target.value)} className="w-64" data-testid="page-picker">
                {storePages.map((p) => (
                  <option key={p.handle} value={p.handle}>
                    {pageName(p.handle)} ({p.clicks})
                  </option>
                ))}
              </Select>
              <span className="mx-1 hidden h-5 w-px bg-line lg:block" aria-hidden />
              <Segmented
                label="Device"
                value={device}
                onChange={setDevice}
                options={[{ value: "mobile", label: "Mobile" }, { value: "tablet", label: "Tablet" }, { value: "desktop", label: "Desktop" }]}
              />
              <Segmented
                label="Date range"
                value={preset}
                onChange={setPreset}
                options={[{ value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }]}
              />
              <Select label="Traffic source" value={source} onChange={(e) => setSource(e.target.value)} className="w-40">
                <option value="">All sources</option>
                {(s?.sources ?? []).map((x) => (
                  <option key={x.source} value={x.source}>
                    {x.source} ({x.sessions})
                  </option>
                ))}
                {source && !s?.sources.some((x) => x.source === source) && <option value={source}>{source}</option>}
              </Select>
              {/* Live toggle lives in the sidebar on desktop */}
              <span className="inline-flex shrink-0 items-center rounded-lg border border-line bg-panel px-2.5 py-1 lg:hidden">
                <Toggle checked={auto} onChange={setAuto}>
                  <span className="flex items-center gap-1.5">
                    {auto && <span className={`pulse-dot size-1.5 rounded-full ${liveError ? "bg-rage" : "bg-good"}`} aria-hidden />}
                    Live
                  </span>
                </Toggle>
                {auto && <LiveStatus updatedAt={latest.updatedAt} error={liveError} />}
              </span>
            </div>
          )}
          {tab !== "heatmap" && <div className="h-3 lg:h-0" />}
          {tab === "heatmap" && auto && activity.data && (
            <ActivityBar
              items={Array.isArray(activity.data.items) ? activity.data.items : []}
              lastEventTs={activity.data.lastEventTs ?? 0}
              current={{ store, page, device }}
              multiStore={stores.length > 1}
              onPick={jumpTo}
            />
          )}
        </header>

        <main className="mx-auto max-w-[1600px] px-4 py-5 lg:px-6">
          {tab === "snippet" ? (
            <SnippetTab publicUrl={config?.publicUrl ?? location.origin} />
          ) : pages.data && pages.data.length === 0 ? (
            <Onboarding config={config} onSeed={seed} busy={busy === "seed"} />
          ) : tab === "pages" ? (
            <PagesView pages={pages.data} stores={stores} current={{ store, page }} onOpen={pickPage} />
          ) : (
            <div className="space-y-5">
              {/* Left: the heatmap stays on screen (sticky, full height) while the analysis on the right scrolls. */}
              <div
                className="grid grid-cols-1 gap-5 lg:grid-cols-[var(--hm-col)_minmax(0,1fr)]"
                style={{ "--hm-col": device === "mobile" ? "440px" : device === "tablet" ? "minmax(0,1fr)" : "minmax(0,1.2fr)" } as React.CSSProperties}
              >
                <div className="min-w-0 lg:sticky lg:self-start" style={wide ? { top: hdrH + 16, height: `calc(100vh - ${hdrH + 32}px)` } : undefined}>
                  <Card
                    className={wide ? "flex h-full flex-col" : ""}
                    title="Click heatmap"
                    subtitle={h?.screenshot ? `Screenshot v${h.screenshot.version} · captured ${fmtDate(h.screenshot.capturedAt)}` : undefined}
                    right={
                      h?.screenshot && (
                        <Button size="sm" onClick={startCapture} disabled={!!capturing} title="Take a fresh screenshot of the live page">
                          {Icon.refresh}
                          {capturing ? "Capturing…" : "Re-capture"}
                        </Button>
                      )
                    }
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
                      <Toggle checked={layers.clicks} onChange={(v) => setLayers({ ...layers, clicks: v })}>
                        Clicks
                      </Toggle>
                      <Toggle checked={layers.frustration} onChange={(v) => setLayers({ ...layers, frustration: v })}>
                        Rage + dead
                      </Toggle>
                      <Toggle checked={layers.scroll} onChange={(v) => setLayers({ ...layers, scroll: v })}>
                        Scroll
                      </Toggle>
                      <Legend frustration={layers.frustration} />
                    </div>
                    <div className={`bg-surface/50 p-3 ${wide ? "flex min-h-0 flex-1 flex-col" : ""}`}>
                      {heat.error && <p className="mb-2 rounded-lg border border-rage/30 bg-rage/10 px-3 py-2 text-sm text-rage">Couldn't load heatmap: {heat.error}</p>}
                      {!h ? (
                        <div className={`skeleton rounded-lg ${wide ? "flex-1" : "h-[520px]"}`} />
                      ) : !h.screenshot ? (
                        <Empty icon={<span className="pulse-dot size-2.5 rounded-full bg-accent" />} title={`No ${device} screenshot of this page yet`}>
                          <p>
                            {h.total > 0 ? `${h.total} clicks are waiting to be drawn. ` : ""}A screenshot of <span className="break-all font-mono text-xs">{pageInfo?.url}</span>{" "}
                            is taken with a real {device} viewport, then clicks are placed on the exact elements.
                          </p>
                          <div className="mt-4 flex flex-col items-center gap-2">
                            <Button variant="primary" onClick={startCapture} disabled={!!capturing} data-testid="capture-btn">
                              {autoRunning ? "Taking screenshot automatically… (10–40 s)" : capturing ? "Capturing… (10–40 s)" : "Capture screenshot"}
                            </Button>
                            {capture?.status === "error" && <p className="text-rage">Capture failed: {capture.errors.join("; ")}</p>}
                          </div>
                        </Empty>
                      ) : (
                        <>
                          {h.total === 0 && (
                            <div className="mb-3 rounded-lg border border-dashed border-line-strong bg-panel px-4 py-3 text-sm text-ink-2">
                              <p className="mb-2 font-medium text-ink">No {device} clicks in this range yet.</p>
                              <SnippetBox endpoint={config?.publicUrl ?? location.origin} />
                              {config?.demo && (
                                <Button className="mt-2" onClick={seed} disabled={busy === "seed"}>
                                  {busy === "seed" ? "Generating…" : "Generate fake data"}
                                </Button>
                              )}
                            </div>
                          )}
                          {capture?.status === "error" && <p className="mb-2 text-sm text-rage">Capture failed: {capture.errors.join("; ")}</p>}
                          <Heatmap data={h} stats={s} layers={layers} highlight={highlight} onHover={setHighlight} fill={wide} />
                        </>
                      )}
                    </div>
                    {h && h.total > 0 && (
                      <p className="flex flex-wrap items-center gap-x-1.5 border-t border-line px-4 py-2 text-[12px] text-ink-3" data-testid="accuracy">
                        <span className="tabular font-medium text-ink-2">{h.total.toLocaleString()} clicks</span> · <AccuracyBadge accuracy={h.accuracy} /> {fmtPct(h.accuracy, 0)} pinned to the exact element
                        {h.fallback > 0 && <> · {h.fallback.toLocaleString()} by page position</>}
                      </p>
                    )}
                  </Card>
                </div>

                {/* Right: numbers, recommendations, then the detail panels */}
                <div className="@container min-w-0 space-y-5">
              {/* Page header */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-ink-3">
                    {host(store)} <span className="px-1 text-line-strong">/</span> {page === HOME ? "Home page" : "Product page"}
                  </p>
                  <h1 className="mt-0.5 flex min-w-0 items-center gap-2 text-xl font-semibold tracking-tight text-ink">
                    <span className="truncate">{page ? pageName(page) : "…"}</span>
                    {pageInfo?.url && (
                      <a href={pageInfo.url} target="_blank" rel="noreferrer" className="shrink-0 text-ink-3 transition-colors hover:text-ink" title="Open the live page">
                        {Icon.external}
                      </a>
                    )}
                  </h1>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-[12px] text-ink-3">
                    {DEVICE_LABEL[device]} · {preset === "today" ? "Today" : preset === "7d" ? "Last 7 days" : "Last 30 days"}
                    {source ? ` · ${source}` : ""} · vs previous period
                  </p>
                  <ExportMenu />
                </div>
              </div>

                  {stats.error && <p className="rounded-lg border border-rage/30 bg-rage/10 px-3 py-2 text-sm text-rage">Couldn't load stats: {stats.error}</p>}
                  {s ? (
                    <StatTiles s={s} prev={prevStats.data} />
                  ) : (
                    <div className="grid grid-cols-2 gap-3 @md:grid-cols-3">
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <div key={i} className="skeleton h-[86px] rounded-xl" />
                      ))}
                    </div>
                  )}
                  <InsightsPanel
                    data={insights.data}
                    error={insights.error}
                    active={highlight}
                    locatable={new Set((h?.elements ?? []).filter((e) => e.rect).map((e) => e.selector))}
                    onShow={setHighlight}
                  />
                  {s ? (
                    <div className="grid grid-cols-1 items-start gap-5 @3xl:grid-cols-2">
                      <Frustration s={s} highlight={highlight} onHover={setHighlight} />
                      <TopElements s={s} highlight={highlight} onHover={setHighlight} />
                      <ScrollFunnel s={s} />
                      <ClicksChart s={s} />
                    </div>
                  ) : (
                    <div className="skeleton h-64 rounded-xl" />
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

type PageSort = { by: "clicks" | "lastSeen" | "firstSeen" | "handle"; dir: 1 | -1 };

function SortTh({
  by,
  sort,
  onSort,
  right,
  children,
}: {
  by: PageSort["by"];
  sort: PageSort;
  onSort: (f: (s: PageSort) => PageSort) => void;
  right?: boolean;
  children: React.ReactNode;
}) {
  return (
    <th className={`px-4 py-2.5 font-medium ${right ? "text-right" : "text-left"}`}>
      <button
        type="button"
        onClick={() => onSort((s) => ({ by, dir: s.by === by ? (s.dir === 1 ? -1 : 1) : by === "handle" ? 1 : -1 }))}
        className={`inline-flex items-center gap-1 transition-colors hover:text-ink ${sort.by === by ? "text-ink" : ""}`}
      >
        {children}
        {sort.by === by && <span className="text-[10px]">{sort.dir === -1 ? "▼" : "▲"}</span>}
      </button>
    </th>
  );
}

/** Every tracked page, sortable and searchable; a row opens its heatmap. */
function PagesView({
  pages,
  stores,
  current,
  onOpen,
}: {
  pages: PageInfo[] | null;
  stores: string[];
  current: { store: string; page: string };
  onOpen: (store: string, handle: string) => void;
}) {
  const [q, setQ] = useState("");
  const [storeFilter, setStoreFilter] = useState("all");
  const [sort, setSort] = useState<PageSort>({ by: "clicks", dir: -1 });
  const [now] = useState(() => Date.now());
  if (!pages) return <div className="skeleton h-96 rounded-xl" />;
  const rows = pages
    .filter((p) => storeFilter === "all" || p.store === storeFilter)
    .filter((p) => !q || p.handle.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => {
      const av = a[sort.by];
      const bv = b[sort.by];
      return (typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number)) * sort.dir;
    });
  const total = rows.reduce((n, p) => n + p.clicks, 0);
  const max = Math.max(1, ...rows.map((p) => p.clicks));
  const th = { sort, onSort: setSort };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Pages</h1>
          <p className="mt-0.5 text-sm text-ink-3">
            {rows.length} product pages · {total.toLocaleString()} clicks tracked. Select a page to open its heatmap.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportMenu />
          {stores.length > 1 && (
            <Segmented
              label="Store"
              value={storeFilter}
              onChange={setStoreFilter}
              options={[{ value: "all", label: "All stores" }, ...stores.map((st) => ({ value: st, label: host(st) }))]}
            />
          )}
          <label className="relative flex items-center">
            <span className="pointer-events-none absolute left-2.5 text-ink-3">{Icon.search}</span>
            <span className="sr-only">Search pages</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search pages"
              className="min-h-8 w-56 rounded-lg border border-line-strong bg-panel pl-8 pr-3 text-[13px] text-ink shadow-[var(--shadow)] placeholder:text-ink-3 focus:outline-none"
            />
          </label>
        </div>
      </div>
      <div className="card overflow-hidden rounded-xl">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line bg-surface/60 text-[12px] text-ink-3">
              <tr>
                <SortTh {...th} by="handle">Page</SortTh>
                {stores.length > 1 && <th className="px-4 py-2.5 text-left font-medium">Store</th>}
                <SortTh {...th} by="clicks" right>
                  Clicks
                </SortTh>
                <SortTh {...th} by="lastSeen" right>
                  Last click
                </SortTh>
                <SortTh {...th} by="firstSeen" right>
                  Tracked since
                </SortTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((p) => {
                const active = p.store === current.store && p.handle === current.page;
                return (
                  <tr
                    key={`${p.store}|${p.handle}`}
                    onClick={() => onOpen(p.store, p.handle)}
                    className={`cursor-pointer transition-colors hover:bg-surface ${active ? "bg-accent/[0.05]" : ""}`}
                  >
                    <td className="max-w-[360px] px-4 py-2.5">
                      <p className="flex items-center gap-2 truncate font-medium text-ink">
                        {pageName(p.handle)}
                        {p.handle === HOME && <Badge tone="accent">Home</Badge>}
                      </p>
                    </td>
                    {stores.length > 1 && <td className="whitespace-nowrap px-4 py-2.5 text-ink-2">{host(p.store)}</td>}
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-3">
                        <span className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-surface sm:block">
                          <span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, (p.clicks / max) * 100)}%` }} />
                        </span>
                        <span className="tabular w-14 text-right font-medium text-ink">{p.clicks.toLocaleString()}</span>
                      </div>
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-2.5 text-right text-ink-2">{ago(now - p.lastSeen)}</td>
                    <td className="tabular whitespace-nowrap px-4 py-2.5 text-right text-ink-3">
                      {new Date(p.firstSeen).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-ink-3">
                    No pages match "{q}".
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const ago = (ms: number) =>
  ms < 60_000
    ? `${Math.max(0, Math.round(ms / 1000))}s ago`
    : ms < 3_600_000
      ? `${Math.round(ms / 60_000)}m ago`
      : `${Math.floor(ms / 3_600_000)}h ${Math.round((ms % 3_600_000) / 60_000)}m ago`;
const DEVICE_LABEL: Record<Device, string> = { mobile: "Mobile", tablet: "Tablet", desktop: "Desktop" };

/** Live activity: pages+devices that got clicks in the last 10 minutes. Tap one to open it. */
function ActivityBar({
  items,
  lastEventTs,
  current,
  multiStore,
  onPick,
}: {
  items: ActivityItem[];
  lastEventTs: number;
  current: { store: string; page: string; device: Device };
  multiStore: boolean;
  onPick: (a: ActivityItem) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex items-center gap-2 overflow-x-auto border-t border-line px-4 py-2 lg:px-6" data-testid="activity-bar">
      <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-ink-3">
        <span className="pulse-dot size-1.5 rounded-full bg-good" aria-hidden />
        Live activity
      </span>
      {/* Nothing at all for 15+ min usually means the snippet or server path is broken, not that nobody visits. */}
      {lastEventTs > 0 && now - lastEventTs > 15 * 60_000 ? (
        <span className="shrink-0 rounded-md bg-rage/10 px-2.5 py-1 text-xs font-medium text-rage ring-1 ring-inset ring-rage/20" data-testid="stale-warning">
          No data from your stores for {ago(now - lastEventTs).replace(" ago", "")} - check that the heatmap snippet is still in your store themes
        </span>
      ) : (
        !items.length && <span className="shrink-0 text-xs text-ink-3">No clicks in the last 10 minutes</span>
      )}
      {items.map((a) => {
        const active = a.store === current.store && a.handle === current.page && a.device === current.device;
        const fresh = now - a.lastTs < 15_000;
        return (
          <button
            key={`${a.store}|${a.handle}|${a.device}`}
            type="button"
            onClick={() => onPick(a)}
            title={active ? "You're viewing this page" : "Open this page"}
            className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
              active ? "border-accent/30 bg-accent/10 font-medium text-ink" : "border-line bg-panel text-ink-2 hover:bg-surface hover:text-ink"
            }`}
          >
            {fresh && !active && <span className="size-1.5 rounded-full bg-good" aria-hidden />}
            <span className="max-w-48 truncate">{pageName(a.handle)}</span>
            <span className="text-ink-3">
              · {DEVICE_LABEL[a.device]}
              {multiStore ? ` · ${a.store.replace(/^www\./, "")}` : ""} · {a.clicks} clicks · {ago(now - a.lastTs)}
            </span>
            {active && <span className="text-[11px] font-semibold text-accent">Viewing</span>}
          </button>
        );
      })}
    </div>
  );
}

/** "synced 2s ago" next to the Live toggle, so it's obvious the data is refreshing (or that it stopped). */
function LiveStatus({ updatedAt, error }: { updatedAt: number; error: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (error) return <span className="ml-2 text-[11.5px] text-rage" title={error}>Paused: can't reach server</span>;
  if (!Number.isFinite(updatedAt) || !updatedAt) return <span className="ml-2 text-[11.5px] text-ink-3">Connecting…</span>;
  const secs = Math.max(0, Math.round((now - updatedAt) / 1000));
  return (
    <span className={`tabular ml-2 text-[11.5px] ${secs > 20 ? "text-rage" : "text-ink-3"}`} data-testid="live-status">
      Synced {secs}s ago
    </span>
  );
}

function AccuracyBadge({ accuracy }: { accuracy: number }) {
  const color = accuracy >= 0.9 ? "bg-good" : accuracy >= 0.7 ? "bg-warn" : "bg-rage";
  return <span className={`inline-block size-2 rounded-full ${color}`} aria-hidden />;
}

function Legend({ frustration }: { frustration: boolean }) {
  const gradient = `linear-gradient(90deg, ${HEAT_STOPS.map(([o, c]) => `${c} ${o * 100}%`).join(", ")})`;
  return (
    <div className="ml-auto flex flex-wrap items-center gap-3 text-[11.5px] text-ink-3">
      <span className="flex items-center gap-1.5">
        Fewer
        <span className="h-2 w-20 rounded-full" style={{ background: gradient }} aria-hidden />
        More clicks
      </span>
      {frustration && (
        <>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-full border-2 border-rage" aria-hidden /> Rage
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-full border-2 border-dead" aria-hidden /> Dead
          </span>
        </>
      )}
    </div>
  );
}

function Onboarding({ config, onSeed, busy }: { config: AppConfig | null; onSeed: () => void; busy: boolean }) {
  const endpoint = config?.publicUrl ?? location.origin;
  return (
    <div className="mx-auto max-w-2xl pt-6">
      <div className="rise mb-6 text-center">
        <span className="logo-mark mx-auto mb-4 block size-12 rounded-xl" aria-hidden />
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Waiting for your first visitors</h1>
        <p className="mt-1 text-sm text-ink-3">Install the snippet and clicks will appear here within seconds.</p>
      </div>
      <Card title="No data yet">
        <div className="space-y-4 px-4 py-5 text-sm text-ink-2">
          <p>Paste this tag into your Shopify theme (before &lt;/head&gt; in theme.liquid), then open a product page and click around.</p>
          <SnippetBox endpoint={endpoint} />
          {config?.demo && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <a className="inline-flex min-h-8 items-center rounded-lg border border-line-strong px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface" href="/demo/products/demo-product" target="_blank" rel="noreferrer">
                Open the demo product page ↗
              </a>
              <Button onClick={onSeed} disabled={busy}>
                {busy ? "Generating…" : "Generate fake data"}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function TokenGate({ onSave, theme }: { onSave: () => void; theme: React.ReactNode }) {
  const [t, setT] = useState("");
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <div className="absolute right-4 top-4">{theme}</div>
      <div className="text-center">
        <span className="logo-mark mx-auto mb-3 block size-11 rounded-xl" aria-hidden />
        <p className="text-xl font-semibold tracking-tight text-ink">Sign in to Heatmaps</p>
      </div>
      <Card title="Dashboard password" className="w-full max-w-sm">
        <form
          className="space-y-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setToken(t.trim());
            onSave();
          }}
        >
          <p className="text-sm text-ink-2">Enter the dashboard password (DASHBOARD_TOKEN) for this server.</p>
          <input type="password" aria-label="Dashboard password" value={t} onChange={(e) => setT(e.target.value)} className="min-h-9 w-full rounded-lg border border-line-strong bg-panel px-3 font-mono text-sm text-ink transition-colors focus:border-accent focus:outline-none" autoFocus />
          <Button variant="primary" type="submit" className="w-full">
            Continue
          </Button>
        </form>
      </Card>
    </div>
  );
}
