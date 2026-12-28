/**
 * Settled pass usage. Append-only JSONL survives restart.
 * Caps sum official_equivalent micro-USD inside rolling windows.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { windowMs, readPassEngineConfig } from "./pass-engine-config.js";
import { quotaToMicroUsd } from "./pass-cost.js";
import { ledgerCorruptError } from "./pass-ledger-file.js";

export function usageLedgerPath() {
  return path.join(dataDir(), "pass-usage.jsonl");
}

let cache = null;

function stampOf(file) {
  try {
    const st = fs.statSync(file, { bigint: true });
    return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function index(state, row) {
  state.rows.push(row);
  if (row?.leaseId) state.byLease.set(row.leaseId, row);
  const key = row?.userId;
  const list = state.byUser.get(key);
  if (list) list.push(row);
  else state.byUser.set(key, [row]);
}

function ledger() {
  const file = usageLedgerPath();
  const stamp = stampOf(file);
  if (cache && cache.file === file && cache.stamp === stamp) return cache;
  const state = { file, stamp, rows: [], byLease: new Map(), byUser: new Map() };
  if (stamp) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    state.unterminated = lines.at(-1).trim() !== "";
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      try {
        index(state, JSON.parse(line));
      } catch (e) {
        // Only a torn final line from an interrupted append is skipped.
        if (i === lines.length - 1) {
          state.torn = Buffer.byteLength(line);
          return;
        }
        throw ledgerCorruptError(file, e);
      }
    });
  }
  cache = state;
  return state;
}

export function appendUsage(row) {
  const file = usageLedgerPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const state = ledger();
  const record = {
    ...row,
    at: row.at || new Date().toISOString(),
    settled: true,
  };
  if (state.torn) {
    fs.truncateSync(file, fs.statSync(file).size - state.torn);
    state.torn = 0;
    state.unterminated = false;
  }
  fs.appendFileSync(file, `${state.unterminated ? "\n" : ""}${JSON.stringify(record)}\n`);
  state.unterminated = false;
  index(state, record);
  state.stamp = stampOf(file);
  return record;
}

export function readUsageRows() {
  return ledger().rows;
}

export function userUsageRows(userId) {
  return ledger().byUser.get(userId) || [];
}

/** Keep the latest row per lease inside the retention window. */
export function pruneUsageLedger(nowMs = Date.now(), keepMs = usageRetentionMs()) {
  const state = ledger();
  if (!state.rows.length) return 0;
  const kept = latestUsageRows(state.rows).filter((row) => {
    const at = Date.parse(row?.at || "");
    return !Number.isFinite(at) || at >= nowMs - keepMs;
  });
  const removed = state.rows.length - kept.length;
  if (!removed) return 0;
  kept.sort((a, b) => Date.parse(a.at || 0) - Date.parse(b.at || 0));
  const tmp = `${state.file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, kept.map((row) => `${JSON.stringify(row)}\n`).join(""));
  fs.renameSync(tmp, state.file);
  cache = null;
  return removed;
}

export function usageRetentionMs() {
  const days = Number(process.env.CD_PASS_USAGE_RETENTION_DAYS);
  return Math.max(31, Number.isFinite(days) && days > 0 ? days : 35) * 24 * 60 * 60 * 1000;
}

export function latestUsageRows(rows = readUsageRows()) {
  const byLease = new Map();
  const loose = [];
  for (const row of rows || []) {
    if (!row?.leaseId) {
      loose.push(row);
      continue;
    }
    byLease.set(row.leaseId, row);
  }
  return [...loose, ...byLease.values()];
}

export function applyRefundCap(leaseId, settled, nonChat = false) {
  if (!leaseId || settled?.ok === false) return null;
  const current = latestUsageForLease(leaseId);
  const meter = nonChat === true || current?.non_chat === true;
  const quota = Math.max(0, Math.round(Number(settled?.credited_quota) || 0));
  if (!meter || !(quota > 0)) return null;
  const micro = quotaToMicroUsd(quota);
  if (!current) return null;
  if ((Number(current.official_micro_usd) || 0) >= micro) return current;
  return appendUsage({
    ...current,
    official_micro_usd: micro,
    upstream_micro_usd: Math.max(Number(current.upstream_micro_usd) || 0, micro),
    multiplier: 1,
    at: current.at,
  });
}

export function latestUsageForLease(leaseId, rows) {
  if (!leaseId) return null;
  if (rows === undefined || (cache && rows === cache.rows)) return ledger().byLease.get(leaseId) || null;
  let found = null;
  for (const row of rows || []) {
    if (row?.leaseId === leaseId) found = row;
  }
  return found;
}

export function sumOfficialMicro(rows, { userId, sinceMs, untilMs = Date.now() } = {}) {
  let official = 0;
  let upstream = 0;
  let requests = 0;
  let prompt = 0;
  let hit = 0;
  let eco = 0;
  let fast = 0;
  const scoped = userId && cache && rows === cache.rows ? cache.byUser.get(userId) || [] : rows || [];
  for (const row of latestUsageRows(scoped)) {
    if (userId && row.userId !== userId) continue;
    const at = Date.parse(row.at || "");
    if (!Number.isFinite(at) || at < sinceMs || at > untilMs) continue;
    official += Math.max(0, Math.floor(Number(row.official_micro_usd) || 0));
    upstream += Math.max(0, Math.floor(Number(row.upstream_micro_usd) || 0));
    requests += 1;
    prompt += Math.max(0, Math.floor(Number(row.prompt_tokens) || 0));
    hit += Math.max(0, Math.floor(Number(row.cache_tokens) || 0));
    if (row.route === "eco") eco += 1;
    else fast += 1;
  }
  return { official_micro_usd: official, upstream_micro_usd: upstream, requests, prompt_tokens: prompt, cache_tokens: hit, eco, fast };
}

export function rollingUsage(userId, windowId, nowMs = Date.now(), rows = readUsageRows()) {
  const ms = windowMs(windowId);
  if (!ms) return sumOfficialMicro([], {});
  return sumOfficialMicro(rows, { userId, sinceMs: nowMs - ms, untilMs: nowMs });
}

/** Usage counted against one card window. Earlier cards do not carry over. */
export function entitlementUsage(entitlement, windowId, nowMs = Date.now(), rows = readUsageRows()) {
  const ms = windowMs(windowId);
  if (!ms) return sumOfficialMicro([], {});
  let sinceMs = nowMs - ms;
  const from = Date.parse(entitlement?.validFrom || "");
  if ((entitlement?.cardId || entitlement?.source === "admin_grant") && Number.isFinite(from) && from > sinceMs) sinceMs = from;
  return sumOfficialMicro(rows, { userId: entitlement.userId, sinceMs, untilMs: nowMs });
}

export function poolBurn(windowId, nowMs = Date.now(), rows = readUsageRows()) {
  const ms = windowMs(windowId);
  if (!ms) return { upstream_micro_usd: 0, official_micro_usd: 0 };
  if (!cache || rows !== cache.rows) return sumOfficialMicro(rows, { sinceMs: nowMs - ms, untilMs: nowMs });
  cache.pool = cache.pool || {};
  const hit = cache.pool[windowId];
  if (hit && hit.n === rows.length && nowMs >= hit.at && nowMs - hit.at < 5000) return hit.value;
  const value = sumOfficialMicro(rows, { sinceMs: nowMs - ms, untilMs: nowMs });
  cache.pool[windowId] = { n: rows.length, at: nowMs, value };
  return value;
}

/** Remember which consume log a pass request refunded. */
export function noteUsageLog(leaseId, logId) {
  const current = latestUsageForLease(leaseId);
  if (!current || !logId || current.log_id === String(logId)) return current;
  return appendUsage({ ...current, log_id: String(logId) });
}

export function passUsageLogIds(userId) {
  const id = String(userId || "");
  const key = id.startsWith("cd_uid_") ? id : `cd_uid_${id}`;
  const ids = new Set();
  for (const row of [...userUsageRows(key), ...(id !== key ? userUsageRows(id) : [])]) {
    if (row?.log_id) ids.add(String(row.log_id));
  }
  return ids;
}
