/**
 * Admin route-mix + 命中免計少收 aggregation.
 * Supplier pack economics + New API consume logs + routing-proxy counters.
 */
import fs from "node:fs";
import path from "node:path";
import {
  hasNewApiAdmin,
  listConsumeLogs,
  QUOTA_PER_USD,
  QUOTA_PER_DEEP,
} from "./newapi.js";
import { readSiteConfig } from "./site-config.js";
import { listRebatesApplied } from "./free-cards.js";
import { ecoMultiplier, poolBudget, readPassEngineConfig } from "./pass-engine-config.js";
import { sharedPoolState } from "./pass-pool.js";
export {
  parseRange,
  rangeLabel,
  rangeHours,
  rangeWindow,
  cacheHitSummary,
} from "./route-mix-hit.js";
import {
  parseRange,
  rangeLabel,
  rangeWindow,
  cacheHitSummary,
} from "./route-mix-hit.js";

export const FLASH_MODEL = "deepseek-v4.1-flash";
export const ECO_MODEL = "deepseek-v4.1-flash-eco";
export const KIMI_MODEL = "kimi-k3.2-flash";
export const KIMI_UPSTREAM_MODEL = "kimi-k3.2-flash-eco";

/**
 * Upstream model actually served for a consume log. The Kimi log scrub trigger
 * moves the real upstream id into admin_info.cd_upstream_model.
 */
export function upstreamModelFromLog(log) {
  const other = parseOther(log);
  const name = String(log?.model_name || "");
  const recorded =
    other.admin_info?.cd_upstream_model ||
    other.upstream_model_name ||
    other.response_model?.upstream_model ||
    "";
  if (recorded === KIMI_UPSTREAM_MODEL || name === KIMI_UPSTREAM_MODEL) return KIMI_UPSTREAM_MODEL;
  if (name === KIMI_MODEL) return KIMI_UPSTREAM_MODEL;
  return String(recorded || name);
}

/** Model the routing proxy asked New API for, before the log scrub rewrote model_name. */
export function requestedModelFromLog(log) {
  const other = parseOther(log);
  return String(other.admin_info?.cd_requested_model || other.response_model?.requested_model || log?.model_name || "");
}

export function isKimiLog(log) {
  return upstreamModelFromLog(log) === KIMI_UPSTREAM_MODEL;
}

/** Official unit prices USD / 1M tokens. Admin config overrides these defaults. */
export const SUPPLIER_USD_PER_1M = {
  input: 0.3,
  output: 1.2,
  cache_read: 0.006,
};

/**
 * Shared 1× Coding Plan pool. Flash 1214 and Eco debit this one budget.
 * Legacy split fields stay for older admin payloads; remaining math uses shared_pool.
 */
export const PACK = {
  flash_credit_usd: 20,
  eco_credit_usd: 20,
  shared_extra_usd: 0,
  shared_pool_credits_usd: 20,
  monthly_reset_usd: 14,
};

export function liveSupplierPrices(config = readPassEngineConfig()) {
  return {
    input: config.official_usd_per_1m.miss,
    output: config.official_usd_per_1m.output,
    cache_read: config.official_usd_per_1m.hit,
  };
}

export function liveMultipliers(config = readPassEngineConfig()) {
  return {
    flash_1214: config.multipliers.flash_1214,
    eco: ecoMultiplier(config),
  };
}

/** Sell cache-hit list rate USD / 1M (standard half off-peak). */
export const SELL_CACHE_HIT_USD_PER_1M = 0.0015;
export const KIMI_SELL_CACHE_HIT_USD_PER_1M = 0.003;
/** kimi-k3.2-flash-eco Coding Plan multiplier. */
export const KIMI_MULTIPLIER = 0.42;

/** Normal New API cache_ratio when launch promo is off. */
export const NORMAL_CACHE_RATIO = 0.02;

function parseOther(log) {
  let other = log?.other;
  if (typeof other === "string") {
    try {
      other = JSON.parse(other || "{}");
    } catch {
      other = {};
    }
  }
  return other && typeof other === "object" ? other : {};
}

function modelBucket(modelName) {
  const m = String(modelName || "");
  if (m === KIMI_MODEL || m === KIMI_UPSTREAM_MODEL) return "kimi";
  if (m === ECO_MODEL || m.endsWith("-eco")) return "eco";
  if (m === FLASH_MODEL || m.includes("flash")) return "flash";
  return "other";
}

/**
 * Supplier $ burn for one consume row.
 * cache_read billed at cache rate; remaining prompt at input rate.
 */
export function burnUsdFromLog(log, prices = liveSupplierPrices()) {
  const prompt = Number(log?.prompt_tokens || 0);
  const completion = Number(log?.completion_tokens || 0);
  const other = parseOther(log);
  const cacheTok = Math.max(0, Number(other.cache_tokens || 0));
  const missTok = Math.max(0, prompt - cacheTok);
  const usd =
    (cacheTok / 1e6) * prices.cache_read +
    (missTok / 1e6) * prices.input +
    (completion / 1e6) * prices.output;
  return {
    usd,
    prompt_tokens: prompt,
    completion_tokens: completion,
    cache_tokens: cacheTok,
    total_tokens: prompt + completion,
  };
}

/** Coding Plan credits = official face × model multiplier. */
export function codingCreditsFromLog(log, config = readPassEngineConfig()) {
  const face = burnUsdFromLog(log, liveSupplierPrices(config));
  // The log scrub rewrites model_name, so bucket by the model the proxy asked for, as the usage board does.
  const bucket = isKimiLog(log) ? "kimi" : modelBucket(requestedModelFromLog(log));
  const mult = bucket === "eco" ? ecoMultiplier(config) : bucket === "kimi" ? KIMI_MULTIPLIER : config.multipliers.flash_1214;
  return { ...face, multiplier: mult, credits: face.usd * mult, bucket };
}

/** Forgone sell revenue when hit was free (USD). */
export function forgoneSellUsdFromHitTokens(hitTokens, rate = SELL_CACHE_HIT_USD_PER_1M) {
  const t = Math.max(0, Number(hitTokens) || 0);
  return (t / 1e6) * rate;
}

function emptyModelAgg(id, label, packCredit) {
  return {
    id,
    label,
    internal: true,
    requests: 0,
    tokens: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    cache_tokens: 0,
    est_burn_usd: 0,
    pack_credit_usd: packCredit,
    request_pct: 0,
    token_pct: 0,
    est_remaining_usd: packCredit,
  };
}

/**
 * Scrape routing-proxy process counters (same Docker network or host loopback).
 */
export async function fetchProxyCounters(rangeKey) {
  const base = (
    process.env.CD_ROUTING_PROXY_URL ||
    "http://cachedeep-routing:8788"
  ).replace(/\/$/, "");
  const range = parseRange(rangeKey);
  const urls = [
    `${base}/route-mix?range=${range}`,
    "http://127.0.0.1:8788/route-mix?range=" + range,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.ok) return { ok: true, source: url, data };
    } catch {
      /* try next */
    }
  }
  return { ok: false, error: "proxy_unreachable", data: null };
}

/**
 * Read JSONL from shared data dir (sidecar volume).
 */
export function readJsonlCounters(sinceMs) {
  const dir =
    process.env.CD_ROUTE_MIX_DIR || "/opt/cachedeep/data/route-mix";
  const byPool = Object.create(null);
  const byReason = Object.create(null);
  const byUpstream = Object.create(null);
  let total = 0;
  let files = 0;
  try {
    if (!fs.existsSync(dir)) {
      return { ok: false, error: "no_dir", total, by_pool: byPool, by_reason: byReason, by_upstream: byUpstream, files };
    }
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith("routes-") || !name.endsWith(".jsonl")) continue;
      files += 1;
      let text = "";
      try {
        text = fs.readFileSync(path.join(dir, name), "utf8");
      } catch {
        continue;
      }
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        const t = Date.parse(row.ts || "");
        if (Number.isFinite(sinceMs) && Number.isFinite(t) && t < sinceMs) continue;
        const pool = String(row.pool || "unknown");
        const reason = String(row.reason || "unknown").slice(0, 160);
        const up = String(row.upstream_model || "unknown");
        byPool[pool] = (byPool[pool] || 0) + 1;
        byReason[reason] = (byReason[reason] || 0) + 1;
        byUpstream[up] = (byUpstream[up] || 0) + 1;
        total += 1;
      }
    }
    return { ok: true, total, by_pool: byPool, by_reason: byReason, by_upstream: byUpstream, files };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "jsonl_read_failed",
      total,
      by_pool: byPool,
      by_reason: byReason,
      by_upstream: byUpstream,
      files,
    };
  }
}

function topReasons(byReason, limit = 8) {
  return Object.entries(byReason || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([reason, count]) => ({ reason, count }));
}

/**
 * Aggregate consume logs into flash vs eco burn + forgone (global CacheRatio=0).
 */
export function aggregateConsumeLogs(items, { siteCacheHitFree = false, config = readPassEngineConfig() } = {}) {
  const sharedBudget = poolBudget(config, "7d");
  const flash = emptyModelAgg(FLASH_MODEL, "flash（內部）", sharedBudget);
  const eco = emptyModelAgg(ECO_MODEL, "eco（內部）", sharedBudget);
  const kimi = emptyModelAgg(KIMI_MODEL, "kimi", 0);
  const other = emptyModelAgg("other", "其他", 0);
  let sharedCredits = 0;

  let forgoneGlobalHitTokens = 0;
  let forgoneGlobalRows = 0;
  let forgoneKimiHitTokens = 0;

  for (const log of items || []) {
    if (Number(log.type) !== 2 && log.type != null) continue;
    const bucket = isKimiLog(log) ? "kimi" : modelBucket(requestedModelFromLog(log));
    const target =
      bucket === "kimi" ? kimi : bucket === "eco" ? eco : bucket === "flash" ? flash : other;
    const burn = codingCreditsFromLog(log, config);
    target.requests += 1;
    target.tokens += burn.total_tokens;
    target.prompt_tokens += burn.prompt_tokens;
    target.completion_tokens += burn.completion_tokens;
    target.cache_tokens += burn.cache_tokens;
    target.est_face_usd = (target.est_face_usd || 0) + burn.usd;
    target.est_burn_usd += burn.credits;
    sharedCredits += burn.credits;

    const otherFields = parseOther(log);
    const cacheTok = Math.max(0, Number(otherFields.cache_tokens || 0));
    const cacheRatio = Number(otherFields.cache_ratio);
    // Launch promo: CacheRatio=0 → hit was free at New API; estimate forgone sell.
    if (cacheTok > 0 && (cacheRatio === 0 || (siteCacheHitFree && cacheRatio === 0))) {
      forgoneGlobalHitTokens += cacheTok;
      if (bucket === "kimi") forgoneKimiHitTokens += cacheTok;
      forgoneGlobalRows += 1;
    }
  }

  const all = [flash, eco, kimi, other];
  const reqTotal = all.reduce((n, row) => n + row.requests, 0);
  const tokTotal = all.reduce((n, row) => n + row.tokens, 0);
  for (const row of all) {
    row.request_pct = reqTotal > 0 ? Math.round((row.requests / reqTotal) * 1000) / 10 : 0;
    row.token_pct = tokTotal > 0 ? Math.round((row.tokens / tokTotal) * 1000) / 10 : 0;
    row.est_burn_usd = Math.round(row.est_burn_usd * 1e6) / 1e6;
    row.est_face_usd = Math.round((row.est_face_usd || 0) * 1e6) / 1e6;
    row.est_remaining_usd = Math.round((sharedBudget - sharedCredits) * 1e4) / 1e4;
  }

  const forgone_global_usd =
    forgoneSellUsdFromHitTokens(forgoneGlobalHitTokens - forgoneKimiHitTokens) +
    forgoneSellUsdFromHitTokens(forgoneKimiHitTokens, KIMI_SELL_CACHE_HIT_USD_PER_1M);
  return {
    models: [flash, eco].concat(kimi.requests ? [kimi] : [], other.requests ? [other] : []),
    totals: {
      requests: reqTotal,
      tokens: tokTotal,
      est_burn_usd: Math.round(sharedCredits * 1e6) / 1e6,
      shared_remaining_credits_usd: Math.round((sharedBudget - sharedCredits) * 1e4) / 1e4,
    },
    forgone_global: {
      kind: "global_cache_ratio_0",
      hit_tokens: forgoneGlobalHitTokens,
      rows: forgoneGlobalRows,
      forgone_usd: Math.round(forgone_global_usd * 1e6) / 1e6,
      forgone_deep: Math.round((forgone_global_usd / 0.1) * 100) / 100,
      sell_cache_hit_usd_per_1m: SELL_CACHE_HIT_USD_PER_1M,
      kimi_sell_cache_hit_usd_per_1m: KIMI_SELL_CACHE_HIT_USD_PER_1M,
    },
  };
}

/**
 * Forgone from rebate ledger (quota already credited back).
 * kindFilter: "free_card" | "promo_threshold" | null (all except other filter).
 */
export function aggregateRebateForgone(
  rebates,
  { startSec, endSec, kind = null } = {}
) {
  let hitQuota = 0;
  let rows = 0;
  for (const [logId, entry] of Object.entries(rebates || {})) {
    if (!entry || entry.status !== "credited") continue;
    // Legacy entries lack kind → treat as free_card.
    const entryKind = entry.kind || "free_card";
    if (kind === "free_card") {
      if (entryKind !== "free_card") continue;
    } else if (kind && entryKind !== kind) {
      continue;
    }
    const at = entry.at ? Date.parse(entry.at) : NaN;
    if (Number.isFinite(startSec) && Number.isFinite(at)) {
      const sec = Math.floor(at / 1000);
      if (sec < startSec || sec > endSec) continue;
    }
    const q = Number(entry.hitQuota || 0);
    if (!(q > 0)) continue;
    hitQuota += q;
    rows += 1;
    void logId;
  }
  const forgone_usd = hitQuota / QUOTA_PER_USD;
  return {
    kind: kind || "rebate",
    rows,
    hit_quota: hitQuota,
    forgone_usd: Math.round(forgone_usd * 1e6) / 1e6,
    forgone_deep: Math.round((hitQuota / QUOTA_PER_DEEP) * 100) / 100,
  };
}

/** @deprecated use aggregateRebateForgone(..., { kind: "free_card" }) */
export function aggregateFreeCardForgone(rebates, opts) {
  return aggregateRebateForgone(rebates, { ...opts, kind: "free_card" });
}

/**
 * Full Admin payload for GET /api/admin/route-mix.
 */
export async function buildRouteMixReport(rangeRaw = "24h") {
  const window = rangeWindow(rangeRaw);
  const site = readSiteConfig();
  const siteCacheHitFree = Boolean(site?.promo?.cacheHitFree);

  let logsResult = { ok: false, items: [], error: "no_admin_token", pages: 0 };
  if (hasNewApiAdmin()) {
    logsResult = await listConsumeLogs({
      startTimestamp: window.start,
      endTimestamp: window.end,
      pageSize: 100,
      maxPages: 50,
    });
  }

  const agg = aggregateConsumeLogs(logsResult.items || [], { siteCacheHitFree });
  const rebates = listRebatesApplied();
  const freeCardForgone = aggregateRebateForgone(rebates, {
    startSec: window.start,
    endSec: window.end,
    kind: "free_card",
  });
  const promoThresholdForgone = aggregateRebateForgone(rebates, {
    startSec: window.start,
    endSec: window.end,
    kind: "promo_threshold",
  });
  // Entries without kind (legacy free-card) already counted as free_card.
  // Threshold promo forgone is post-settle; CacheRatio=0 legacy still in forgone_global.

  const forgone_total_usd =
    Math.round(
      (agg.forgone_global.forgone_usd +
        freeCardForgone.forgone_usd +
        promoThresholdForgone.forgone_usd) *
        1e6
    ) / 1e6;
  const forgone_total_deep =
    Math.round((forgone_total_usd / 0.1) * 100) / 100;

  const proxy = await fetchProxyCounters(window.range);
  const jsonl = readJsonlCounters(window.start * 1000);

  // Prefer JSONL for ranged request mix; fall back to live process counters.
  let requestMix = null;
  if (jsonl.ok && jsonl.total > 0) {
    requestMix = {
      source: "jsonl",
      total: jsonl.total,
      by_pool: jsonl.by_pool,
      by_reason: jsonl.by_reason,
      by_upstream: jsonl.by_upstream,
      top_reasons: topReasons(jsonl.by_reason),
    };
  } else if (proxy.ok && proxy.data) {
    const d = proxy.data;
    const fromJsonl = d.jsonl && d.jsonl.total > 0 ? d.jsonl : null;
    requestMix = {
      source: fromJsonl ? "proxy_jsonl" : "proxy_memory",
      total: fromJsonl ? fromJsonl.total : d.total,
      by_pool: fromJsonl ? fromJsonl.by_pool : d.by_pool,
      by_reason: fromJsonl ? fromJsonl.by_reason : d.by_reason,
      by_upstream: fromJsonl ? fromJsonl.by_upstream : d.by_upstream,
      top_reasons: topReasons(fromJsonl ? fromJsonl.by_reason : d.by_reason),
      proxy_started_at: d.started_at,
    };
  } else {
    requestMix = {
      source: "unavailable",
      total: 0,
      by_pool: {},
      by_reason: {},
      by_upstream: {},
      top_reasons: [],
      error: proxy.error || jsonl.error || "no_counters",
    };
  }

  // Merge proxy request counts into model rows when consume logs lack request mix
  const poolToModel = {
    text_simple: "eco",
    text_full: "flash",
    vision: "flash",
  };
  if (requestMix.total > 0) {
    const flashReq =
      (requestMix.by_pool.text_full || 0) + (requestMix.by_pool.vision || 0);
    const ecoReq = requestMix.by_pool.text_simple || 0;
    const kimiReq = requestMix.by_pool.kimi || 0;
    const reqSum = flashReq + ecoReq + kimiReq;
    for (const row of agg.models) {
      if (row.id === FLASH_MODEL && reqSum > 0) {
        row.proxy_requests = flashReq;
        row.proxy_request_pct = Math.round((flashReq / reqSum) * 1000) / 10;
      }
      if (row.id === KIMI_MODEL && reqSum > 0) {
        row.proxy_requests = kimiReq;
        row.proxy_request_pct = Math.round((kimiReq / reqSum) * 1000) / 10;
      }
      if (row.id === ECO_MODEL && reqSum > 0) {
        row.proxy_requests = ecoReq;
        row.proxy_request_pct = Math.round((ecoReq / reqSum) * 1000) / 10;
      }
    }
    // Prefer proxy request % when available (logs may undercount vs edge)
    if (reqSum > 0) {
      for (const row of agg.models) {
        if (row.proxy_request_pct != null) row.request_pct = row.proxy_request_pct;
      }
    }
    void poolToModel;
  }

  const config = readPassEngineConfig();
  const burnSum = agg.totals.est_burn_usd;
  const packTotal = poolBudget(config, "7d");
  const pool = await sharedPoolState(config);

  const cache_hit = cacheHitSummary(agg.models);
  cache_hit.range_label = rangeLabel(window.range);

  const countReason = (needle) =>
    Object.entries(requestMix.by_reason || {}).reduce(
      (sum, [k, n]) => (String(k).includes(needle) ? sum + (Number(n) || 0) : sum),
      0
    );
  const fallbacks = {
    eco_fallback_1214: countReason("eco_fallback_1214"),
    cross_fallback_kimi: countReason("cross_fallback_kimi"),
    cross_fallback_deepseek: countReason("cross_fallback_deepseek"),
  };

  return {
    ok: true,
    range: window.range,
    range_label: cache_hit.range_label,
    start: window.start,
    end: window.end,
    public_model: FLASH_MODEL,
    label: "內部路由",
    customer_visible: false,
    economics: {
      supplier_usd_per_1m: liveSupplierPrices(config),
      multipliers: liveMultipliers(config),
      pack: {
        ...PACK,
        shared_pool_credits_usd: packTotal,
        flash_credit_usd: packTotal,
        eco_credit_usd: packTotal,
      },
      shared_pool: pool,
      note: "Flash 1214 與 Eco 共用一個 1× Coding Plan 池；扣減 = 官方面額 × 模型倍率（Kimi 為獨立倍率紀錄）",
    },
    models: agg.models,
    cache_hit,
    fallbacks,
    totals: {
      ...agg.totals,
      pack_credit_total_usd: packTotal,
      est_remaining_total_usd:
        Math.round((packTotal - burnSum) * 1e4) / 1e4,
      remaining_1214_face_usd: Math.round(pool.remaining_face_usd.flash_1214 * 1e4) / 1e4,
      remaining_eco_face_usd: Math.round(pool.remaining_face_usd.eco * 1e4) / 1e4,
      shared_extra_usd: PACK.shared_extra_usd,
      cache_hit_tokens: cache_hit.hit_tokens,
      cache_miss_tokens: cache_hit.miss_tokens,
      prompt_tokens: cache_hit.prompt_tokens,
      cache_hit_rate_pct: cache_hit.avg_rate_pct,
    },
    request_mix: requestMix,
    forgone: {
      label: "命中免計少收",
      sell_cache_hit_usd_per_1m: SELL_CACHE_HIT_USD_PER_1M,
      by_kind: [agg.forgone_global, freeCardForgone, promoThresholdForgone],
      total_usd: forgone_total_usd,
      total_deep: forgone_total_deep,
      site_cache_hit_free: siteCacheHitFree,
    },
    sources: {
      consume_logs: {
        ok: logsResult.ok,
        rows: (logsResult.items || []).length,
        pages: logsResult.pages,
        error: logsResult.error || null,
      },
      proxy: { ok: proxy.ok, error: proxy.error || null },
      jsonl: { ok: jsonl.ok, files: jsonl.files, error: jsonl.error || null },
    },
  };
}
