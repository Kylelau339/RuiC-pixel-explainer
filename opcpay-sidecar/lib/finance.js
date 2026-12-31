/**
 * Order economics — mirrors frontend volt/finance-constants.js.
 * OPCPay fee 1.0% (CNY); Stripe Checkout presentment HKD uses exact break-even
 * gross-up from lib/stripe-config.js (default: HK intl card 3.9% + HK$2.35 +
 * Invoice PDF 0.4% capped at HK$15.60). Deep credited = pack Deep (not reduced).
 * Ledger stays USD under the hood.
 */

import {
  DEFAULT_STRIPE_FEE_CONFIG,
  getStripeFeeConfig,
  computeStripeChargeHkd,
  computeStripeFeeEstimate,
} from "./stripe-config.js";

export const OPCPAY_FEE_RATE = 0.01;
export const USD_PER_DEEP = 0.1;
/** @deprecated Legacy 3% flat markup retained only for mode="legacy_markup" / old callers */
export const STRIPE_CUSTOMER_MARKUP = DEFAULT_STRIPE_FEE_CONFIG.legacyMarkup;
/** Default Stripe HK intl card percentage component (fixed HK$2.35 + invoice fee applied in stripeFee()). */
export const STRIPE_FEE_RATE = DEFAULT_STRIPE_FEE_CONFIG.cardPctRate;

/**
 * Default Stripe presentment FX: HKD per 1 USD (near HKD peg ~7.75–7.85).
 */
export const HKD_PER_USD = DEFAULT_STRIPE_FEE_CONFIG.hkdPerUsd;

/** @deprecated Use STRIPE_FEE_RATE / stripeFee() */
export const STRIPE_FEE_STUB = Object.freeze({
  percent: STRIPE_FEE_RATE,
  fixedUsd: 0,
});

/** Locked Deep packs (碳基圈 listing, max 5).
 * All 5 packs (10–500 Deep) support OPCPay/Alipay and Stripe (minStripeDeep default 0).
 */
export const DEEP_PACKS = Object.freeze([
  Object.freeze({ id: "pack_10", deep: 10, cny: 7.8 }),
  Object.freeze({ id: "pack_30", deep: 30, cny: 20 }),
  Object.freeze({ id: "pack_50", deep: 50, cny: 33.5 }),
  Object.freeze({ id: "pack_100", deep: 100, cny: 66 }),
  Object.freeze({ id: "pack_500", deep: 500, cny: 330 }),
]);

export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** Stripe Checkout charge expressed in USD equivalent (chargeHkd / hkdPerUsd). */
export function stripeChargeUsd(deep, cfg = null) {
  const c = cfg || getStripeFeeConfig();
  return roundMoney(computeStripeChargeHkd(deep, c) / c.hkdPerUsd);
}

/**
 * Stripe Checkout HKD charged using exact gross-up config (lib/stripe-config.js).
 * Presentment currency is HKD (WeChat requires hkd/cny on this account).
 */
export function stripeChargeHkd(deep, cfg = null) {
  return computeStripeChargeHkd(deep, cfg);
}

export function opcpayFee(grossCny) {
  return roundMoney(Number(grossCny || 0) * OPCPAY_FEE_RATE);
}

/**
 * Stripe HK cost estimate on Checkout gross (HKD):
 * default worst-case intl card (3.9% + HK$2.35 + min(0.4%, HK$15.60)).
 */
export function stripeFee(grossHkd, method = "intl_card", cfg = null) {
  return computeStripeFeeEstimate(grossHkd, method, cfg);
}

/** @deprecated Alias of stripeFee */
export function stripeFeeStub(grossHkd) {
  return stripeFee(grossHkd);
}

export function feeForRail(gross, rail = "opcpay", method = "intl_card", cfg = null) {
  if (rail === "stripe") return stripeFee(gross, method, cfg);
  return opcpayFee(gross);
}

/**
 * Guess Deep amount from OPCPay charging option (quota / display_name / price).
 * @param {Record<string, unknown>} option
 */
export function deepFromChargingOption(option) {
  if (!option || typeof option !== "object") return null;
  const quota = Number(option.quota_amount);
  if (Number.isFinite(quota) && quota > 0) {
    const pack = DEEP_PACKS.find((p) => p.deep === quota);
    if (pack) return pack.deep;
    if (option.quota_unit === "POINT" && quota >= 1) return quota;
  }
  const name = String(option.display_name || option.sku_id || "");
  const m = name.match(/(\d+)\s*Deep/i) || name.match(/\b(10|30|50|100|500)\b/);
  if (m) return Number(m[1]);
  const price = Number(option.price);
  if (Number.isFinite(price) && price > 0) {
    const byCny = DEEP_PACKS.find((p) => Math.abs(p.cny - price) < 0.05);
    if (byCny) return byCny.deep;
  }
  return null;
}

/**
 * @param {number} gross
 * @param {number} deep
 * @param {{ rail?: "opcpay"|"stripe", currency?: "CNY"|"HKD"|"USD" }} [opts]
 */
export function orderEconomics(gross, deep, opts = {}) {
  const rail = opts.rail === "stripe" ? "stripe" : "opcpay";
  const currency = opts.currency || (rail === "stripe" ? "HKD" : "CNY");
  const g = Number(gross || 0);
  const d = Number(deep || 0);
  const fee = feeForRail(g, rail, opts.method || "intl_card", opts.stripeCfg || null);
  const feeRate =
    rail === "opcpay"
      ? OPCPAY_FEE_RATE
      : g > 0
        ? roundMoney((fee / g) * 100) / 100
        : (opts.stripeCfg || getStripeFeeConfig()).cardPctRate;
  return {
    gross: roundMoney(g),
    fee,
    net: roundMoney(g - fee),
    deep: d,
    usdLedger: roundMoney(d * USD_PER_DEEP),
    feeRate,
    rail,
    currency,
  };
}

/**
 * Build admin finance order row (rail-agnostic).
 * @param {object} input
 */
export function buildFinanceOrder(input = {}) {
  const rail = input.rail === "stripe" ? "stripe" : "opcpay";
  const deep =
    input.deep != null
      ? Number(input.deep)
      : DEEP_PACKS.find((p) => p.id === input.packId)?.deep || 0;
  const pack = DEEP_PACKS.find((p) => p.deep === deep);
  let gross = input.gross;
  if (gross == null) {
    gross =
      rail === "stripe"
        ? stripeChargeHkd(deep)
        : pack
          ? pack.cny
          : 0;
  }
  const currency = input.currency || (rail === "stripe" ? "HKD" : "CNY");
  const eco = orderEconomics(gross, deep, { rail, currency });
  const idPrefix = rail === "stripe" ? "ord_stripe_" : "ord_opc_";
  return {
    id: input.id || `${idPrefix}${Date.now()}`,
    createdAt: input.createdAt || new Date().toISOString(),
    packId: pack?.id || input.packId || `pack_${deep}`,
    packLabel: `${deep} Deep`,
    deep: eco.deep,
    gross: eco.gross,
    fee: eco.fee,
    net: eco.net,
    usdLedger: eco.usdLedger,
    feeRate: eco.feeRate,
    currency: eco.currency,
    rail: eco.rail,
    status: input.status || "paid",
    note: input.note || "",
    userId: input.userId || "",
    idempotencyKey: input.idempotencyKey || "",
    tradeNo: input.tradeNo || null,
    skuId: input.skuId || null,
    checkoutSessionId: input.checkoutSessionId || null,
    ...(input.invoiceId ? { invoiceId: String(input.invoiceId) } : {}),
    ...(input.hostedInvoiceUrl ? { hostedInvoiceUrl: String(input.hostedInvoiceUrl) } : {}),
    ...(input.invoicePdfUrl ? { invoicePdfUrl: String(input.invoicePdfUrl) } : {}),
    ...(input.receiptUrl ? { receiptUrl: String(input.receiptUrl) } : {}),
    ...(input.inviteCrossingSnapshot ? { inviteCrossingSnapshot: input.inviteCrossingSnapshot } : {}),
  };
}
