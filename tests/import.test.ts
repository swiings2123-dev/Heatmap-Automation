import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyStagedImport, importTarget } from "../server/src/lib/import";

describe("one-time data import", () => {
  const dir = "/data";

  it("only accepts the database and screenshot files", () => {
    expect(importTarget(dir, "heatmap.db")).toBe(path.join(dir, "import", "heatmap.db"));
    expect(importTarget(dir, "screenshots/www.anvyra.in/evil-eye/mobile/3.jpg")).toBe(
      path.join(dir, "screenshots", "www.anvyra.in", "evil-eye", "mobile", "3.jpg"),
    );
    expect(importTarget(dir, "screenshots/www.anvyra.in/x/mobile/3.layout.json")).not.toBeNull();
    for (const bad of ["../etc/passwd", "screenshots/../../x.jpg", "screenshots/a/./b.jpg", "heatmap.db-wal", "x.js", "screenshots/a.sh"]) {
      expect(importTarget(dir, bad)).toBeNull();
    }
  });

  it("swaps a staged database in and drops the old WAL files", () => {
    const d = mkdtempSync(path.join(tmpdir(), "hm-import-"));
    writeFileSync(path.join(d, "heatmap.db"), "old");
    writeFileSync(path.join(d, "heatmap.db-wal"), "old-wal");
    expect(applyStagedImport(d, () => {})).toBe(false);
    mkdirSync(path.join(d, "import"));
    writeFileSync(path.join(d, "import", "heatmap.db"), "new");
    expect(applyStagedImport(d, () => {})).toBe(true);
    expect(readFileSync(path.join(d, "heatmap.db"), "utf8")).toBe("new");
    expect(existsSync(path.join(d, "heatmap.db-wal"))).toBe(false);
    expect(existsSync(path.join(d, "import", "heatmap.db"))).toBe(false);
  });
});
