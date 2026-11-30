/**
 * CacheDeep Admin finance constants — packs, OPCPay fee, Stripe charge/fee, order economics.
 * Stripe Checkout charge = deep × 0.1 × 1.03 USD; Admin rail cost = 3.4% of Stripe gross.
 * Deep credited = pack Deep (not reduced). OPCPay stays 1% CNY.
 * See docs/finance-opcpay.md + docs/stripe-integration.md + preferences.md.
 */

import { USD_PER_DEEP, CNY_PER_DEEP } from "./currency.js";

/** OPCPay: JSAPI 0.6% + Instant 0.4% = 1.0% of CNY gross. */
export const OPCPAY_FEE_RATE = 0.01;

/**
 * Customer Stripe Checkout markup on ledger USD (covers part of Stripe cost).
 * Charge = deep × USD_PER_DEEP × STRIPE_CUSTOMER_MARKUP.
 */
export const STRIPE_CUSTOMER_MARKUP = 1.03;

/** Admin Finance Stripe rail cost: 3.4% of Stripe gross charged (USD with +3%). */
export const STRIPE_FEE_RATE = 0.034;

/** Re-export product Deep rates for Admin Finance. */
export { USD_PER_DEEP, CNY_PER_DEEP };

/**
 * Deep pack SKUs (碳基圈 listing, max 5). Slight CNY/Deep variance is intentional.
 * 10 Deep · ¥7.8 is OPCPay/Alipay CNY; Stripe Checkout for that SKU is USD only
 * (`deep × 0.1 × 1.03` → $1.03) — never present ¥ on Stripe sessions.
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
  note: "Stripe rail cost locked at 3.4% of gross charged (USD with +3% markup)",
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
 * Stripe Checkout amount charged (USD), after +3% markup.
 * Ledger credit stays deep × 0.1; this is what the customer pays.
 * @param {number} deep
 * @returns {number}
 */
export function stripeChargeUsd(deep) {
  return roundMoney(Number(deep || 0) * USD_PER_DEEP * STRIPE_CUSTOMER_MARKUP);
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
 * Stripe Admin cost on USD gross charged (includes +3% when that is the Checkout amount).
 * @param {number} grossUsd
 * @returns {number}
 */
export function stripeFee(grossUsd) {
  return roundMoney(Number(grossUsd || 0) * STRIPE_FEE_RATE);
}

/** @deprecated Alias of stripeFee — name kept for older call sites. */
export function stripeFeeStub(grossUsd) {
  return stripeFee(grossUsd);
}

/**
 * Per-rail fee. OPCPay 1% CNY; Stripe 3.4% of USD gross charged.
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
 * @param {{ rail?: "opcpay"|"stripe", currency?: "CNY"|"USD" }} [opts]
 * @returns {{
 *   gross: number,
 *   fee: number,
 *   net: number,
 *   deep: number,
 *   usdLedger: number,
 *   feeRate: number | null,
 *   rail: string,
 *   currency: string,
 * }}
 */
export function orderEconomics(gross, deep, opts = {}) {
  const rail = opts.rail === "stripe" ? "stripe" : "opcpay";
  const currency =
    opts.currency || (rail === "stripe" ? "USD" : "CNY");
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
 * @param {{
 *   id?: string,
 *   packId?: string,
 *   deep?: number,
 *   gross?: number,
 *   rail?: "opcpay"|"stripe",
 *   status?: "paid"|"pending"|"refunded",
 *   createdAt?: string,
 *   note?: string,
 * }} input
 */
export function buildOrder(input = {}) {
  const pack =
    (input.packId && packById(input.packId)) ||
    (input.deep != null && packByDeep(input.deep)) ||
    packById("pack_100") || DEEP_PACKS[3];
  const rail = input.rail === "stripe" ? "stripe" : "opcpay";
  const currency = rail === "stripe" ? "USD" : "CNY";
  let gross = input.gross;
  if (gross == null) {
    gross =
      rail === "stripe" ? stripeChargeUsd(pack.deep) : pack.cny;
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
