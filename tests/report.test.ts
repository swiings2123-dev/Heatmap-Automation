import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { crc32 } from "node:zlib";
import { reportSheets } from "../server/src/lib/report";
import { buildXlsx } from "../server/src/lib/xlsx";
import { SqliteStorage } from "../server/src/storage/sqlite";
import { batch, click } from "./helpers";

/** Reads a stored (uncompressed) ZIP back into name -> text, checking each CRC. */
function unzip(buf: Buffer): Map<string, string> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(dataAt, dataAt + size);
    expect(crc32(data) >>> 0).toBe(crc);
    out.set(name, data.toString("utf8"));
    p += 46 + nameLen;
  }
  return out;
}

describe("Excel report", () => {
  let db: SqliteStorage;
  const now = Date.now();
  beforeEach(() => {
    db = new SqliteStorage(":memory:");
  });
  afterEach(() => db.close());

  it("counts clicks, rage and dead per store, day and page", async () => {
    await db.insertEvents(batch([click(), click({ rg: 1 }), click({ dd: 1, sel: "#txt", lbl: "Free" })]), now);
    await db.insertEvents(batch([click()], { page: "mug", url: "https://shop.test/products/mug", dev: "desktop", vw: 1440 }), now);
    await db.insertEvents(batch([click({ dd: 1 })], { store: "other.test", url: "https://other.test/products/tee" }), now);
    await db.insertEvents(batch([click({ ts: now - 40 * 864e5 })]), now); // outside the range

    const r = await db.exportReport(now - 7 * 864e5, now + 60_000, 0, ["add to cart"]);
    const shop = r.byStore.find((s) => s.store === "shop.test")!;
    expect(shop).toMatchObject({ clicks: 4, rage: 1, dead: 1, sessions: 2, visitors: 2, atcSessions: 2 });
    expect(r.byStore.find((s) => s.store === "other.test")).toMatchObject({ clicks: 1, dead: 1 });
    expect(r.byPage.map((p) => `${p.store}/${p.handle}/${p.device}:${p.clicks}`).sort()).toEqual([
      "other.test/tee/mobile:1",
      "shop.test/mug/desktop:1",
      "shop.test/tee/mobile:3",
    ]);
    expect(r.byDay.reduce((n, d) => n + d.clicks, 0)).toBe(5);
    expect(r.byDay[0]!.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("writes a valid .xlsx with Summary, Daily and Pages sheets", async () => {
    await db.insertEvents(batch([click(), click({ rg: 1 }), click({ dd: 1, lbl: 'Size <M> & "L"' })]), now);
    const data = await db.exportReport(now - 864e5, now + 60_000, -330, ["add to cart"]);
    const xlsx = buildXlsx(reportSheets(data, { range: "today", fromLabel: "2026-11-30", toLabel: "2026-11-30", generatedLabel: "2026-11-30 12:00" }));
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
    const files = unzip(xlsx);
    expect([...files.keys()]).toEqual(expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet3.xml"]));
    const wb = files.get("xl/workbook.xml")!;
    expect(wb).toContain('name="Summary"');
    expect(wb).toContain('name="Daily"');
    expect(wb).toContain('name="Pages"');
    const summary = files.get("xl/worksheets/sheet1.xml")!;
    expect(summary).toContain("<t xml:space=\"preserve\">Rage clicks</t>");
    expect(summary).toContain("<v>3</v>"); // clicks
    expect(summary).toMatch(/s="2"><v>0\.333/); // rage share as a percent cell
    expect(files.get("xl/worksheets/sheet3.xml")).toContain("shop.test");
  });
});
