// One-time data move (laptop -> hosted server). Only active while IMPORT_ENABLED=1.
// Screenshots are written straight into the data dir; the database is staged in
// <dataDir>/import/ and swapped in at the next start, before SQLite opens it.
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

const DB = "heatmap.db";
const SAFE = /^(heatmap\.db|screenshots\/[\w.-]+(\/[\w.-]+)*\.(jpg|json))$/;

/** Where an uploaded file goes, or null if the path is not allowed. */
export function importTarget(dataDir: string, rel: string): string | null {
  if (!SAFE.test(rel) || rel.split("/").some((p) => p === ".." || p === ".")) return null;
  return rel === DB ? path.join(dataDir, "import", DB) : path.join(dataDir, ...rel.split("/"));
}

/** Swap a staged database into place. Call before the storage is opened. */
export function applyStagedImport(dataDir: string, log: (m: string) => void = console.log): boolean {
  const staged = path.join(dataDir, "import", DB);
  if (!existsSync(staged)) return false;
  for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) rmSync(path.join(dataDir, f), { force: true });
  mkdirSync(dataDir, { recursive: true });
  renameSync(staged, path.join(dataDir, DB));
  log("[import] staged database moved into place");
  return true;
}
