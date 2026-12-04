/**
 * First paid top-up bonus (+10 Deep) — API-118 / API-240 relatedOrder link.
 * Gate: cumulative OPCPay+Stripe Deep first crosses ≥ 50.
 * Idempotent: creditedKeys["first_topup_bonus:<userId>"].
 * No legacy backfill: only grants on the settle that crosses the threshold.
 *
 * Credit fence (API-240 security): reserve key under invite-ladder lock BEFORE
 * New API add_quota. Preflight failure releases; ambiguous keeps reserved
 * (no retry); success finalizes local ledger + finance order.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep, isPreflightCreditError } from "./newapi.js";

export const FIRST_TOPUP_BONUS_DEEP = 10;
export const FIRST_TOPUP_BONUS_MIN = 50;
/** Steal a reserved key left by crash / finalize lock timeout (do not re-call add_quota). */
export const STALE_RESERVED_MS = (() => {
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

function grantStatus(row) {
  if (!row) return null;
  return String(row.status || "done").toLowerCase();
}

function reservedAgeMs(row, now = Date.now()) {
  const t = Date.parse(row?.at || row?.reservedAt || "");
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return now - t;
}

/**
 * Apply local wallet + mark creditedKeys done (no New API).
 * @returns {{ grant: object, balanceDeep: number }}
 */
function finalizeLocalDone(data, { key, apiId, deep, relatedOrderId }) {
  const payUid = `cd_uid_${apiId}`;
  if (!data.users || typeof data.users !== "object") data.users = {};
  if (!data.creditedKeys || typeof data.creditedKeys !== "object") {
    data.creditedKeys = {};
  }
  const prev = data.creditedKeys[key] || {};
  // Avoid double-adding local Deep if a prior steal already bumped the wallet.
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
  const frozenRelated =
    prev.relatedOrderId || relatedOrderId || null;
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
  const balanceDeep = data.users[payUid]?.deep || 0;
  return { grant: done, balanceDeep };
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

  /** Recover missing finance row without attaching a later settle's order id. */
  const recoverOrderIfMissing = (grant) => {
    const orders = listOrders();
    const exists = orders.some(
      (o) =>
        o.id === `ord_ftb_${apiId}`.slice(0, 64) ||
        (o.idempotencyKey === key && String(o.status || "").toLowerCase() === "paid")
    );
    if (exists) return;
    // Prefer stored relatedOrderId from grant; never use this call's relatedOrderId
    // (later settles pass a different purchase id).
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
    if (existingEarly && String(existingEarly.status || "done") === "done") {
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

  // --- Reserve under exclusive lock (serialize concurrent settles) ---
  let reserveOutcome;
  try {
    reserveOutcome = await mutateInviteLadderLockedAsync(
      async () => {
        const data = readCredits();
        if (!data.creditedKeys || typeof data.creditedKeys !== "object") {
          data.creditedKeys = {};
        }
        const existing = data.creditedKeys[key];
        const st = grantStatus(existing);
        if (existing && (st === "done" || st === "ambiguous" || !existing.status)) {
          return { kind: "already", grant: existing };
        }
        if (existing && (st === "reserved" || st === "newapi_started")) {
          const age = reservedAgeMs(existing);
          if (age < STALE_RESERVED_MS) {
            return { kind: "in_flight", grant: existing };
          }
          if (st === "reserved") {
            // Never dispatched add_quota — drop claim so we can retry safely.
            delete data.creditedKeys[key];
            writeCredits(data);
            // fall through to create a fresh reserved below
          } else {
            // newapi_started stale: add_quota may have landed — finalize local only.
            const stolen = finalizeLocalDone(data, {
              key,
              apiId,
              deep: Number(existing.deep) || deep,
              relatedOrderId: existing.relatedOrderId || relatedOrderId || null,
            });
            return { kind: "stolen", ...stolen };
          }
        }
        data.creditedKeys[key] = {
          userId: `cd_uid_${apiId}`,
          deep,
          usd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
          at: new Date().toISOString(),
          status: "reserved",
          relatedOrderId: relatedOrderId || null,
        };
        if (!data.users || typeof data.users !== "object") data.users = {};
        writeCredits(data);
        return { kind: "reserved", relatedOrderId };
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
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

  if (reserveOutcome.kind === "in_flight") {
    return {
      ok: false,
      error: "in_flight",
      reason: "reserved",
      retryable: true,
      user_id: apiId,
      idempotency_key: key,
      credit: reserveOutcome.grant,
    };
  }

  if (reserveOutcome.kind === "stolen") {
    const grant = reserveOutcome.grant;
    appendOrder(
      buildOrder({
        at: grant.at,
        relatedId: grant.relatedOrderId || null,
        amount: Number(grant.deep) || deep,
      })
    );
    return {
      ok: true,
      already: true,
      stolen: true,
      deep: Number(grant.deep) || deep,
      user_id: apiId,
      related_order_id: grant.relatedOrderId || null,
      idempotency_key: key,
      credit: grant,
      balance_deep: reserveOutcome.balanceDeep,
      newApiCredit: {
        ok: true,
        already: true,
        skipped: true,
        note: "stale_newapi_started_finalized_local_only",
      },
    };
  }

  if (reserveOutcome.kind === "already") {
    const grant = reserveOutcome.grant;
    // Only recover order for completed grants; never stamp a later relatedOrderId.
    if (grantStatus(grant) === "done") {
      recoverOrderIfMissing(grant);
    }
    const balance = getCreditBalance(`cd_uid_${apiId}`);
    const ambiguous = grantStatus(grant) === "ambiguous";
    return {
      ok: !ambiguous,
      already: true,
      deep: Number(grant.deep) || deep,
      user_id: apiId,
      related_order_id: grant.relatedOrderId || null,
      idempotency_key: key,
      credit: grant,
      balance_deep: balance.deep,
      newApiCredit: { ok: true, already: true, skipped: true },
      status: grant.status || "done",
      error: ambiguous ? "newapi_credit_ambiguous" : undefined,
      retryable: false,
    };
  }

  // Mark newapi_started before dispatch so a crash mid-call is distinct from
  // "never called" reserved (stale reserved can safely retry add_quota).
  try {
    await mutateInviteLadderLockedAsync(
      async () => {
        const data = readCredits();
        const row = data.creditedKeys?.[key];
        if (!row || grantStatus(row) !== "reserved") return;
        row.status = "newapi_started";
        row.newApiStartedAt = new Date().toISOString();
        data.creditedKeys[key] = row;
        writeCredits(data);
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
    );
  } catch {
    /* proceed — worst case stays reserved and can be cleared when stale */
  }

  const note = key;
  const newApiCredit = await creditNewApiDeep(apiId, deep, note);

  // --- Finalize / release under lock ---
  let finalize;
  try {
    finalize = await mutateInviteLadderLockedAsync(
      async () => {
        const data = readCredits();
        if (!data.creditedKeys || typeof data.creditedKeys !== "object") {
          data.creditedKeys = {};
        }
        const row = data.creditedKeys[key];
        if (!row) {
          return { kind: "missing" };
        }
        if (String(row.status || "") === "done") {
          return { kind: "already", grant: row };
        }

        if (!newApiCredit?.ok) {
          if (isPreflightCreditError(newApiCredit)) {
            delete data.creditedKeys[key];
            writeCredits(data);
            return { kind: "released", newApiCredit };
          }
          // Ambiguous / post-fetch failure — never retry add_quota.
          row.status = "ambiguous";
          row.ambiguousAt = new Date().toISOString();
          row.newApiError = newApiCredit?.error || "newapi_credit_failed";
          data.creditedKeys[key] = row;
          writeCredits(data);
          return { kind: "ambiguous", grant: row, newApiCredit };
        }

        // Success — apply local wallet + mark done (relatedOrderId frozen at reserve).
        const finalized = finalizeLocalDone(data, {
          key,
          apiId,
          deep,
          relatedOrderId: row.relatedOrderId || relatedOrderId || null,
        });
        return { kind: "done", ...finalized };
      },
      { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
    );
  } catch (e) {
    if (
      e?.code === "invite_ladder_lock_timeout" ||
      /lock_timeout/.test(e?.message || "")
    ) {
      return {
        ok: false,
        error: "in_flight",
        reason: "lock_busy_finalize",
        retryable: true,
        user_id: apiId,
        idempotency_key: key,
        newApiCredit,
      };
    }
    throw e;
  }

  if (finalize.kind === "released") {
    return {
      ok: false,
      error: newApiCredit?.error || "newapi_credit_failed",
      detail: newApiCredit?.detail || newApiCredit?.error,
      user_id: apiId,
      deep,
      idempotency_key: key,
      newApiCredit,
      retryable: true,
    };
  }

  if (finalize.kind === "ambiguous") {
    return {
      ok: false,
      error: "newapi_credit_ambiguous",
      detail: newApiCredit?.error || newApiCredit?.detail,
      user_id: apiId,
      deep,
      idempotency_key: key,
      newApiCredit,
      credit: finalize.grant,
      retryable: false,
    };
  }

  if (finalize.kind === "already" || finalize.kind === "done") {
    const grant = finalize.grant;
    appendOrder(
      buildOrder({
        at: grant.at,
        relatedId: grant.relatedOrderId || null,
        amount: Number(grant.deep) || deep,
      })
    );
    const balance = getCreditBalance(`cd_uid_${apiId}`);
    return {
      ok: true,
      already: finalize.kind === "already",
      deep: Number(grant.deep) || deep,
      user_id: apiId,
      related_order_id: grant.relatedOrderId || null,
      idempotency_key: key,
      credit: grant,
      balance_deep: balance.deep,
      newApiCredit,
    };
  }

  return {
    ok: false,
    error: "finalize_failed",
    user_id: apiId,
    idempotency_key: key,
    newApiCredit,
  };
}
