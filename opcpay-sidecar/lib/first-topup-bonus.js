/**
 * First paid top-up bonus (+10 Deep) — API-118 / API-240.
 * Gate: cumulative OPCPay+Stripe Deep first crosses ≥ 50.
 * Idempotent fence: invite-ladder credited_keys["first_topup_bonus:<userId>"].
 *
 * Two-phase (invite lock NOT held across New API HTTP):
 *   1) claim `newapi_started` under invite-ladder lock
 *   2) creditNewApiDeep with AbortSignal timeout (unlocked)
 *   3) re-lock: finalize done / release preflight / mark ambiguous
 *
 * Fence lives in invite-ladder store (not credits.json) so unlocked
 * welcome/creditDeep RMW cannot drop it after add_quota. Missing fence
 * after a dispatch attempt → ambiguous (never re-POSTs add_quota).
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import {
  mutateInviteLadderLockedAsync,
  readInviteLadderStore,
  CREDIT_TIMEOUT_MS,
} from "./invite-ladder-store.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep, isPreflightCreditError } from "./newapi.js";

export const FIRST_TOPUP_BONUS_DEEP = 10;
export const FIRST_TOPUP_BONUS_MIN = 50;
/**
 * Steal a newapi_started key left by crash mid-add_quota (do not re-call add_quota).
 * Must be >= CREDIT_TIMEOUT_MS so an in-flight abort-bounded call is never stolen.
 */
export const STALE_STARTED_MS = (() => {
  const n = Number(process.env.CD_FIRST_TOPUP_STALE_RESERVED_MS);
  const floor = CREDIT_TIMEOUT_MS + 30_000;
  return Number.isFinite(n) && n >= floor ? n : floor;
})();

export function firstTopupBonusKey(userId) {
  const id = toNewApiUserId(userId) || String(userId || "").trim();
  return `first_topup_bonus:${id}`;
}

function ensureCreditedKeys(store) {
  if (!store.credited_keys || typeof store.credited_keys !== "object") {
    store.credited_keys = {};
  }
  return store.credited_keys;
}

function grantStatus(row) {
  if (!row) return null;
  return String(row.status || "done").toLowerCase();
}

function startedAgeMs(row, now = Date.now()) {
  const t = Date.parse(row?.newApiStartedAt || row?.at || "");
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return now - t;
}

function readLegacyCreditsGrant(key) {
  try {
    const file = path.join(dataDir(), "credits.json");
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data?.creditedKeys?.[key] || null;
  } catch {
    return null;
  }
}

export function getFirstTopupBonusGrant(userId) {
  const key = firstTopupBonusKey(userId);
  try {
    const store = readInviteLadderStore();
    const row = store?.credited_keys?.[key];
    if (row) return row;
  } catch {
    /* fall through */
  }
  return readLegacyCreditsGrant(key);
}

export function crossesPaidThreshold(opts) {
  const min =
    Number(opts.minDeep) > 0 ? Number(opts.minDeep) : FIRST_TOPUP_BONUS_MIN;
  const before = Number(opts.paidBeforeDeep) || 0;
  const after = Number(opts.paidAfterDeep) || 0;
  return before < min && after >= min;
}

async function creditWithAbortTimeout(fn) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CREDIT_TIMEOUT_MS);
  try {
    return await fn(ac.signal);
  } catch (e) {
    if (e?.name === "AbortError" || ac.signal.aborted) {
      const err = new Error("FIRST_TOPUP_CREDIT_TIMEOUT");
      err.code = "FIRST_TOPUP_CREDIT_TIMEOUT";
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function readFence(store, key) {
  return ensureCreditedKeys(store)[key] || null;
}

/**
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
  const { creditDeep, getCreditBalance, appendOrder } = await import(
    "./store.js"
  );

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
  const payUid = `cd_uid_${apiId}`;
  const lockWaitMs = CREDIT_TIMEOUT_MS + 30_000;

  const buildOrder = ({ at, relatedId, amount }) => {
    const d = amount != null ? Number(amount) : deep;
    const rid = relatedId || null;
    return {
      id: `ord_ftb_${apiId}`.slice(0, 64),
      createdAt: at || new Date().toISOString(),
      packId: null,
      packLabel: `首充獎勵 +${d} Deep`,
      deep: d,
      gross: 0,
      fee: 0,
      net: 0,
      usdLedger: Math.round((d * 0.1 + Number.EPSILON) * 100) / 100,
      feeRate: 0,
      currency: "USD",
      rail: "first_topup_bonus",
      status: "paid",
      note: rid
        ? `首充獎勵 +${d} Deep · 觸發訂單 ${rid}`
        : `首充獎勵 +${d} Deep`,
      userId: payUid,
      idempotencyKey: key,
      relatedOrderId: rid,
      tradeNo: null,
      skuId: null,
      checkoutSessionId: null,
    };
  };

  const ensureOrder = (grant) => {
    appendOrder(
      buildOrder({
        at: grant?.at || null,
        relatedId: grant?.relatedOrderId || null,
        amount: Number(grant?.deep) || deep,
      })
    );
  };

  if (
    !crossesPaidThreshold({
      paidBeforeDeep: opts.paidBeforeDeep,
      paidAfterDeep: opts.paidAfterDeep,
      minDeep,
    })
  ) {
    let existingEarly = null;
    try {
      existingEarly = readFence(readInviteLadderStore(), key);
    } catch {
      existingEarly = null;
    }
    if (!existingEarly) existingEarly = readLegacyCreditsGrant(key);
    if (existingEarly && grantStatus(existingEarly) === "done") {
      ensureOrder(existingEarly);
    }
    return {
      ok: false,
      error: "not_crossing",
      paidBeforeDeep: Number(opts.paidBeforeDeep) || 0,
      paidAfterDeep: Number(opts.paidAfterDeep) || 0,
      minDeep,
    };
  }

  const lockBusy = (reason = "lock_busy") => ({
    ok: false,
    error: "in_flight",
    reason,
    retryable: true,
    user_id: apiId,
    idempotency_key: key,
  });

  // —— Phase 1: claim under lock (short hold) ————————————————————————————
  let claim;
  try {
    claim = await mutateInviteLadderLockedAsync(
      async (store, { flush }) => {
        const credited = ensureCreditedKeys(store);
        const existing = credited[key];
        const st = grantStatus(existing);

        // Migrate legacy credits.json done → invite-ladder fence
        if (!existing) {
          const legacy = readLegacyCreditsGrant(key);
          if (legacy && (grantStatus(legacy) === "done" || !legacy.status)) {
            const migrated = {
              ...legacy,
              status: "done",
              relatedOrderId: legacy.relatedOrderId || relatedOrderId || null,
            };
            credited[key] = migrated;
            flush();
            return { kind: "already", grant: migrated };
          }
        }

        if (existing && (st === "done" || !existing.status)) {
          return { kind: "already", grant: existing };
        }
        if (existing && st === "ambiguous") {
          return { kind: "ambiguous", grant: existing };
        }
        if (existing && (st === "newapi_started" || st === "reserved")) {
          const age = startedAgeMs(existing);
          if (age < STALE_STARTED_MS) {
            return { kind: "in_flight", grant: existing };
          }
          // Crash mid-add_quota: never re-call New API — local ledger only.
          creditDeep(payUid, Number(existing.deep) || deep, key);
          const done = {
            userId: payUid,
            deep: Number(existing.deep) || deep,
            usd:
              Number(existing.usd) ||
              Math.round(
                ((Number(existing.deep) || deep) * 0.1 + Number.EPSILON) * 100
              ) / 100,
            at: existing.at || new Date().toISOString(),
            completedAt: new Date().toISOString(),
            status: "done",
            relatedOrderId: existing.relatedOrderId || relatedOrderId || null,
            localApplied: true,
            stolen: true,
          };
          credited[key] = done;
          flush();
          return { kind: "stolen", grant: done };
        }

        const nowIso = new Date().toISOString();
        const claimRow = {
          userId: payUid,
          deep,
          usd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
          at: nowIso,
          newApiStartedAt: nowIso,
          status: "newapi_started",
          relatedOrderId: relatedOrderId || null,
        };
        credited[key] = claimRow;
        flush();
        return { kind: "claimed", grant: claimRow };
      },
      { timeoutMs: lockWaitMs }
    );
  } catch (e) {
    if (
      e?.code === "invite_ladder_lock_timeout" ||
      /lock_timeout/.test(e?.message || "")
    ) {
      return lockBusy("lock_busy_claim");
    }
    throw e;
  }

  if (claim.kind === "in_flight") {
    return {
      ok: false,
      error: "in_flight",
      reason: "newapi_started",
      retryable: true,
      user_id: apiId,
      idempotency_key: key,
      credit: claim.grant,
    };
  }

  if (claim.kind === "already" || claim.kind === "stolen") {
    ensureOrder(claim.grant);
    const balance = getCreditBalance(payUid);
    return {
      ok: true,
      already: true,
      stolen: claim.kind === "stolen" || undefined,
      deep: Number(claim.grant.deep) || deep,
      user_id: apiId,
      related_order_id: claim.grant.relatedOrderId || null,
      idempotency_key: key,
      credit: claim.grant,
      balance_deep: balance.deep,
      newApiCredit: {
        ok: true,
        already: true,
        skipped: true,
        note:
          claim.kind === "stolen"
            ? "stale_newapi_started_finalized_local_only"
            : undefined,
      },
    };
  }

  if (claim.kind === "ambiguous") {
    return {
      ok: false,
      already: true,
      error: "newapi_credit_ambiguous",
      detail: claim.grant?.newApiError || claim.grant?.reason,
      user_id: apiId,
      deep,
      idempotency_key: key,
      credit: claim.grant,
      retryable: false,
    };
  }

  // —— Phase 2: New API outside lock (abort-bounded) ————————————————
  let newApiCredit;
  let dispatchTimedOut = false;
  try {
    newApiCredit = await creditWithAbortTimeout((signal) =>
      creditNewApiDeep(apiId, deep, key, { signal })
    );
  } catch (e) {
    if (e?.code === "FIRST_TOPUP_CREDIT_TIMEOUT") {
      dispatchTimedOut = true;
      newApiCredit = {
        ok: false,
        error: "FIRST_TOPUP_CREDIT_TIMEOUT",
        ambiguous: true,
      };
    } else {
      throw e;
    }
  }

  // —— Phase 3: finalize under lock ————————————————————————————————
  let outcome;
  try {
    outcome = await mutateInviteLadderLockedAsync(
      async (store, { flush }) => {
        const credited = ensureCreditedKeys(store);
        const row = credited[key];

        // Fence missing after dispatch → fail closed (never re-POST add_quota).
        if (!row) {
          const ambiguous = {
            userId: payUid,
            deep,
            usd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
            at: new Date().toISOString(),
            status: "ambiguous",
            ambiguousAt: new Date().toISOString(),
            reason: "fence_lost_after_dispatch",
            newApiError: newApiCredit?.error || null,
            newApiOk: Boolean(newApiCredit?.ok),
            relatedOrderId: relatedOrderId || null,
          };
          credited[key] = ambiguous;
          flush();
          return { kind: "ambiguous", grant: ambiguous, newApiCredit };
        }

        if (grantStatus(row) === "done") {
          return { kind: "already", grant: row, newApiCredit };
        }
        if (grantStatus(row) === "ambiguous") {
          return { kind: "ambiguous", grant: row, newApiCredit };
        }

        if (!newApiCredit?.ok) {
          if (!dispatchTimedOut && isPreflightCreditError(newApiCredit)) {
            delete credited[key];
            flush();
            return { kind: "released", newApiCredit };
          }
          row.status = "ambiguous";
          row.ambiguousAt = new Date().toISOString();
          row.newApiError =
            newApiCredit?.error ||
            (dispatchTimedOut
              ? "FIRST_TOPUP_CREDIT_TIMEOUT"
              : "newapi_credit_failed");
          credited[key] = row;
          flush();
          return { kind: "ambiguous", grant: row, newApiCredit };
        }

        // New API OK — local ledger + done
        creditDeep(payUid, deep, key);
        const done = {
          userId: payUid,
          deep,
          usd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
          at: row.at || new Date().toISOString(),
          completedAt: new Date().toISOString(),
          status: "done",
          relatedOrderId: row.relatedOrderId || relatedOrderId || null,
          localApplied: true,
        };
        credited[key] = done;
        flush();
        return { kind: "done", grant: done, newApiCredit };
      },
      { timeoutMs: lockWaitMs }
    );
  } catch (e) {
    if (
      e?.code === "invite_ladder_lock_timeout" ||
      /lock_timeout/.test(e?.message || "")
    ) {
      // Dispatch may have succeeded — fail closed; do not retry add_quota.
      try {
        await mutateInviteLadderLockedAsync(
          async (store, { flush }) => {
            const credited = ensureCreditedKeys(store);
            const row = credited[key];
            if (!row) {
              credited[key] = {
                userId: payUid,
                deep,
                status: "ambiguous",
                ambiguousAt: new Date().toISOString(),
                reason: "lock_busy_after_dispatch",
                newApiOk: Boolean(newApiCredit?.ok),
                relatedOrderId: relatedOrderId || null,
              };
              flush();
              return;
            }
            if (grantStatus(row) === "done" || grantStatus(row) === "ambiguous") {
              return;
            }
            if (newApiCredit?.ok || dispatchTimedOut) {
              row.status = "ambiguous";
              row.ambiguousAt = new Date().toISOString();
              row.reason = "lock_busy_after_dispatch";
              row.newApiOk = Boolean(newApiCredit?.ok);
              credited[key] = row;
              flush();
            }
          },
          { timeoutMs: 5_000 }
        );
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        already: true,
        error: "newapi_credit_ambiguous",
        reason: "lock_busy_after_dispatch",
        detail: "Fence may have been credited; not retrying add_quota",
        user_id: apiId,
        deep,
        idempotency_key: key,
        retryable: false,
        newApiCredit,
      };
    }
    throw e;
  }

  if (outcome.kind === "released") {
    return {
      ok: false,
      error: outcome.newApiCredit?.error || "newapi_credit_failed",
      detail: outcome.newApiCredit?.detail || outcome.newApiCredit?.error,
      user_id: apiId,
      deep,
      idempotency_key: key,
      newApiCredit: outcome.newApiCredit,
      retryable: true,
    };
  }

  if (outcome.kind === "ambiguous") {
    return {
      ok: false,
      already: true,
      error: "newapi_credit_ambiguous",
      detail: outcome.newApiCredit?.error || outcome.grant?.newApiError,
      user_id: apiId,
      deep,
      idempotency_key: key,
      credit: outcome.grant,
      newApiCredit: outcome.newApiCredit,
      retryable: false,
    };
  }

  if (outcome.kind === "already" || outcome.kind === "done") {
    ensureOrder(outcome.grant);
    const balance = getCreditBalance(payUid);
    return {
      ok: true,
      already: outcome.kind === "already",
      deep: Number(outcome.grant.deep) || deep,
      user_id: apiId,
      related_order_id: outcome.grant.relatedOrderId || null,
      idempotency_key: key,
      credit: outcome.grant,
      balance_deep: balance.deep,
      newApiCredit:
        outcome.newApiCredit || { ok: true, already: true, skipped: true },
    };
  }

  return {
    ok: false,
    error: "finalize_failed",
    user_id: apiId,
    idempotency_key: key,
  };
}
