/**
 * First paid top-up bonus (+10 Deep) — API-118 / API-240 relatedOrder link.
 * Gate: cumulative OPCPay+Stripe Deep first crosses ≥ 50.
 * Idempotent: creditedKeys["first_topup_bonus:<userId>"].
 * No legacy backfill: only grants on the settle that crosses the threshold.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep } from "./newapi.js";

export const FIRST_TOPUP_BONUS_DEEP = 10;
export const FIRST_TOPUP_BONUS_MIN = 50;

function creditsPath() {
  return path.join(dataDir(), "credits.json");
}

function readCredits() {
  try {
    const file = creditsPath();
    if (!fs.existsSync(file)) return { users: {}, creditedKeys: {} };
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { users: {}, creditedKeys: {} };
  }
}

/**
 * @param {string|number} userId
 * @returns {string}
 */
export function firstTopupBonusKey(userId) {
  const id = toNewApiUserId(userId) || String(userId || "").trim();
  return `first_topup_bonus:${id}`;
}

/**
 * @param {string|number} userId
 */
export function getFirstTopupBonusGrant(userId) {
  const key = firstTopupBonusKey(userId);
  return readCredits().creditedKeys?.[key] || null;
}

/**
 * True when this settle is the first time paid cumulative crosses the min.
 * @param {{ paidBeforeDeep: number, paidAfterDeep: number, minDeep?: number }} opts
 */
export function crossesPaidThreshold(opts) {
  const min =
    Number(opts.minDeep) > 0 ? Number(opts.minDeep) : FIRST_TOPUP_BONUS_MIN;
  const before = Number(opts.paidBeforeDeep) || 0;
  const after = Number(opts.paidAfterDeep) || 0;
  return before < min && after >= min;
}

/**
 * Grant +10 Deep once when paid cumulative first crosses ≥ 50.
 *
 * @param {{
 *   userId: string|number,
 *   paidBeforeDeep: number,
 *   paidAfterDeep: number,
 *   deep?: number,
 *   minDeep?: number,
 *   relatedOrderId?: string|null,
 * }} opts
 */
export async function grantFirstTopupBonus(opts) {
  // Lazy import avoids circular dependency with store.js settlePaid.
  const { creditDeep, getCreditBalance, appendOrder } = await import("./store.js");

  const apiId = toNewApiUserId(opts.userId);
  if (!apiId) {
    return { ok: false, error: "invalid_user_id" };
  }
  const deep =
    opts.deep != null && Number(opts.deep) > 0
      ? Number(opts.deep)
      : FIRST_TOPUP_BONUS_DEEP;
  const minDeep =
    opts.minDeep != null && Number(opts.minDeep) > 0
      ? Number(opts.minDeep)
      : FIRST_TOPUP_BONUS_MIN;
  const key = firstTopupBonusKey(apiId);
  const relatedOrderId =
    opts.relatedOrderId != null && String(opts.relatedOrderId).trim()
      ? String(opts.relatedOrderId).trim()
      : null;

  const buildOrder = (at) => ({
    id: `ord_ftb_${apiId}`.slice(0, 64),
    createdAt: at || new Date().toISOString(),
    packId: null,
    packLabel: `首充獎勵 +${deep} Deep`,
    deep,
    gross: 0,
    fee: 0,
    net: 0,
    usdLedger: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
    feeRate: 0,
    currency: "USD",
    rail: "first_topup_bonus",
    status: "paid",
    note: relatedOrderId
      ? `首充獎勵 +${deep} Deep · 觸發訂單 ${relatedOrderId}`
      : `首充獎勵 +${deep} Deep`,
    userId: `cd_uid_${apiId}`,
    idempotencyKey: key,
    relatedOrderId,
    tradeNo: null,
    skuId: null,
    checkoutSessionId: null,
  });

  const existing = getFirstTopupBonusGrant(apiId);
  if (existing) {
    // Recover missing ord_ftb_* if creditDeep landed but appendOrder did not.
    appendOrder(
      buildOrder(existing.at || null)
    );
    const balance = getCreditBalance(`cd_uid_${apiId}`);
    return {
      ok: true,
      already: true,
      deep: Number(existing.deep) || deep,
      user_id: apiId,
      related_order_id: relatedOrderId || existing.relatedOrderId || null,
      idempotency_key: key,
      credit: existing,
      balance_deep: balance.deep,
      newApiCredit: { ok: true, already: true, skipped: true },
    };
  }

  if (
    !crossesPaidThreshold({
      paidBeforeDeep: opts.paidBeforeDeep,
      paidAfterDeep: opts.paidAfterDeep,
      minDeep,
    })
  ) {
    return {
      ok: false,
      error: "not_crossing",
      paidBeforeDeep: Number(opts.paidBeforeDeep) || 0,
      paidAfterDeep: Number(opts.paidAfterDeep) || 0,
      minDeep,
    };
  }

  // Same order as welcome.js: New API first, then persist creditedKeys so a
  // failed/preflight credit can safely retry. add_quota is not idempotent;
  // creditedKeys is the durable once-gate after success.
  const note = key;
  const newApiCredit = await creditNewApiDeep(apiId, deep, note);
  if (!newApiCredit?.ok) {
    return {
      ok: false,
      error: newApiCredit?.error || "newapi_credit_failed",
      detail: newApiCredit?.detail || newApiCredit?.error,
      user_id: apiId,
      deep,
      idempotency_key: key,
      newApiCredit,
    };
  }

  const credit = creditDeep(`cd_uid_${apiId}`, deep, key);
  appendOrder(buildOrder(credit.credit?.at || null));

  return {
    ok: true,
    already: Boolean(credit.already),
    deep,
    user_id: apiId,
    related_order_id: relatedOrderId,
    idempotency_key: key,
    credit: credit.credit,
    balance_deep: credit.balanceDeep,
    newApiCredit,
  };
}
