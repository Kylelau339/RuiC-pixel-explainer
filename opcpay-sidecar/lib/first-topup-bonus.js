/**
 * First paid top-up bonus (+10 Deep) — API-118 / API-240.
 * Gate: cumulative OPCPay+Stripe Deep first crosses ≥ 50.
 * Idempotent fence: invite-ladder credited_keys["first_topup_bonus:<userId>"].
 *
 * Same fencing pattern as fencedPaidSkuNewApiCredit / grantLadderReward:
 * hold invite-ladder lock for claim → abort-bounded add_quota → finalize.
 * Fence is NOT in credits.json (unlocked creditDeep RMW cannot drop it).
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
 * Crash recovery for newapi_started left after process death.
 * Must exceed credit hold: CREDIT_TIMEOUT_MS (abort) + lock wait margin.
 * Only reachable after the owning critical section released (process crash).
 */
export const STALE_STARTED_MS = (() => {
  const n = Number(process.env.CD_FIRST_TOPUP_STALE_RESERVED_MS);
  const floor = CREDIT_TIMEOUT_MS + DEFAULT_LOCK_MARGIN_MS();
  return Number.isFinite(n) && n >= floor ? n : floor;
})();

function DEFAULT_LOCK_MARGIN_MS() {
  return 30_000;
}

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

/** Clear legacy credits.json fence after migrate so it cannot re-drive add_quota. */
function clearLegacyCreditsGrant(key) {
  try {
    const file = path.join(dataDir(), "credits.json");
    if (!fs.existsSync(file)) return;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data?.creditedKeys?.[key]) return;
    delete data.creditedKeys[key];
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  } catch {
    /* best-effort */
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

function markDone(credited, key, { payUid, deep, relatedOrderId, at, stolen }) {
  const usd = Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100;
  const done = {
    userId: payUid,
    deep,
    usd,
    at: at || new Date().toISOString(),
    completedAt: new Date().toISOString(),
    status: "done",
    relatedOrderId: relatedOrderId || null,
    localApplied: true,
  };
  if (stolen) done.stolen = true;
  credited[key] = done;
  return done;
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
  // Cover abort-bounded New API + finalize under one lock acquisition wait.
  const lockWaitMs = CREDIT_TIMEOUT_MS + DEFAULT_LOCK_MARGIN_MS();

  const buildOrder = ({ at, relatedId, amount }) => {
    const d = amount != null ? Number(amount) : deep;
    const rid = relatedId || null;
    return {
      id: `ord_ftb_${apiId}`.slice(0, 64),
      createdAt: at || new Date().toISOString(),
      packId: null,
      // Organic (all paid users) — not invite-gated. Keep distinct from 被邀請首充.
      packLabel: `首次付費獎勵 +${d} Deep`,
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
        ? `首次付費獎勵（全員）+${d} Deep · 觸發訂單 ${rid}`
        : `首次付費獎勵（全員）+${d} Deep`,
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

  let outcome;
  try {
    outcome = await mutateInviteLadderLockedAsync(
      async (store, { flush }) => {
        const credited = ensureCreditedKeys(store);
        let existing = credited[key];

        // Migrate ANY legacy credits.json fence (done / ambiguous / in-flight).
        if (!existing) {
          const legacy = readLegacyCreditsGrant(key);
          if (legacy) {
            const lst = grantStatus(legacy);
            const migrated = {
              ...legacy,
              status: lst || "done",
              relatedOrderId:
                legacy.relatedOrderId || relatedOrderId || null,
            };
            credited[key] = migrated;
            flush();
            clearLegacyCreditsGrant(key);
            existing = migrated;
          }
        }

        const st = grantStatus(existing);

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
          // Process crash mid-add_quota: never re-call New API.
          creditDeep(payUid, Number(existing.deep) || deep, key);
          const done = markDone(credited, key, {
            payUid,
            deep: Number(existing.deep) || deep,
            relatedOrderId: existing.relatedOrderId || relatedOrderId || null,
            at: existing.at,
            stolen: true,
          });
          flush();
          return { kind: "stolen", grant: done };
        }

        const nowIso = new Date().toISOString();
        credited[key] = {
          userId: payUid,
          deep,
          usd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
          at: nowIso,
          newApiStartedAt: nowIso,
          status: "newapi_started",
          relatedOrderId: relatedOrderId || null,
        };
        flush();

        let newApiCredit;
        try {
          newApiCredit = await creditWithAbortTimeout((signal) =>
            creditNewApiDeep(apiId, deep, key, { signal })
          );
        } catch (e) {
          const row = credited[key];
          if (row) {
            row.status = "ambiguous";
            row.ambiguousAt = new Date().toISOString();
            row.newApiError = e?.code || e?.message || "FIRST_TOPUP_CREDIT_TIMEOUT";
            credited[key] = row;
            flush();
          }
          return {
            kind: "ambiguous",
            grant: credited[key],
            newApiCredit: {
              ok: false,
              error: e?.code || "FIRST_TOPUP_CREDIT_TIMEOUT",
              ambiguous: true,
            },
          };
        }

        const row = credited[key];
        if (!row) {
          // Should not happen under exclusive lock; fail closed anyway.
          credited[key] = {
            userId: payUid,
            deep,
            status: "ambiguous",
            ambiguousAt: new Date().toISOString(),
            reason: "fence_lost_under_lock",
            newApiOk: Boolean(newApiCredit?.ok),
            relatedOrderId: relatedOrderId || null,
          };
          flush();
          return {
            kind: "ambiguous",
            grant: credited[key],
            newApiCredit,
          };
        }

        if (!newApiCredit?.ok) {
          if (isPreflightCreditError(newApiCredit)) {
            delete credited[key];
            flush();
            return { kind: "released", newApiCredit };
          }
          row.status = "ambiguous";
          row.ambiguousAt = new Date().toISOString();
          row.newApiError = newApiCredit?.error || "newapi_credit_failed";
          credited[key] = row;
          flush();
          return { kind: "ambiguous", grant: row, newApiCredit };
        }

        creditDeep(payUid, deep, key);
        const done = markDone(credited, key, {
          payUid,
          deep,
          relatedOrderId: row.relatedOrderId || relatedOrderId || null,
          at: row.at,
        });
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
      return {
        ok: false,
        error: "in_flight",
        reason: "lock_busy",
        retryable: true,
        user_id: apiId,
        idempotency_key: key,
      };
    }
    throw e;
  }

  if (outcome.kind === "in_flight") {
    return {
      ok: false,
      error: "in_flight",
      reason: "newapi_started",
      retryable: true,
      user_id: apiId,
      idempotency_key: key,
      credit: outcome.grant,
    };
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

  if (
    outcome.kind === "already" ||
    outcome.kind === "done" ||
    outcome.kind === "stolen"
  ) {
    ensureOrder(outcome.grant);
    const balance = getCreditBalance(payUid);
    return {
      ok: true,
      already: outcome.kind === "already" || outcome.kind === "stolen",
      stolen: outcome.kind === "stolen" || undefined,
      deep: Number(outcome.grant.deep) || deep,
      user_id: apiId,
      related_order_id: outcome.grant.relatedOrderId || null,
      idempotency_key: key,
      credit: outcome.grant,
      balance_deep: balance.deep,
      newApiCredit:
        outcome.newApiCredit ||
        (outcome.kind === "stolen"
          ? {
              ok: true,
              already: true,
              skipped: true,
              note: "stale_newapi_started_finalized_local_only",
            }
          : { ok: true, already: true, skipped: true }),
    };
  }

  return {
    ok: false,
    error: "finalize_failed",
    user_id: apiId,
    idempotency_key: key,
  };
}
