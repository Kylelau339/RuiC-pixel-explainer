/**
 * Invite ladder qualify + reward ledger (API-201 / Agent 2).
 * Shared store: invite-ladder-store.js. Bind/summary: invite-ladder.js (Agent3).
 * Contracts: docs/invite-ladder/{rules,idempotency,events,ddl,openapi,FREEZE}
 *
 * settlePaid hook: first paid cumulative ≥30 → dual +5 + tiers 3/5/10.
 * hitCardEnabled=false (Kyle D3) — gated in free-cards.grantOnFirstTopup.
 * Phase 1 refund: freezeQualificationOnRefund (freeze + manual clawback).
 */
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep } from "./newapi.js";
import { crossesPaidThreshold } from "./first-topup-bonus.js";
import { readInviteProgram } from "./invite-program.js";
import {
  readInviteLadderStore,
  writeInviteLadderStore,
  allocId,
  utcDay,
} from "./invite-ladder-store.js";
import { enqueueOutbox, markOutboxDone } from "./invite-outbox.js";
import { checkBudgetFuse, addBudgetSpend } from "./invite-risk.js";
import { getRelation, TIER_THRESHOLDS, TIER_REWARDS } from "./invite-ladder.js";

export const SUCCESS_MIN_DEEP = 30;
export const PER_FRIEND_DEEP = 5;

export function inviteSuccessInviterKey(inviteeId) {
  return `invite_success_inviter:${inviteeId}`;
}
export function inviteSuccessInviteeKey(inviteeId) {
  return `invite_success_invitee:${inviteeId}`;
}
export function inviteTierKey(inviterId, tier) {
  return `invite_tier:${inviterId}:${tier}`;
}
export function inviteQualifyKey(inviteeId) {
  return `invite_qualify:${inviteeId}`;
}
export function inviteRevokeQualKey(qualificationId) {
  return `invite_revoke_qual:${qualificationId}`;
}

function successMinDeep(program) {
  const n = Number(program?.successMinDeep ?? program?.minTopupDeep);
  return Number.isFinite(n) && n > 0 ? n : SUCCESS_MIN_DEEP;
}

function perFriendDeep(program, side) {
  const key =
    side === "inviter" ? "perFriendInviterDeep" : "perFriendInviteeDeep";
  const n = Number(program?.[key]);
  return Number.isFinite(n) && n > 0 ? n : PER_FRIEND_DEEP;
}

function tierAmount(program, tier) {
  const fromCfg = Number(program?.tiers?.[String(tier)]);
  if (Number.isFinite(fromCfg) && fromCfg > 0) return fromCfg;
  return TIER_REWARDS[tier] || 0;
}

function dailyCap(program) {
  const n = Number(program?.dailySuccessCapPerInviter);
  return Number.isFinite(n) && n > 0 ? n : 5;
}

export function isHitCardEnabled(program) {
  const p = program || readInviteProgram();
  return p.hitCardEnabled === true;
}

export function countQualifiedSuccesses(store, inviterId) {
  const id = String(inviterId);
  let n = 0;
  for (const q of Object.values(store.qualifications || {})) {
    if (String(q.inviter_id) === id && q.status === "qualified") n += 1;
  }
  return n;
}

function findLedgerByKey(store, key) {
  return (store.ledger || []).find((r) => r.idempotency_key === key) || null;
}

function claimIdempotency(store, key) {
  const existing = store.idempotency[key];
  if (existing?.status === "completed") {
    return { claimed: false, completed: true, row: existing };
  }
  if (existing?.status === "claimed") {
    return { claimed: false, in_flight: true, row: existing };
  }
  const row = {
    key,
    namespace: String(key).split(":")[0] || "invite",
    status: "claimed",
    response_hash: null,
    created_at: new Date().toISOString(),
    completed_at: null,
  };
  store.idempotency[key] = row;
  return { claimed: true, row };
}

function completeIdempotency(store, key, response) {
  const row = store.idempotency[key] || {
    key,
    status: "claimed",
    created_at: new Date().toISOString(),
  };
  row.status = "completed";
  row.response_hash = response;
  row.completed_at = new Date().toISOString();
  store.idempotency[key] = row;
}

function appendLedgerPending(store, fields) {
  const existing = findLedgerByKey(store, fields.idempotency_key);
  if (existing) return { already: true, row: existing };
  const row = {
    id: allocId(store),
    user_id: String(fields.user_id),
    amount_deep: Number(fields.amount_deep),
    reason: fields.reason,
    relation_id: fields.relation_id || null,
    qualification_id: fields.qualification_id || null,
    idempotency_key: fields.idempotency_key,
    status: "pending",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    expires: null,
    transferable: false,
  };
  store.ledger.unshift(row);
  return { already: false, row };
}

function setLedgerStatus(row, status) {
  row.status = status;
  row.updated_at = new Date().toISOString();
}

function ensureTierProgress(store, inviterId) {
  const id = String(inviterId);
  if (!store.tier_progress[id]) {
    store.tier_progress[id] = {
      inviter_id: id,
      success_count: 0,
      tier_3_at: null,
      tier_5_at: null,
      tier_10_at: null,
      updated_at: new Date().toISOString(),
    };
  }
  return store.tier_progress[id];
}

function dailySuccessCount(store, inviterId, day) {
  const id = String(inviterId);
  let n = 0;
  for (const q of Object.values(store.qualifications || {})) {
    if (String(q.inviter_id) !== id) continue;
    if (q.status !== "qualified") continue;
    if (String(q.at || "").slice(0, 10) === day) n += 1;
  }
  return n;
}

function seedRelationFromInviter(inviteeId, inviterId) {
  const store = readInviteLadderStore();
  if (store.relations[inviteeId]) return store.relations[inviteeId];
  const relation = {
    id: allocId(store),
    invitee_id: inviteeId,
    inviter_id: inviterId,
    code_id: null,
    bound_at: new Date().toISOString(),
    bind_source: "register",
    status: "active",
  };
  store.relations[inviteeId] = relation;
  writeInviteLadderStore(store);
  return relation;
}

async function postLedgerCredit(store, row, creditNote) {
  if (row.status === "posted") {
    return { ok: true, already: true, ledger: row };
  }
  if (row.status === "frozen" || row.status === "reversed") {
    return { ok: false, error: "INVITE_LEDGER_FROZEN", ledger: row };
  }

  const { creditDeep, appendOrder } = await import("./store.js");
  const newApiCredit =
    process.env.CD_INVITE_SMOKE_MOCK_CREDIT === "1"
      ? {
          ok: true,
          mocked: true,
          deep: row.amount_deep,
          note: creditNote || row.reason,
        }
      : await creditNewApiDeep(
          row.user_id,
          row.amount_deep,
          creditNote || row.reason
        );
  if (!newApiCredit?.ok) {
    setLedgerStatus(row, "failed");
    return {
      ok: false,
      error: "INVITE_CREDIT_FAILED",
      detail: newApiCredit?.error || newApiCredit?.detail,
      ledger: row,
      newApiCredit,
    };
  }

  const credit = creditDeep(
    `cd_uid_${row.user_id}`,
    row.amount_deep,
    row.idempotency_key
  );
  if (!credit.already) {
    const packLabel =
      row.reason === "invite_success_inviter"
        ? `邀請成功獎勵 +${row.amount_deep} Deep`
        : row.reason === "invite_success_invitee"
          ? `被邀請首充獎勵 +${row.amount_deep} Deep`
          : row.reason?.startsWith("invite_tier_")
            ? `邀請階梯獎勵 +${row.amount_deep} Deep`
            : `邀請獎勵 +${row.amount_deep} Deep`;
    appendOrder({
      id: `ord_il_${row.id}`.slice(0, 64),
      createdAt: credit.credit?.at || new Date().toISOString(),
      packId: null,
      packLabel,
      deep: row.amount_deep,
      gross: 0,
      fee: 0,
      net: 0,
      usdLedger:
        Math.round((row.amount_deep * 0.1 + Number.EPSILON) * 100) / 100,
      feeRate: 0,
      currency: "USD",
      rail: row.reason,
      status: "paid",
      note: `${row.reason} (non-transferable, never expires)`,
      userId: `cd_uid_${row.user_id}`,
      idempotencyKey: row.idempotency_key,
      tradeNo: null,
      skuId: null,
      checkoutSessionId: null,
    });
  }

  setLedgerStatus(row, "posted");
  return {
    ok: true,
    already: Boolean(credit.already),
    ledger: row,
    newApiCredit,
  };
}

export async function grantLadderReward({
  userId,
  amount,
  reason,
  idempotencyKey,
  relationId,
  qualificationId,
}) {
  const uid = toNewApiUserId(userId) || String(userId);
  const store = readInviteLadderStore();
  const claim = claimIdempotency(store, idempotencyKey);
  if (claim.completed) {
    writeInviteLadderStore(store);
    return {
      ok: true,
      already: true,
      ledger: findLedgerByKey(store, idempotencyKey),
      response: claim.row.response_hash,
    };
  }
  const existing = findLedgerByKey(store, idempotencyKey);
  if (existing?.status === "posted") {
    completeIdempotency(store, idempotencyKey, {
      ledger_id: existing.id,
      status: "already",
      amount_deep: existing.amount_deep,
      reason: existing.reason,
    });
    writeInviteLadderStore(store);
    return { ok: true, already: true, ledger: existing };
  }

  const { row } = appendLedgerPending(store, {
    user_id: uid,
    amount_deep: amount,
    reason,
    relation_id: relationId,
    qualification_id: qualificationId,
    idempotency_key: idempotencyKey,
  });
  writeInviteLadderStore(store);

  const store2 = readInviteLadderStore();
  const live = findLedgerByKey(store2, idempotencyKey) || row;
  const posted = await postLedgerCredit(store2, live, reason);
  completeIdempotency(store2, idempotencyKey, {
    ledger_id: live.id,
    status: posted.ok ? (posted.already ? "already" : "posted") : "failed",
    amount_deep: live.amount_deep,
    reason: live.reason,
  });
  writeInviteLadderStore(store2);

  if (posted.ok) addBudgetSpend(Number(amount) || 0);

  enqueueOutbox({
    type: posted.ok ? "invite.reward_posted" : "invite.reward_failed",
    idempotency_key: `${idempotencyKey}:evt`,
    payload: {
      ledger_id: live.id,
      user_id: uid,
      amount_deep: Number(amount),
      reason,
      qualification_id: qualificationId || null,
      status: live.status,
      error_code: posted.ok ? undefined : posted.error,
    },
  });

  return {
    ok: Boolean(posted.ok),
    already: Boolean(posted.already),
    error: posted.error,
    detail: posted.detail,
    ledger: live,
    newApiCredit: posted.newApiCredit,
  };
}

/**
 * settlePaid overlay entrypoint.
 */
export async function grantInviteLadderOnSettle(opts) {
  const program = opts.program || readInviteProgram();
  const inviteeId = toNewApiUserId(opts.inviteeUserId);
  if (!inviteeId) return { ok: false, error: "invalid_invitee" };

  if (program.rewardsEnabled === false) {
    return {
      ok: false,
      error: "INVITE_REWARDS_DISABLED",
      invitee_id: inviteeId,
    };
  }

  const minDeep = successMinDeep(program);
  if (
    !crossesPaidThreshold({
      paidBeforeDeep: opts.paidBeforeDeep,
      paidAfterDeep: opts.paidAfterDeep,
      minDeep,
    })
  ) {
    return {
      ok: false,
      error: "INVITE_NOT_ELIGIBLE",
      reason: "not_crossing",
      paidBeforeDeep: Number(opts.paidBeforeDeep) || 0,
      paidAfterDeep: Number(opts.paidAfterDeep) || 0,
      minDeep,
    };
  }

  let inviterId = toNewApiUserId(opts.inviterUserId);
  const localRel = getRelation(inviteeId);
  if (localRel?.status === "revoked") {
    return {
      ok: false,
      error: "INVITE_RELATION_REVOKED",
      invitee_id: inviteeId,
    };
  }
  if (localRel?.status === "pending_risk") {
    return {
      ok: false,
      error: "INVITE_NOT_ELIGIBLE",
      reason: "pending_risk",
      invitee_id: inviteeId,
    };
  }
  if (localRel?.status === "active") {
    inviterId = toNewApiUserId(localRel.inviter_id) || inviterId;
  }
  if (!inviterId || inviterId === inviteeId) {
    return { ok: false, error: "INVITE_NOT_ELIGIBLE", reason: "no_inviter" };
  }

  if (!localRel) {
    seedRelationFromInviter(inviteeId, inviterId);
  }

  const dualFace =
    perFriendDeep(program, "inviter") + perFriendDeep(program, "invitee");
  const budget = checkBudgetFuse(dualFace);
  if (!budget.ok) {
    return {
      ok: false,
      error: "INVITE_BUDGET_FUSE",
      invitee_id: inviteeId,
      budget,
    };
  }

  const store = readInviteLadderStore();
  const qualifyKey = inviteQualifyKey(inviteeId);
  const claim = claimIdempotency(store, qualifyKey);
  if (claim.completed) {
    writeInviteLadderStore(store);
    return {
      ok: true,
      already: true,
      error_code: "INVITE_ALREADY_QUALIFIED",
      response: claim.row.response_hash,
    };
  }

  const existingQual = store.qualifications[inviteeId];
  if (existingQual && existingQual.status === "qualified") {
    completeIdempotency(store, qualifyKey, {
      status: "already",
      qualification_id: existingQual.id,
    });
    writeInviteLadderStore(store);
    return {
      ok: true,
      already: true,
      error_code: "INVITE_ALREADY_QUALIFIED",
      qualification: existingQual,
    };
  }

  const day = utcDay();
  if (dailySuccessCount(store, inviterId, day) >= dailyCap(program)) {
    writeInviteLadderStore(store);
    return {
      ok: false,
      error: "INVITE_DAILY_CAP",
      inviter_id: inviterId,
      day,
      cap: dailyCap(program),
    };
  }

  const relation = store.relations[inviteeId] || null;
  const qualification = {
    id: existingQual?.id || allocId(store),
    invitee_id: inviteeId,
    inviter_id: inviterId,
    order_id: String(opts.orderId || ""),
    paid_deep_at_event: Number(opts.paidAfterDeep) || 0,
    at: new Date().toISOString(),
    status: "qualified",
    relation_id: relation?.id || null,
  };
  store.qualifications[inviteeId] = qualification;

  const tier = ensureTierProgress(store, inviterId);
  const successCount = countQualifiedSuccesses(store, inviterId);
  tier.success_count = successCount;
  tier.updated_at = new Date().toISOString();

  completeIdempotency(store, qualifyKey, {
    status: "qualified",
    qualification_id: qualification.id,
    success_count: successCount,
  });
  writeInviteLadderStore(store);

  const outboxQualify = enqueueOutbox({
    type: "invite.qualify",
    idempotency_key: qualifyKey,
    payload: {
      qualification_id: qualification.id,
      invitee_id: inviteeId,
      inviter_id: inviterId,
      order_id: qualification.order_id,
      paid_deep_at_event: qualification.paid_deep_at_event,
      relation_id: qualification.relation_id,
    },
  });

  const inviterGrant = await grantLadderReward({
    userId: inviterId,
    amount: perFriendDeep(program, "inviter"),
    reason: "invite_success_inviter",
    idempotencyKey: inviteSuccessInviterKey(inviteeId),
    relationId: qualification.relation_id,
    qualificationId: qualification.id,
  });
  const inviteeGrant = await grantLadderReward({
    userId: inviteeId,
    amount: perFriendDeep(program, "invitee"),
    reason: "invite_success_invitee",
    idempotencyKey: inviteSuccessInviteeKey(inviteeId),
    relationId: qualification.relation_id,
    qualificationId: qualification.id,
  });

  const tierResults = [];
  for (const t of TIER_THRESHOLDS) {
    if (successCount < t) continue;
    const atField = `tier_${t}_at`;
    const store2 = readInviteLadderStore();
    const progress = ensureTierProgress(store2, inviterId);
    if (progress[atField]) {
      tierResults.push({
        tier: t,
        ok: true,
        already: true,
        error_code: "INVITE_TIER_ALREADY_FIRED",
      });
      continue;
    }
    const amount = tierAmount(program, t);
    const key = inviteTierKey(inviterId, t);
    const grant = await grantLadderReward({
      userId: inviterId,
      amount,
      reason: `invite_tier_${t}`,
      idempotencyKey: key,
      relationId: qualification.relation_id,
      qualificationId: qualification.id,
    });
    if (grant.ok) {
      const store3 = readInviteLadderStore();
      const p = ensureTierProgress(store3, inviterId);
      if (!p[atField]) {
        p[atField] = new Date().toISOString();
        p.success_count = countQualifiedSuccesses(store3, inviterId);
        p.updated_at = new Date().toISOString();
        writeInviteLadderStore(store3);
      }
      enqueueOutbox({
        type: "invite.tier_fired",
        idempotency_key: `${key}:evt`,
        payload: {
          inviter_id: inviterId,
          tier: t,
          amount_deep: amount,
          success_count: successCount,
          ledger_id: grant.ledger?.id || null,
        },
      });
    }
    tierResults.push({ tier: t, ...grant });
  }

  if (outboxQualify?.id) markOutboxDone(outboxQualify.id);

  return {
    ok: true,
    already: false,
    invitee_id: inviteeId,
    inviter_id: inviterId,
    qualification,
    success_count: successCount,
    inviterGrant,
    inviteeGrant,
    tiers: tierResults,
    outbox_event_id: outboxQualify?.id || null,
  };
}

/**
 * Phase 1 refund/risk path — freeze qualification + ledger; manual clawback.
 */
export function freezeQualificationOnRefund(opts = {}) {
  const cause = opts.cause || "refund";
  const store = readInviteLadderStore();
  let qual = null;
  if (opts.qualificationId) {
    qual = Object.values(store.qualifications).find(
      (q) => String(q.id) === String(opts.qualificationId)
    );
  } else if (opts.inviteeId) {
    const id = toNewApiUserId(opts.inviteeId) || String(opts.inviteeId);
    qual = store.qualifications[id] || null;
  } else if (opts.orderId) {
    qual = Object.values(store.qualifications).find(
      (q) => String(q.order_id) === String(opts.orderId)
    );
  }
  if (!qual) return { ok: false, error: "INVITE_QUAL_NOT_FOUND" };
  if (qual.status === "revoked") {
    return {
      ok: true,
      already: true,
      error_code: "INVITE_QUAL_ALREADY_REVOKED",
      qualification: qual,
    };
  }

  const revokeKey = inviteRevokeQualKey(qual.id);
  const claim = claimIdempotency(store, revokeKey);
  if (claim.completed) {
    writeInviteLadderStore(store);
    return {
      ok: true,
      already: true,
      response: claim.row.response_hash,
      qualification: qual,
    };
  }

  const prior = qual.status;
  qual.status = opts.provisional ? "frozen" : "revoked";
  qual.revoked_at = new Date().toISOString();
  qual.revoke_cause = cause;

  const frozenLedger = [];
  for (const row of store.ledger) {
    if (String(row.qualification_id) !== String(qual.id)) continue;
    if (
      row.status === "posted" ||
      row.status === "pending" ||
      row.status === "failed"
    ) {
      setLedgerStatus(row, "frozen");
      frozenLedger.push(row);
    }
  }

  const inviterId = String(qual.inviter_id);
  const progress = ensureTierProgress(store, inviterId);
  const successCount = countQualifiedSuccesses(store, inviterId);
  progress.success_count = successCount;
  progress.updated_at = new Date().toISOString();

  const frozenTiers = [];
  for (const t of TIER_THRESHOLDS) {
    const atField = `tier_${t}_at`;
    if (!progress[atField]) continue;
    if (successCount >= t) continue;
    const key = inviteTierKey(inviterId, t);
    const tierRow = findLedgerByKey(store, key);
    if (
      tierRow &&
      (tierRow.status === "posted" || tierRow.status === "pending")
    ) {
      setLedgerStatus(tierRow, "frozen");
      frozenTiers.push(tierRow);
    }
  }

  completeIdempotency(store, revokeKey, {
    qualification_id: qual.id,
    new_status: qual.status,
    frozen_ledger_ids: frozenLedger.map((r) => r.id),
    frozen_tier_ids: frozenTiers.map((r) => r.id),
  });
  writeInviteLadderStore(store);

  enqueueOutbox({
    type: "invite.qualification_revoked",
    idempotency_key: revokeKey,
    payload: {
      qualification_id: qual.id,
      invitee_id: qual.invitee_id,
      inviter_id: qual.inviter_id,
      cause,
      order_id: opts.orderId || qual.order_id || null,
      prior_status: prior,
      new_status: qual.status,
    },
  });

  return {
    ok: true,
    qualification: qual,
    frozen_ledger: frozenLedger,
    frozen_tiers: frozenTiers,
    success_count: successCount,
    clawback: {
      code: "INVITE_CLAWBACK_MANUAL",
      message:
        "Phase 1: ledger frozen; ops must manually reverse New API quota if required",
    },
  };
}
