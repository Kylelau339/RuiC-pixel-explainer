/**
 * CacheDeep Admin finance constants — packs, OPCPay fee, Stripe charge/fee, order economics.
 * Mirrors opcpay-sidecar/lib/stripe-config.js defaults:
 *   Stripe Checkout presentment HKD uses exact break-even gross-up covering
 *   worst-case HK intl card (3.9% + HK$2.35) + Invoice PDF (0.4% capped at HK$15.60).
 *   Deep credited = pack Deep (not reduced). OPCPay stays 1% CNY. Never CNY on Stripe.
 * See docs/finance-opcpay.md + docs/stripe-integration.md + preferences.md.
 */

import { USD_PER_DEEP, CNY_PER_DEEP } from "./currency.js";

/** OPCPay: JSAPI 0.6% + Instant 0.4% = 1.0% of CNY gross. */
export const OPCPAY_FEE_RATE = 0.01;

/** Default Stripe HK fee parameters (mirrors opcpay-sidecar/lib/stripe-config.js). */
export const STRIPE_FEE_DEFAULTS = Object.freeze({
  cardPctRate: 0.039,
  hkCardPctRate: 0.034,
  cardFixedHkd: 2.35,
  wechatPctRate: 0.022,
  wechatFixedHkd: 2.0,
  invoicePctRate: 0.004,
  invoiceCapHkd: 15.6,
  hkdPerUsd: 7.8,
  minStripeDeep: 0,
  mode: "gross_up_intl_card",
  legacyMarkup: 1.03,
});

/** @deprecated Legacy 3% flat markup retained for older imports / legacy_markup mode. */
export const STRIPE_CUSTOMER_MARKUP = STRIPE_FEE_DEFAULTS.legacyMarkup;

/** Default Stripe presentment FX: HKD per 1 USD (near HKD peg). */
export const HKD_PER_USD = STRIPE_FEE_DEFAULTS.hkdPerUsd;

/** Default Stripe HK intl card percentage component (fixed HK$2.35 + invoice fee applied in stripeFee()). */
export const STRIPE_FEE_RATE = STRIPE_FEE_DEFAULTS.cardPctRate;

/** Re-export product Deep rates for Admin Finance. */
export { USD_PER_DEEP, CNY_PER_DEEP };

/**
 * Deep pack SKUs (碳基圈 listing, max 5). Slight CNY/Deep variance is intentional.
 * All 5 packs (10–500 Deep) support OPCPay/Alipay and Stripe (minStripeDeep default 0).
 * @type {ReadonlyArray<{ id: string, deep: number, cny: number }>}
 */
export const DEEP_PACKS = Object.freeze([
  Object.freeze({ id: "pack_10", deep: 10, cny: 7.8 }),
  Object.freeze({ id: "pack_30", deep: 30, cny: 20 }),
  Object.freeze({ id: "pack_50", deep: 50, cny: 33.5 }),
  Object.freeze({ id: "pack_100", deep: 100, cny: 66 }),
  Object.freeze({ id: "pack_500", deep: 500, cny: 330 }),
]);

/** @type {ReadonlySet<string>} */
export const PAYMENT_RAILS = Object.freeze(new Set(["opcpay", "stripe"]));

/**
 * @deprecated Use STRIPE_FEE_RATE / stripeFee(). Kept for older Admin imports.
 */
export const STRIPE_FEE_STUB = Object.freeze({
  percent: STRIPE_FEE_RATE,
  fixedUsd: 0,
  note: "Stripe HK exact gross-up default: intl card 3.9% + HK$2.35 + Invoice 0.4% (cap HK$15.60)",
});

/**
 * @param {number} deep
 * @returns {{ id: string, deep: number, cny: number } | undefined}
 */
export function packByDeep(deep) {
  const n = Number(deep);
  return DEEP_PACKS.find((p) => p.deep === n);
}

/**
 * @param {string} id
 * @returns {{ id: string, deep: number, cny: number } | undefined}
 */
export function packById(id) {
  return DEEP_PACKS.find((p) => p.id === id);
}

/** @param {number} n */
export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function ceil2(n) {
  return Math.ceil((Number(n) - 1e-12) * 100) / 100;
}

function mergeFeeCfg(cfg) {
  return { ...STRIPE_FEE_DEFAULTS, ...(cfg && typeof cfg === "object" ? cfg : {}) };
}

function ratesForMethod(method, cfg) {
  const m = String(method || "intl_card").toLowerCase();
  if (m === "wechat" || m === "wechat_pay") {
    return { pctRate: cfg.wechatPctRate, fixedHkd: cfg.wechatFixedHkd };
  }
  if (m === "hk_card" || m === "domestic_card") {
    return { pctRate: cfg.hkCardPctRate, fixedHkd: cfg.cardFixedHkd };
  }
  return { pctRate: cfg.cardPctRate, fixedHkd: cfg.cardFixedHkd };
}

/**
 * Estimate total Stripe HK fee (HKD) mirroring opcpay-sidecar/lib/stripe-config.js.
 * @param {number} grossHkd
 * @param {"intl_card"|"hk_card"|"wechat_pay"|"card"} [method]
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @param {{ withInvoice?: boolean }} [opts]
 * @returns {number}
 */
export function computeStripeFeeEstimate(grossHkd, method = "intl_card", cfgInput = null, opts = {}) {
  const gross = Number(grossHkd || 0);
  if (!(gross > 0)) return 0;
  const cfg = mergeFeeCfg(cfgInput);
  const { pctRate, fixedHkd } = ratesForMethod(method, cfg);
  const withInvoice = opts.withInvoice !== false;
  const procFee = roundMoney(gross * pctRate + fixedHkd);
  const invFee = withInvoice ? roundMoney(Math.min(gross * cfg.invoicePctRate, cfg.invoiceCapHkd)) : 0;
  return roundMoney(procFee + invFee);
}

/**
 * Exact break-even gross-up charge (HKD) mirroring opcpay-sidecar/lib/stripe-config.js.
 * @param {number} deep
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @returns {number}
 */
export function computeStripeChargeHkd(deep, cfgInput = null) {
  const d = Number(deep || 0);
  if (!(d > 0)) return 0;
  const cfg = mergeFeeCfg(cfgInput);
  const baseHkd = roundMoney(d * USD_PER_DEEP * cfg.hkdPerUsd);
  if (cfg.mode === "legacy_markup") {
    const faceUsd = roundMoney(d * USD_PER_DEEP * cfg.legacyMarkup);
    return roundMoney(faceUsd * cfg.hkdPerUsd);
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
  let gross =
    uncapped * invPct <= invCap
      ? ceil2(uncapped)
      : ceil2((baseHkd + fixedHkd + invCap) / (1 - pctRate));
  for (let i = 0; i < 5; i++) {
    const fee = computeStripeFeeEstimate(gross, targetMethod, cfg, { withInvoice: true });
    if (roundMoney(gross - fee) >= baseHkd) break;
    gross = roundMoney(gross + 0.01);
  }
  return gross;
}

/**
 * Stripe Checkout charge expressed in USD equivalent (chargeHkd / hkdPerUsd).
 * @param {number} deep
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @returns {number}
 */
export function stripeChargeUsd(deep, cfgInput = null) {
  const cfg = mergeFeeCfg(cfgInput);
  return roundMoney(computeStripeChargeHkd(deep, cfg) / cfg.hkdPerUsd);
}

/**
 * Stripe Checkout amount charged (HKD) using exact break-even gross-up.
 * @param {number} deep
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @returns {number}
 */
export function stripeChargeHkd(deep, cfgInput = null) {
  return computeStripeChargeHkd(deep, cfgInput);
}

/**
 * Stripe display total in CNY (OPCPay pack CNY price + proportional gross-up fee).
 * Keeps UI in CNY without showing HKD; Stripe Checkout still settles HKD under the hood for WeChat Pay.
 * @param {number} deep
 * @param {number|null} [baseCny]
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @returns {number}
 */
export function stripeChargeCny(deep, baseCny = null, cfgInput = null) {
  const d = Number(deep || 0);
  if (!(d > 0)) return 0;
  const cfg = mergeFeeCfg(cfgInput);
  const pack = DEEP_PACKS.find((p) => p.deep === d);
  const cny = Number(baseCny ?? pack?.cny ?? d * CNY_PER_DEEP);
  const baseHkd = roundMoney(d * USD_PER_DEEP * cfg.hkdPerUsd);
  if (!(cny > 0) || !(baseHkd > 0)) return 0;
  const chargeHkd = computeStripeChargeHkd(d, cfg);
  return ceil2(cny * (chargeHkd / baseHkd));
}

/**
 * OPCPay fee on CNY gross.
 * @param {number} grossCny
 * @returns {number}
 */
export function opcpayFee(grossCny) {
  return roundMoney(Number(grossCny || 0) * OPCPAY_FEE_RATE);
}

/**
 * Stripe Admin cost on HKD gross charged (default worst-case intl card + Invoice PDF).
 * @param {number} grossHkd
 * @param {"intl_card"|"hk_card"|"wechat_pay"|"card"} [method]
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @returns {number}
 */
export function stripeFee(grossHkd, method = "intl_card", cfgInput = null) {
  return computeStripeFeeEstimate(grossHkd, method, cfgInput);
}

/** @deprecated Alias of stripeFee — name kept for older call sites. */
export function stripeFeeStub(grossHkd) {
  return stripeFee(grossHkd);
}

/**
 * Per-rail fee. OPCPay 1% CNY; Stripe exact HK cost estimate.
 * @param {number} gross
 * @param {"opcpay"|"stripe"} rail
 * @param {"intl_card"|"hk_card"|"wechat_pay"|"card"} [method]
 * @param {Partial<typeof STRIPE_FEE_DEFAULTS>|null} [cfgInput]
 * @returns {number}
 */
export function feeForRail(gross, rail = "opcpay", method = "intl_card", cfgInput = null) {
  if (rail === "stripe") return stripeFee(gross, method, cfgInput);
  return opcpayFee(gross);
}

/**
 * Full order economics for Admin table/charts.
 * @param {number} gross Amount paid in order currency
 * @param {number} deep Deep credited from pack
 * @param {{ rail?: "opcpay"|"stripe", currency?: "CNY"|"HKD"|"USD", method?: string, stripeCfg?: object }} [opts]
 */
export function orderEconomics(gross, deep, opts = {}) {
  const rail = opts.rail === "stripe" ? "stripe" : "opcpay";
  const currency =
    opts.currency || (rail === "stripe" ? "HKD" : "CNY");
  const g = Number(gross || 0);
  const d = Number(deep || 0);
  const fee = feeForRail(g, rail, opts.method || "intl_card", opts.stripeCfg || null);
  const net = roundMoney(g - fee);
  const feeRate =
    rail === "opcpay"
      ? OPCPAY_FEE_RATE
      : g > 0
        ? roundMoney((fee / g) * 100) / 100
        : STRIPE_FEE_RATE;
  return {
    gross: roundMoney(g),
    fee,
    net,
    deep: d,
    usdLedger: roundMoney(d * USD_PER_DEEP),
    feeRate,
    rail,
    currency,
  };
}

/**
 * Build a complete order row from pack + rail (used by mock + manual add).
 */
export function buildOrder(input = {}) {
  const pack =
    (input.packId && packById(input.packId)) ||
    (input.deep != null && packByDeep(input.deep)) ||
    packById("pack_100") ||
    DEEP_PACKS[3];
  const rail = input.rail === "stripe" ? "stripe" : "opcpay";
  const currency = rail === "stripe" ? "HKD" : "CNY";
  let gross = input.gross;
  if (gross == null) {
    gross = rail === "stripe" ? stripeChargeHkd(pack.deep) : pack.cny;
  }
  const eco = orderEconomics(gross, pack.deep, { rail, currency });
  return {
    id: input.id || `ord_${Date.now()}`,
    createdAt: input.createdAt || new Date().toISOString(),
    packId: pack.id,
    packLabel: `${pack.deep} Deep`,
    deep: pack.deep,
    gross: eco.gross,
    fee: eco.fee,
    net: eco.net,
    usdLedger: eco.usdLedger,
    feeRate: eco.feeRate,
    currency: eco.currency,
    rail: eco.rail,
    status: input.status || "paid",
    note: input.note || "",
  };
}
