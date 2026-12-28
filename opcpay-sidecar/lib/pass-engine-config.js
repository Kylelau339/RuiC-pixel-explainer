/**
 * Hot-reloaded pass engine config. Prices, multipliers, and caps live here.
 * Logic reads this file; it does not hardcode sell prices.
 * Missing file is seeded with the two live CacheDeep 通行证 day cards mapped.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { poolAccounts } from "./pass-accounts.js";

const WINDOW_MS = {
  "5h": 5 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

/**
 * Coding Plan credits per account, in the unit burn is measured in (official face × multiplier).
 * OpenDesign advertises the same limits as Eco face value: $74 × 0.27 = 20 on Go Plus, $55 × 0.27 = 15 on Go.
 */
const ACCOUNT_WINDOW_CREDITS = { plus: { "7d": 20, "5h": 5 }, go: { "7d": 15, "5h": 5 } };

export const PASS_WINDOWS = Object.freeze(Object.keys(WINDOW_MS));

export function windowMs(id) {
  return WINDOW_MS[id] || null;
}

export function passEnginePath() {
  if (process.env.CD_PASS_ENGINE_PATH) return process.env.CD_PASS_ENGINE_PATH;
  const mounted = "/opt/cachedeep/config/pass-engine.json";
  if (fs.existsSync("/opt/cachedeep/config")) return mounted;
  return path.join(dataDir(), "pass-engine.json");
}

export function defaultPassEngineConfig() {
  return {
    version: 1,
    multipliers: {
      flash_1214: 0.42,
      eco: 0.27,
      eco_served_by_1214: true,
    },
    official_usd_per_1m: {
      miss: 0.3,
      hit: 0.006,
      output: 1.2,
    },
    fx: {
      cny_per_usd: 7.2,
      hkd_per_usd: 7.8,
    },
    monthly_fee_usd: 14,
    reset_card_cost_usd: 0,
    pool: {
      plan: "plus",
      accounts: null,
      total_7d_credits_usd: null,
      total_5h_credits_usd: null,
      window_7d_credits_usd: ACCOUNT_WINDOW_CREDITS.plus["7d"],
      window_5h_credits_usd: ACCOUNT_WINDOW_CREDITS.plus["5h"],
      shield_7d_credits_usd: 4,
      shield_5h_credits_usd: 2,
      alert_pct: 80,
      reset_cards_per_owner_utc_month: 6,
    },
    payg: {
      reserved_slots: 4,
      max_inflight: 16,
    },
    abuse: {
      min_requests: 8,
      min_prompt_tokens: 20000,
      max_cache_hit_pct: 0,
    },
    models: {
      public: "deepseek-v4.1-flash",
      fast: "deepseek-v4.1-flash",
      eco: "deepseek-v4.1-flash-eco",
    },
    plans: [
      dayPlan("day_lite", "日卡輕量", 3.9, {
        route: "eco",
        concurrency: 1,
        tok_s: 30,
        soft_usd: 5,
        soft_tok_s: 12,
        hard_usd: 10,
        max_input: 128000,
      }),
      dayPlan("day_std", "A 性价比 - 日卡", 9.9, {
        published: true,
        sku_id: "S0806000221850007",
        route: "eco",
        concurrency: 2,
        tok_s: 60,
        soft_usd: 12,
        soft_tok_s: 20,
        hard_usd: 25,
        max_input: 128000,
      }),
      dayPlan("day_fast", "B 开发者高速 - 日卡", 19.9, {
        published: true,
        sku_id: "S0806000221850008",
        route: "fast_then_eco",
        concurrency: 4,
        tok_s: 150,
        soft_usd: 15,
        eco_concurrency: 2,
        eco_tok_s: 60,
        throttle_usd: 25,
        soft_tok_s: 20,
        hard_usd: 40,
        max_input: 256000,
      }),
      {
        id: "week_std",
        kind: "week",
        name: "週卡",
        published: false,
        price_cny: null,
        window: "7d",
        route: "eco",
        concurrency: 2,
        tok_s: 60,
        soft_usd: 12,
        soft_tok_s: 20,
        hard_usd: 25,
        max_input: 128000,
        sku_id: null,
      },
      {
        id: "month_std",
        kind: "month",
        name: "月卡",
        published: false,
        price_cny: null,
        window: "30d",
        route: "eco",
        concurrency: 2,
        tok_s: 60,
        soft_usd: 12,
        soft_tok_s: 20,
        hard_usd: 25,
        max_input: 128000,
        sku_id: null,
      },
    ],
    updated_at: null,
  };
}

function dayPlan(id, name, price, extra) {
  return {
    id,
    kind: "day",
    name,
    published: false,
    price_cny: price,
    window: "24h",
    sku_id: null,
    ...extra,
  };
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function positive(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}

export function validatePassEngineConfig(input) {
  const base = defaultPassEngineConfig();
  const src = input && typeof input === "object" ? input : {};
  const errors = [];
  const multipliers = {
    flash_1214: positive(src.multipliers?.flash_1214, base.multipliers.flash_1214),
    eco: positive(src.multipliers?.eco, base.multipliers.eco),
    eco_served_by_1214: src.multipliers?.eco_served_by_1214 !== false,
  };
  if (!(multipliers.flash_1214 > 0) || !(multipliers.eco > 0)) {
    errors.push("multipliers");
  }
  const official = {
    miss: positive(src.official_usd_per_1m?.miss, base.official_usd_per_1m.miss),
    hit: positive(src.official_usd_per_1m?.hit, base.official_usd_per_1m.hit),
    output: positive(src.official_usd_per_1m?.output, base.official_usd_per_1m.output),
  };
  const plansIn = Array.isArray(src.plans) && src.plans.length ? src.plans : null;
  if (!plansIn) errors.push("plans");
  const planSource = plansIn || base.plans;
  const plans = [];
  const seen = new Set();
  const seenSkus = new Set();
  for (const raw of planSource) {
    const id = String(raw?.id || "").trim();
    if (!id || seen.has(id)) {
      errors.push(`plan_id:${id || "missing"}`);
      continue;
    }
    seen.add(id);
    const kind = ["day", "week", "month"].includes(raw.kind) ? raw.kind : "day";
    const window = PASS_WINDOWS.includes(raw.window)
      ? raw.window
      : kind === "week"
        ? "7d"
        : kind === "month"
          ? "30d"
          : "24h";
    const price = raw.price_cny == null || raw.price_cny === "" ? null : Number(raw.price_cny);
    const hard = Number(raw.hard_usd);
    const published = raw.published === true;
    const skuId = raw.sku_id ? String(raw.sku_id).trim().slice(0, 80) || null : null;
    if (skuId && seenSkus.has(skuId)) errors.push(`sku_id:${skuId}`);
    if (skuId) seenSkus.add(skuId);
    // A mapped plan takes its price from OPCPay, so a local price is optional.
    if (published && ((!skuId && !(price > 0)) || !(hard > 0))) {
      errors.push(`publish:${id}`);
    }
    plans.push({
      id,
      kind,
      name: String(raw.name || id).slice(0, 40),
      published,
      price_cny: price != null && Number.isFinite(price) ? price : null,
      window,
      route: raw.route === "fast_then_eco" ? "fast_then_eco" : "eco",
      concurrency: Math.max(1, Math.floor(num(raw.concurrency, 1))),
      tok_s: Math.max(1, Math.floor(num(raw.tok_s, 30))),
      soft_usd: Math.max(0, num(raw.soft_usd, 0)),
      soft_tok_s: Math.max(1, Math.floor(num(raw.soft_tok_s, 12))),
      hard_usd: Math.max(0, num(raw.hard_usd, 0)),
      max_input: Math.max(1, Math.floor(num(raw.max_input, 128000))),
      eco_concurrency: raw.eco_concurrency == null ? null : Math.max(1, Math.floor(num(raw.eco_concurrency, 1))),
      eco_tok_s: raw.eco_tok_s == null ? null : Math.max(1, Math.floor(num(raw.eco_tok_s, 1))),
      throttle_usd: raw.throttle_usd == null ? null : Math.max(0, num(raw.throttle_usd, 0)),
      sku_id: skuId,
    });
  }
  const alert = num(src.pool?.alert_pct, base.pool.alert_pct);
  const poolPlan = src.pool?.plan === "go" ? "go" : "plus";
  // Files seeded before budgets were in credits hold these defaults, which no admin field can set.
  const oldSeed = Number(src.pool?.window_7d_credits_usd) === 74 && Number(src.pool?.window_5h_credits_usd) === 18;
  const accounts = Math.floor(num(src.pool?.accounts, 0));
  const config = {
    version: 1,
    multipliers,
    official_usd_per_1m: official,
    fx: {
      cny_per_usd: positive(src.fx?.cny_per_usd, base.fx.cny_per_usd),
      hkd_per_usd: positive(src.fx?.hkd_per_usd, base.fx.hkd_per_usd),
    },
    monthly_fee_usd: Math.max(0, num(src.monthly_fee_usd, base.monthly_fee_usd)),
    reset_card_cost_usd: Math.max(0, num(src.reset_card_cost_usd, base.reset_card_cost_usd)),
    pool: {
      plan: poolPlan,
      accounts: accounts > 0 && !(oldSeed && accounts === 5) ? accounts : null,
      total_7d_credits_usd: positive(src.pool?.total_7d_credits_usd, null),
      total_5h_credits_usd: positive(src.pool?.total_5h_credits_usd, null),
      window_7d_credits_usd: positive(oldSeed ? null : src.pool?.window_7d_credits_usd, ACCOUNT_WINDOW_CREDITS[poolPlan]["7d"]),
      window_5h_credits_usd: positive(oldSeed ? null : src.pool?.window_5h_credits_usd, ACCOUNT_WINDOW_CREDITS[poolPlan]["5h"]),
      shield_7d_credits_usd: Math.max(0, num(src.pool?.shield_7d_credits_usd, base.pool.shield_7d_credits_usd)),
      shield_5h_credits_usd: Math.max(0, num(src.pool?.shield_5h_credits_usd, base.pool.shield_5h_credits_usd)),
      alert_pct: Math.min(100, Math.max(1, alert)),
      reset_cards_per_owner_utc_month: Math.max(
        1,
        Math.floor(num(src.pool?.reset_cards_per_owner_utc_month, 6))
      ),
    },
    payg: {
      reserved_slots: Math.max(0, Math.floor(num(src.payg?.reserved_slots, base.payg.reserved_slots))),
      max_inflight: Math.max(1, Math.floor(num(src.payg?.max_inflight, base.payg.max_inflight))),
    },
    abuse: {
      min_requests: Math.max(1, Math.floor(num(src.abuse?.min_requests, base.abuse.min_requests))),
      min_prompt_tokens: Math.max(1, Math.floor(num(src.abuse?.min_prompt_tokens, base.abuse.min_prompt_tokens))),
      max_cache_hit_pct: Math.max(0, num(src.abuse?.max_cache_hit_pct, base.abuse.max_cache_hit_pct)),
    },
    models: {
      public: String(src.models?.public || base.models.public),
      fast: String(src.models?.fast || base.models.fast),
      eco: String(src.models?.eco || base.models.eco),
    },
    plans,
    updated_at: src.updated_at || null,
  };
  if (config.payg.reserved_slots >= config.payg.max_inflight) {
    errors.push("payg_reserved_slots");
  }
  return { ok: errors.length === 0, errors, config };
}

let cache = { path: "", mtimeMs: -1, config: null };

function ensureSeed(file) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const seeded = defaultPassEngineConfig();
  seeded.updated_at = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(seeded, null, 2));
}

/** Read config, reloading when the file mtime changes. No process restart. */
export function readPassEngineConfig() {
  const file = passEnginePath();
  ensureSeed(file);
  const st = fs.statSync(file);
  if (cache.config && cache.path === file && cache.mtimeMs === st.mtimeMs) {
    return cache.config;
  }
  let parsed = {};
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    parsed = defaultPassEngineConfig();
  }
  const checked = validatePassEngineConfig(parsed);
  cache = { path: file, mtimeMs: st.mtimeMs, config: checked.config };
  return checked.config;
}

export function writePassEngineConfig(next, actor = "admin") {
  const checked = validatePassEngineConfig(next);
  if (!checked.ok) {
    const err = new Error("invalid_pass_config");
    err.status = 400;
    err.local = true;
    err.body = { ok: false, error: "invalid_pass_config", details: checked.errors };
    throw err;
  }
  const file = passEnginePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  checked.config.updated_at = new Date().toISOString();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(checked.config, null, 2));
  fs.renameSync(tmp, file);
  cache = { path: "", mtimeMs: -1, config: null };
  appendPassAudit({ actor, action: "config_write", at: checked.config.updated_at });
  return readPassEngineConfig();
}

export function auditPath() {
  return path.join(dataDir(), "pass-audit.jsonl");
}

export function appendPassAudit(row) {
  const file = auditPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
}

export function readPassAudit(limit = 50) {
  const file = auditPath();
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  return lines.slice(-limit).map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return { raw: line };
    }
  });
}

export function planById(config, planId) {
  return (config.plans || []).find((plan) => plan.id === planId) || null;
}

export function planForSku(config, skuId) {
  if (!skuId) return null;
  return (config.plans || []).find((plan) => plan.sku_id && plan.sku_id === skuId) || null;
}

/** The plan a live OPCPay SKU may be sold as. */
export function offeredPlan(config, skuId) {
  const plan = planForSku(config, skuId);
  return plan?.published && plan.hard_usd > 0 ? plan : null;
}

export function planChannel(plan) {
  return plan.route === "fast_then_eco" ? "高速通道" : "標準暢用通道";
}

/** Eco costs the 1214 multiplier while eco traffic is served by 1214. */
export function ecoMultiplier(config) {
  return config.multipliers.eco_served_by_1214 === false ? config.multipliers.eco : config.multipliers.flash_1214;
}

/** Whole-pool budget: an explicit total, else the per-account window times the enabled accounts. */
export function poolBudget(config, window = "7d", accounts = poolAccounts(config)) {
  const explicit = poolTotalOverride(config, window);
  return explicit || Number(config.pool[`window_${window}_credits_usd`]) * accounts.count;
}

export function poolTotalOverride(config, window = "7d") {
  const explicit = Number(config.pool[`total_${window}_credits_usd`]);
  return Number.isFinite(explicit) && explicit > 0 ? explicit : null;
}
