/**
 * First paid top-up bonus (+10 Deep) — API-118 / API-240.
 * Gate: cumulative OPCPay+Stripe Deep first crosses ≥ 50.
 * Idempotent: creditedKeys["first_topup_bonus:<userId>"].
 *
 * Fence: claim `newapi_started` under invite-ladder lock, call add_quota while
 * the lock heartbeat is held, then finalize/release in the same critical section.
 * No fail-open path between claim and New API.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep, isPreflightCreditError } from "./newapi.js";

export const FIRST_TOPUP_BONUS_DEEP = 10;
export const FIRST_TOPUP_BONUS_MIN = 50;
/** Steal a newapi_started key left by crash mid-add_quota (do not re-call add_quota). */
export const STALE_STARTED_MS = (() => {
  const n = Number(process.env.CD_FIRST_TOPUP_STALE_RESERVED_MS);
  return Number.isFinite(n) && n > 0 ? n : 120_000;
})();

function creditsPath() {
  return path.join(dataDir(), "credits.json");
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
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

function writeCredits(data) {
  ensureDir(path.dirname(creditsPath()));
  const tmp = `${creditsPath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, creditsPath());
}

export function firstTopupBonusKey(userId) {
  const id = toNewApiUserId(userId) || String(userId || "").trim();
  return `first_topup_bonus:${id}`;
}

export function getFirstTopupBonusGrant(userId) {
  const key = firstTopupBonusKey(userId);
  return readCredits().creditedKeys?.[key] || null;
}

export function crossesPaidThreshold(opts) {
  const min =
    Number(opts.minDeep) > 0 ? Number(opts.minDeep) : FIRST_TOPUP_BONUS_MIN;
  const before = Number(opts.paidBeforeDeep) || 0;
  const after = Number(opts.paidAfterDeep) || 0;
  return before < min && after >= min;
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

function finalizeLocalDone(data, { key, apiId, deep, relatedOrderId }) {
  const payUid = `cd_uid_${apiId}`;
  if (!data.users || typeof data.users !== "object") data.users = {};
  if (!data.creditedKeys || typeof data.creditedKeys !== "object") {
    data.creditedKeys = {};
  }
  const prev = data.creditedKeys[key] || {};
  const alreadyLocal =
    String(prev.status || "") === "done" || prev.localApplied === true;
  const usd = Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100;
  if (!alreadyLocal) {
    const userRow = data.users[payUid] || { deep: 0, usd: 0 };
    userRow.deep =
      Math.round((Number(userRow.deep || 0) + deep + Number.EPSILON) * 100) /
      100;
    userRow.usd =
      Math.round((Number(userRow.usd || 0) + usd + Number.EPSILON) * 100) /
      100;
    userRow.updatedAt = new Date().toISOString();
    data.users[payUid] = userRow;
  }
  const frozenRelated = prev.relatedOrderId || relatedOrderId || null;
  const done = {
    userId: payUid,
    deep: Number(prev.deep) || deep,
    usd: Number(prev.usd) || usd,
    at: prev.at || new Date().toISOString(),
    completedAt: new Date().toISOString(),
    status: "done",
    relatedOrderId: frozenRelated,
    localApplied: true,
  };
  data.creditedKeys[key] = done;
  writeCredits(data);
  return { grant: done, balanceDeep: data.users[payUid]?.deep || 0 };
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
  const { getCreditBalance, appendOrder, listOrders } = await import("./store.js");
  const { mutateInviteLadderLockedAsync, CREDIT_TIMEOUT_MS } = await import(
    "./invite-ladder-store.js"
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
      userId: `cd_uid_${apiId}`,
      idempotencyKey: key,
      relatedOrderId: rid,
      tradeNo: null,
      skuId: null,
      checkoutSessionId: null,
    };
  };

  const recoverOrderIfMissing = (grant) => {
    const orders = listOrders();
    const exists = orders.some(
      (o) =>
        o.id === `ord_ftb_${apiId}`.slice(0, 64) ||
        (o.idempotencyKey === key &&
          String(o.status || "").toLowerCase() === "paid")
    );
    if (exists) return;
    const storedRelated =
      grant?.relatedOrderId != null ? String(grant.relatedOrderId) : null;
    appendOrder(
      buildOrder({
        at: grant?.at || null,
        relatedId: storedRelated,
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
    const existingEarly = getFirstTopupBonusGrant(apiId);
    if (existingEarly && grantStatus(existingEarly) === "done") {
      recoverOrderIfMissing(existingEarly);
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
      async () => {
        const data = readCredits();
        if (!data.creditedKeys || typeof data.creditedKeys !== "object") {
          data.creditedKeys = {};
        }
        const existing = data.creditedKeys[key];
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
          // Crash mid-add_quota / finalize: never re-call add_quota.
          const stolen = finalizeLocalDone(data, {
            key,
            apiId,
            deep: Number(existing.deep) || deep,
            relatedOrderId: existing.relatedOrderId || relatedOrderId || null,
          });
          return { kind: "stolen", ...stolen };
        }

        // Claim + dispatch under the same lock (heartbeat kept by mutate…).
        const nowIso = new Date().toISOString();
        data.creditedKeys[key] = {
          userId: `cd_uid_${apiId}`,
          deep,
          usd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
          at: nowIso,
          newApiStartedAt: nowIso,
          status: "newapi_started",
          relatedOrderId: relatedOrderId || null,
        };
        if (!data.users || typeof data.users !== "object") data.users = {};
        writeCredits(data);

        const newApiCredit = await creditNewApiDeep(apiId, deep, key);

        // Re-read — another path should not have mutated, but be defensive.
        const latest = readCredits();
        if (!latest.creditedKeys || typeof latest.creditedKeys !== "object") {
          latest.creditedKeys = {};
        }
        const row = latest.creditedKeys[key];
        if (!row) {
          return { kind: "missing", newApiCredit };
        }
        if (grantStatus(row) === "done") {
          return { kind: "already", grant: row, newApiCredit };
        }

        if (!newApiCredit?.ok) {
          if (isPreflightCreditError(newApiCredit)) {
            delete latest.creditedKeys[key];
            writeCredits(latest);
            return { kind: "released", newApiCredit };
          }
          row.status = "ambiguous";
          row.ambiguousAt = new Date().toISOString();
          row.newApiError = newApiCredit?.error || "newapi_credit_failed";
          latest.creditedKeys[key] = row;
          writeCredits(latest);
          return { kind: "ambiguous", grant: row, newApiCredit };
        }

        const finalized = finalizeLocalDone(latest, {
          key,
          apiId,
          deep,
          relatedOrderId: row.relatedOrderId || relatedOrderId || null,
        });
        return { kind: "done", ...finalized, newApiCredit };
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 60_000 }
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
    const grant = outcome.grant;
    if (grantStatus(grant) === "done") {
      appendOrder(
        buildOrder({
          at: grant.at,
          relatedId: grant.relatedOrderId || null,
          amount: Number(grant.deep) || deep,
        })
      );
    }
    const balance = getCreditBalance(`cd_uid_${apiId}`);
    return {
      ok: true,
      already: outcome.kind === "already" || outcome.kind === "stolen",
      stolen: outcome.kind === "stolen" || undefined,
      deep: Number(grant.deep) || deep,
      user_id: apiId,
      related_order_id: grant.relatedOrderId || null,
      idempotency_key: key,
      credit: grant,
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
