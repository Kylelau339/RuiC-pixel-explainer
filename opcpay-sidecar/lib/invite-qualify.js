/**
 * Invite ladder qualify + reward ledger (API-201 / Agent 2).
 * Shared store: invite-ladder-store.js. Bind/summary: invite-ladder.js (Agent3).
 * Contracts: docs/invite-ladder/{rules,idempotency,events,ddl,openapi,FREEZE}
 *
 * settlePaid hook: first paid cumulative ≥30 → dual +5 + tiers 3/5/10.
 * hitCardEnabled=false (Kyle D3) — gated in free-cards.grantOnFirstTopup.
 * Phase 1 refund: freezeQualificationOnRefund (freeze + manual clawback).
 *
 * Bugbot fixes:
 * - New API credit note = unique idempotency_key
 * - rewardsEnabled/budget fuse still writes qualification (payout pause only)
 * - file lock + honor in_flight claims
 * - failed ledger rows retry on later settle
 * - refund freeze does not claw still-valid tier rows via qualification_id
 */
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep } from "./newapi.js";
import { crossesPaidThreshold } from "./first-topup-bonus.js";
import { readInviteProgram } from "./invite-program.js";
import {
  readInviteLadderStore,
  writeInviteLadderStore,
  mutateInviteLadderLocked,
  allocId,
  utcDay,
} from "./invite-ladder-store.js";
import {
  enqueueOutbox,
  markOutboxDone,
  findOutboxByIdempotencyKey,
} from "./invite-outbox.js";
import { checkBudgetFuse, addBudgetSpend } from "./invite-risk.js";
import { getRelation, TIER_THRESHOLDS, TIER_REWARDS } from "./invite-ladder.js";
import { randomUUID } from "node:crypto";

export const SUCCESS_MIN_DEEP = 30;
export const PER_FRIEND_DEEP = 5;
/**
 * Abandon claimed+pending after this (crash during New API credit).
 * Override with CD_INVITE_STALE_CLAIM_MS. Pending is never stolen live —
 * stale pending is marked failed first; only failed rows are stolen.
 */
export const STALE_CLAIM_MS = (() => {
  const n = Number(process.env.CD_INVITE_STALE_CLAIM_MS);
  return Number.isFinite(n) && n > 0 ? n : 120_000;
})();

/** Abort hung creditNewApiDeep after this (default 60s). */
export const CREDIT_TIMEOUT_MS = (() => {
  const n = Number(process.env.CD_INVITE_CREDIT_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 60_000;
})();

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

function newOwnerToken() {
  return randomUUID();
}

function claimIdempotency(store, key) {
  const existing = store.idempotency[key];
  if (existing?.status === "completed") {
    return { claimed: false, completed: true, row: existing };
  }
  if (existing?.status === "claimed") {
    return { claimed: false, in_flight: true, row: existing };
  }
  const nowIso = new Date().toISOString();
  const row = {
    key,
    namespace: String(key).split(":")[0] || "invite",
    status: "claimed",
    response_hash: null,
    owner_token: newOwnerToken(),
    created_at: nowIso,
    claimed_at: nowIso,
    last_error_at: null,
    completed_at: null,
  };
  store.idempotency[key] = row;
  return { claimed: true, row };
}

/**
 * Stale detection for abandon: use claim start only — never last_error_at
 * (failed retries must not look immediately stealable via last_error_at).
 */
function ensureCreditFences(store) {
  if (!store.credit_fences || typeof store.credit_fences !== "object") {
    store.credit_fences = {};
  }
  return store.credit_fences;
}

function ensureCreditedKeys(store) {
  if (!store.credited_keys || typeof store.credited_keys !== "object") {
    store.credited_keys = {};
  }
  return store.credited_keys;
}

function isStaleTimestamp(iso, now = Date.now()) {
  const at = Date.parse(iso || 0);
  return Number.isFinite(at) && now - at > STALE_CLAIM_MS;
}

/** Live claim age (pending abandon). Uses claimed_at only — not last_error_at. */
function isStaleClaim(row, now = Date.now()) {
  return isStaleTimestamp(row?.claimed_at || row?.created_at, now);
}

/** True when New API Deep for this tag was fully applied (done). */
function isCreditAlreadySpent(store, key) {
  const credited = ensureCreditedKeys(store)[key];
  if (credited?.status === "done") return true;
  // Legacy boolean / bare objects from older builds
  if (credited && !credited.status) return true;
  const fence = ensureCreditFences(store)[key];
  return Boolean(fence?.status === "done" || fence?.credit_tag);
}

/** Active pre-New-API reservation (blocks concurrent Phase B). */
function getCreditReservation(store, key) {
  const credited = ensureCreditedKeys(store)[key];
  if (credited?.status === "reserved") return credited;
  return null;
}

/** Drop our inflight fence if we cannot proceed to New API. */
function clearOwnInflightFence(store, key, ownerToken) {
  const fences = ensureCreditFences(store);
  const fence = fences[key];
  if (
    fence?.status === "inflight" &&
    fence.owner_token &&
    fence.owner_token === ownerToken
  ) {
    fences[key] = {
      status: "failed",
      owner_token: ownerToken,
      at: new Date().toISOString(),
      reason: "INVITE_RESERVE_LOST",
    };
  }
}

/**
 * Under lock, before ANY creditNewApiDeep:
 * - done → skip
 * - reserved by OTHER → lost (NEVER stealable, even if stale)
 * - reserved by us → go
 * - failed (stale) or missing → set reserved and go
 * - fence expired → lost (original waiter must not call New API)
 */
function reserveCreditForNewApi(store, key, ownerToken) {
  const credited = ensureCreditedKeys(store);
  const fences = ensureCreditFences(store);
  const fence = fences[key];
  const nowIso = new Date().toISOString();

  // Expired fence: original waiter is disqualified — only a later steal may re-reserve
  // (and only once credited_keys is failed/missing — never while reserved).
  if (fence?.status === "expired") {
    clearOwnInflightFence(store, key, ownerToken);
    return { kind: "lost", reason: "fence_expired" };
  }

  const row = findLedgerByKey(store, key);
  if (row?.status === "posted" || isCreditAlreadySpent(store, key)) {
    credited[key] = {
      status: "done",
      tag: key,
      at: nowIso,
      owner: ownerToken,
    };
    fences[key] = {
      status: "done",
      owner_token: ownerToken,
      at: nowIso,
      credit_tag: key,
    };
    return { kind: "skip" };
  }

  const existing = credited[key];
  if (existing?.status === "done") {
    return { kind: "skip" };
  }
  if (existing?.status === "reserved") {
    if (existing.owner === ownerToken) {
      return { kind: "go" };
    }
    // Hard rule: reserved is NEVER stealable by another owner
    clearOwnInflightFence(store, key, ownerToken);
    return { kind: "lost", reason: "reserved_other" };
  }
  if (existing?.status === "failed" && !isStaleTimestamp(existing.at)) {
    clearOwnInflightFence(store, key, ownerToken);
    return { kind: "lost", reason: "credit_failed_fresh" };
  }

  // Only inflight fence owner may reserve
  if (
    fence?.status === "inflight" &&
    fence.owner_token &&
    fence.owner_token !== ownerToken
  ) {
    return { kind: "lost", reason: "fence_other" };
  }
  if (fence?.status === "failed" && fence.owner_token !== ownerToken) {
    return { kind: "lost", reason: "fence_failed_other" };
  }

  credited[key] = {
    status: "reserved",
    owner: ownerToken,
    tag: key,
    at: nowIso,
  };
  return { kind: "go" };
}

/**
 * Finalize reservation after New API.
 * Failure: only rewrite when owner === our token; never clobber done.
 */
function completeCreditReservation(store, key, ownerToken, { ok }) {
  const credited = ensureCreditedKeys(store);
  const fences = ensureCreditFences(store);
  const nowIso = new Date().toISOString();
  const cur = credited[key];
  if (ok) {
    // Only reservation owner (or missing) may mark done; never overwrite another's done
    if (cur?.status === "done") return;
    if (cur && cur.owner && cur.owner !== ownerToken) return;
    credited[key] = {
      status: "done",
      tag: key,
      at: nowIso,
      owner: ownerToken,
    };
    const fence = fences[key];
    if (
      !fence ||
      fence.owner_token === ownerToken ||
      fence.status !== "inflight"
    ) {
      fences[key] = {
        status: "done",
        owner_token: ownerToken,
        at: nowIso,
        credit_tag: key,
      };
    }
    return;
  }
  // Fail: only our reservation → failed; never clobber done or another's row
  if (cur?.status === "done") return;
  if (!cur || cur.owner !== ownerToken) return;
  credited[key] = {
    status: "failed",
    tag: key,
    at: nowIso,
    owner: ownerToken,
  };
  const fence = fences[key];
  if (fence?.owner_token === ownerToken) {
    fences[key] = {
      status: "failed",
      owner_token: ownerToken,
      at: nowIso,
    };
  }
}

/**
 * Failed/expired steal gate.
 * Reserved is NEVER stealable — waiter must mark failed (timeout/error) first.
 */
function isFailedStealReady(
  claimRow,
  ledgerRow,
  fence,
  store,
  key,
  now = Date.now()
) {
  if (fence?.status === "inflight") return false;
  if (key && store) {
    const c = ensureCreditedKeys(store)[key];
    if (c?.status === "done") return false;
    // Hard rule: reserved blocks steal forever until waiter marks failed
    if (c?.status === "reserved") return false;
    if (c?.status === "failed" && !isStaleTimestamp(c.at, now)) return false;
  }
  if (fence?.status === "expired") {
    // Still blocked if reservation lives; otherwise wait STALE after expire
    return isStaleTimestamp(fence.expired_at || fence.at, now);
  }
  const abandoned =
    ledgerRow?.last_error === "INVITE_CREDIT_ABANDONED" ||
    fence?.reason === "INVITE_CREDIT_ABANDONED" ||
    (claimRow?.response_hash &&
      typeof claimRow.response_hash === "object" &&
      claimRow.response_hash.error === "INVITE_CREDIT_ABANDONED");
  if (abandoned) {
    return isStaleTimestamp(claimRow?.last_error_at || fence?.at, now);
  }
  return true;
}

/**
 * Expire a stale inflight fence without clearing owner_token.
 * Only the original owner may later move it to done; steal waits another STALE.
 */
function expireStaleInflightFence(store, key, nowIso = new Date().toISOString()) {
  const fences = ensureCreditFences(store);
  const fence = fences[key];
  if (!fence || fence.status !== "inflight") return false;
  if (!isStaleTimestamp(fence.at)) return false;
  fence.status = "expired";
  fence.expired_at = nowIso;
  // keep owner_token — original waiter may still complete to done
  fences[key] = fence;
  return true;
}

/** Take ownership for retry only when no live inflight/reserved remains. */
function stealFailedClaim(store, key, prior) {
  const fences = ensureCreditFences(store);
  const fence = fences[key];
  if (fence?.status === "inflight") {
    throw new Error("steal_while_inflight");
  }
  if (getCreditReservation(store, key)) {
    throw new Error("steal_while_reserved");
  }
  const credited = ensureCreditedKeys(store)[key];
  if (credited?.status === "done") {
    throw new Error("steal_while_done");
  }
  const nowIso = new Date().toISOString();
  const token = newOwnerToken();
  const row = {
    key,
    namespace: String(key).split(":")[0] || "invite",
    status: "claimed",
    response_hash: { status: "retrying" },
    owner_token: token,
    created_at: prior?.created_at || nowIso,
    claimed_at: nowIso,
    last_error_at: null,
    completed_at: null,
  };
  store.idempotency[key] = row;
  fences[key] = {
    status: "inflight",
    owner_token: token,
    at: nowIso,
  };
  return row;
}

/**
 * Run New API credit with AbortController timeout.
 * On abort the caller must mark reservation failed under lock.
 */
async function runCreditWithTimeout(fn) {
  const ac = new AbortController();
  const ms = CREDIT_TIMEOUT_MS;
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await Promise.race([
      fn(ac.signal),
      new Promise((_, reject) => {
        const onAbort = () => {
          const err = new Error("INVITE_CREDIT_TIMEOUT");
          err.code = "INVITE_CREDIT_TIMEOUT";
          reject(err);
        };
        if (ac.signal.aborted) onAbort();
        else ac.signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mark abandoned pending ledger/claim without Phase B.
 * NEVER overwrites a live inflight fence to failed/null owner — expire at most.
 */
function abandonStalePending(store, key, ledgerRow, prior) {
  if (ledgerRow && ledgerRow.status === "pending") {
    setLedgerStatus(ledgerRow, "failed");
    ledgerRow.last_error = "INVITE_CREDIT_ABANDONED";
  }
  const nowIso = new Date().toISOString();
  const priorOwner = prior?.owner_token || null;
  store.idempotency[key] = {
    key,
    namespace: String(key).split(":")[0] || "invite",
    status: "claimed",
    response_hash: {
      status: "failed",
      error: "INVITE_CREDIT_ABANDONED",
    },
    // Keep prior owner on claim so bookkeeping matches fence; steal clears later
    owner_token: priorOwner,
    created_at: prior?.created_at || nowIso,
    claimed_at: prior?.claimed_at || prior?.created_at || nowIso,
    last_error_at: nowIso,
    completed_at: null,
  };
  const fences = ensureCreditFences(store);
  const fence = fences[key];
  if (fence?.status === "inflight") {
    // Preserve owner — only expire if already stale; never null the owner
    if (isStaleTimestamp(fence.at)) {
      fence.status = "expired";
      fence.expired_at = nowIso;
      fence.reason = "INVITE_CREDIT_ABANDONED";
      fences[key] = fence;
    }
    // else: leave inflight alone (caller should have returned in_flight)
  } else if (fence?.status === "done") {
    /* credit already spent — leave done */
  } else {
    fences[key] = {
      status: "failed",
      owner_token: fence?.owner_token || priorOwner,
      at: nowIso,
      reason: "INVITE_CREDIT_ABANDONED",
    };
  }
}

/** Ensure ledger posted when New API credit already spent / fence done. */
function ensurePostedFromFence(store, key, existing) {
  if (existing && existing.status !== "posted") {
    if (existing.status === "frozen" || existing.status === "reversed") {
      return { kind: "frozen", ledger: existing };
    }
    setLedgerStatus(existing, "posted");
  }
  const row = existing || findLedgerByKey(store, key);
  completeIdempotency(store, key, {
    ledger_id: row?.id || null,
    status: "already",
    amount_deep: row?.amount_deep,
    reason: row?.reason,
    via: "credit_fence_done",
  });
  const fences = ensureCreditFences(store);
  fences[key] = {
    status: "done",
    owner_token: fences[key]?.owner_token || null,
    at: new Date().toISOString(),
    credit_tag: key,
  };
  return { kind: "already", ledger: row };
}

function markQualifyOutboxTerminal(inviteeId) {
  const evt = findOutboxByIdempotencyKey(`${inviteQualifyKey(inviteeId)}:evt`);
  if (evt?.id && evt.status === "pending") markOutboxDone(evt.id);
  return evt?.id || null;
}

function releaseClaim(store, key) {
  delete store.idempotency[key];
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

/** Leave key claimed so a later settle/outbox can retry failed credit. */
function releaseIdempotencyForRetry(store, key, response) {
  const row = store.idempotency[key] || {
    key,
    status: "claimed",
    created_at: new Date().toISOString(),
  };
  row.status = "claimed";
  row.response_hash = response || { status: "failed" };
  row.completed_at = null;
  row.last_error_at = new Date().toISOString();
  // Drop owner so a later stealFailedClaim can take over safely
  row.owner_token = null;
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
  return mutateInviteLadderLocked((store) => {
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
    return relation;
  });
}

async function postLedgerCredit(store, row, signal) {
  if (row.status === "posted") {
    return { ok: true, already: true, ledger: row };
  }
  if (row.status === "frozen" || row.status === "reversed") {
    return { ok: false, error: "INVITE_LEDGER_FROZEN", ledger: row };
  }

  const { creditDeep, appendOrder } = await import("./store.js");
  // Unique per-grant tag (never shared reason alone) — matches settlePaid pattern.
  const creditTag = row.idempotency_key;
  let newApiCredit;
  if (process.env.CD_INVITE_SMOKE_MOCK_CREDIT === "1") {
    const hangMs = Number(process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS);
    if (Number.isFinite(hangMs) && hangMs > 0) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, hangMs);
        const onAbort = () => {
          clearTimeout(t);
          const err = new Error("INVITE_CREDIT_TIMEOUT");
          err.code = "INVITE_CREDIT_TIMEOUT";
          reject(err);
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (signal?.aborted) {
      const err = new Error("INVITE_CREDIT_TIMEOUT");
      err.code = "INVITE_CREDIT_TIMEOUT";
      throw err;
    }
    newApiCredit = {
      ok: true,
      mocked: true,
      deep: row.amount_deep,
      note: creditTag,
    };
  } else {
    newApiCredit = await creditNewApiDeep(
      row.user_id,
      row.amount_deep,
      creditTag,
      { signal }
    );
  }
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

/**
 * Claim ledger + credit one reward (locked claim; credit outside lock).
 */
export async function grantLadderReward({
  userId,
  amount,
  reason,
  idempotencyKey,
  relationId,
  qualificationId,
}) {
  const uid = toNewApiUserId(userId) || String(userId);

  // Phase A: locked claim / fence / already / in_flight / prepare pending row
  const prep = mutateInviteLadderLocked((store) => {
    const existing = findLedgerByKey(store, idempotencyKey);
    const fences = ensureCreditFences(store);
    const fence = fences[idempotencyKey];

    if (existing?.status === "posted") {
      completeIdempotency(store, idempotencyKey, {
        ledger_id: existing.id,
        status: "already",
        amount_deep: existing.amount_deep,
        reason: existing.reason,
      });
      fences[idempotencyKey] = {
        status: "done",
        owner_token: null,
        at: new Date().toISOString(),
      };
      return { kind: "already", ledger: existing };
    }
    if (existing?.status === "frozen" || existing?.status === "reversed") {
      completeIdempotency(store, idempotencyKey, {
        ledger_id: existing.id,
        status: existing.status,
        amount_deep: existing.amount_deep,
        reason: existing.reason,
      });
      return { kind: "frozen", ledger: existing };
    }

    // New API already spent for this tag — never enter Phase B again
    if (isCreditAlreadySpent(store, idempotencyKey)) {
      return ensurePostedFromFence(store, idempotencyKey, existing);
    }

    // Live Phase B: only that owner may finish; never start a second credit
    if (fence?.status === "inflight") {
      if (!isStaleTimestamp(fence.at)) {
        return { kind: "in_flight", ledger: existing };
      }
      // Stale inflight — expire fence (keep owner_token) + abandon pending ledger
      const claimRow = store.idempotency[idempotencyKey];
      abandonStalePending(
        store,
        idempotencyKey,
        existing,
        claimRow || { owner_token: fence.owner_token, claimed_at: fence.at }
      );
      return {
        kind: "needs_retry",
        ledger: existing,
        abandoned: true,
        error: "INVITE_CREDIT_ABANDONED",
      };
    }

    const claim = claimIdempotency(store, idempotencyKey);
    if (claim.completed) {
      const rh = claim.row?.response_hash;
      const failed =
        existing?.status === "failed" ||
        (rh && typeof rh === "object" && rh.status === "failed");
      if (!failed) {
        return {
          kind: "already",
          ledger: existing || findLedgerByKey(store, idempotencyKey),
          response: claim.row.response_hash,
        };
      }
      if (
        !isFailedStealReady(
          claim.row,
          existing,
          fences[idempotencyKey],
          store,
          idempotencyKey
        )
      ) {
        return { kind: "in_flight", ledger: existing, waiting_steal: true };
      }
      stealFailedClaim(store, idempotencyKey, claim.row);
    } else if (claim.in_flight) {
      if (existing?.status === "posted") {
        return { kind: "already", ledger: existing };
      }
      if (existing?.status === "failed") {
        if (
          !isFailedStealReady(
            claim.row,
            existing,
            fences[idempotencyKey],
            store,
            idempotencyKey
          )
        ) {
          return { kind: "in_flight", ledger: existing, waiting_steal: true };
        }
        stealFailedClaim(store, idempotencyKey, claim.row);
      } else if (
        (existing?.status === "pending" || !existing) &&
        isStaleClaim(claim.row)
      ) {
        // Stale pending: abandon claim/ledger only — never wipe live inflight owner
        abandonStalePending(store, idempotencyKey, existing, claim.row);
        return {
          kind: "needs_retry",
          ledger: existing,
          abandoned: true,
          error: "INVITE_CREDIT_ABANDONED",
        };
      } else {
        return { kind: "in_flight", ledger: existing };
      }
    } else if (claim.claimed) {
      const token = store.idempotency[idempotencyKey]?.owner_token;
      fences[idempotencyKey] = {
        status: "inflight",
        owner_token: token,
        at: new Date().toISOString(),
      };
    }

    // Refuse Phase B if fence is still inflight under another owner
    const fenceNow = fences[idempotencyKey];
    if (
      fenceNow?.status === "inflight" &&
      fenceNow.owner_token &&
      fenceNow.owner_token !== store.idempotency[idempotencyKey]?.owner_token
    ) {
      return { kind: "in_flight", ledger: existing };
    }

    const ownerToken = store.idempotency[idempotencyKey]?.owner_token;
    const { row } = appendLedgerPending(store, {
      user_id: uid,
      amount_deep: amount,
      reason,
      relation_id: relationId,
      qualification_id: qualificationId,
      idempotency_key: idempotencyKey,
    });
    if (row.status === "failed") {
      setLedgerStatus(row, "pending");
      delete row.last_error;
    }
    fences[idempotencyKey] = {
      status: "inflight",
      owner_token: ownerToken,
      at: new Date().toISOString(),
    };
    return {
      kind: "ready",
      ledgerId: row.id,
      idempotencyKey,
      ownerToken,
    };
  });

  if (prep.kind === "already") {
    return {
      ok: true,
      already: true,
      ledger: prep.ledger,
      response: prep.response,
    };
  }
  if (prep.kind === "frozen") {
    return {
      ok: false,
      error: "INVITE_LEDGER_FROZEN",
      ledger: prep.ledger,
    };
  }
  if (prep.kind === "needs_retry") {
    return {
      ok: false,
      error: "needs_retry",
      abandoned: true,
      ledger: prep.ledger,
    };
  }
  if (prep.kind === "in_flight") {
    return {
      ok: false,
      error: "in_flight",
      ledger: prep.ledger,
      waiting_steal: Boolean(prep.waiting_steal),
    };
  }

  // Phase B: New API credit outside lock (tag = idempotency key)
  const storeSnap = readInviteLadderStore();
  const live =
    findLedgerByKey(storeSnap, idempotencyKey) ||
    storeSnap.ledger.find((r) => r.id === prep.ledgerId);
  if (!live) {
    return { ok: false, error: "ledger_missing" };
  }

  // Structural pre-reserve gate (under lock) before ANY creditNewApiDeep
  const reserveGate = mutateInviteLadderLocked((store) =>
    reserveCreditForNewApi(store, idempotencyKey, prep.ownerToken)
  );

  if (reserveGate.kind === "lost") {
    return {
      ok: false,
      error: "in_flight",
      ledger: live,
      reason: reserveGate.reason,
    };
  }

  let posted;
  if (reserveGate.kind === "skip") {
    posted = {
      ok: true,
      already: true,
      ledger: live,
      newApiCredit: { ok: true, skipped: true },
    };
  } else {
    // Only reservation owner reaches here — AbortController timeout wraps New API
    try {
      posted = await runCreditWithTimeout((signal) =>
        postLedgerCredit(storeSnap, live, signal)
      );
    } catch (e) {
      const timedOut =
        e?.code === "INVITE_CREDIT_TIMEOUT" || e?.name === "AbortError";
      if (!timedOut) throw e;
      // On timeout/abort: under lock, if still our reservation → failed
      mutateInviteLadderLocked((store) => {
        completeCreditReservation(store, idempotencyKey, prep.ownerToken, {
          ok: false,
        });
        const row = findLedgerByKey(store, idempotencyKey);
        if (row && row.status === "pending") {
          setLedgerStatus(row, "failed");
          row.last_error = "INVITE_CREDIT_TIMEOUT";
        }
        releaseIdempotencyForRetry(store, idempotencyKey, {
          ledger_id: row?.id,
          status: "failed",
          error: "INVITE_CREDIT_TIMEOUT",
        });
      });
      return {
        ok: false,
        error: "INVITE_CREDIT_TIMEOUT",
        ledger: findLedgerByKey(readInviteLadderStore(), idempotencyKey) || live,
      };
    }
  }

  // Phase B.5: finalize reservation (done | failed) under lock
  mutateInviteLadderLocked((store) => {
    if (posted.error === "INVITE_LEDGER_FROZEN") return;
    completeCreditReservation(store, idempotencyKey, prep.ownerToken, {
      ok: Boolean(posted.ok),
    });
  });

  // Phase C: persist ledger under lock
  let phaseCAborted = false;
  mutateInviteLadderLocked((store) => {
    const row = findLedgerByKey(store, idempotencyKey);
    if (!row) return;
    if (row.status === "frozen" || row.status === "reversed") {
      phaseCAborted = true;
      completeIdempotency(store, idempotencyKey, {
        ledger_id: row.id,
        status: row.status,
        amount_deep: row.amount_deep,
        reason: row.reason,
      });
      return;
    }
    const fences = ensureCreditFences(store);
    const fence = fences[idempotencyKey];
    const spent = isCreditAlreadySpent(store, idempotencyKey);
    // If New API succeeded / spent, post ledger (idempotent)
    if (posted.ok || spent || fence?.status === "done") {
      setLedgerStatus(row, "posted");
      completeIdempotency(store, idempotencyKey, {
        ledger_id: row.id,
        status: posted.already ? "already" : "posted",
        amount_deep: row.amount_deep,
        reason: row.reason,
      });
      if (fence?.owner_token === prep.ownerToken || fence?.status !== "inflight") {
        fences[idempotencyKey] = {
          status: "done",
          owner_token: prep.ownerToken || fence?.owner_token || null,
          at: new Date().toISOString(),
          credit_tag: idempotencyKey,
        };
      }
      return;
    }
    // Failure path: only fence owner may mark failed retryable
    if (fence?.owner_token && fence.owner_token !== prep.ownerToken) return;
    setLedgerStatus(row, "failed");
    releaseIdempotencyForRetry(store, idempotencyKey, {
      ledger_id: row.id,
      status: "failed",
      amount_deep: row.amount_deep,
      reason: row.reason,
      error: posted.error,
    });
  });

  if (phaseCAborted) {
    return {
      ok: false,
      error: "INVITE_LEDGER_FROZEN",
      ledger: live,
      newApiCredit: posted.newApiCredit,
    };
  }

  const latest = findLedgerByKey(readInviteLadderStore(), idempotencyKey);
  if (posted.ok || latest?.status === "posted") {
    if (posted.ok && !posted.already && !posted.newApiCredit?.skipped) {
      addBudgetSpend(Number(amount) || 0);
    }
    const rewardOutbox = enqueueOutbox({
      type: "invite.reward_posted",
      idempotency_key: `${idempotencyKey}:evt:ok:${Date.now()}`,
      payload: {
        ledger_id: latest?.id || live.id,
        user_id: uid,
        amount_deep: Number(amount),
        reason,
        qualification_id: qualificationId || null,
        status: "posted",
      },
    });
    if (rewardOutbox?.id) markOutboxDone(rewardOutbox.id);
    return {
      ok: true,
      already: Boolean(posted.already || posted.newApiCredit?.skipped),
      ledger: latest || live,
      newApiCredit: posted.newApiCredit,
    };
  }

  const failOutbox = enqueueOutbox({
    type: "invite.reward_failed",
    idempotency_key: `${idempotencyKey}:evt:fail:${Date.now()}`,
    payload: {
      ledger_id: latest?.id || live.id,
      user_id: uid,
      amount_deep: Number(amount),
      reason,
      qualification_id: qualificationId || null,
      status: "failed",
      error_code: posted.error,
    },
  });
  if (failOutbox?.id) markOutboxDone(failOutbox.id);

  return {
    ok: false,
    error: posted.error || "INVITE_CREDIT_FAILED",
    detail: posted.detail,
    ledger: latest || live,
    newApiCredit: posted.newApiCredit,
  };
}

/**
 * Ensure qualification row exists for invitee crossing ≥30.
 * Returns { qualification, created, already, payout_paused? }.
 */
function ensureQualificationLocked({
  inviteeId,
  inviterId,
  orderId,
  paidAfterDeep,
  program,
  pausePayout = false,
  pauseReason = null,
}) {
  return mutateInviteLadderLocked((store) => {
    const qualifyKey = inviteQualifyKey(inviteeId);
    const existingQual = store.qualifications[inviteeId];

    // Terminal: revoked/frozen must never revive to qualified
    if (
      existingQual &&
      (existingQual.status === "revoked" || existingQual.status === "frozen")
    ) {
      return {
        created: false,
        already: true,
        terminal: true,
        error: "INVITE_QUAL_ALREADY_REVOKED",
        qualification: existingQual,
        success_count: countQualifiedSuccesses(store, inviterId),
      };
    }

    if (existingQual && existingQual.status === "qualified") {
      completeIdempotency(store, qualifyKey, {
        status: "already",
        qualification_id: existingQual.id,
      });
      return {
        created: false,
        already: true,
        qualification: existingQual,
        success_count: countQualifiedSuccesses(store, inviterId),
        payout_paused: pausePayout || Boolean(existingQual.payout_paused),
        pause_reason:
          pauseReason || existingQual.pause_reason || null,
      };
    }

    // Daily cap BEFORE claiming — avoid permanent in_flight on deny
    const day = utcDay();
    if (dailySuccessCount(store, inviterId, day) >= dailyCap(program)) {
      return {
        created: false,
        already: false,
        error: "INVITE_DAILY_CAP",
        inviter_id: inviterId,
        day,
        cap: dailyCap(program),
      };
    }

    const claim = claimIdempotency(store, qualifyKey);
    if (claim.in_flight && !existingQual) {
      if (isStaleClaim(claim.row)) {
        releaseClaim(store, qualifyKey);
        // fall through to re-claim below
        const reclaim = claimIdempotency(store, qualifyKey);
        if (!reclaim.claimed && reclaim.in_flight) {
          return { created: false, already: false, in_flight: true };
        }
      } else {
        return { created: false, already: false, in_flight: true };
      }
    }
    if (claim.completed && existingQual?.status === "qualified") {
      return {
        created: false,
        already: true,
        qualification: existingQual,
        success_count: countQualifiedSuccesses(store, inviterId),
      };
    }

    // Re-check cap after claim (race); release claim on deny
    if (dailySuccessCount(store, inviterId, day) >= dailyCap(program)) {
      releaseClaim(store, qualifyKey);
      return {
        created: false,
        already: false,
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
      order_id: String(orderId || ""),
      paid_deep_at_event: Number(paidAfterDeep) || 0,
      at: new Date().toISOString(),
      status: "qualified",
      relation_id: relation?.id || null,
      payout_paused: Boolean(pausePayout),
      pause_reason: pauseReason || null,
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
      payout_paused: Boolean(pausePayout),
    });

    return {
      created: true,
      already: false,
      qualification,
      success_count: successCount,
      payout_paused: pausePayout,
      pause_reason: pauseReason,
    };
  });
}

/**
 * settlePaid overlay entrypoint.
 */
export async function grantInviteLadderOnSettle(opts) {
  const program = opts.program || readInviteProgram();
  const inviteeId = toNewApiUserId(opts.inviteeUserId);
  if (!inviteeId) return { ok: false, error: "invalid_invitee" };

  const minDeep = successMinDeep(program);
  if (
    !crossesPaidThreshold({
      paidBeforeDeep: opts.paidBeforeDeep,
      paidAfterDeep: opts.paidAfterDeep,
      minDeep,
    })
  ) {
    // Still retry / resume paused payouts for already-qualified invitees
    const existing = readInviteLadderStore().qualifications[inviteeId];
    if (
      existing?.status === "revoked" ||
      existing?.status === "frozen"
    ) {
      markQualifyOutboxTerminal(inviteeId);
      return {
        ok: false,
        error: "INVITE_QUAL_ALREADY_REVOKED",
        qualification: existing,
      };
    }
    if (existing?.status === "qualified") {
      return retryFailedPayoutsForQualification(existing, program);
    }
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
  const rewardsOff = program.rewardsEnabled === false;
  const budgetBlocked = !budget.ok;
  const pausePayout = rewardsOff || budgetBlocked;
  const pauseReason = rewardsOff
    ? "INVITE_REWARDS_DISABLED"
    : budgetBlocked
      ? "INVITE_BUDGET_FUSE"
      : null;

  // Always record qualification on first ≥30 cross (even when payout paused).
  const ensured = ensureQualificationLocked({
    inviteeId,
    inviterId,
    orderId: opts.orderId,
    paidAfterDeep: opts.paidAfterDeep,
    program,
    pausePayout,
    pauseReason,
  });

  if (ensured.error) {
    return { ok: false, error: ensured.error, ...ensured };
  }
  if (ensured.terminal) {
    markQualifyOutboxTerminal(inviteeId);
    return {
      ok: false,
      error: ensured.error || "INVITE_QUAL_ALREADY_REVOKED",
      qualification: ensured.qualification,
    };
  }
  if (ensured.in_flight) {
    return { ok: false, error: "in_flight", invitee_id: inviteeId };
  }

  const qualification = ensured.qualification;
  const successCount =
    ensured.success_count ??
    countQualifiedSuccesses(readInviteLadderStore(), inviterId);

  const outboxQualify = enqueueOutbox({
    type: "invite.qualify",
    idempotency_key: `${inviteQualifyKey(inviteeId)}:evt`,
    payload: {
      qualification_id: qualification.id,
      invitee_id: inviteeId,
      inviter_id: inviterId,
      order_id: qualification.order_id,
      paid_deep_at_event: qualification.paid_deep_at_event,
      relation_id: qualification.relation_id,
      payout_paused: Boolean(pausePayout),
      pause_reason: pauseReason,
    },
  });

  if (pausePayout) {
    // Leave outbox pending so resume/scanner can pay later — do not mark done.
    return {
      ok: true,
      already: Boolean(ensured.already),
      payout_paused: true,
      pause_reason: pauseReason,
      invitee_id: inviteeId,
      inviter_id: inviterId,
      qualification,
      success_count: successCount,
      outbox_event_id: outboxQualify?.id || null,
    };
  }

  // Paying now — clear pause flags then grant dual + tiers
  return payQualificationRewards({
    qualification,
    inviteeId,
    inviterId,
    successCount,
    program,
    outboxQualifyId: outboxQualify?.id || null,
    already: Boolean(ensured.already),
  });
}

/**
 * Full dual +5 + tier payout for a qualified invitee (clears payout_paused).
 */
async function payQualificationRewards({
  qualification,
  inviteeId,
  inviterId,
  successCount,
  program,
  outboxQualifyId = null,
  already = false,
}) {
  mutateInviteLadderLocked((store) => {
    const q = store.qualifications[inviteeId];
    if (q) {
      q.payout_paused = false;
      q.pause_reason = null;
    }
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
    const alreadyFired = mutateInviteLadderLocked((store) => {
      const progress = ensureTierProgress(store, inviterId);
      return Boolean(progress[atField]);
    });
    if (alreadyFired) {
      // Still retry failed tier ledger if any
      const key = inviteTierKey(inviterId, t);
      const led = findLedgerByKey(readInviteLadderStore(), key);
      if (led?.status === "failed" || led?.status === "pending") {
        const grant = await grantLadderReward({
          userId: inviterId,
          amount: tierAmount(program, t),
          reason: `invite_tier_${t}`,
          idempotencyKey: key,
          relationId: qualification.relation_id,
          // Do NOT bind tier row to this friend's qualification_id
          qualificationId: null,
        });
        tierResults.push({ tier: t, ...grant });
      } else {
        tierResults.push({
          tier: t,
          ok: true,
          already: true,
          error_code: "INVITE_TIER_ALREADY_FIRED",
        });
      }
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
      qualificationId: null, // anti-clawback: not tied to one friend qual
    });
    if (grant.ok) {
      mutateInviteLadderLocked((store) => {
        const p = ensureTierProgress(store, inviterId);
        if (!p[atField]) {
          p[atField] = new Date().toISOString();
          p.success_count = countQualifiedSuccesses(store, inviterId);
          p.updated_at = new Date().toISOString();
        }
      });
      const tierOutbox = enqueueOutbox({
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
      if (tierOutbox?.id) markOutboxDone(tierOutbox.id);
    }
    tierResults.push({ tier: t, ...grant });
  }

  const grantsOk =
    inviterGrant?.ok === true &&
    inviteeGrant?.ok === true &&
    tierResults.every((t) => t.ok === true);
  const needsRetry =
    inviterGrant?.error === "needs_retry" ||
    inviterGrant?.error === "in_flight" ||
    inviteeGrant?.error === "needs_retry" ||
    inviteeGrant?.error === "in_flight" ||
    inviterGrant?.ok === false ||
    inviteeGrant?.ok === false ||
    tierResults.some((t) => t.ok === false);

  // Only mark invite.qualify done when every grant posted — else leave pending
  // so syncState stays syncing and a later settle can steal/retry.
  let doneOutboxId = outboxQualifyId;
  if (!doneOutboxId) {
    const pending = findOutboxByIdempotencyKey(
      `${inviteQualifyKey(inviteeId)}:evt`
    );
    if (pending?.status === "pending") doneOutboxId = pending.id;
  }
  if (grantsOk && doneOutboxId) {
    markOutboxDone(doneOutboxId);
  }

  return {
    ok: grantsOk,
    already: Boolean(already),
    retried: Boolean(already),
    payout_incomplete: Boolean(needsRetry && !grantsOk),
    invitee_id: inviteeId,
    inviter_id: inviterId,
    qualification,
    success_count: successCount,
    inviterGrant,
    inviteeGrant,
    tiers: tierResults,
    outbox_event_id: doneOutboxId || outboxQualifyId || null,
    outbox_marked_done: Boolean(grantsOk && doneOutboxId),
  };
}

async function retryFailedPayoutsForQualification(qualification, program) {
  const inviteeId = String(qualification.invitee_id);
  const inviterId = String(qualification.inviter_id);

  if (
    qualification.status === "revoked" ||
    qualification.status === "frozen"
  ) {
    // Terminal — clear pending qualify outbox so sync_state leaves syncing
    const outboxId = markQualifyOutboxTerminal(inviteeId);
    return {
      ok: false,
      error: "INVITE_QUAL_ALREADY_REVOKED",
      qualification,
      outbox_event_id: outboxId,
      outbox_marked_done: Boolean(outboxId),
    };
  }

  const dualFace =
    perFriendDeep(program, "inviter") + perFriendDeep(program, "invitee");
  const budget = checkBudgetFuse(dualFace);
  const rewardsOff = program.rewardsEnabled === false;
  const budgetBlocked = !budget.ok;

  // Re-check fuse + rewards; no grant while fuse/paused conditions still hold
  if (rewardsOff || budgetBlocked) {
    // Keep / refresh pause flags
    mutateInviteLadderLocked((store) => {
      const q = store.qualifications[inviteeId];
      if (q && q.status === "qualified") {
        q.payout_paused = true;
        q.pause_reason = rewardsOff
          ? "INVITE_REWARDS_DISABLED"
          : "INVITE_BUDGET_FUSE";
      }
    });
    return {
      ok: true,
      already: true,
      payout_paused: true,
      pause_reason: rewardsOff
        ? "INVITE_REWARDS_DISABLED"
        : "INVITE_BUDGET_FUSE",
      qualification,
      budget,
    };
  }

  // Fuse clear + rewards on — resume full payout (dual + tiers), clear payout_paused
  const successCount = countQualifiedSuccesses(
    readInviteLadderStore(),
    inviterId
  );
  const pendingQualify = findOutboxByIdempotencyKey(
    `${inviteQualifyKey(inviteeId)}:evt`
  );
  return payQualificationRewards({
    qualification,
    inviteeId,
    inviterId,
    successCount,
    program,
    outboxQualifyId: pendingQualify?.id || null,
    already: true,
  });
}

/**
 * Phase 1 refund/risk path — freeze qualification + per-friend ledger; manual clawback.
 * Tier rows are only frozen when success_count drops below that tier.
 */
export function freezeQualificationOnRefund(opts = {}) {
  const cause = opts.cause || "refund";
  const result = mutateInviteLadderLocked((store) => {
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
        invitee_id: qual.invitee_id,
      };
    }

    const revokeKey = inviteRevokeQualKey(qual.id);
    const claim = claimIdempotency(store, revokeKey);
    if (claim.completed) {
      return {
        ok: true,
        already: true,
        response: claim.row.response_hash,
        qualification: qual,
      };
    }
    if (claim.in_flight) {
      return { ok: false, error: "in_flight", qualification: qual };
    }

    const prior = qual.status;
    qual.status = opts.provisional ? "frozen" : "revoked";
    qual.revoked_at = new Date().toISOString();
    qual.revoke_cause = cause;

    const frozenLedger = [];
    for (const row of store.ledger) {
      if (String(row.qualification_id) !== String(qual.id)) continue;
      // Never freeze tier rewards via friend qualification_id binding
      if (String(row.reason || "").startsWith("invite_tier_")) continue;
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
      if (successCount >= t) continue; // still earned — keep tier reward
      // Anti-hole: never clear tier_N_at; freeze posted tier ledger only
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

    const revokeOutbox = enqueueOutbox({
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
    // Phase 1: no async consumer — mark done so syncStateForInviter can leave syncing
    if (revokeOutbox?.id) markOutboxDone(revokeOutbox.id);

    return {
      ok: true,
      qualification: qual,
      frozen_ledger: frozenLedger,
      frozen_tiers: frozenTiers,
      success_count: successCount,
      invitee_id: qual.invitee_id,
      clawback: {
        code: "INVITE_CLAWBACK_MANUAL",
        message:
          "Phase 1: ledger frozen; ops must manually reverse New API quota if required",
      },
    };
  });
  // Terminal revoke/freeze — clear pending invite.qualify so sync leaves syncing
  if (result?.ok && result.invitee_id) {
    markQualifyOutboxTerminal(result.invitee_id);
  } else if (result?.qualification?.invitee_id) {
    markQualifyOutboxTerminal(result.qualification.invitee_id);
  }
  return result;
}
