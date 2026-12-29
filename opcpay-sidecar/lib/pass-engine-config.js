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
 * Only Go has a 5-hour window.
 */
export const TIER_CREDITS = Object.freeze({
  go: Object.freeze({ credits_7d: 15, credits_5h: 5 }),
  plus: Object.freeze({ credits_7d: 20, credits_5h: null }),
  pro: Object.freeze({ credits_7d: 45, credits_5h: null }),
  max: Object.freeze({ credits_7d: 75, credits_5h: null }),
});

/**
 * Live tiers checked read-only on 2026-12-28: channels 1 and 2 hit the Go Plus concurrency cap of 20
 * and only multi-day resets; channels 4, 5 and 6 peaked at exactly 10 concurrent requests, channel 5
 * was refused at "Plan concurrency limit exceeded (10)", and all three hit 402s that reset within
 * 5 hours. Their "Go Plus" names are wrong. The console syncs its own tiers over this seed.
 */
export const SEED_CHANNEL_TIERS = Object.freeze({ 1: "plus", 2: "plus", 4: "go", 5: "go", 6: "go" });

export function channelCredits(tier, weekly, fiveHour) {
  const base = TIER_CREDITS[tier] || TIER_CREDITS.go;
  const w = Number(weekly);
  const f = Number(fiveHour);
  return {
    tier: TIER_CREDITS[tier] ? tier : "go",
    credits_7d: w > 0 ? w : base.credits_7d,
    credits_5h: base.credits_5h == null ? null : f > 0 ? f : base.credits_5h,
  };
}

function seedChannels() {
  return Object.fromEntries(Object.entries(SEED_CHANNEL_TIERS).map(([id, tier]) => [id, channelCredits(tier)]));
}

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
      eco_served_by_1214: false,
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
      channels: seedChannels(),
      total_7d_credits_usd: null,
      total_5h_credits_usd: null,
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
    eco_served_by_1214: src.multipliers?.eco_served_by_1214 === true,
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
  // A file saved before tiers were per channel has no channel map and takes the seed.
  const channelsIn = src.pool?.channels && typeof src.pool.channels === "object" && !Array.isArray(src.pool.channels) ? src.pool.channels : null;
  const channels = {};
  for (const [id, row] of Object.entries(channelsIn || seedChannels())) {
    if (!/^\d{1,9}$/.test(id) || !row || typeof row !== "object") {
      errors.push(`pool_channel:${id}`);
      continue;
    }
    channels[id] = channelCredits(String(row.tier || "go"), row.credits_7d, row.credits_5h);
  }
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
      channels,
      total_7d_credits_usd: positive(src.pool?.total_7d_credits_usd, null),
      total_5h_credits_usd: positive(src.pool?.total_5h_credits_usd, null),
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

/**
 * Whole-pool budget: an explicit total, else the sum of the enabled accounts' credits.
 * The 5-hour budget counts only accounts that have a 5-hour window.
 */
export function poolBudget(config, window = "7d", accounts = poolAccounts(config)) {
  const explicit = poolTotalOverride(config, window);
  if (explicit) return explicit;
  return accounts.list.reduce((sum, a) => sum + (window === "5h" ? Number(a.credits_5h) || 0 : Number(a.credits_7d) || 0), 0);
}

export function channelPoolCredits(config, channelId) {
  return config.pool.channels?.[String(channelId)] || channelCredits("go");
}

export function poolTotalOverride(config, window = "7d") {
  const explicit = Number(config.pool[`total_${window}_credits_usd`]);
  return Number.isFinite(explicit) && explicit > 0 ? explicit : null;
}
