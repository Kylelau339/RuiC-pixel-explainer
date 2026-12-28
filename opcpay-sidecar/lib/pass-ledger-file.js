/**
 * JSON ledgers for the pass project. A missing file is empty; a corrupt one
 * throws so the next write cannot replace it with an empty ledger.
 */
import fs from "node:fs";
import path from "node:path";

const cache = new Map();

export function ledgerCorruptError(file, cause) {
  const err = new Error("pass_ledger_corrupt");
  err.code = "pass_ledger_corrupt";
  err.status = 503;
  err.local = true;
  err.file = path.basename(file);
  err.cause = cause;
  err.body = { ok: false, error: "pass_ledger_corrupt", message: "通行證資料暫時無法讀取，請稍後再試。" };
  return err;
}

function stampOf(st) {
  return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
}

function statOf(file) {
  try {
    return fs.statSync(file, { bigint: true });
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function load(file) {
  const st = statOf(file);
  if (!st) {
    cache.delete(file);
    return null;
  }
  const stamp = stampOf(st);
  const hit = cache.get(file);
  if (hit && hit.stamp === stamp) return hit;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    cache.delete(file);
    throw ledgerCorruptError(file, e);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    cache.delete(file);
    throw ledgerCorruptError(file);
  }
  const entry = { stamp, data };
  cache.set(file, entry);
  return entry;
}

/** Read-only view. Callers must not mutate the result. */
export function viewLedger(file, fallback) {
  return load(file)?.data ?? fallback;
}

/** Mutable copy of the ledger. */
export function readLedger(file, fallback) {
  const entry = load(file);
  return entry ? structuredClone(entry.data) : fallback;
}

export function writeLedger(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
  const st = statOf(file);
  if (st) cache.set(file, { stamp: stampOf(st), data: structuredClone(value) });
  else cache.delete(file);
}
