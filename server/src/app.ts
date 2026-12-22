import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import type { Device, HeatmapResponse, LayoutFile, PointSet, StatsResponse } from "../../shared/types";
import { ROOT, type Config } from "./config";
import { checkPageHtml } from "./check";
import { demoImageSvg, demoPageHtml } from "./demo";
import { importTarget } from "./lib/import";
import { buildInsights, HOME_HANDLE } from "./lib/insights";
import { reportSheets } from "./lib/report";
import { buildXlsx } from "./lib/xlsx";
import { resolvePoints } from "./lib/resolve";
import { seedPage } from "./lib/seed";
import { parseBatch } from "./lib/validate";
import type { ClickKind, EventFilter, ScreenshotRow, Storage } from "./storage/types";
import { PROFILES } from "./worker/capture";
import { diskUsage, pruneScreenshots } from "./worker/prune";
import type { CaptureRunner } from "./worker/runner";

export interface AppDeps {
  cfg: Config;
  storage: Storage;
  runner?: CaptureRunner;
  logger?: boolean;
}

const deviceSchema = z.enum(["mobile", "tablet", "desktop"]);
const filterSchema = z.object({
  store: z.string().min(1),
  page: z.string().min(1),
  device: deviceSchema.default("mobile"),
  from: z.coerce.number().int().nonnegative().optional(),
  to: z.coerce.number().int().positive().optional(),
  source: z.string().optional(),
  tz: z.coerce.number().int().min(-900).max(900).default(0),
});

function toFilter(q: z.infer<typeof filterSchema>): EventFilter {
  const to = q.to ?? Date.now() + 60_000;
  return {
    store: q.store,
    handle: q.page,
    device: q.device,
    from: q.from ?? to - 30 * 86_400_000,
    to,
    source: q.source || undefined,
  };
}

const layoutCache = new Map<string, LayoutFile>();
function loadLayout(cfg: Config, shot: ScreenshotRow): LayoutFile | null {
  const file = path.join(cfg.dataDir, shot.layoutPath);
  const hit = layoutCache.get(file);
  if (hit) return hit;
  if (!existsSync(file)) return null;
  const layout = JSON.parse(readFileSync(file, "utf8")) as LayoutFile;
  layout.viewport ??= { w: PROFILES[shot.device].viewport!.width, h: PROFILES[shot.device].viewport!.height };
  layoutCache.set(file, layout);
  if (layoutCache.size > 64) layoutCache.delete(layoutCache.keys().next().value!);
  return layout;
}

export async function buildApp({ cfg, storage, runner, logger }: AppDeps) {
  const app = Fastify({
    logger: logger ? { level: cfg.production ? "info" : "warn" } : false,
    trustProxy: cfg.trustProxy,
    bodyLimit: 256 * 1024,
  });

  // Chrome Private/Local Network Access: an https storefront calling http://localhost needs this on preflight.
  // Registered BEFORE cors, which answers preflights itself.
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS" && req.headers["access-control-request-private-network"]) {
      reply.header("Access-Control-Allow-Private-Network", "true");
    }
  });
  // CORS for the collector (and tracker.js). Read APIs are same-origin + token-protected in production.
  const anyOrigin = cfg.allowedOrigins.includes("*");
  await app.register(cors, {
    origin: anyOrigin ? true : cfg.allowedOrigins,
    methods: ["GET", "POST", "OPTIONS"],
    maxAge: 86_400,
  });
  await app.register(rateLimit, { global: false });

  // Gzip larger JSON API responses (heatmap/stats are tens of KB and polled while Live is on;
  // ~5-7x smaller over a tunnel or slow connection). Small payloads aren't worth it.
  app.addHook("onSend", async (req, reply, payload) => {
    if (typeof payload !== "string" || payload.length < 1024) return payload;
    if (!String(reply.getHeader("content-type") ?? "").includes("application/json")) return payload;
    if (!String(req.headers["accept-encoding"] ?? "").includes("gzip")) return payload;
    reply.header("Content-Encoding", "gzip");
    reply.header("Vary", "Accept-Encoding");
    reply.removeHeader("content-length");
    return gzipSync(payload);
  });

  const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!cfg.production) return;
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
    const query = (req.query as { token?: string } | undefined)?.token ?? "";
    const given = Buffer.from(header || query);
    const want = Buffer.from(cfg.dashboardToken);
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  };
  // Store-wide stats (every page) for the insights benchmark. Heavier than one page and the same for
  // every page of a store, so cached for 5 minutes per store/device/source/range.
  const storeStatsCache = new Map<string, { at: number; value: Promise<StatsResponse> }>();
  const storeStatsCached = (f: EventFilter, opts: { atcLabels: string[]; tzOffset: number }): Promise<StatsResponse> => {
    const key = [f.store, f.device, f.source ?? "", Math.floor(f.from / 300_000), Math.floor(f.to / 300_000), opts.tzOffset].join("|");
    const hit = storeStatsCache.get(key);
    if (hit && Date.now() - hit.at < 300_000) return hit.value;
    const value = storage.queryStats({ ...f, handle: "" }, opts);
    value.catch(() => storeStatsCache.delete(key));
    storeStatsCache.set(key, { at: Date.now(), value });
    if (storeStatsCache.size > 100) storeStatsCache.delete(storeStatsCache.keys().next().value!);
    return value;
  };

  const devOnly = async (_req: FastifyRequest, reply: FastifyReply) => {
    if (cfg.production) return reply.code(404).send({ error: "not found" });
  };

  // ------------------------------------------------------------------ public
  app.get("/api/health", async () => {
    // Always 200 (it's the platform health check); diskLow flags a filling data disk before writes start failing.
    const disk = diskUsage(cfg.dataDir);
    return {
      ok: true,
      time: Date.now(),
      mode: cfg.production ? "production" : "development",
      disk: disk && {
        freeMB: Math.round(disk.freeBytes / 1048576),
        totalMB: Math.round(disk.totalBytes / 1048576),
        low: disk.freeBytes < Math.max(200 * 1048576, disk.totalBytes * 0.1),
      },
    };
  });

  app.get("/api/config", async () => ({
    publicUrl: cfg.publicUrl,
    production: cfg.production,
    authRequired: cfg.production,
    demo: cfg.demo,
    atcLabels: cfg.atcLabels,
  }));

  app.get("/tracker.js", async (_req, reply) => {
    const file = path.join(ROOT, "dist", "tracker.js");
    if (!existsSync(file)) return reply.code(503).type("text/plain").send("// tracker not built: npm run build:tracker");
    return reply
      .header("Cache-Control", "public, max-age=300")
      .header("Access-Control-Allow-Origin", "*")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .type("application/javascript; charset=utf-8")
      .send(readFileSync(file));
  });

  app.post(
    "/api/collect",
    {
      config: {
        rateLimit: {
          max: cfg.collectRateLimit,
          timeWindow: "1 minute",
          keyGenerator: (req: FastifyRequest) =>
            (cfg.trustProxy && (req.headers["cf-connecting-ip"] as string | undefined)) || req.ip,
        },
      },
    },
    async (req, reply) => {
      // /check page connectivity probe: proves requests reach us, stores nothing.
      if ((req.query as { probe?: string } | undefined)?.probe === "1") return reply.code(204).send();
      // CORS headers alone don't stop sendBeacon (it ignores the response), so enforce the
      // allow-list here too: data from other sites is dropped, not just hidden from them.
      const origin = req.headers.origin;
      if (origin && !anyOrigin && !cfg.allowedOrigins.includes(origin)) {
        return reply.code(403).send({ error: "origin not allowed" });
      }
      let originHost: string | undefined;
      try {
        if (origin) originHost = new URL(origin).hostname;
      } catch {}
      const result = parseBatch(req.body, Date.now(), originHost);
      if (!result.ok) return reply.code(400).send({ error: result.error });
      const b = result.batch;
      await storage.insertEvents(b, Date.now());
      // First traffic for this page on this device -> screenshot it automatically (async, deduplicated).
      if (cfg.autoCapture && runner) void runner.autoCapture(b.store, b.page, b.url, b.dev).catch(() => {});
      return reply.code(204).send();
    },
  );

  // ------------------------------------------------------------------ read APIs (token in production)
  app.register(async (api) => {
    api.addHook("preHandler", requireAuth);

    api.get("/api/stores", async () => storage.listStores());

    // Removes all data of one store (e.g. test traffic). ?confirm=<store> must repeat the name.
    api.delete("/api/stores/:store", async (req, reply) => {
      const store = (req.params as { store: string }).store.toLowerCase();
      if ((req.query as { confirm?: string } | undefined)?.confirm?.toLowerCase() !== store) {
        return reply.code(400).send({ error: "add ?confirm=<store name> to delete a store" });
      }
      if (!(await storage.listStores()).includes(store)) return reply.code(404).send({ error: "unknown store" });
      const deleted = await storage.deleteStore(store);
      const pruned = await pruneScreenshots(storage, cfg.dataDir, cfg.screenshotKeepVersions); // its screenshot files
      return { store, deleted, filesRemoved: pruned.files };
    });

    // Where clicks are landing right now (any store/page/device), so a live viewer can jump there.
    api.get("/api/activity", async (_req, reply) => {
      reply.header("Cache-Control", "no-store");
      return { items: await storage.recentActivity(Date.now() - 10 * 60_000, 6), lastEventTs: await storage.lastEventTs() };
    });

    // Tiny "anything new?" probe: the live dashboard polls this often and only refetches
    // the (much larger) heatmap + stats when the id changes.
    api.get("/api/latest", async (req, reply) => {
      const q = z.object({ store: z.string().min(1), page: z.string().min(1), device: z.enum(["mobile", "tablet", "desktop"]) }).safeParse(req.query);
      if (!q.success) return reply.code(400).send({ error: q.error.issues[0]?.message });
      reply.header("Cache-Control", "no-store");
      return { id: await storage.latestEventId(q.data.store, q.data.page, q.data.device) };
    });

    api.get("/api/pages", async (req) => {
      const q = z.object({ store: z.string().optional() }).parse(req.query);
      return storage.listPages(q.store || undefined);
    });

    api.get("/api/heatmap", async (req, reply) => {
      const parsed = filterSchema.safeParse(req.query);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
      const filter = toFilter(parsed.data);
      const shot = await storage.getActiveScreenshot(filter.store, filter.handle, filter.device);
      const layout = shot ? loadLayout(cfg, shot) : null;
      const empty: PointSet = { page: [], fixed: [] };

      if (!shot || !layout) {
        const total = (await storage.queryFallbackBins(filter, [], "all")).reduce((s, b) => s + b.n, 0);
        const res: HeatmapResponse = {
          screenshot: null, clicks: empty, rage: empty, dead: empty, elements: [],
          total, anchored: 0, fallback: total, accuracy: total ? 0 : 1,
        };
        return res;
      }
      const known = Object.keys(layout.elements);
      const resolve = async (kind: ClickKind) =>
        resolvePoints(
          await storage.queryBins(filter, known, kind),
          await storage.queryFallbackBins(filter, known, kind),
          layout,
        );
      const [clicks, rage, dead, counts] = await Promise.all([
        resolve("all"), resolve("rage"), resolve("dead"), storage.queryElementCounts(filter, 300),
      ]);
      const total = clicks.anchored + clicks.fallback;
      const res: HeatmapResponse = {
        screenshot: {
          id: shot.id,
          version: shot.version,
          device: shot.device,
          imageUrl: `/api/screenshots/${shot.id}.jpg`,
          width: layout.width,
          height: layout.height,
          viewport: layout.viewport,
          capturedAt: shot.capturedAt,
          checkedAt: shot.checkedAt,
        },
        clicks: { page: clicks.page, fixed: clicks.fixed },
        rage: { page: rage.page, fixed: rage.fixed },
        dead: { page: dead.page, fixed: dead.fixed },
        elements: counts.map((c) => {
          const rect = layout.elements[c.selector];
          return {
            ...c,
            rect: rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null,
            fixed: !!rect?.fixed,
          };
        }),
        total,
        anchored: clicks.anchored,
        fallback: clicks.fallback,
        accuracy: total ? clicks.anchored / total : 1,
      };
      return res;
    });

    api.get("/api/stats", async (req, reply) => {
      const parsed = filterSchema.safeParse(req.query);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
      return storage.queryStats(toFilter(parsed.data), { atcLabels: cfg.atcLabels, tzOffset: parsed.data.tz });
    });

    // CRO pointers for the page+device: page stats + store benchmark + per-source ATC + element positions.
    api.get("/api/insights", async (req, reply) => {
      const parsed = filterSchema.safeParse(req.query);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
      const filter = toFilter(parsed.data);
      const opts = { atcLabels: cfg.atcLabels, tzOffset: parsed.data.tz };
      const [stats, storeAtc, bySource, shot, storeStats] = await Promise.all([
        storage.queryStats(filter, opts),
        storage.storeAtc(filter.store, filter.device, filter.from, filter.to, cfg.atcLabels),
        storage.atcBySource(filter, cfg.atcLabels),
        storage.getActiveScreenshot(filter.store, filter.handle, filter.device),
        storeStatsCached(filter, opts),
      ]);
      const layout = shot ? loadLayout(cfg, shot) : null;
      return buildInsights({
        stats,
        storeStats,
        device: filter.device,
        atcLabels: cfg.atcLabels,
        storeAtc,
        bySource,
        layout: layout ? { pageHeight: layout.height, viewportH: layout.viewport.h, elements: layout.elements } : null,
        pageType: filter.handle === HOME_HANDLE ? "home" : "product",
      });
    });

    // Excel download: clicks / rage / dead / sessions for all stores (Summary, Daily, Pages sheets).
    api.get("/api/report.xlsx", async (req, reply) => {
      const q = z
        .object({
          range: z.enum(["today", "7d", "30d"]),
          from: z.coerce.number().int().nonnegative(),
          to: z.coerce.number().int().positive(),
          tz: z.coerce.number().int().min(-900).max(900).default(0),
        })
        .safeParse(req.query);
      if (!q.success || q.data.to <= q.data.from) return reply.code(400).send({ error: q.success ? "bad range" : q.error.issues[0]?.message });
      const { range, from, to, tz } = q.data;
      const local = (ms: number) => new Date(ms - tz * 60_000).toISOString();
      const data = await storage.exportReport(from, to, tz, cfg.atcLabels);
      const xlsx = buildXlsx(
        reportSheets(data, {
          range,
          fromLabel: local(from).slice(0, 10),
          toLabel: local(Math.min(to, Date.now())).slice(0, 10),
          generatedLabel: local(Date.now()).slice(0, 16).replace("T", " "),
        }),
      );
      const name = `heatmap-report-${range}-${local(Date.now()).slice(0, 10)}.xlsx`;
      return reply
        .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("Content-Disposition", `attachment; filename="${name}"`)
        .header("Cache-Control", "no-store")
        .send(xlsx);
    });

    api.get("/api/screenshots/:file", async (req, reply) => {
      const id = Number(/^(\d+)\.jpg$/.exec((req.params as { file: string }).file)?.[1]);
      const shot = id ? await storage.getScreenshot(id) : null;
      const file = shot ? path.join(cfg.dataDir, shot.path) : "";
      if (!shot || !existsSync(file)) return reply.code(404).send({ error: "not found" });
      return reply
        .header("Cache-Control", "private, max-age=31536000, immutable") // versions are immutable
        .header("Content-Length", statSync(file).size)
        .type("image/jpeg")
        .send(createReadStream(file));
    });

    const captureBody = z.object({
      store: z.string().min(1),
      page: z.string().min(1),
      device: deviceSchema.optional(),
      force: z.boolean().optional(),
    });
    api.post("/api/capture", async (req, reply) => {
      if (!runner) return reply.code(503).send({ error: "capture worker not available" });
      const parsed = captureBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
      const { store, page, device, force } = parsed.data;
      const info = await storage.getPage(store, page);
      if (!info) return reply.code(404).send({ error: "unknown page" });
      const devices: Device[] = device ? [device] : await runner.devicesFor(store, page);
      const job = runner.enqueue({ store, handle: page, url: info.url, devices, force: force ?? true });
      return reply.code(202).send(job);
    });

    api.get("/api/capture/status", async (req) => {
      const q = z.object({ store: z.string(), page: z.string() }).parse(req.query);
      return runner?.latestFor(q.store, q.page) ?? null;
    });

    // -------------------------------------------------------------- dev only
    const seedBody = z.object({
      store: z.string().min(1).default("localhost"),
      page: z.string().min(1).default("demo-product"),
      url: z.string().url().optional(),
      sessions: z.number().int().min(1).max(20_000).default(400),
      days: z.number().int().min(1).max(365).default(14),
    });
    api.post("/api/seed", { preHandler: devOnly }, async (req, reply) => {
      const parsed = seedBody.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
      const { store, page, sessions, days } = parsed.data;
      const existing = await storage.getPage(store, page);
      const url = parsed.data.url ?? existing?.url ?? `${cfg.publicUrl}/demo/products/${page}`;
      const layouts: Partial<Record<Device, LayoutFile>> = {};
      for (const d of ["mobile", "tablet", "desktop"] as const) {
        const shot = await storage.getActiveScreenshot(store, page, d);
        const layout = shot && loadLayout(cfg, shot);
        if (layout) layouts[d] = layout;
      }
      const result = await seedPage(storage, { store, handle: page, url, sessions, days, layouts });
      return { ...result, store, page, usedLayouts: Object.keys(layouts) };
    });
  });

  // One-time data move to a hosted server: PUT raw file bytes, token required, off unless IMPORT_ENABLED=1.
  if (process.env.IMPORT_ENABLED === "1") {
    app.register(async (imp) => {
      imp.addHook("preHandler", requireAuth);
      imp.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 128 * 1024 * 1024 }, (_req, body, done) =>
        done(null, body),
      );
      imp.put("/api/admin/import/*", { bodyLimit: 128 * 1024 * 1024 }, async (req, reply) => {
        const rel = (req.params as { "*": string })["*"];
        const target = importTarget(cfg.dataDir, rel);
        if (!target || !Buffer.isBuffer(req.body)) return reply.code(400).send({ error: "bad path or body" });
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, req.body);
        return { ok: true, bytes: req.body.length };
      });
    });
  }

  app.get("/check", async (_req, reply) => reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store").send(checkPageHtml()));

  // ------------------------------------------------------------------ demo product page
  if (cfg.demo) {
    app.get("/demo/products/:handle", async (req, reply) =>
      reply.type("text/html; charset=utf-8").send(demoPageHtml((req.params as { handle: string }).handle)),
    );
    app.get("/demo/img/:n", async (req, reply) =>
      reply
        .header("Cache-Control", "public, max-age=3600")
        .type("image/svg+xml")
        .send(demoImageSvg(Number.parseInt((req.params as { n: string }).n, 10) || 1)),
    );
  }

  // ------------------------------------------------------------------ dashboard (built SPA)
  const dashDir = path.join(ROOT, "dashboard", "dist");
  if (existsSync(dashDir)) {
    // wildcard mode: files added by a rebuild are served without restarting the server.
    await app.register(fastifyStatic, { root: dashDir, prefix: "/", index: ["index.html"] });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method === "GET" && !req.url.startsWith("/api/") && existsSync(path.join(dashDir, "index.html"))) {
      return reply.type("text/html").send(readFileSync(path.join(dashDir, "index.html")));
    }
    if (req.method === "GET" && req.url === "/") {
      return reply.type("text/plain").send("Dashboard not built yet: run `npm run build:dashboard`.");
    }
    return reply.code(404).send({ error: "not found" });
  });

  return app;
}
