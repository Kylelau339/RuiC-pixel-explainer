/**
 * Customer Usage, Cost Breakdown & "Saved vs Official" Proof engine.
 *
 * Reads New API's SQLite `one-api.db` strictly read-only (`query_only = ON`),
 * always scoped to `WHERE type = 2 AND user_id = ?` derived from the verified
 * `cd_pay_session` cookie (never query-string user_id).
 *
 * Security & Pricing invariants:
 * - Only exposes public model IDs (`deepseek-v4.1-flash`, `kimi-k3.2-flash`).
 *   Never leaks `*-eco`, `*-1214`, `channel_id`, `upstream_request_id`, or `ip`.
 * - Computes official DeepSeek comparison using `resolvePricingWindow` (CN
 *   holidays & makeup workdays included) strictly on `deepseek-v4.1-flash`.
 *   `kimi-k3.2-flash` is excluded from official-discount claims (cache savings
 *   vs no-cache still apply to both models).
 * - Excludes pass-waived requests via `passUsageLogIds(userId)` so pass users
 *   never see double-billed cash totals.
 * - Falls back gracefully to injected/New API log API when `one-api.db` is absent.
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { resolvePricingWindow } from "./pricing.js";
import { QUOTA_PER_USD, QUOTA_PER_DEEP, listUserConsumeLogs } from "./newapi.js";
import { passUsageLogIds } from "./pass-usage-ledger.js";
import { toNewApiUserId } from "./free-cards.js";
import { checkAuthRateLimit } from "./auth-rate-limit.js";

export const PUBLIC_DEEPSEEK = "deepseek-v4.1-flash";
export const PUBLIC_KIMI = "kimi-k3.2-flash";
export const ALLOWED_PUBLIC_MODELS = Object.freeze([PUBLIC_DEEPSEEK, PUBLIC_KIMI]);

/** Official DeepSeek rates (USD / 1M tokens) per pricing window. */
export const OFFICIAL_DEEPSEEK_RATES = Object.freeze({
  peak: Object.freeze({ miss: 0.3, hit: 0.006, out: 1.2 }),
  off_peak: Object.freeze({ miss: 0.15, hit: 0.003, out: 0.6 }),
});

/** Standard CacheDeep sell rates (USD / 1M tokens) for fallback/reference. */
export const STANDARD_SELL_RATES = Object.freeze({
  deepseek_peak: Object.freeze({ miss: 0.15, hit: 0.003, out: 0.6 }),
  deepseek_off_peak: Object.freeze({ miss: 0.075, hit: 0.0015, out: 0.3 }),
  kimi_flat: Object.freeze({ miss: 0.15, hit: 0.003, out: 0.6 }),
});

const CST_OFFSET_SEC = 8 * 3600;
const CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 500;
/** Cap in-memory summary rows. A normal user stays under this; heavier ranges set `truncated`. */
export const MAX_SUMMARY_ROWS = 20_000;
const MAX_CSV_ROWS = 10_000;

/** @type {Map<string, { at: number, value: any }>} */
const summaryCache = new Map();

let roDb = null;
let roDbFile = null;
let roDbInode = null;
let roDbFrozen = false;

export function clearUsageCache() {
  summaryCache.clear();
}

export function closeUsageDb() {
  try { roDb?.close(); } catch { /* ignore */ }
  roDb = null;
  roDbFile = null;
  roDbInode = null;
  roDbFrozen = false;
}

function defaultLedgerDbPath() {
  return process.env.CD_NEWAPI_DB_PATH || "/opt/cachedeep/new-api/data/one-api.db";
}

function openReadOnlyLedger(filePath) {
  const file = filePath || defaultLedgerDbPath();
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  if (
    roDb &&
    roDbFile === file &&
    roDbInode === stat.ino &&
    !(roDbFrozen && fs.existsSync(`${file}-wal`))
  ) {
    return roDb;
  }
  closeUsageDb();
  const tryOpen = (target) => {
    const conn = new DatabaseSync(target, { readOnly: true });
    try {
      conn.exec("PRAGMA busy_timeout = 5000; PRAGMA query_only = ON;");
      conn.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
      return conn;
    } catch (e) {
      conn.close();
      throw e;
    }
  };
  let frozen = false;
  let conn;
  try {
    conn = tryOpen(file);
  } catch {
    if (fs.existsSync(`${file}-wal`)) return null;
    try {
      const url = pathToFileURL(file);
      url.searchParams.set("immutable", "1");
      conn = tryOpen(url);
      frozen = true;
    } catch {
      return null;
    }
  }
  roDb = conn;
  roDbFile = file;
  roDbInode = stat.ino;
  roDbFrozen = frozen;
  return conn;
}

function parseOther(other) {
  if (!other) return {};
  if (typeof other === "object") return other;
  try {
    const parsed = JSON.parse(String(other));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Strict allowlist public model mapper — zero internal ID leaks. */
export function publicModelFromLog(log, other = null) {
  const o = other || parseOther(log?.other);
  const candidates = [
    o?.admin_info?.cd_requested_model,
    o?.response_model?.requested_model,
    o?.admin_info?.cd_upstream_model,
    o?.upstream_model_name,
    o?.response_model?.upstream_model,
    log?.model_name,
  ]
    .map((x) => String(x || "").trim().toLowerCase())
    .filter(Boolean);
  for (const c of candidates) {
    if (c === PUBLIC_KIMI || c.startsWith("kimi-")) return PUBLIC_KIMI;
  }
  return PUBLIC_DEEPSEEK;
}

function roundUsd(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 1e6) / 1e6;
}

function roundDeep(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 1e4) / 1e4;
}

function roundPct(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

/** YYYY-MM-DD in Asia/Taipei (UTC+8). */
export function dayCstFromSec(unixSec) {
  const sec = Number(unixSec || 0);
  if (!(sec > 0)) return "";
  return new Date((sec + CST_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
}

function startOfTodayCstSec(nowMs = Date.now()) {
  const shifted = new Date(nowMs + CST_OFFSET_SEC * 1000);
  shifted.setUTCHours(0, 0, 0, 0);
  return Math.floor((shifted.getTime() - CST_OFFSET_SEC * 1000) / 1000);
}

function parseYmdCstStartSec(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || "").trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const utcMs = Date.UTC(y, mo - 1, d, 0, 0, 0) - CST_OFFSET_SEC * 1000;
  return Math.floor(utcMs / 1000);
}

/**
 * Resolve `[startSec, endSec)` in UTC+8 calendar days.
 * Supports `today | 7d | 30d | 90d | custom` (with `from`, `to` YYYY-MM-DD inclusive).
 */
export function resolveUsageWindow({ range = "30d", from = "", to = "", nowMs = Date.now() } = {}) {
  const r = String(range || "30d").trim().toLowerCase();
  const todayStart = startOfTodayCstSec(nowMs);
  const tomorrowStart = todayStart + 86400;

  if (r === "custom") {
    const startSec = parseYmdCstStartSec(from);
    const toStart = parseYmdCstStartSec(to);
    if (startSec != null && toStart != null && toStart >= startSec) {
      const endSec = toStart + 86400;
      const clampedStart = Math.max(startSec, endSec - 366 * 86400);
      return {
        range: "custom",
        startSec: clampedStart,
        endSec,
        from: dayCstFromSec(clampedStart),
        to: dayCstFromSec(endSec - 86400),
      };
    }
  }
  if (r === "today" || r === "1d") {
    return {
      range: "today",
      startSec: todayStart,
      endSec: tomorrowStart,
      from: dayCstFromSec(todayStart),
      to: dayCstFromSec(todayStart),
    };
  }
  const days = r === "7d" ? 7 : r === "90d" ? 90 : 30;
  const startSec = tomorrowStart - days * 86400;
  return {
    range: `${days}d`,
    startSec,
    endSec: tomorrowStart,
    from: dayCstFromSec(startSec),
    to: dayCstFromSec(todayStart),
  };
}

function normalizeModelFilter(model) {
  const m = String(model || "").trim().toLowerCase();
  if (!m || m === "all") return null;
  if (m === PUBLIC_KIMI || m.startsWith("kimi-")) return PUBLIC_KIMI;
  if (m === PUBLIC_DEEPSEEK || m.startsWith("deepseek-")) return PUBLIC_DEEPSEEK;
  return "__none__";
}

function normalizeTokenIdFilter(tokenId) {
  if (tokenId == null || tokenId === "" || String(tokenId).toLowerCase() === "all") return null;
  const n = Number(tokenId);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function toFiniteNonNeg(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toCreatedSec(raw) {
  const n = Number(raw || 0);
  if (!(n > 0)) return 0;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

/**
 * Compute exact per-request cost & savings breakdown for a single consume log row.
 * Zero internal IDs are included in the returned object.
 */
export function computeUsageRow(log, passLogIdSet = null) {
  const other = parseOther(log?.other);
  const pubModel = publicModelFromLog(log, other);
  const isKimi = pubModel === PUBLIC_KIMI;
  const createdSec = toCreatedSec(log?.created_at);
  const winInfo = createdSec > 0 ? resolvePricingWindow(new Date(createdSec * 1000)) : { window: "peak" };
  const win = winInfo.window === "off_peak" ? "off_peak" : "peak";

  const promptTokens = Math.max(0, Math.floor(Number(log?.prompt_tokens) || 0));
  const rawCache = Math.max(0, Math.floor(Number(other?.cache_tokens ?? log?.cache_tokens ?? 0) || 0));
  const hitTokens = Math.min(promptTokens, rawCache);
  const missTokens = Math.max(0, promptTokens - hitTokens);
  const outTokens = Math.max(0, Math.floor(Number(log?.completion_tokens) || 0));
  const totalTokens = promptTokens + outTokens;
  const quota = Math.max(0, Number(log?.quota) || 0);

  const rawModelRatio = toFiniteNonNeg(other?.model_ratio);
  const modelRatio = rawModelRatio != null && rawModelRatio > 0 ? rawModelRatio : 0.15;
  const rawCompRatio = toFiniteNonNeg(other?.completion_ratio);
  const completionRatio = rawCompRatio != null ? rawCompRatio : 4;
  const rawCacheRatio = toFiniteNonNeg(other?.cache_ratio);
  const userGrp = toFiniteNonNeg(other?.user_group_ratio);
  const baseGrp = toFiniteNonNeg(other?.group_ratio);
  const groupRatio =
    userGrp != null && userGrp > 0
      ? userGrp
      : baseGrp != null
        ? baseGrp
        : quota === 0
          ? 0
          : win === "peak" || isKimi
            ? 0.5
            : 0.25;
  const cacheRatio =
    rawCacheRatio != null
      ? rawCacheRatio
      : other?.cache_ratio === 0 || other?.cache_ratio === "0" || quota === 0
        ? 0
        : 0.02;

  const idStr = log?.id != null ? String(log.id) : "";
  const reqIdStr = log?.request_id != null ? String(log.request_id) : "";
  const isPass = Boolean(
    passLogIdSet && ((idStr && passLogIdSet.has(idStr)) || (reqIdStr && passLogIdSet.has(reqIdStr)))
  );
  const isPromoFree = !isPass && groupRatio === 0;
  const isFreeHit = !isPass && !isPromoFree && hitTokens > 0 && cacheRatio === 0;

  const rawBilledUsd = quota / QUOTA_PER_USD;
  const rawMissUsd = (missTokens * modelRatio * groupRatio) / QUOTA_PER_USD;
  const rawHitUsd = (hitTokens * modelRatio * cacheRatio * groupRatio) / QUOTA_PER_USD;
  const rawOutUsd = (outTokens * modelRatio * completionRatio * groupRatio) / QUOTA_PER_USD;

  let billingSource = "payg";
  if (isPass) billingSource = "pass";
  else if (isPromoFree) billingSource = "promo_free";
  else if (isFreeHit) billingSource = "free_hit";

  const billedUsd = isPass ? 0 : rawBilledUsd;
  const missUsd = isPass ? 0 : rawMissUsd;
  const hitUsd = isPass ? 0 : rawHitUsd;
  const outUsd = isPass ? 0 : rawOutUsd;

  // Standard reference sell rate for pure cache-savings math (never inflates promo discounts).
  const stdSell = isKimi
    ? STANDARD_SELL_RATES.kimi_flat
    : win === "peak"
      ? STANDARD_SELL_RATES.deepseek_peak
      : STANDARD_SELL_RATES.deepseek_off_peak;
  const activeMissPer1M = billingSource === "payg" || billingSource === "free_hit" ? modelRatio * 2 * groupRatio : stdSell.miss;
  const activeHitPer1M = billingSource === "payg" || billingSource === "free_hit" ? modelRatio * 2 * cacheRatio * groupRatio : stdSell.hit;
  const activeOutPer1M = billingSource === "payg" || billingSource === "free_hit" ? modelRatio * 2 * completionRatio * groupRatio : stdSell.out;

  // Official equivalent strictly for DeepSeek (never claim unverified Kimi official discount).
  let officialUsd = null;
  let savedVsOfficialUsd = 0;
  if (!isKimi && !isPass) {
    const off = OFFICIAL_DEEPSEEK_RATES[win];
    officialUsd = (missTokens * off.miss + hitTokens * off.hit + outTokens * off.out) / 1e6;
    savedVsOfficialUsd = Math.max(0, officialUsd - billedUsd);
  }

  // No-cache comparison at active (or standard) sell rates for both models.
  const nocacheUsd = isPass ? 0 : (promptTokens * activeMissPer1M + outTokens * activeOutPer1M) / 1e6;
  const savedVsNocacheUsd = isPass || isPromoFree
    ? 0
    : Math.max(0, (hitTokens * (activeMissPer1M - activeHitPer1M)) / 1e6);
  const promoFreeHitSavedUsd = isFreeHit ? (hitTokens * stdSell.hit) / 1e6 : 0;

  const useTime = Number(log?.use_time || 0);
  const latencyMs = useTime > 0 && useTime < 1000 ? Math.round(useTime * 1000) : Math.round(Math.max(0, useTime));
  const frt = Number(other?.frt);
  const ttftMs = Number.isFinite(frt) && frt > 0 ? Math.round(frt) : null;

  return {
    id: log?.id ?? null,
    when: createdSec > 0 ? new Date(createdSec * 1000).toISOString() : "",
    day_cst: dayCstFromSec(createdSec),
    window: isKimi ? "flat" : win,
    model: pubModel,
    token_id: log?.token_id != null ? Number(log.token_id) || null : null,
    token_name: String(log?.token_name || "").slice(0, 80),
    request_id: reqIdStr.slice(0, 128),
    stream: Boolean(log?.is_stream),
    billing_source: billingSource,
    prompt_tokens: promptTokens,
    miss_tokens: missTokens,
    hit_tokens: hitTokens,
    out_tokens: outTokens,
    total_tokens: totalTokens,
    cache: hitTokens > 0 ? "hit" : "miss",
    miss_usd: roundUsd(missUsd),
    miss_deep: roundDeep(missUsd / 0.1),
    hit_usd: roundUsd(hitUsd),
    hit_deep: roundDeep(hitUsd / 0.1),
    out_usd: roundUsd(outUsd),
    out_deep: roundDeep(outUsd / 0.1),
    total_usd: roundUsd(billedUsd),
    total_deep: roundDeep(billedUsd / 0.1),
    pass_equivalent_usd: isPass ? roundUsd(rawBilledUsd) : 0,
    pass_equivalent_deep: isPass ? roundDeep(rawBilledUsd / 0.1) : 0,
    official_usd: officialUsd != null ? roundUsd(officialUsd) : null,
    official_deep: officialUsd != null ? roundDeep(officialUsd / 0.1) : null,
    saved_vs_official_usd: roundUsd(savedVsOfficialUsd),
    saved_vs_official_deep: roundDeep(savedVsOfficialUsd / 0.1),
    nocache_usd: roundUsd(nocacheUsd),
    saved_vs_nocache_usd: roundUsd(savedVsNocacheUsd),
    saved_vs_nocache_deep: roundDeep(savedVsNocacheUsd / 0.1),
    promo_free_hit_saved_usd: roundUsd(promoFreeHitSavedUsd),
    promo_free_hit_saved_deep: roundDeep(promoFreeHitSavedUsd / 0.1),
    latency_ms: latencyMs,
    latency_s: latencyMs > 0 ? Math.round((latencyMs / 1000) * 100) / 100 : null,
    ttft_ms: ttftMs,
    unit_rates_per_1m: {
      miss_usd: roundUsd(activeMissPer1M),
      hit_usd: roundUsd(activeHitPer1M),
      out_usd: roundUsd(activeOutPer1M),
    },
    _raw: {
      billedUsd,
      missUsd,
      hitUsd,
      outUsd,
      officialUsd: officialUsd ?? 0,
      savedVsOfficialUsd,
      nocacheUsd,
      savedVsNocacheUsd,
      promoFreeHitSavedUsd,
      passEqUsd: isPass ? rawBilledUsd : 0,
      dsEligible: !isKimi && !isPass,
      isPass,
    },
  };
}

function stripRaw(row) {
  const { _raw, ...pub } = row;
  void _raw;
  return pub;
}

function newBucket(extra = {}) {
  return {
    ...extra,
    requests: 0,
    pass_requests: 0,
    peak_requests: 0,
    off_peak_requests: 0,
    tokens: 0,
    prompt_tokens: 0,
    miss_tokens: 0,
    hit_tokens: 0,
    out_tokens: 0,
    billed_usd: 0,
    miss_usd: 0,
    hit_usd: 0,
    out_usd: 0,
    pass_waived_usd: 0,
    deepseek_official_usd: 0,
    saved_vs_official_usd: 0,
    nocache_usd: 0,
    saved_vs_nocache_usd: 0,
    promo_free_hit_saved_usd: 0,
    latency_sum_ms: 0,
    latency_n: 0,
  };
}

function addToBucket(b, row) {
  const r = row._raw;
  b.requests += 1;
  if (r.isPass) {
    b.pass_requests += 1;
    b.pass_waived_usd += r.passEqUsd;
  }
  if (row.window === "peak") b.peak_requests += 1;
  else if (row.window === "off_peak") b.off_peak_requests += 1;
  b.tokens += row.total_tokens;
  b.prompt_tokens += row.prompt_tokens;
  b.miss_tokens += row.miss_tokens;
  b.hit_tokens += row.hit_tokens;
  b.out_tokens += row.out_tokens;
  b.billed_usd += r.billedUsd;
  b.miss_usd += r.missUsd;
  b.hit_usd += r.hitUsd;
  b.out_usd += r.outUsd;
  if (r.dsEligible) {
    b.deepseek_official_usd += r.officialUsd;
    b.saved_vs_official_usd += r.savedVsOfficialUsd;
  }
  b.nocache_usd += r.nocacheUsd;
  b.saved_vs_nocache_usd += r.savedVsNocacheUsd;
  b.promo_free_hit_saved_usd += r.promoFreeHitSavedUsd;
  if (row.latency_ms > 0) {
    b.latency_sum_ms += row.latency_ms;
    b.latency_n += 1;
  }
}

function finalizeBucket(b) {
  const hitRatePct = b.prompt_tokens > 0 ? roundPct((b.hit_tokens / b.prompt_tokens) * 100) : 0;
  const savedOffPct =
    b.deepseek_official_usd > 0 ? roundPct((b.saved_vs_official_usd / b.deepseek_official_usd) * 100) : 0;
  const savedNcPct = b.nocache_usd > 0 ? roundPct((b.saved_vs_nocache_usd / b.nocache_usd) * 100) : 0;
  const { latency_sum_ms, latency_n, ...rest } = b;
  return {
    ...rest,
    hit_rate_pct: hitRatePct,
    avg_latency_ms: latency_n > 0 ? Math.round(latency_sum_ms / latency_n) : 0,
    billed_usd: roundUsd(b.billed_usd),
    billed_deep: roundDeep(b.billed_usd / 0.1),
    miss_usd: roundUsd(b.miss_usd),
    miss_deep: roundDeep(b.miss_usd / 0.1),
    hit_usd: roundUsd(b.hit_usd),
    hit_deep: roundDeep(b.hit_usd / 0.1),
    out_usd: roundUsd(b.out_usd),
    out_deep: roundDeep(b.out_usd / 0.1),
    pass_waived_usd: roundUsd(b.pass_waived_usd),
    pass_waived_deep: roundDeep(b.pass_waived_usd / 0.1),
    deepseek_official_usd: roundUsd(b.deepseek_official_usd),
    deepseek_official_deep: roundDeep(b.deepseek_official_usd / 0.1),
    saved_vs_official_usd: roundUsd(b.saved_vs_official_usd),
    saved_vs_official_deep: roundDeep(b.saved_vs_official_usd / 0.1),
    saved_vs_official_pct: savedOffPct,
    nocache_usd: roundUsd(b.nocache_usd),
    saved_vs_nocache_usd: roundUsd(b.saved_vs_nocache_usd),
    saved_vs_nocache_deep: roundDeep(b.saved_vs_nocache_usd / 0.1),
    saved_vs_nocache_pct: savedNcPct,
    promo_free_hit_saved_usd: roundUsd(b.promo_free_hit_saved_usd),
    promo_free_hit_saved_deep: roundDeep(b.promo_free_hit_saved_usd / 0.1),
  };
}

function getCache(key, nowMs) {
  const hit = summaryCache.get(key);
  if (!hit) return null;
  if (nowMs - hit.at > CACHE_TTL_MS) {
    summaryCache.delete(key);
    return null;
  }
  return hit.value;
}

function setCache(key, value, nowMs) {
  if (summaryCache.size >= CACHE_MAX_ENTRIES) {
    for (const [k, v] of summaryCache) {
      if (nowMs - v.at > CACHE_TTL_MS) summaryCache.delete(k);
    }
    while (summaryCache.size >= CACHE_MAX_ENTRIES) {
      summaryCache.delete(summaryCache.keys().next().value);
    }
  }
  summaryCache.set(key, { at: nowMs, value });
}

const CACHE_TOKENS_SQL =
  "COALESCE(CAST(json_extract(CASE WHEN json_valid(other) THEN other ELSE '{}' END, '$.cache_tokens') AS INTEGER), 0)";

function loadRowsFromSqlite(apiId, win, { dbPath, tokenId = null, modelFilter = null, cacheFilter = "all", limit = MAX_SUMMARY_ROWS } = {}) {
  const db = openReadOnlyLedger(dbPath);
  if (!db) return null;
  if (modelFilter === "__none__") return [];
  const clauses = ["type = 2", "user_id = ?", "created_at >= ?", "created_at < ?"];
  const args = [Number(apiId), win.startSec, win.endSec];
  if (tokenId != null) {
    clauses.push("token_id = ?");
    args.push(Number(tokenId));
  }
  if (modelFilter === PUBLIC_KIMI) {
    clauses.push("(model_name = ? OR model_name LIKE 'kimi-%')");
    args.push(PUBLIC_KIMI);
  } else if (modelFilter === PUBLIC_DEEPSEEK) {
    clauses.push("(model_name = ? OR (model_name NOT LIKE 'kimi-%'))");
    args.push(PUBLIC_DEEPSEEK);
  }
  if (cacheFilter === "hit") clauses.push(`${CACHE_TOKENS_SQL} > 0`);
  else if (cacheFilter === "miss") clauses.push(`${CACHE_TOKENS_SQL} <= 0`);
  const sql = `
    SELECT id, created_at, token_id, token_name, model_name, quota,
           prompt_tokens, completion_tokens, use_time, is_stream, request_id, other
    FROM logs
    WHERE ${clauses.join(" AND ")}
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `;
  const rowLimit = Math.min(MAX_SUMMARY_ROWS, Math.max(1, Math.floor(Number(limit) || MAX_SUMMARY_ROWS)));
  return db.prepare(sql).all(...args, rowLimit);
}

function loadKeysFromSqlite(apiId, win, { dbPath } = {}) {
  const db = openReadOnlyLedger(dbPath);
  if (!db) return [];
  return db
    .prepare(
      `SELECT DISTINCT token_id, token_name
       FROM logs
       WHERE type = 2 AND user_id = ? AND created_at >= ? AND created_at < ?
       ORDER BY token_name ASC`
    )
    .all(Number(apiId), win.startSec, win.endSec)
    .map((r) => ({ token_id: r.token_id != null ? Number(r.token_id) || null : null, token_name: String(r.token_name || "") }));
}

async function loadRowsFallback(apiId, username, win, deps = {}) {
  const fetcher = deps.fetchLogsFallback || listUserConsumeLogs;
  if (!username) return [];
  const out = [];
  for (let page = 1; page <= 5; page += 1) {
    const res = await fetcher({
      username,
      startTimestamp: win.startSec,
      endTimestamp: win.endSec,
      pageSize: 100,
      page,
    });
    if (!res?.ok) break;
    const items = Array.isArray(res.items) ? res.items : [];
    for (const item of items) {
      if (item.user_id != null && Number(item.user_id) !== Number(apiId)) continue;
      out.push(item);
    }
    if (items.length < 100) break;
  }
  return out;
}

function getPassIds(userId, deps = {}) {
  if (deps.passLogIds instanceof Set) return deps.passLogIds;
  if (typeof deps.getPassLogIds === "function") return deps.getPassLogIds(userId);
  try {
    return passUsageLogIds(userId);
  } catch {
    return new Set();
  }
}

function filterComputedRows(rows, { modelFilter, tokenId, cacheFilter }) {
  return rows.filter((row) => {
    if (modelFilter === "__none__") return false;
    if (modelFilter && row.model !== modelFilter) return false;
    if (tokenId != null && row.token_id !== tokenId) return false;
    if (cacheFilter === "hit" && row.cache !== "hit") return false;
    if (cacheFilter === "miss" && row.cache !== "miss") return false;
    return true;
  });
}

/**
 * Customer usage summary + day/model/key breakdowns + Saved vs Official proof.
 * Always scoped strictly to `sessionUserId`.
 */
export async function getUserUsageSummary(sessionUserId, query = {}, deps = {}) {
  const apiId = toNewApiUserId(sessionUserId);
  if (!apiId) return { ok: false, status: 401, error: "unauthorized" };
  const nowMs = deps.nowMs ?? Date.now();
  const win = resolveUsageWindow({
    range: query.range,
    from: query.from,
    to: query.to,
    nowMs,
  });
  const modelFilter = normalizeModelFilter(query.model);
  const tokenId = normalizeTokenIdFilter(query.token_id);
  const cacheKey = `${apiId}|${win.range}|${win.from}|${win.to}|${modelFilter || "all"}|${tokenId ?? "all"}`;
  if (!deps.noCache) {
    const cached = getCache(cacheKey, nowMs);
    if (cached) return cached;
  }

  let source = "sqlite";
  let rawRows = loadRowsFromSqlite(apiId, win, {
    dbPath: deps.dbPath,
    tokenId,
    modelFilter,
  });
  let availableKeys = [];
  if (rawRows === null) {
    source = "api_fallback";
    rawRows = await loadRowsFallback(apiId, deps.username, win, deps);
  } else {
    availableKeys = loadKeysFromSqlite(apiId, win, { dbPath: deps.dbPath });
  }

  const passIds = getPassIds(sessionUserId, deps);
  const computed = filterComputedRows(
    rawRows.map((r) => computeUsageRow(r, passIds)),
    { modelFilter, tokenId, cacheFilter: "all" }
  );

  const totalBucket = newBucket();
  const byDayMap = new Map();
  const byModelMap = new Map();
  const byKeyMap = new Map();
  const fallbackKeys = new Map();

  for (const row of computed) {
    addToBucket(totalBucket, row);

    const dKey = row.day_cst || "unknown";
    if (!byDayMap.has(dKey)) byDayMap.set(dKey, newBucket({ day: dKey }));
    addToBucket(byDayMap.get(dKey), row);

    if (!byModelMap.has(row.model)) byModelMap.set(row.model, newBucket({ model: row.model }));
    addToBucket(byModelMap.get(row.model), row);

    const kId = row.token_id != null ? String(row.token_id) : `name:${row.token_name || "(unknown)"}`;
    if (!byKeyMap.has(kId)) {
      byKeyMap.set(
        kId,
        newBucket({
          token_id: row.token_id,
          token_name: row.token_name || "(unnamed)",
        })
      );
    }
    addToBucket(byKeyMap.get(kId), row);
    if (source !== "sqlite" && !fallbackKeys.has(kId)) {
      fallbackKeys.set(kId, { token_id: row.token_id, token_name: row.token_name || "" });
    }
  }

  const totals = finalizeBucket(totalBucket);
  const byDay = [...byDayMap.values()]
    .map(finalizeBucket)
    .sort((a, b) => String(b.day).localeCompare(String(a.day)));
  const byModel = [...byModelMap.values()]
    .map(finalizeBucket)
    .sort((a, b) => b.billed_usd - a.billed_usd || b.requests - a.requests);
  const byKey = [...byKeyMap.values()]
    .map(finalizeBucket)
    .sort((a, b) => b.billed_usd - a.billed_usd || b.requests - a.requests);

  const payload = {
    ok: true,
    tz: "Asia/Taipei",
    currency_unit: "deep",
    usd_per_deep: 0.1,
    source,
    range: win.range,
    from: win.from,
    to: win.to,
    filters: {
      model: modelFilter && modelFilter !== "__none__" ? modelFilter : null,
      token_id: tokenId,
    },
    truncated: rawRows.length >= MAX_SUMMARY_ROWS,
    totals: {
      requests: totals.requests,
      pass_waived_requests: totals.pass_requests,
      peak_requests: totals.peak_requests,
      off_peak_requests: totals.off_peak_requests,
      tokens: totals.tokens,
      prompt_tokens: totals.prompt_tokens,
      miss_tokens: totals.miss_tokens,
      hit_tokens: totals.hit_tokens,
      out_tokens: totals.out_tokens,
      hit_rate_pct: totals.hit_rate_pct,
      avg_latency_ms: totals.avg_latency_ms,
      billed_usd: totals.billed_usd,
      billed_deep: totals.billed_deep,
      miss_usd: totals.miss_usd,
      miss_deep: totals.miss_deep,
      hit_usd: totals.hit_usd,
      hit_deep: totals.hit_deep,
      out_usd: totals.out_usd,
      out_deep: totals.out_deep,
      pass_waived_usd: totals.pass_waived_usd,
      pass_waived_deep: totals.pass_waived_deep,
    },
    savings: {
      deepseek_official_usd: totals.deepseek_official_usd,
      deepseek_official_deep: totals.deepseek_official_deep,
      saved_vs_official_usd: totals.saved_vs_official_usd,
      saved_vs_official_deep: totals.saved_vs_official_deep,
      saved_vs_official_pct: totals.saved_vs_official_pct,
      nocache_usd: totals.nocache_usd,
      saved_vs_nocache_usd: totals.saved_vs_nocache_usd,
      saved_vs_nocache_deep: totals.saved_vs_nocache_deep,
      saved_vs_nocache_pct: totals.saved_vs_nocache_pct,
      promo_free_hit_saved_usd: totals.promo_free_hit_saved_usd,
      promo_free_hit_saved_deep: totals.promo_free_hit_saved_deep,
      note: "deepseek-v4.1-flash 對比同窗口官方價（含中國法定節假日與調休）；kimi-k3.2-flash 僅計入快取命中節省，不計入官方折扣宣稱。",
    },
    by_day: byDay,
    by_model: byModel,
    by_key: byKey,
    available_keys: source === "sqlite" ? availableKeys : [...fallbackKeys.values()],
  };

  if (!deps.noCache) setCache(cacheKey, payload, nowMs);
  return payload;
}

/**
 * Paginated per-request usage breakdown (strictly scoped to `sessionUserId`).
 */
export async function getUserUsageRequests(sessionUserId, query = {}, deps = {}) {
  const apiId = toNewApiUserId(sessionUserId);
  if (!apiId) return { ok: false, status: 401, error: "unauthorized" };
  const nowMs = deps.nowMs ?? Date.now();
  const win = resolveUsageWindow({
    range: query.range,
    from: query.from,
    to: query.to,
    nowMs,
  });
  const modelFilter = normalizeModelFilter(query.model);
  const tokenId = normalizeTokenIdFilter(query.token_id);
  const cacheRaw = String(query.cache || "all").trim().toLowerCase();
  const cacheFilter = cacheRaw === "hit" || cacheRaw === "miss" ? cacheRaw : "all";
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.page_size) || 50)));
  const offset = (page - 1) * pageSize;

  const db = openReadOnlyLedger(deps.dbPath);
  const passIds = getPassIds(sessionUserId, deps);
  if (db) {
    if (modelFilter === "__none__") {
      return {
        ok: true,
        source: "sqlite",
        range: win.range,
        from: win.from,
        to: win.to,
        page,
        page_size: pageSize,
        total: 0,
        items: [],
      };
    }
    const clauses = ["type = 2", "user_id = ?", "created_at >= ?", "created_at < ?"];
    const args = [Number(apiId), win.startSec, win.endSec];
    if (tokenId != null) {
      clauses.push("token_id = ?");
      args.push(Number(tokenId));
    }
    if (modelFilter === PUBLIC_KIMI) {
      clauses.push("(model_name = ? OR model_name LIKE 'kimi-%')");
      args.push(PUBLIC_KIMI);
    } else if (modelFilter === PUBLIC_DEEPSEEK) {
      clauses.push("(model_name = ? OR (model_name NOT LIKE 'kimi-%'))");
      args.push(PUBLIC_DEEPSEEK);
    }
    const cacheExpr =
      "COALESCE(CAST(json_extract(CASE WHEN json_valid(other) THEN other ELSE '{}' END, '$.cache_tokens') AS INTEGER), 0)";
    if (cacheFilter === "hit") clauses.push(`${cacheExpr} > 0`);
    else if (cacheFilter === "miss") clauses.push(`${cacheExpr} <= 0`);

    const where = clauses.join(" AND ");
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM logs WHERE ${where}`).get(...args)?.n || 0);
    const rows = db
      .prepare(
        `SELECT id, created_at, token_id, token_name, model_name, quota,
                prompt_tokens, completion_tokens, use_time, is_stream, request_id, other
         FROM logs
         WHERE ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, offset);
    return {
      ok: true,
      source: "sqlite",
      range: win.range,
      from: win.from,
      to: win.to,
      page,
      page_size: pageSize,
      total,
      items: rows.map((r) => stripRaw(computeUsageRow(r, passIds))),
    };
  }

  // Fallback when SQLite ledger is unmounted
  const rawRows = await loadRowsFallback(apiId, deps.username, win, deps);
  const filtered = filterComputedRows(
    rawRows.map((r) => computeUsageRow(r, passIds)),
    { modelFilter, tokenId, cacheFilter }
  );
  return {
    ok: true,
    source: "api_fallback",
    range: win.range,
    from: win.from,
    to: win.to,
    page,
    page_size: pageSize,
    total: filtered.length,
    items: filtered.slice(offset, offset + pageSize).map(stripRaw),
  };
}

/** Neutralize Excel/Sheets CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`). */
export function csvSafeCell(value) {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Generate UTF-8 BOM CSV export of customer usage (rate-limited 3/min/user, max 10,000 rows).
 */
export async function exportUserUsageCsv(sessionUserId, query = {}, deps = {}) {
  const apiId = toNewApiUserId(sessionUserId);
  if (!apiId) return { ok: false, status: 401, error: "unauthorized" };
  if (!deps.skipRateLimit) {
    const rl = checkAuthRateLimit("usage_csv_export", String(apiId), { max: 3, windowSec: 60 });
    if (!rl.ok) {
      return { ok: false, status: 429, error: "rate_limited", retryAfterSec: rl.retryAfterSec };
    }
  }
  const win = resolveUsageWindow({
    range: query.range,
    from: query.from,
    to: query.to,
    nowMs: deps.nowMs ?? Date.now(),
  });
  const modelFilter = normalizeModelFilter(query.model);
  const tokenId = normalizeTokenIdFilter(query.token_id);
  const cacheRaw = String(query.cache || "all").trim().toLowerCase();
  const cacheFilter = cacheRaw === "hit" || cacheRaw === "miss" ? cacheRaw : "all";

  let rawRows = loadRowsFromSqlite(apiId, win, {
    dbPath: deps.dbPath,
    tokenId,
    modelFilter,
    cacheFilter,
    limit: MAX_CSV_ROWS,
  });
  if (rawRows === null) {
    rawRows = await loadRowsFallback(apiId, deps.username, win, deps);
  }
  const passIds = getPassIds(sessionUserId, deps);
  const rows = filterComputedRows(
    rawRows.map((r) => computeUsageRow(r, passIds)),
    { modelFilter, tokenId, cacheFilter }
  ).slice(0, MAX_CSV_ROWS);

  const header = [
    "when_iso",
    "day_cst",
    "window",
    "model",
    "token_name",
    "billing_source",
    "prompt_tokens",
    "miss_tokens",
    "hit_tokens",
    "out_tokens",
    "miss_usd",
    "hit_usd",
    "out_usd",
    "total_usd",
    "total_deep",
    "official_usd",
    "saved_vs_official_usd",
    "saved_vs_nocache_usd",
    "latency_s",
    "request_id",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.when,
        r.day_cst,
        r.window,
        r.model,
        r.token_name,
        r.billing_source,
        r.prompt_tokens,
        r.miss_tokens,
        r.hit_tokens,
        r.out_tokens,
        r.miss_usd,
        r.hit_usd,
        r.out_usd,
        r.total_usd,
        r.total_deep,
        r.official_usd ?? "",
        r.saved_vs_official_usd,
        r.saved_vs_nocache_usd,
        r.latency_s ?? "",
        r.request_id,
      ]
        .map(csvSafeCell)
        .join(",")
    );
  }
  return {
    ok: true,
    filename: `cachedeep-usage-${win.from}-to-${win.to}.csv`,
    row_count: rows.length,
    csv: "\uFEFF" + lines.join("\r\n") + "\r\n",
  };
}
