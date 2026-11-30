/**
 * CacheDeep Admin finance constants — packs, OPCPay fee, Stripe charge/fee, order economics.
 * Stripe Checkout presentment HKD = deep × 0.1 × 1.03 × HKD_PER_USD(7.8).
 * Admin rail cost = 3.4% of Stripe HKD gross. Deep credited = pack Deep (not reduced).
 * OPCPay stays 1% CNY. Never CNY on Stripe.
 * See docs/finance-opcpay.md + docs/stripe-integration.md + preferences.md.
 */

import { USD_PER_DEEP, CNY_PER_DEEP } from "./currency.js";

/** OPCPay: JSAPI 0.6% + Instant 0.4% = 1.0% of CNY gross. */
export const OPCPAY_FEE_RATE = 0.01;

/**
 * Customer Stripe markup on ledger USD face (before HKD FX).
 * USD face = deep × USD_PER_DEEP × STRIPE_CUSTOMER_MARKUP.
 */
export const STRIPE_CUSTOMER_MARKUP = 1.03;

/** Locked Stripe presentment FX: HKD per 1 USD of (list×1.03). Near HKD peg. */
export const HKD_PER_USD = 7.8;

/** Admin Finance Stripe rail cost: 3.4% of Stripe gross charged (HKD). */
export const STRIPE_FEE_RATE = 0.034;

/** Re-export product Deep rates for Admin Finance. */
export { USD_PER_DEEP, CNY_PER_DEEP };

/**
 * Deep pack SKUs (碳基圈 listing, max 5). Slight CNY/Deep variance is intentional.
 * 10 Deep · ¥7.8 is OPCPay/Alipay CNY; Stripe Checkout is HKD (list×1.03×7.8).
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
 * @deprecated Use STRIPE_FEE_RATE. Kept for older Admin imports.
 */
export const STRIPE_FEE_STUB = Object.freeze({
  percent: STRIPE_FEE_RATE,
  fixedUsd: 0,
  note: "Stripe rail cost locked at 3.4% of HKD gross charged (list×1.03×7.8)",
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

/**
 * Intermediate USD face after +3% (before HKD FX).
 * @param {number} deep
 * @returns {number}
 */
export function stripeChargeUsd(deep) {
  return roundMoney(Number(deep || 0) * USD_PER_DEEP * STRIPE_CUSTOMER_MARKUP);
}

/**
 * Stripe Checkout amount charged (HKD) = USD face × HKD_PER_USD.
 * @param {number} deep
 * @returns {number}
 */
export function stripeChargeHkd(deep) {
  return roundMoney(stripeChargeUsd(deep) * HKD_PER_USD);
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
 * Stripe Admin cost on HKD gross charged.
 * @param {number} grossHkd
 * @returns {number}
 */
export function stripeFee(grossHkd) {
  return roundMoney(Number(grossHkd || 0) * STRIPE_FEE_RATE);
}

/** @deprecated Alias of stripeFee — name kept for older call sites. */
export function stripeFeeStub(grossHkd) {
  return stripeFee(grossHkd);
}

/**
 * Per-rail fee. OPCPay 1% CNY; Stripe 3.4% of HKD gross charged.
 * @param {number} gross
 * @param {"opcpay"|"stripe"} rail
 * @returns {number}
 */
export function feeForRail(gross, rail = "opcpay") {
  if (rail === "stripe") return stripeFee(gross);
  return opcpayFee(gross);
}

/**
 * Full order economics for Admin table/charts.
 * @param {number} gross Amount paid in order currency
 * @param {number} deep Deep credited from pack
 * @param {{ rail?: "opcpay"|"stripe", currency?: "CNY"|"HKD"|"USD" }} [opts]
 */
export function orderEconomics(gross, deep, opts = {}) {
  const rail = opts.rail === "stripe" ? "stripe" : "opcpay";
  const currency =
    opts.currency || (rail === "stripe" ? "HKD" : "CNY");
  const g = Number(gross || 0);
  const d = Number(deep || 0);
  const fee = feeForRail(g, rail);
  const net = roundMoney(g - fee);
  const feeRate = rail === "opcpay" ? OPCPAY_FEE_RATE : STRIPE_FEE_RATE;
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
