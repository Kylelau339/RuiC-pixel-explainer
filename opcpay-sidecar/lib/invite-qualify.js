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
import { creditNewApiDeep, isPreflightCreditError } from "./newapi.js";
import { crossesPaidThreshold } from "./first-topup-bonus.js";
import { readInviteProgram } from "./invite-program.js";
import {
  readInviteLadderStore,
  writeInviteLadderStore,
  mutateInviteLadderLocked,
  mutateInviteLadderLockedAsync,
  allocId,
  utcDay,
} from "./invite-ladder-store.js";
import {
  enqueueOutbox,
  markOutboxDone,
  findOutboxByIdempotencyKey,
  listDueOutbox,
  markOutboxRetry,
  markOutboxRetryAt,
  markOutboxHold,
  nextUtcMidnightIso,
  patchOutboxPayload,
} from "./invite-outbox.js";
import { resolveInviterId } from "./newapi.js";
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
/** Durable crossing → qualify outbox (snapshot-driven; recoverable after PAID). */
export function inviteCrossingOutboxKey(inviteeId, orderId) {
  return `invite_crossing:${inviteeId}:${orderId}`;
}
export function inviteRevokeQualKey(qualificationId) {
  return `invite_revoke_qual:${qualificationId}`;
}

/**
 * After resolveInviterId: pick inviter from remote New API, else local signup bind.
 * Never invent an inviter from outbox/payload alone when remote confirms inviter_id≤0 —
 * invitee +5 / ladder require an existing bind (New API inviter_id or local active/bound).
 * Terminal organic when remote confirms null AND no usable local relation
 * (absent or terminal-rejected/revoked).
 * pending_risk / other non-terminal holds → soft-hold (never organic done).
 * @param {string|number} inviteeId
 * @param {string|null|{error:string}} resolved
 * @param {string|null} [_payloadInviterId] ignored when remote confirmed organic
 * @returns {{ kind: "inviter"|"organic"|"transient"|"hold", inviterId?: string, error?: string, reason?: string, source?: string }}
 */
export function pickInviterAfterResolve(inviteeId, resolved, _payloadInviterId = null) {
  if (resolved && typeof resolved === "object" && resolved.error) {
    return { kind: "transient", error: resolved.error || "resolve_failed" };
  }
  if (resolved != null && resolved !== "") {
    return { kind: "inviter", inviterId: String(resolved), source: "remote" };
  }
  // Remote confirmed inviter_id≤0 — only a real local signup bind may still qualify.
  // Do NOT invent from outbox/payload (API-244).
  const invitee = toNewApiUserId(inviteeId) || String(inviteeId || "");
  const localRel = getRelation(invitee);
  const relStatus = String(localRel?.status || "");
  const usable =
    relStatus === "active" || relStatus === "bound";
  if (localRel && usable) {
    const lid = toNewApiUserId(localRel.inviter_id);
    if (lid && lid !== invitee) {
      return { kind: "inviter", inviterId: lid, source: "local_relation" };
    }
  }
  // Non-terminal hold (e.g. pending_risk): soft-hold — do NOT mark organic done
  if (
    localRel &&
    relStatus &&
    relStatus !== "revoked" &&
    relStatus !== "rejected" &&
    !usable
  ) {
    const lid = toNewApiUserId(localRel.inviter_id);
    return {
      kind: "hold",
      reason: relStatus === "pending_risk" ? "pending_risk" : relStatus,
      inviterId: lid && lid !== invitee ? lid : null,
      source: "local_relation_hold",
    };
  }
  // No relation, or terminal-rejected/revoked only — true organic (payload ignored)
  return { kind: "organic" };
}

/**
 * Persist a crossing snapshot for later qualify (even after intent is PAID).
 * Idempotent on invite_crossing:<invitee>:<orderId>.
 */
export function enqueueCrossingQualifyOutbox({
  inviteeId,
  orderId,
  paidBeforeDeep,
  paidAfterDeep,
  deep,
  idempotencyKey,
  inviterId = null,
}) {
  const id = toNewApiUserId(inviteeId);
  const oid = String(orderId || "");
  if (!id || !oid) return null;
  return enqueueOutbox({
    type: "invite.qualify",
    idempotency_key: inviteCrossingOutboxKey(id, oid),
    payload: {
      phase: "crossing_pending",
      invitee_id: id,
      inviter_id: inviterId ? toNewApiUserId(inviterId) : null,
      order_id: oid,
      settle_idempotency_key: idempotencyKey ? String(idempotencyKey) : null,
      paidBeforeDeep: Number(paidBeforeDeep) || 0,
      paidAfterDeep: Number(paidAfterDeep) || 0,
      deep: Number(deep) || 0,
      snapshot: true,
    },
  });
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

  // Expired fence: under exclusive-lock serialization the prior holder is dead
  // (lock released). Re-own as inflight so we can reserve and credit.
  if (fence?.status === "expired") {
    fences[key] = {
      status: "inflight",
      owner_token: ownerToken,
      at: nowIso,
    };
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
  if (existing?.status === "ambiguous") {
    clearOwnInflightFence(store, key, ownerToken);
    return { kind: "lost", reason: "ambiguous" };
  }
  if (existing?.status === "reserved") {
    if (existing.owner === ownerToken) {
      return { kind: "go" };
    }
    clearOwnInflightFence(store, key, ownerToken);
    return { kind: "lost", reason: "reserved_other" };
  }
  // failed → exclusive lock holder may re-reserve (definite fail only)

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
 * outcome: 'done' | 'failed' | 'ambiguous'
 * Only rewrite when owner === our token; never clobber done/ambiguous→done wrongly.
 */
function completeCreditReservation(store, key, ownerToken, { outcome }) {
  const credited = ensureCreditedKeys(store);
  const fences = ensureCreditFences(store);
  const nowIso = new Date().toISOString();
  const cur = credited[key];
  if (outcome === "done") {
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
  if (cur?.status === "done" || cur?.status === "ambiguous") return;
  if (!cur || cur.owner !== ownerToken) return;
  if (outcome === "ambiguous") {
    credited[key] = {
      status: "ambiguous",
      tag: key,
      at: nowIso,
      owner: ownerToken,
      reason: "INVITE_CREDIT_AMBIGUOUS",
    };
    if (fences[key]?.owner_token === ownerToken) {
      fences[key] = {
        status: "ambiguous",
        owner_token: ownerToken,
        at: nowIso,
      };
    }
    return;
  }
  // definite failed (safe to retry add_quota later)
  credited[key] = {
    status: "failed",
    tag: key,
    at: nowIso,
    owner: ownerToken,
  };
  if (fences[key]?.owner_token === ownerToken) {
    fences[key] = {
      status: "failed",
      owner_token: ownerToken,
      at: nowIso,
    };
  }
}

function markCreditAmbiguous(store, key, ownerToken, reason) {
  completeCreditReservation(store, key, ownerToken, { outcome: "ambiguous" });
  const credited = ensureCreditedKeys(store)[key];
  if (credited) credited.reason = reason || "INVITE_CREDIT_AMBIGUOUS";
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
    if (c?.status === "ambiguous") return false;
    // reserved blocks until waiter finishes or marks ambiguous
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

/**
 * Take ownership for retry under exclusive lock.
 * Inflight/reserved leftovers are crash debris (prior process released the lock).
 */
function stealFailedClaim(store, key, prior, { force = false } = {}) {
  const fences = ensureCreditFences(store);
  const fence = fences[key];
  if (!force && fence?.status === "inflight") {
    throw new Error("steal_while_inflight");
  }
  if (!force && getCreditReservation(store, key)) {
    throw new Error("steal_while_reserved");
  }
  const credited = ensureCreditedKeys(store)[key];
  if (credited?.status === "done") {
    throw new Error("steal_while_done");
  }
  if (credited?.status === "reserved") {
    delete ensureCreditedKeys(store)[key];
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
 * Await New API credit with AbortController timeout (no Promise.race leave-behind).
 * Caller holds the exclusive store lock for the entire await.
 */
async function creditWithAbortTimeout(fn) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CREDIT_TIMEOUT_MS);
  try {
    return await fn(ac.signal);
  } catch (e) {
    if (e?.name === "AbortError" || ac.signal.aborted) {
      const err = new Error("INVITE_CREDIT_TIMEOUT");
      err.code = "INVITE_CREDIT_TIMEOUT";
      throw err;
    }
    throw e;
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

async function seedRelationFromInviter(inviteeId, inviterId) {
  return mutateInviteLadderLockedAsync(
    async (store) => {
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
    },
    { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
  );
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
    if (process.env.CD_INVITE_SMOKE_MOCK_CREDIT_FAIL === "1") {
      newApiCredit = {
        ok: false,
        error: "mock_http_5xx",
        status: 502,
        preflight: false,
        ambiguous: true,
      };
    } else {
      globalThis.__inviteNewApiCalls =
        (globalThis.__inviteNewApiCalls || 0) + 1;
      newApiCredit = {
        ok: true,
        mocked: true,
        deep: row.amount_deep,
        note: creditTag,
      };
    }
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
      error: newApiCredit?.ambiguous
        ? "INVITE_CREDIT_AMBIGUOUS"
        : "INVITE_CREDIT_FAILED",
      detail: newApiCredit?.error || newApiCredit?.detail,
      ledger: row,
      newApiCredit,
      preflight: Boolean(newApiCredit?.preflight),
      ambiguous: Boolean(newApiCredit?.ambiguous),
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
    // Resolve inviter/invitee for Admin「誰送俾邊個」
    let inviterId = null;
    let inviteeId = null;
    const key = String(row.idempotency_key || "");
    const reason = String(row.reason || "");
    const mInv = /^invite_success_inviter:(.+)$/i.exec(key);
    const mIee = /^invite_success_invitee:(.+)$/i.exec(key);
    const mTier = /^invite_tier:(\d+):(\d+)$/i.exec(key);
    const isTier =
      Boolean(mTier) || reason.startsWith("invite_tier_");
    if (mInv) {
      inviteeId = String(mInv[1]);
      inviterId = String(row.user_id);
    } else if (mIee) {
      inviteeId = String(mIee[1]);
      try {
        const rel =
          readInviteLadderStore()?.relations?.[inviteeId] || null;
        inviterId = rel?.inviter_id != null ? String(rel.inviter_id) : null;
      } catch {
        inviterId = null;
      }
    } else if (isTier) {
      // Cumulative milestone — inviter only; never pin to the friend who crossed.
      inviterId = mTier ? String(mTier[1]) : String(row.user_id);
      inviteeId = null;
    } else if (reason === "invite_success_inviter") {
      inviterId = String(row.user_id);
    } else if (reason === "invite_success_invitee") {
      inviteeId = String(row.user_id);
    }
    // Dual +5 may carry both sides from qualification; tiers must not.
    if (!isTier) {
      try {
        const store = readInviteLadderStore();
        const qual =
          row.qualification_id && store?.qualifications
            ? Object.values(store.qualifications).find(
                (q) => String(q?.id) === String(row.qualification_id)
              )
            : null;
        if (qual) {
          inviterId =
            inviterId ||
            (qual.inviter_id != null ? String(qual.inviter_id) : null);
          inviteeId =
            inviteeId ||
            (qual.invitee_id != null ? String(qual.invitee_id) : null);
        }
        if (row.relation_id && store?.relations) {
          const rel =
            store.relations[inviteeId] ||
            Object.values(store.relations).find(
              (r) => String(r?.id) === String(row.relation_id)
            );
          if (rel) {
            inviterId =
              inviterId ||
              (rel.inviter_id != null ? String(rel.inviter_id) : null);
            inviteeId =
              inviteeId ||
              (rel.invitee_id != null ? String(rel.invitee_id) : null);
          }
        }
      } catch {
        /* best-effort */
      }
    }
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
      inviterId,
      inviteeId,
      parties: {
        role: row.reason,
        fromUserId: inviterId,
        toUserId: inviteeId,
      },
      relationId: isTier ? null : row.relation_id || null,
      qualificationId: isTier ? null : row.qualification_id || null,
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
 * Paid SKU New API credit under the same exclusive lock + reserved/ambiguous fence.
 * applyLocalCredit runs only after reserve flush AND only when we will attempt New API
 * (or fence is already done). Lock timeout never applies local credit.
 * @param {{ userId: string, deep: number, creditTag: string, applyLocalCredit: () => object }} opts
 * @returns {Promise<{ ok: boolean, credit: object|null, newApiCredit: object }>}
 */
export async function fencedPaidSkuNewApiCredit({
  userId,
  deep,
  creditTag,
  priorTags = [],
  applyLocalCredit,
}) {
  const ownerToken = newOwnerToken();
  const envWait = Number(process.env.CD_INVITE_FENCE_LOCK_WAIT_MS);
  const lockWaitMs =
    Number.isFinite(envWait) && envWait > 0
      ? envWait
      : CREDIT_TIMEOUT_MS + 30_000;
  try {
    return await mutateInviteLadderLockedAsync(
      async (store, { flush }) => {
        const credited = ensureCreditedKeys(store);
        if (!credited[creditTag]) creditTag = priorTags.find((t) => credited[t]) || creditTag;
        const cur = credited[creditTag];
        // Fence done = New API already applied — safe to ensure local ledger
        if (cur?.status === "done") {
          const local = applyLocalCredit();
          return {
            ok: true,
            credit: local,
            newApiCredit: { ok: true, already: true, skipped: true },
          };
        }
        // Ambiguous / leftover reserved: do NOT apply local credit or settle
        if (cur?.status === "ambiguous") {
          return {
            ok: false,
            credit: null,
            newApiCredit: {
              ok: false,
              error: "INVITE_CREDIT_AMBIGUOUS",
              needs_manual: true,
              ambiguous: true,
            },
          };
        }
        if (cur?.status === "reserved") {
          markCreditAmbiguous(
            store,
            creditTag,
            cur.owner || ownerToken,
            "crash_after_reserve"
          );
          return {
            ok: false,
            credit: null,
            newApiCredit: {
              ok: false,
              error: "INVITE_CREDIT_AMBIGUOUS",
              needs_manual: true,
              ambiguous: true,
            },
          };
        }

        credited[creditTag] = {
          status: "reserved",
          owner: ownerToken,
          tag: creditTag,
          at: new Date().toISOString(),
        };
        flush();

        const apiUserId = toNewApiUserId(userId);
        if (!apiUserId) {
          // Prefetch fail — clear reservation so retry can proceed after fix
          completeCreditReservation(store, creditTag, ownerToken, {
            outcome: "failed",
          });
          return {
            ok: false,
            credit: null,
            newApiCredit: {
              ok: false,
              error: "no_newapi_user_id",
              preflight: true,
              detail:
                "Pay session userId is not cd_uid_<id>; cannot map to New API",
            },
          };
        }

        // Local ledger only after reserved is on disk; New API still required
        // even if creditDeep returns already (never mark done from local alone).
        const credit = applyLocalCredit();

        let newApiCredit;
        try {
          newApiCredit = await creditWithAbortTimeout((signal) =>
            creditNewApiDeep(apiUserId, deep, creditTag, { signal })
          );
        } catch (e) {
          markCreditAmbiguous(
            store,
            creditTag,
            ownerToken,
            e?.code || "INVITE_CREDIT_TIMEOUT"
          );
          return {
            ok: false,
            credit,
            newApiCredit: {
              ok: false,
              error: "INVITE_CREDIT_AMBIGUOUS",
              needs_manual: true,
              ambiguous: true,
              detail: e?.message,
            },
          };
        }

        if (newApiCredit?.ok) {
          completeCreditReservation(store, creditTag, ownerToken, {
            outcome: "done",
          });
          return { ok: true, credit, newApiCredit };
        }

        if (isPreflightCreditError(newApiCredit)) {
          completeCreditReservation(store, creditTag, ownerToken, {
            outcome: "failed",
          });
          return { ok: false, credit, newApiCredit };
        }

        markCreditAmbiguous(
          store,
          creditTag,
          ownerToken,
          newApiCredit?.error || "INVITE_CREDIT_AMBIGUOUS"
        );
        return {
          ok: false,
          credit,
          newApiCredit: {
            ...newApiCredit,
            ok: false,
            error: "INVITE_CREDIT_AMBIGUOUS",
            needs_manual: true,
            ambiguous: true,
          },
        };
      },
      { timeoutMs: lockWaitMs }
    );
  } catch (e) {
    if (
      e?.code === "invite_ladder_lock_timeout" ||
      /lock_timeout/.test(e?.message || "")
    ) {
      // Hard failure — no local credit, no settled/paid; webhook must retry
      return {
        ok: false,
        credit: null,
        newApiCredit: {
          ok: false,
          error: "in_flight",
          reason: "lock_busy",
          retryable: true,
        },
      };
    }
    throw e;
  }
}

/**
 * Claim + credit one reward under the exclusive store lock for the FULL path:
 * reserve → creditNewApiDeep (AbortSignal) → ledger posted/failed → credited_keys done.
 * No unlocked New API await; other workers wait on the lock or see done/already.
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
  const lockWaitMs = CREDIT_TIMEOUT_MS + 30_000;

  let outcome;
  try {
    outcome = await mutateInviteLadderLockedAsync(
      async (store, { flush }) => {
        const fences = ensureCreditFences(store);
        const credited = ensureCreditedKeys(store);
        let existing = findLedgerByKey(store, idempotencyKey);

        // Terminal ledger states first — never revive frozen/reversed via credit
        if (existing?.status === "frozen" || existing?.status === "reversed") {
          completeIdempotency(store, idempotencyKey, {
            ledger_id: existing.id,
            status: existing.status,
            amount_deep: existing.amount_deep,
            reason: existing.reason,
          });
          return { kind: "frozen", ledger: existing };
        }
        if (existing?.status === "posted" || isCreditAlreadySpent(store, idempotencyKey)) {
          if (existing?.status !== "posted") {
            ensurePostedFromFence(store, idempotencyKey, existing);
            existing = findLedgerByKey(store, idempotencyKey);
          }
          completeIdempotency(store, idempotencyKey, {
            ledger_id: existing?.id,
            status: "already",
            amount_deep: existing?.amount_deep,
            reason: existing?.reason,
          });
          fences[idempotencyKey] = {
            status: "done",
            owner_token: null,
            at: new Date().toISOString(),
            credit_tag: idempotencyKey,
          };
          credited[idempotencyKey] = {
            status: "done",
            tag: idempotencyKey,
            at: new Date().toISOString(),
          };
          return { kind: "already", ledger: existing };
        }

        // Ambiguous: never auto re-call non-idempotent add_quota
        if (credited[idempotencyKey]?.status === "ambiguous") {
          return {
            kind: "needs_manual",
            error: "INVITE_CREDIT_AMBIGUOUS",
            ledger: existing,
          };
        }

        // Leftover reserved on disk = prior crash after flush / during API —
        // unknown whether add_quota applied. Promote to ambiguous; never re-credit.
        if (credited[idempotencyKey]?.status === "reserved") {
          markCreditAmbiguous(
            store,
            idempotencyKey,
            credited[idempotencyKey].owner || "unknown",
            "crash_after_reserve"
          );
          if (existing && existing.status === "pending") {
            existing.last_error = "INVITE_CREDIT_AMBIGUOUS";
          }
          return {
            kind: "needs_manual",
            error: "INVITE_CREDIT_AMBIGUOUS",
            ledger: existing,
          };
        }

        // Security MEDIUM: re-check qualification under lock before new credit
        // (terminal ledger outcomes above still win for already-frozen/posted).
        if (qualificationId != null && qualificationId !== "") {
          const q = Object.values(store.qualifications || {}).find(
            (row) => String(row.id) === String(qualificationId)
          );
          if (!q) {
            return {
              kind: "blocked",
              error: "INVITE_QUAL_NOT_FOUND",
              qualification_id: qualificationId,
            };
          }
          if (q.status === "revoked" || q.status === "frozen") {
            return {
              kind: "blocked",
              error: "INVITE_QUAL_ALREADY_REVOKED",
              ledger: existing,
              qualification: q,
            };
          }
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
          // Only definite failed (not ambiguous) may retry add_quota
          if (credited[idempotencyKey]?.status === "ambiguous") {
            return {
              kind: "needs_manual",
              error: "INVITE_CREDIT_AMBIGUOUS",
              ledger: existing,
            };
          }
          stealFailedClaim(store, idempotencyKey, claim.row, { force: true });
        } else if (claim.in_flight) {
          if (existing?.status === "posted") {
            return { kind: "already", ledger: existing };
          }
          // in_flight leftover without reserved/ambiguous: take over only if
          // credited_keys allows (failed or missing)
          if (
            credited[idempotencyKey]?.status === "ambiguous" ||
            credited[idempotencyKey]?.status === "reserved"
          ) {
            return {
              kind: "needs_manual",
              error: "INVITE_CREDIT_AMBIGUOUS",
              ledger: existing,
            };
          }
          stealFailedClaim(store, idempotencyKey, claim.row, { force: true });
        }

        const ownerToken =
          store.idempotency[idempotencyKey]?.owner_token || newOwnerToken();
        if (!store.idempotency[idempotencyKey]?.owner_token) {
          store.idempotency[idempotencyKey] = {
            ...(store.idempotency[idempotencyKey] || {}),
            key: idempotencyKey,
            status: "claimed",
            owner_token: ownerToken,
            claimed_at: new Date().toISOString(),
            created_at:
              store.idempotency[idempotencyKey]?.created_at ||
              new Date().toISOString(),
          };
        }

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

        // Reserve under same lock hold (never concurrent New API)
        const gate = reserveCreditForNewApi(store, idempotencyKey, ownerToken);
        if (gate.kind === "lost") {
          return {
            kind: "in_flight",
            ledger: row,
            reason: gate.reason,
          };
        }
        if (gate.kind === "skip") {
          setLedgerStatus(row, "posted");
          completeIdempotency(store, idempotencyKey, {
            ledger_id: row.id,
            status: "already",
            amount_deep: row.amount_deep,
            reason: row.reason,
          });
          return {
            kind: "already",
            ledger: row,
            skipped: true,
          };
        }

        // Persist reserved to disk BEFORE New API (crash-safe fence)
        flush();

        // creditNewApiDeep while still holding exclusive lock
        let posted;
        try {
          posted = await creditWithAbortTimeout((signal) =>
            postLedgerCredit(store, row, signal)
          );
        } catch (e) {
          const timedOut =
            e?.code === "INVITE_CREDIT_TIMEOUT" || e?.name === "AbortError";
          // Unknown outcome — never auto re-call add_quota
          markCreditAmbiguous(
            store,
            idempotencyKey,
            ownerToken,
            timedOut ? "INVITE_CREDIT_TIMEOUT" : "INVITE_CREDIT_UNKNOWN"
          );
          row.last_error = "INVITE_CREDIT_AMBIGUOUS";
          completeIdempotency(store, idempotencyKey, {
            ledger_id: row.id,
            status: "ambiguous",
            error: "INVITE_CREDIT_AMBIGUOUS",
          });
          return {
            kind: "needs_manual",
            error: "INVITE_CREDIT_AMBIGUOUS",
            detail: e?.message,
            ledger: row,
          };
        }

        if (posted.error === "INVITE_LEDGER_FROZEN") {
          return { kind: "frozen", ledger: row };
        }

        if (posted.ok) {
          completeCreditReservation(store, idempotencyKey, ownerToken, {
            outcome: "done",
          });
          setLedgerStatus(row, "posted");
          completeIdempotency(store, idempotencyKey, {
            ledger_id: row.id,
            status: posted.already ? "already" : "posted",
            amount_deep: row.amount_deep,
            reason: row.reason,
          });
          fences[idempotencyKey] = {
            status: "done",
            owner_token: ownerToken,
            at: new Date().toISOString(),
            credit_tag: idempotencyKey,
          };
          return {
            kind: "posted",
            already: Boolean(posted.already),
            ledger: row,
            newApiCredit: posted.newApiCredit,
            spent: !posted.already && !posted.newApiCredit?.skipped,
          };
        }

        // Only preflight (before fetch) may be definite failed + retry.
        // Any post-POST non-success is ambiguous — never re-call add_quota.
        if (
          isPreflightCreditError(posted.newApiCredit) ||
          posted.preflight === true
        ) {
          completeCreditReservation(store, idempotencyKey, ownerToken, {
            outcome: "failed",
          });
          setLedgerStatus(row, "failed");
          releaseIdempotencyForRetry(store, idempotencyKey, {
            ledger_id: row.id,
            status: "failed",
            error: posted.error,
          });
          return {
            kind: "failed",
            error: posted.error || "INVITE_CREDIT_FAILED",
            detail: posted.detail,
            ledger: row,
            newApiCredit: posted.newApiCredit,
          };
        }

        markCreditAmbiguous(
          store,
          idempotencyKey,
          ownerToken,
          posted.error || "INVITE_CREDIT_AMBIGUOUS"
        );
        row.last_error = "INVITE_CREDIT_AMBIGUOUS";
        completeIdempotency(store, idempotencyKey, {
          ledger_id: row.id,
          status: "ambiguous",
          error: "INVITE_CREDIT_AMBIGUOUS",
        });
        return {
          kind: "needs_manual",
          error: "INVITE_CREDIT_AMBIGUOUS",
          detail: posted.detail || posted.error,
          ledger: row,
          newApiCredit: posted.newApiCredit,
        };
      },
      { timeoutMs: lockWaitMs }
    );
  } catch (e) {
    if (e?.code === "invite_ladder_lock_timeout" || /lock_timeout/.test(e?.message || "")) {
      return {
        ok: false,
        error: "in_flight",
        reason: "lock_busy",
      };
    }
    throw e;
  }

  if (outcome.kind === "already") {
    return {
      ok: true,
      already: true,
      ledger: outcome.ledger,
      response: outcome.response,
      newApiCredit: outcome.skipped
        ? { ok: true, skipped: true }
        : undefined,
    };
  }
  if (outcome.kind === "frozen") {
    return { ok: false, error: "INVITE_LEDGER_FROZEN", ledger: outcome.ledger };
  }
  if (outcome.kind === "blocked") {
    return {
      ok: false,
      error: outcome.error || "INVITE_QUAL_ALREADY_REVOKED",
      ledger: outcome.ledger,
      qualification: outcome.qualification,
    };
  }
  if (outcome.kind === "needs_manual") {
    return {
      ok: false,
      error: outcome.error || "INVITE_CREDIT_AMBIGUOUS",
      needs_manual: true,
      ledger: outcome.ledger,
      detail: outcome.detail,
    };
  }
  if (outcome.kind === "in_flight") {
    return {
      ok: false,
      error: "in_flight",
      ledger: outcome.ledger,
      reason: outcome.reason,
    };
  }
  if (outcome.kind === "posted") {
    if (outcome.spent) addBudgetSpend(Number(amount) || 0);
    const rewardOutbox = enqueueOutbox({
      type: "invite.reward_posted",
      idempotency_key: `${idempotencyKey}:evt:ok:${Date.now()}`,
      payload: {
        ledger_id: outcome.ledger?.id,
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
      already: Boolean(outcome.already),
      ledger: outcome.ledger,
      newApiCredit: outcome.newApiCredit,
    };
  }

  const failOutbox = enqueueOutbox({
    type: "invite.reward_failed",
    idempotency_key: `${idempotencyKey}:evt:fail:${Date.now()}`,
    payload: {
      ledger_id: outcome.ledger?.id,
      user_id: uid,
      amount_deep: Number(amount),
      reason,
      qualification_id: qualificationId || null,
      status: "failed",
      error_code: outcome.error,
    },
  });
  if (failOutbox?.id) markOutboxDone(failOutbox.id);
  return {
    ok: false,
    error: outcome.error || "INVITE_CREDIT_FAILED",
    detail: outcome.detail,
    ledger: outcome.ledger,
    newApiCredit: outcome.newApiCredit,
  };
}

/**
 * Ensure qualification row exists for invitee crossing ≥30.
 * Uses async lock with long wait (same as credit paths) — never sync fail-fast 5s.
 * Returns { qualification, created, already, payout_paused? }.
 */
async function ensureQualificationLocked({
  inviteeId,
  inviterId,
  orderId,
  paidAfterDeep,
  program,
  pausePayout = false,
  pauseReason = null,
}) {
  return mutateInviteLadderLockedAsync(async (store) => {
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
  }, { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 });
}

/**
 * settlePaid overlay entrypoint.
 * Prefer opts snapshot (from order.inviteCrossingSnapshot) — never recompute
 * crossing from live cumulative for this payment.
 */
export async function grantInviteLadderOnSettle(opts) {
  const program = opts.program || readInviteProgram();
  const inviteeId = toNewApiUserId(opts.inviteeUserId);
  if (!inviteeId) return { ok: false, error: "invalid_invitee" };

  const paidBeforeDeep = Number(opts.paidBeforeDeep) || 0;
  const paidAfterDeep = Number(opts.paidAfterDeep) || 0;
  const minDeep = successMinDeep(program);
  const crosses = crossesPaidThreshold({
    paidBeforeDeep,
    paidAfterDeep,
    minDeep,
  });

  if (!crosses) {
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
    // Pending crossing outbox with snapshot: process that instead of live math
    const pendingCross = opts.orderId
      ? findOutboxByIdempotencyKey(
          inviteCrossingOutboxKey(inviteeId, opts.orderId)
        )
      : null;
    if (
      pendingCross?.status === "pending" &&
      pendingCross.payload?.snapshot &&
      crossesPaidThreshold({
        paidBeforeDeep: pendingCross.payload.paidBeforeDeep,
        paidAfterDeep: pendingCross.payload.paidAfterDeep,
        minDeep,
      })
    ) {
      return grantInviteLadderOnSettle({
        ...opts,
        paidBeforeDeep: pendingCross.payload.paidBeforeDeep,
        paidAfterDeep: pendingCross.payload.paidAfterDeep,
        inviterUserId:
          opts.inviterUserId || pendingCross.payload.inviter_id || null,
        _fromCrossingOutbox: true,
      });
    }
    return {
      ok: false,
      error: "INVITE_NOT_ELIGIBLE",
      reason: "not_crossing",
      paidBeforeDeep,
      paidAfterDeep,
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
    // Risk may clear later — leave crossing outbox pending; PAID already settled.
    return {
      ok: false,
      error: "INVITE_NOT_ELIGIBLE",
      reason: "pending_risk",
      retryable: true,
      invitee_id: inviteeId,
    };
  }
  if (localRel?.status === "active") {
    inviterId = toNewApiUserId(localRel.inviter_id) || inviterId;
  }
  if (!inviterId || inviterId === inviteeId) {
    // Confirmed organic (opts.confirmedOrganic) is terminal; otherwise soft-hold
    // until resolve/seed succeeds (relation race).
    if (opts.confirmedOrganic === true) {
      return {
        ok: false,
        error: "INVITE_NOT_ELIGIBLE",
        reason: "organic",
        retryable: false,
        invitee_id: inviteeId,
      };
    }
    return {
      ok: false,
      error: "INVITE_NOT_ELIGIBLE",
      reason: "no_inviter",
      retryable: true,
      invitee_id: inviteeId,
    };
  }

  if (!localRel) {
    try {
      await seedRelationFromInviter(inviteeId, inviterId);
    } catch (e) {
      if (
        e?.code === "invite_ladder_lock_timeout" ||
        /lock_timeout/.test(e?.message || "")
      ) {
        return {
          ok: false,
          error: "in_flight",
          reason: "lock_busy",
          retryable: true,
          invitee_id: inviteeId,
        };
      }
      throw e;
    }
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

  // Smoke hook: simulate qualify lock timeout after wallet fence succeeded.
  if (process.env.CD_INVITE_SMOKE_QUALIFY_LOCK_FAIL === "1") {
    return {
      ok: false,
      error: "in_flight",
      reason: "lock_busy",
      retryable: true,
      invitee_id: inviteeId,
    };
  }

  // Always record qualification on first ≥30 cross (even when payout paused).
  let ensured;
  try {
    ensured = await ensureQualificationLocked({
      inviteeId,
      inviterId,
      orderId: opts.orderId,
      paidAfterDeep: opts.paidAfterDeep,
      program,
      pausePayout,
      pauseReason,
    });
  } catch (e) {
    if (
      e?.code === "invite_ladder_lock_timeout" ||
      /lock_timeout/.test(e?.message || "")
    ) {
      return {
        ok: false,
        error: "in_flight",
        reason: "lock_busy",
        retryable: true,
        invitee_id: inviteeId,
      };
    }
    throw e;
  }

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
    // Leave crossing + sync evt pending so resume/scanner can pay later.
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
      crossing_outbox_pending: true,
    };
  }

  // Paying now — clear pause flags then grant dual + tiers
  const paid = await payQualificationRewards({
    qualification,
    inviteeId,
    inviterId,
    successCount,
    program,
    outboxQualifyId: outboxQualify?.id || null,
    already: Boolean(ensured.already),
  });
  // Crossing outbox stays pending until payouts fully succeed
  if (paid?.ok) {
    markCrossingOutboxDone(inviteeId, opts.orderId || qualification.order_id);
  }
  return paid;
}

export function markCrossingOutboxDone(inviteeId, orderId) {
  if (!inviteeId || !orderId) return null;
  const row = findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey(inviteeId, orderId)
  );
  if (row?.status === "pending") return markOutboxDone(row.id);
  return row;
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
  await mutateInviteLadderLockedAsync(
    async (store) => {
      const q = store.qualifications[inviteeId];
      if (q) {
        q.payout_paused = false;
        q.pause_reason = null;
      }
    },
    { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
  );

  const stillActive = async () => {
    const check = await mutateInviteLadderLockedAsync(
      async (store) => {
        const q = store.qualifications[inviteeId];
        if (!q || String(q.id) !== String(qualification.id)) {
          return { ok: false, error: "INVITE_QUAL_NOT_FOUND" };
        }
        if (q.status === "revoked" || q.status === "frozen") {
          return {
            ok: false,
            error: "INVITE_QUAL_ALREADY_REVOKED",
            qualification: q,
          };
        }
        return { ok: true };
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
    );
    return check;
  };

  let gate = await stillActive();
  if (!gate.ok) {
    markQualifyOutboxTerminal(inviteeId);
    return { ok: false, error: gate.error, qualification: gate.qualification };
  }

  const inviterGrant = await grantLadderReward({
    userId: inviterId,
    amount: perFriendDeep(program, "inviter"),
    reason: "invite_success_inviter",
    idempotencyKey: inviteSuccessInviterKey(inviteeId),
    relationId: qualification.relation_id,
    qualificationId: qualification.id,
  });
  gate = await stillActive();
  if (!gate.ok) {
    markQualifyOutboxTerminal(inviteeId);
    return {
      ok: false,
      error: gate.error,
      qualification: gate.qualification,
      inviterGrant,
    };
  }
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
    gate = await stillActive();
    if (!gate.ok) {
      markQualifyOutboxTerminal(inviteeId);
      return {
        ok: false,
        error: gate.error,
        qualification: gate.qualification,
        inviterGrant,
        inviteeGrant,
        tierResults,
      };
    }
    const atField = `tier_${t}_at`;
    const alreadyFired = await mutateInviteLadderLockedAsync(
      async (store) => {
        const progress = ensureTierProgress(store, inviterId);
        return Boolean(progress[atField]);
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
    );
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
      await mutateInviteLadderLockedAsync(
        async (store) => {
          const p = ensureTierProgress(store, inviterId);
          if (!p[atField]) {
            p[atField] = new Date().toISOString();
            p.success_count = countQualifiedSuccesses(store, inviterId);
            p.updated_at = new Date().toISOString();
          }
        },
        { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
      );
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
  if (grantsOk) {
    markCrossingOutboxDone(
      inviteeId,
      qualification.order_id || null
    );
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
/**
 * Freeze/revoke qualification on refund. Uses async long-wait lock
 * (CREDIT_TIMEOUT_MS + 30s) — never sync 5s fail-fast.
 */
export async function freezeQualificationOnRefund(opts = {}) {
  const cause = opts.cause || "refund";
  let result;
  try {
    result = await mutateInviteLadderLockedAsync(
      async (store) => {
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
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
    );
  } catch (e) {
    if (
      e?.code === "invite_ladder_lock_timeout" ||
      /lock_timeout/.test(e?.message || "")
    ) {
      return { ok: false, error: "in_flight", reason: "lock_busy" };
    }
    throw e;
  }
  // Terminal revoke/freeze — clear pending invite.qualify so sync leaves syncing
  if (result?.ok && result.invitee_id) {
    markQualifyOutboxTerminal(result.invitee_id);
  } else if (result?.qualification?.invitee_id) {
    markQualifyOutboxTerminal(result.qualification.invitee_id);
  }
  return result;
}

/**
 * Recover pending crossing snapshots after PAID (Round-14/15).
 * Scans due invite.qualify rows with payload.snapshot / crossing_pending.
 * Re-resolves inviter on every attempt — never treats transient no_inviter as done.
 */
export async function processPendingCrossingQualifyOutboxes(opts = {}) {
  const program = opts.program || readInviteProgram();
  const limit = Math.min(Math.max(Number(opts.limit) || 20, 1), 100);
  const due = listDueOutbox({ limit: limit * 2 }).filter(
    (e) =>
      e.type === "invite.qualify" &&
      (e.payload?.snapshot === true ||
        e.payload?.phase === "crossing_pending") &&
      e.idempotency_key?.startsWith("invite_crossing:")
  );
  const batch = due.slice(0, limit);
  const results = [];
  for (const row of batch) {
    const p = row.payload || {};
    try {
      // Fresh resolve every scan — local signup bind only if remote inviter_id≤0
      // (payload alone never invents an inviter; API-244).
      const resolved = await resolveInviterId(p.invitee_id);
      const picked = pickInviterAfterResolve(
        p.invitee_id,
        resolved,
        p.inviter_id || null
      );
      if (picked.kind === "transient" || picked.kind === "hold") {
        if (picked.inviterId && String(p.inviter_id || "") !== String(picked.inviterId)) {
          patchOutboxPayload(row.id, { inviter_id: picked.inviterId });
        }
        markOutboxHold(
          row.id,
          picked.error || picked.reason || "resolve_inviter_failed"
        );
        results.push({
          id: row.id,
          ok: false,
          retryable: true,
          reason:
            picked.kind === "hold"
              ? picked.reason || "pending_risk"
              : "resolve_inviter_failed",
        });
        continue;
      }
      if (picked.kind === "organic") {
        // True organic: remote null + no usable local relation (payload ignored)
        markOutboxDone(row.id);
        results.push({
          id: row.id,
          ok: true,
          organic: true,
          reason: "organic",
        });
        continue;
      }
      const inviterUserId = picked.inviterId;
      if (String(p.inviter_id || "") !== String(inviterUserId)) {
        patchOutboxPayload(row.id, { inviter_id: inviterUserId });
      }

      const out = await grantInviteLadderOnSettle({
        inviteeUserId: p.invitee_id,
        inviterUserId,
        paidBeforeDeep: p.paidBeforeDeep,
        paidAfterDeep: p.paidAfterDeep,
        orderId: p.order_id,
        program,
        _fromCrossingOutbox: true,
        confirmedOrganic: false,
      });

      if (out?.error === "INVITE_DAILY_CAP") {
        markOutboxRetryAt(
          row.id,
          "INVITE_DAILY_CAP",
          nextUtcMidnightIso(),
          { countAttempt: false }
        );
        results.push({ id: row.id, ok: false, retryable: true, out });
        continue;
      }

      if (out?.payout_paused) {
        // Soft hold until rewards/fuse clear — never dead-letter from pause scans
        markOutboxHold(row.id, out.pause_reason || "payout_paused");
        results.push({ id: row.id, ok: true, payout_paused: true, out });
        continue;
      }

      // Confirmed organic from grant path
      if (out?.reason === "organic" && out?.retryable === false) {
        markOutboxDone(row.id);
        results.push({ id: row.id, ok: true, organic: true, out });
        continue;
      }

      if (
        out?.retryable ||
        out?.reason === "pending_risk" ||
        out?.reason === "no_inviter" ||
        out?.error === "in_flight" ||
        out?.payout_incomplete
      ) {
        // Soft hold — schedule without counting toward dead-letter
        markOutboxHold(row.id, out.error || out.reason || "retryable");
        results.push({ id: row.id, ok: false, retryable: true, out });
        continue;
      }

      // Truly terminal: revoked relation / revoked qual / full payout success
      const terminalClear =
        out?.ok === true ||
        out?.error === "INVITE_RELATION_REVOKED" ||
        out?.error === "INVITE_QUAL_ALREADY_REVOKED";

      if (terminalClear) {
        if (
          findOutboxByIdempotencyKey(row.idempotency_key)?.status === "pending"
        ) {
          markOutboxDone(row.id);
        }
        results.push({ id: row.id, ok: Boolean(out?.ok), out });
      } else {
        // Hard failure may count toward dead
        markOutboxRetry(row.id, out?.error || "qualify_failed");
        results.push({ id: row.id, ok: false, out });
      }
    } catch (e) {
      // Unexpected exception: count attempt (may eventually dead)
      markOutboxRetry(row.id, e?.message || "exception");
      results.push({ id: row.id, ok: false, error: e?.message });
    }
  }
  return { processed: results.length, results };
}
