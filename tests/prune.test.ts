import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStorage } from "../server/src/storage/sqlite";
import { diskUsage, pruneScreenshots } from "../server/src/worker/prune";

let dir: string;
let db: SqliteStorage;
const now = Date.now();

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "hm-prune-"));
  db = new SqliteStorage(":memory:");
});
afterEach(async () => {
  await db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function addVersion(handle: string, device: "mobile" | "desktop") {
  const rel = `screenshots/shop.test/${handle}/${device}`;
  const row = await db.addScreenshot({
    store: "shop.test", handle, device, url: "u", path: `${rel}/{version}.jpg`, layoutPath: `${rel}/{version}.layout.json`,
    pageWidth: 390, pageHeight: 1000, layoutHash: "h", capturedAt: now, checkedAt: now,
  });
  mkdirSync(path.join(dir, rel), { recursive: true });
  writeFileSync(path.join(dir, row.path), "x".repeat(100));
  writeFileSync(path.join(dir, row.layoutPath), "{}");
  return row;
}

describe("pruneScreenshots", () => {
  it("keeps the newest versions per page+device and deletes older files and rows", async () => {
    const tee = [];
    for (let i = 0; i < 5; i++) tee.push(await addVersion("tee", "mobile"));
    const desk = await addVersion("tee", "desktop");
    const cap = [await addVersion("cap", "mobile"), await addVersion("cap", "mobile")];

    const r = await pruneScreenshots(db, dir, 2);
    expect(r.versions).toBe(3);
    expect(r.files).toBe(6);
    expect(r.bytes).toBe(3 * 102);

    for (const s of tee.slice(0, 3)) expect(existsSync(path.join(dir, s.path))).toBe(false);
    for (const s of [...tee.slice(3), desk, ...cap]) expect(existsSync(path.join(dir, s.path))).toBe(true);
    expect((await db.getActiveScreenshot("shop.test", "tee", "mobile"))?.version).toBe(5);
    expect(await db.oldScreenshots(2)).toEqual([]);
    // Version numbers keep counting up after a prune.
    expect((await addVersion("tee", "mobile")).version).toBe(6);
  });

  it("removes unreferenced files but leaves a fresh temp file of a running capture", async () => {
    const keep = await addVersion("tee", "mobile");
    const d = path.join(dir, "screenshots/shop.test/tee/mobile");
    writeFileSync(path.join(d, "99.jpg"), "orphan");
    writeFileSync(path.join(d, ".tmp-new.jpg"), "in progress");
    writeFileSync(path.join(d, ".tmp-old.jpg"), "stale");
    const old = (now - 2 * 3_600_000) / 1000;
    utimesSync(path.join(d, ".tmp-old.jpg"), old, old);

    const r = await pruneScreenshots(db, dir, 3, now);
    expect(r).toMatchObject({ versions: 0, files: 2 });
    expect(existsSync(path.join(dir, keep.path))).toBe(true);
    expect(existsSync(path.join(dir, keep.layoutPath))).toBe(true);
    expect(existsSync(path.join(d, ".tmp-new.jpg"))).toBe(true);
    expect(existsSync(path.join(d, "99.jpg"))).toBe(false);
    expect(existsSync(path.join(d, ".tmp-old.jpg"))).toBe(false);
  });

  it("is a no-op without a screenshots folder and reports disk space", async () => {
    expect(await pruneScreenshots(db, dir, 3)).toEqual({ versions: 0, files: 0, bytes: 0 });
    const d = diskUsage(dir);
    expect(d?.totalBytes).toBeGreaterThan(0);
  });
});
