/**
 * Configurable Stripe HK fee & gross-up pricing config.
 * Default file: /opt/cachedeep/config/stripe-fees.json (when /opt/cachedeep/config exists),
 * else <dataDir>/stripe-fees.json. Override with CD_STRIPE_FEE_CONFIG_PATH.
 *
 * Exact break-even gross-up formula (intl card + post-payment Invoice PDF):
 *   baseHkd = deep * USD_PER_DEEP * hkdPerUsd
 *   uncapped = (baseHkd + cardFixedHkd) / (1 - cardPctRate - invoicePctRate)
 *   if uncapped * invoicePctRate <= invoiceCapHkd:
 *     gross = ceil2(uncapped)
 *   else:
 *     gross = ceil2((baseHkd + cardFixedHkd + invoiceCapHkd) / (1 - cardPctRate))
 *   Nudge up by HK$0.01 if separate fee line-item rounding drops net below baseHkd.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";

const USD_PER_DEEP = 0.1;

export const ALLOWED_STRIPE_FEE_MODES = Object.freeze([
  "gross_up_intl_card",
  "gross_up_hk_card",
  "gross_up_wechat",
  "legacy_markup",
]);

export const DEFAULT_STRIPE_FEE_CONFIG = Object.freeze({
  cardPctRate: 0.039, // HK Intl worst-case: 3.4% domestic + 0.5% international
  hkCardPctRate: 0.034, // HK domestic reference rate (for profit preview)
  cardFixedHkd: 2.35,
  wechatPctRate: 0.022,
  wechatFixedHkd: 2.0,
  invoicePctRate: 0.004,
  invoiceCapHkd: 15.6, // $2 USD cap at 7.8 HKD/USD
  hkdPerUsd: 7.8,
  minStripeDeep: 0, // Allow all 5 packs (10–500 Deep) on Stripe with gross-up fee included
  mode: "gross_up_intl_card",
  legacyMarkup: 1.03,
});

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function ceil2(n) {
  return Math.ceil((Number(n) - 1e-12) * 100) / 100;
}

export function stripeFeeConfigPath() {
  if (process.env.CD_STRIPE_FEE_CONFIG_PATH?.trim()) {
    return process.env.CD_STRIPE_FEE_CONFIG_PATH.trim();
  }
  const mounted = "/opt/cachedeep/config/stripe-fees.json";
  if (fs.existsSync("/opt/cachedeep/config")) return mounted;
  return path.join(dataDir(), "stripe-fees.json");
}

function numOr(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : NaN;
}

function validateConfig(raw, { strict = false } = {}) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const d = DEFAULT_STRIPE_FEE_CONFIG;
  const cfg = {
    cardPctRate: numOr(src.cardPctRate, d.cardPctRate),
    hkCardPctRate: numOr(src.hkCardPctRate, d.hkCardPctRate),
    cardFixedHkd: numOr(src.cardFixedHkd, d.cardFixedHkd),
    wechatPctRate: numOr(src.wechatPctRate, d.wechatPctRate),
    wechatFixedHkd: numOr(src.wechatFixedHkd, d.wechatFixedHkd),
    invoicePctRate: numOr(src.invoicePctRate, d.invoicePctRate),
    invoiceCapHkd: numOr(src.invoiceCapHkd, d.invoiceCapHkd),
    hkdPerUsd: numOr(src.hkdPerUsd, d.hkdPerUsd),
    minStripeDeep: numOr(src.minStripeDeep, d.minStripeDeep),
    mode: typeof src.mode === "string" && src.mode.trim() ? src.mode.trim() : d.mode,
    legacyMarkup: numOr(src.legacyMarkup, d.legacyMarkup),
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : null,
  };

  const fail = (msg) => {
    if (!strict) return null;
    const err = new Error(msg);
    err.status = 400;
    err.code = "invalid_stripe_fee_config";
    throw err;
  };

  for (const k of ["cardPctRate", "hkCardPctRate", "wechatPctRate", "invoicePctRate"]) {
    if (!Number.isFinite(cfg[k]) || cfg[k] < 0 || cfg[k] >= 0.25) {
      return fail(`invalid_${k}`) || { ...d };
    }
  }
  if (
    cfg.cardPctRate + cfg.invoicePctRate >= 0.5 ||
    cfg.hkCardPctRate + cfg.invoicePctRate >= 0.5 ||
    cfg.wechatPctRate + cfg.invoicePctRate >= 0.5
  ) {
    return fail("combined_pct_rate_too_high") || { ...d };
  }
  for (const k of ["cardFixedHkd", "wechatFixedHkd", "invoiceCapHkd"]) {
    if (!Number.isFinite(cfg[k]) || cfg[k] < 0 || cfg[k] > 500) {
      return fail(`invalid_${k}`) || { ...d };
    }
  }
  if (!Number.isFinite(cfg.hkdPerUsd) || cfg.hkdPerUsd < 1 || cfg.hkdPerUsd > 50) {
    return fail("invalid_hkdPerUsd") || { ...d };
  }
  if (!Number.isFinite(cfg.minStripeDeep) || cfg.minStripeDeep < 0 || cfg.minStripeDeep > 100000) {
    return fail("invalid_minStripeDeep") || { ...d };
  }
  if (!Number.isFinite(cfg.legacyMarkup) || cfg.legacyMarkup < 1 || cfg.legacyMarkup > 2) {
    return fail("invalid_legacyMarkup") || { ...d };
  }
  if (!ALLOWED_STRIPE_FEE_MODES.includes(cfg.mode)) {
    return fail("invalid_mode") || { ...d };
  }
  return cfg;
}

export function getStripeFeeConfig() {
  const file = stripeFeeConfigPath();
  try {
    if (!fs.existsSync(file)) return { ...DEFAULT_STRIPE_FEE_CONFIG, updatedAt: null };
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return validateConfig(parsed, { strict: false });
  } catch {
    return { ...DEFAULT_STRIPE_FEE_CONFIG, updatedAt: null };
  }
}

export function saveStripeFeeConfig(patch = {}) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    const err = new Error("invalid_stripe_fee_config");
    err.status = 400;
    err.code = "invalid_stripe_fee_config";
    throw err;
  }
  const current = getStripeFeeConfig();
  const next = validateConfig(
    {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    },
    { strict: true }
  );
  const file = stripeFeeConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o640 });
  fs.renameSync(tmp, file);
  return next;
}

function ratesForMethod(method, cfg) {
  const m = String(method || "intl_card").toLowerCase();
  if (m === "wechat" || m === "wechat_pay") {
    return { pctRate: cfg.wechatPctRate, fixedHkd: cfg.wechatFixedHkd };
  }
  if (m === "hk_card" || m === "domestic_card") {
    const hkPct = Number.isFinite(cfg.hkCardPctRate)
      ? cfg.hkCardPctRate
      : Math.min(cfg.cardPctRate, 0.034);
    return { pctRate: hkPct, fixedHkd: cfg.cardFixedHkd };
  }
  return { pctRate: cfg.cardPctRate, fixedHkd: cfg.cardFixedHkd };
}

/**
 * Estimate total Stripe HK fee (HKD) for a given gross charge.
 * Matches Stripe's two separately-rounded fee components:
 *   processingFee = round2(grossHkd * pctRate + fixedHkd)
 *   invoiceFee    = withInvoice ? round2(min(grossHkd * invoicePctRate, invoiceCapHkd)) : 0
 */
export function computeStripeFeeEstimate(
  grossHkd,
  method = "intl_card",
  cfgInput = null,
  opts = {}
) {
  const cfg = cfgInput ? validateConfig(cfgInput, { strict: false }) : getStripeFeeConfig();
  const gross = Number(grossHkd || 0);
  if (!(gross > 0)) return 0;
  const { pctRate, fixedHkd } = ratesForMethod(method, cfg);
  const withInvoice = opts.withInvoice !== false;
  const procFee = round2(gross * pctRate + fixedHkd);
  const invFee = withInvoice
    ? round2(Math.min(gross * cfg.invoicePctRate, cfg.invoiceCapHkd))
    : 0;
  return round2(procFee + invFee);
}

/**
 * Exact break-even gross-up charge (HKD) for a Deep pack.
 * Guarantees gross - feeEstimate(gross, targetMethod, cfg, { withInvoice: true }) >= baseHkd
 * for gross-up modes.
 */
export function computeStripeChargeHkd(deep, cfgInput = null) {
  const d = Number(deep || 0);
  if (!(d > 0)) return 0;
  const cfg = cfgInput ? validateConfig(cfgInput, { strict: false }) : getStripeFeeConfig();
  const baseHkd = round2(d * USD_PER_DEEP * cfg.hkdPerUsd);

  if (cfg.mode === "legacy_markup") {
    const faceUsd = round2(d * USD_PER_DEEP * cfg.legacyMarkup);
    return round2(faceUsd * cfg.hkdPerUsd);
  }

  const targetMethod =
    cfg.mode === "gross_up_wechat"
      ? "wechat_pay"
      : cfg.mode === "gross_up_hk_card"
        ? "hk_card"
        : "intl_card";
  const { pctRate, fixedHkd } = ratesForMethod(targetMethod, cfg);
  const invPct = cfg.invoicePctRate;
  const invCap = cfg.invoiceCapHkd;

  const uncapped = (baseHkd + fixedHkd) / (1 - pctRate - invPct);
  let gross;
  if (uncapped * invPct <= invCap) {
    gross = ceil2(uncapped);
  } else {
    gross = ceil2((baseHkd + fixedHkd + invCap) / (1 - pctRate));
  }

  // Guard against 1-cent drift from separate rounding of processing + invoice fees.
  for (let i = 0; i < 5; i++) {
    const fee = computeStripeFeeEstimate(gross, targetMethod, cfg, { withInvoice: true });
    if (round2(gross - fee) >= baseHkd) break;
    gross = round2(gross + 0.01);
  }
  return gross;
}
