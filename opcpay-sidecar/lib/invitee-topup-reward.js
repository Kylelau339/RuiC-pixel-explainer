/**
 * Invitee first top-up reward (+5 Deep) — API-119.
 * Same ≥50 paid cumulative gate as inviter 命中卡 + API-118.
 * Idempotent: creditedKeys["invitee_first_topup:<inviteeUserId>"].
 * No legacy backfill: only grants on the settle that crosses.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep } from "./newapi.js";
import {
  crossesPaidThreshold,
  FIRST_TOPUP_BONUS_MIN,
} from "./first-topup-bonus.js";
import { readInviteProgram } from "./invite-program.js";

export const INVITEE_FIRST_TOPUP_DEEP = 5;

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
export function inviteeFirstTopupKey(userId) {
  const id = toNewApiUserId(userId) || String(userId || "").trim();
  return `invitee_first_topup:${id}`;
}

/**
 * @param {string|number} userId
 */
export function getInviteeFirstTopupGrant(userId) {
  const key = inviteeFirstTopupKey(userId);
  return readCredits().creditedKeys?.[key] || null;
}

/**
 * Resolve invitee bonus Deep from program config (default 5).
 */
export function inviteeBonusDeepAmount(program) {
  const cfg = program || readInviteProgram();
  const n = Number(cfg?.inviteeBonusDeep);
  if (Number.isFinite(n) && n > 0) return n;
  return INVITEE_FIRST_TOPUP_DEEP;
}

/**
 * Grant +5 Deep to invitee when paid cumulative first crosses ≥ 50
 * and an inviter is present.
 *
 * @param {{
 *   inviteeUserId: string|number,
 *   inviterUserId: string|number|null,
 *   paidBeforeDeep: number,
 *   paidAfterDeep: number,
 *   deep?: number,
 *   minDeep?: number,
 *   program?: object,
 * }} opts
 */
export async function grantInviteeFirstTopupReward(opts) {
  // Lazy import avoids circular dependency with store.js settlePaid.
  const { creditDeep, getCreditBalance, appendOrder } = await import("./store.js");

  const inviteeId = toNewApiUserId(opts.inviteeUserId);
  if (!inviteeId) {
    return { ok: false, error: "invalid_invitee" };
  }
  const inviterId = toNewApiUserId(opts.inviterUserId);
  if (!inviterId || inviterId === inviteeId) {
    return { ok: false, error: "no_inviter", inviteeUserId: inviteeId };
  }

  const program = opts.program || readInviteProgram();
  const deep =
    opts.deep != null && Number(opts.deep) > 0
      ? Number(opts.deep)
      : inviteeBonusDeepAmount(program);
  const minDeep =
    opts.minDeep != null && Number(opts.minDeep) > 0
      ? Number(opts.minDeep)
      : Number(program.minTopupDeep) > 0
        ? Number(program.minTopupDeep)
        : FIRST_TOPUP_BONUS_MIN;
  const key = inviteeFirstTopupKey(inviteeId);

  const existing = getInviteeFirstTopupGrant(inviteeId);
  if (existing) {
    const balance = getCreditBalance(`cd_uid_${inviteeId}`);
    return {
      ok: true,
      already: true,
      deep: Number(existing.deep) || deep,
      user_id: inviteeId,
      inviter_user_id: inviterId,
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

  const note = "invitee_first_topup";
  const newApiCredit = await creditNewApiDeep(inviteeId, deep, note);
  if (!newApiCredit?.ok) {
    return {
      ok: false,
      error: newApiCredit?.error || "newapi_credit_failed",
      detail: newApiCredit?.detail || newApiCredit?.error,
      user_id: inviteeId,
      deep,
      idempotency_key: key,
      newApiCredit,
    };
  }

  const credit = creditDeep(`cd_uid_${inviteeId}`, deep, key);
  if (!credit.already) {
    appendOrder({
      id: `ord_ift_${inviteeId}`.slice(0, 64),
      createdAt: credit.credit?.at || new Date().toISOString(),
      packId: null,
      packLabel: `邀請首充獎勵 +${deep} Deep`,
      deep,
      gross: 0,
      fee: 0,
      net: 0,
      usdLedger: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
      feeRate: 0,
      currency: "USD",
      rail: "invitee_first_topup",
      status: "paid",
      note: "邀請首充獎勵 +5 Deep",
      userId: `cd_uid_${inviteeId}`,
      idempotencyKey: key,
      tradeNo: null,
      skuId: null,
      checkoutSessionId: null,
    });
  }

  return {
    ok: true,
    already: Boolean(credit.already),
    deep,
    user_id: inviteeId,
    inviter_user_id: inviterId,
    idempotency_key: key,
    credit: credit.credit,
    balance_deep: credit.balanceDeep,
    newApiCredit,
  };
}
