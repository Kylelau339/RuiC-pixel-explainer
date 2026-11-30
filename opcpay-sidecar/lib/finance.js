/**
 * Order economics — mirrors frontend volt/finance-constants.js.
 * OPCPay fee 1.0% (CNY); Stripe charge deep×0.1×1.03 USD; Stripe Admin cost 3.4% of gross.
 * Deep credited = pack Deep (not reduced).
 */

export const OPCPAY_FEE_RATE = 0.01;
export const USD_PER_DEEP = 0.1;
export const STRIPE_CUSTOMER_MARKUP = 1.03;
export const STRIPE_FEE_RATE = 0.034;

/** @deprecated Use STRIPE_FEE_RATE */
export const STRIPE_FEE_STUB = Object.freeze({
  percent: STRIPE_FEE_RATE,
  fixedUsd: 0,
});

/** Locked Deep packs (碳基圈 listing, max 5). Live product() may refine OPCPay SKUs.
 * 10 Deep CNY ¥7.8 is OPCPay/Alipay only; Stripe charge stays deep×0.1×1.03 USD ($1.03).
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

/** Stripe Checkout USD charged (ledger deep×0.1 × 1.03). */
export function stripeChargeUsd(deep) {
  return roundMoney(Number(deep || 0) * USD_PER_DEEP * STRIPE_CUSTOMER_MARKUP);
}

export function opcpayFee(grossCny) {
  return roundMoney(Number(grossCny || 0) * OPCPAY_FEE_RATE);
}

export function stripeFee(grossUsd) {
  return roundMoney(Number(grossUsd || 0) * STRIPE_FEE_RATE);
}

/** @deprecated Alias of stripeFee */
export function stripeFeeStub(grossUsd) {
  return stripeFee(grossUsd);
}

export function feeForRail(gross, rail = "opcpay") {
  if (rail === "stripe") return stripeFee(gross);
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
    // POINT quota may already be Deep; COUNT may be packs — prefer matching DEEP_PACKS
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
 * @param {{ rail?: "opcpay"|"stripe", currency?: "CNY"|"USD" }} [opts]
 */
export function orderEconomics(gross, deep, opts = {}) {
  const rail = opts.rail === "stripe" ? "stripe" : "opcpay";
  const currency = opts.currency || (rail === "stripe" ? "USD" : "CNY");
  const g = Number(gross || 0);
  const d = Number(deep || 0);
  const fee = feeForRail(g, rail);
  const feeRate = rail === "opcpay" ? OPCPAY_FEE_RATE : STRIPE_FEE_RATE;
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
        ? stripeChargeUsd(deep)
        : pack
          ? pack.cny
          : 0;
  }
  const currency = input.currency || (rail === "stripe" ? "USD" : "CNY");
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
  };
}
