// Screenshot housekeeping. Every re-capture whose layout hash changed saves a new version, and
// only the newest is ever read, so without this the data disk fills up (it did: SQLITE_FULL,
// Dec 2026). Files are removed before rows: on a full disk SQLite can't write until space is freed.

import { readdirSync, rmSync, statfsSync, statSync } from "node:fs";
import path from "node:path";
import type { Storage } from "../storage/types";

export interface PruneResult {
  versions: number;
  files: number;
  bytes: number;
}

/** Leftover temp files from an interrupted capture are only removed once they're this old. */
const TMP_MAX_AGE_MS = 60 * 60_000;

function removeFile(abs: string, res: PruneResult) {
  try {
    const size = statSync(abs).size;
    rmSync(abs, { force: true });
    res.files++;
    res.bytes += size;
  } catch {}
}

function walk(dir: string, out: string[]) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, out);
    else if (e.isFile()) out.push(abs);
  }
}

/**
 * Keeps the newest `keep` screenshot versions per page+device and deletes the rest, then removes
 * files under screenshots/ that no row references (failed captures, rows already pruned).
 */
export async function pruneScreenshots(storage: Storage, dataDir: string, keep: number, now = Date.now()): Promise<PruneResult> {
  const res: PruneResult = { versions: 0, files: 0, bytes: 0 };

  const old = await storage.oldScreenshots(keep);
  for (const s of old) {
    removeFile(path.join(dataDir, s.path), res);
    removeFile(path.join(dataDir, s.layoutPath), res);
  }
  await storage.deleteScreenshots(old.map((s) => s.id));
  res.versions = old.length;

  const referenced = new Set((await storage.screenshotPaths()).map((p) => path.resolve(dataDir, p)));
  const files: string[] = [];
  walk(path.join(dataDir, "screenshots"), files);
  for (const abs of files) {
    if (referenced.has(path.resolve(abs))) continue;
    if (path.basename(abs).startsWith(".tmp-")) {
      let mtime = now;
      try {
        mtime = statSync(abs).mtimeMs;
      } catch {}
      if (now - mtime < TMP_MAX_AGE_MS) continue; // a capture may be writing it right now
    }
    removeFile(abs, res);
  }
  return res;
}

/** Free / total bytes of the filesystem holding `dir` (null where unsupported). */
export function diskUsage(dir: string): { freeBytes: number; totalBytes: number } | null {
  try {
    const s = statfsSync(dir);
    return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return null;
  }
}
