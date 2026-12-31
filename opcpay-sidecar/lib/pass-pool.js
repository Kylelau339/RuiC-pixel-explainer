/**
 * One shared Coding Plan pool. Flash 1214 and Eco debit the same 1× credits.
 * Pool burn comes from New API consume logs so PAYG and pass share the window.
 * Logs are scanned in the background and kept as 5-minute buckets, so
 * admission only reads the latest totals. The scan is saved after every
 * refresh, so a restart continues from it instead of refusing passes.
 */
import path from "node:path";
import { dataDir } from "./env.js";
import { poolAccounts } from "./pass-accounts.js";
import { ecoMultiplier, poolBudget, poolTotalOverride, readPassEngineConfig, windowMs } from "./pass-engine-config.js";
import { readLedger, writeLedger } from "./pass-ledger-file.js";
import { poolBurn, readUsageRows } from "./pass-usage-ledger.js";
import { microToUsd, usdToMicro } from "./pass-cost.js";
import { hasNewApiAdmin, listConsumeLogs } from "./newapi.js";

const BUCKET_MS = 5 * 60_000;
const SLICE_MS = 6 * 60 * 60_000;
const MIN_SLICE_MS = 60_000;
const OVERLAP_MS = 10 * 60_000;
/** One slice page window. Truncated slices split until a 60s window, then page further so totals stay complete. */
const SCAN_PAGE_SIZE = 100;
const SCAN_MAX_PAGES = 20;
const SCAN_MAX_PAGES_DENSE = 200;

let state = emptyState();
let restored = false;
let inflight = null;
let timer = null;

function emptyState() {
  return { ok: false, at: 0, coveredTo: 0, buckets: new Map(), seen: new Map(), signature: "", error: null };
}

export function poolScanPath() {
  return path.join(dataDir(), "pass-pool-scan.json");
}

function saveScan() {
  try {
    const { at, coveredTo, buckets, seen, signature } = state;
    writeLedger(poolScanPath(), { version: 1, at, coveredTo, signature, buckets: Object.fromEntries(buckets), seen: Object.fromEntries(seen) });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "pass_pool_scan_save", error: e.message }));
  }
}

/** Continue from the scan the previous process saved. An unreadable one is rebuilt from the logs. */
function restoreScan(nowMs) {
  if (restored) return;
  restored = true;
  let saved;
  try {
    saved = readLedger(poolScanPath(), null);
  } catch {
    return;
  }
  if (saved?.version !== 1 || !(saved.at > 0) || saved.at > nowMs || !(saved.coveredTo > nowMs - windowMs("7d"))) return;
  const numbers = (value) => new Map(Object.entries(value || {}).filter(([, n]) => Number.isFinite(n)));
  state = {
    ...emptyState(),
    ok: true,
    // Usable at any age until the first refresh of this process has finished.
    resumed: true,
    at: saved.at,
    coveredTo: saved.coveredTo,
    buckets: numbers(saved.buckets),
    seen: numbers(saved.seen),
    signature: String(saved.signature || ""),
  };
}

function refreshMs() {
  return Math.max(5_000, Number(process.env.CD_PASS_POOL_REFRESH_MS) || 60_000);
}

function staleMs() {
  return Math.max(refreshMs() * 2, Number(process.env.CD_PASS_POOL_STALE_MS) || 15 * 60_000);
}

function logMs(log) {
  const raw = log.created_at || log.createdAt || log.created_time || 0;
  const parsed = typeof raw === "string" ? Date.parse(raw) : Number(raw);
  return parsed > 1e12 ? parsed : parsed > 1e9 ? parsed * 1000 : parsed;
}

async function scanSlice(list, fromMs, toMs, out) {
  const query = {
    startTimestamp: Math.floor(fromMs / 1000),
    endTimestamp: Math.floor(toMs / 1000),
    pageSize: SCAN_PAGE_SIZE,
    maxPages: SCAN_MAX_PAGES,
  };
  let logs = await list(query);
  if (!logs?.ok) throw new Error(logs?.error || "log_fetch_failed");
  if (logs.truncated && toMs - fromMs > MIN_SLICE_MS) {
    const mid = Math.floor((fromMs + toMs) / 2000) * 1000;
    await scanSlice(list, fromMs, mid, out);
    await scanSlice(list, mid + 1000, toMs, out);
    return;
  }
  if (logs.truncated) {
    logs = await list({ ...query, maxPages: SCAN_MAX_PAGES_DENSE });
    if (!logs?.ok) throw new Error(logs?.error || "log_fetch_failed");
    if (logs.truncated) throw new Error("log_scan_truncated");
  }
  for (const log of logs.items || []) out.push(log);
}

export function refreshPoolLogs(config = readPassEngineConfig(), nowMs = Date.now(), deps = {}) {
  if (inflight) return inflight;
  restoreScan(nowMs);
  inflight = (async () => {
    const list = deps.listLogs || listConsumeLogs;
    const { codingCreditsFromLog } = await import("./route-mix.js");
    const signature = JSON.stringify([config.multipliers, config.official_usd_per_1m]);
    const base = state.signature === signature && state.ok ? state : emptyState();
    const start = nowMs - windowMs("7d");
    const from = Math.floor((base.coveredTo ? Math.max(start, base.coveredTo - OVERLAP_MS) : start) / 1000) * 1000;
    const items = [];
    try {
      for (let at = from; at <= nowMs; at += SLICE_MS + 1000) {
        await scanSlice(list, at, Math.min(nowMs, at + SLICE_MS), items);
      }
    } catch (e) {
      state = { ...state, resumed: false, error: e.message || "log_fetch_failed" };
      return state;
    }
    const buckets = new Map(base.buckets);
    const seen = new Map();
    for (const [id, at] of base.seen) if (at >= from) seen.set(id, at);
    for (const log of items) {
      const at = logMs(log);
      if (!Number.isFinite(at) || at < start || at > nowMs) continue;
      const id = String(log.id ?? log.request_id ?? `${at}:${log.user_id}:${log.quota}:${log.prompt_tokens}:${log.completion_tokens}`);
      if (id) {
        if (seen.has(id)) continue;
        seen.set(id, at);
      }
      const bucket = `${Math.floor(at / BUCKET_MS) * BUCKET_MS}:${log.channel ?? log.channel_id ?? ""}`;
      buckets.set(bucket, (buckets.get(bucket) || 0) + codingCreditsFromLog(log, config).credits);
    }
    for (const bucket of buckets.keys()) if (parseInt(bucket, 10) + BUCKET_MS <= start) buckets.delete(bucket);
    for (const [id, at] of seen) if (at < nowMs - OVERLAP_MS * 2) seen.delete(id);
    state = { ok: true, at: nowMs, coveredTo: nowMs, buckets, seen, signature, error: null };
    saveScan();
    return state;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

function burnSince(sinceMs, inactive, only = null) {
  let credits = 0;
  for (const [bucket, value] of state.buckets) {
    const [at, channel] = bucket.split(":");
    if (Number(at) + BUCKET_MS <= sinceMs || inactive.has(channel)) continue;
    if (only && !only.has(channel)) continue;
    credits += value;
  }
  return usdToMicro(credits);
}

export function startPoolRefresh() {
  if (timer || !hasNewApiAdmin()) return;
  const tick = () => void refreshPoolLogs().catch(() => {});
  tick();
  timer = setInterval(tick, refreshMs());
  timer.unref?.();
}

export function resetPoolCache() {
  state = emptyState();
  restored = false;
}

function cachedLogBurn(config, nowMs, accounts, fiveHourOnly) {
  if (!hasNewApiAdmin()) return { ok: false, reason: "no_admin_token" };
  restoreScan(nowMs);
  if (!timer && (!state.ok || nowMs - state.at >= refreshMs())) {
    void refreshPoolLogs(config, nowMs).catch(() => {});
  }
  if (!state.ok) return { ok: false, reason: state.error || "warming" };
  if (!state.resumed && nowMs - state.at > staleMs()) return { ok: false, reason: "stale" };
  // An explicit total covers every channel, so all measured usage in that window counts against it.
  const skipped = (window) => (poolTotalOverride(config, window) ? new Set() : accounts.inactive);
  return {
    ok: true,
    at: state.at,
    burn7: burnSince(nowMs - windowMs("7d"), skipped("7d")),
    burn5: burnSince(nowMs - windowMs("5h"), skipped("5h"), poolTotalOverride(config, "5h") ? null : fiveHourOnly),
  };
}

export async function sharedPoolState(config = readPassEngineConfig(), nowMs = Date.now(), rows = readUsageRows(), deps = {}) {
  const pass7 = poolBurn("7d", nowMs, rows);
  const pass5 = poolBurn("5h", nowMs, rows);
  const accounts = poolAccounts(config, nowMs);
  const total = poolTotalOverride(config, "7d");
  const total5 = poolTotalOverride(config, "5h");
  // While a Plus account is active, the 5-hour window only covers the Go accounts and is display only.
  const fiveApplies = Boolean(total5) || accounts.fiveHourApplies;
  const logs = deps.logBurn || cachedLogBurn(config, nowMs, accounts, fiveApplies ? null : accounts.fiveHourOnly);
  const measured = logs.ok === true;
  const burn7 = measured ? Math.max(pass7.upstream_micro_usd, logs.burn7 || 0) : pass7.upstream_micro_usd;
  const burn5 = !fiveApplies && !measured ? 0 : measured ? Math.max(pass5.upstream_micro_usd, logs.burn5 || 0) : pass5.upstream_micro_usd;
  const budgetUsd7 = poolBudget(config, "7d", accounts);
  const budgetUsd5 = poolBudget(config, "5h", accounts);
  const budget7 = usdToMicro(budgetUsd7);
  const budget5 = usdToMicro(budgetUsd5);
  const remain7 = Math.max(0, budget7 - burn7);
  const remain5 = Math.max(0, budget5 - burn5);
  const usedPct7 = budget7 > 0 ? Math.round((burn7 / budget7) * 1000) / 10 : 0;
  const shield7 = usdToMicro(config.pool.shield_7d_credits_usd);
  const shield5 = usdToMicro(config.pool.shield_5h_credits_usd);
  const exhausted7 = remain7 <= shield7;
  const exhausted5 = fiveApplies && remain5 <= shield5;
  const unmeasured = hasNewApiAdmin() && !measured && !deps.logBurn;
  const eco = ecoMultiplier(config);
  return {
    shared: true,
    accounts: accounts.count,
    account_tiers: accounts.tiers,
    account_list: accounts.list,
    budget_source: total ? "total" : accounts.source,
    burn_source: measured ? "consume_logs" : "pass_usage",
    burn_measured_at: measured && logs.at ? new Date(logs.at).toISOString() : null,
    burn_status: measured ? "ok" : logs.reason || "unmeasured",
    window_7d: {
      budget_credits_usd: budgetUsd7,
      burned_credits_usd: microToUsd(burn7),
      remaining_credits_usd: microToUsd(remain7),
      used_pct: usedPct7,
      alert: usedPct7 >= config.pool.alert_pct,
      exhausted: exhausted7,
    },
    window_5h: {
      applies: fiveApplies,
      budget_credits_usd: budgetUsd5,
      burned_credits_usd: microToUsd(burn5),
      remaining_credits_usd: microToUsd(remain5),
      exhausted: exhausted5,
    },
    remaining_face_usd: {
      flash_1214: config.multipliers.flash_1214 > 0 ? microToUsd(remain7) / config.multipliers.flash_1214 : 0,
      eco: eco > 0 ? microToUsd(remain7) / eco : 0,
    },
    multipliers: { ...config.multipliers, eco_effective: eco },
    pass_blocked: exhausted7 || exhausted5 || unmeasured,
    spill_to_api_wallet: false,
  };
}
