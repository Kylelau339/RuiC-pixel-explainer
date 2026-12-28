/**
 * Settled pass usage. Append-only JSONL survives restart.
 * Caps sum official_equivalent micro-USD inside rolling windows.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { windowMs, readPassEngineConfig } from "./pass-engine-config.js";
import { quotaToMicroUsd } from "./pass-cost.js";

export function usageLedgerPath() {
  return path.join(dataDir(), "pass-usage.jsonl");
}

export function appendUsage(row) {
  const file = usageLedgerPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const record = {
    ...row,
    at: row.at || new Date().toISOString(),
    settled: true,
  };
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
  return record;
}

export function readUsageRows() {
  const file = usageLedgerPath();
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip bad line */
    }
  }
  return out;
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

export function latestUsageForLease(leaseId, rows = readUsageRows()) {
  if (!leaseId) return null;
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
  for (const row of latestUsageRows(rows || [])) {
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
  if (entitlement?.cardId && Number.isFinite(from) && from > sinceMs) sinceMs = from;
  return sumOfficialMicro(rows, { userId: entitlement.userId, sinceMs, untilMs: nowMs });
}

export function poolBurn(windowId, nowMs = Date.now(), rows = readUsageRows()) {
  const ms = windowMs(windowId);
  if (!ms) return { upstream_micro_usd: 0, official_micro_usd: 0 };
  return sumOfficialMicro(rows, { sinceMs: nowMs - ms, untilMs: nowMs });
}
