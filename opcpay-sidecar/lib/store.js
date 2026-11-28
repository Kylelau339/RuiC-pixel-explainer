/**
 * Persistent purchase intents + admin finance orders (JSON files).
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { buildFinanceOrder, deepFromChargingOption } from "./finance.js";
import { grantOnFirstTopup, toNewApiUserId } from "./free-cards.js";
import { resolveInviterId } from "./newapi.js";
import { grantFirstTopupBonus } from "./first-topup-bonus.js";
import { readInviteProgram } from "./invite-program.js";
import {
  grantInviteLadderOnSettle,
  fencedPaidSkuNewApiCredit,
  CREDIT_TIMEOUT_MS,
} from "./invite-qualify.js";
import { mutateInviteLadderLockedAsync } from "./invite-ladder-store.js";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function ordersPath() {
  return path.join(dataDir(), "orders.json");
}

function intentsPath() {
  return path.join(dataDir(), "intents.json");
}

function creditsPath() {
  return path.join(dataDir(), "credits.json");
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export function listOrders() {
  const data = readJson(ordersPath(), { orders: [] });
  return Array.isArray(data.orders) ? data.orders : [];
}

export function appendOrder(order) {
  const orders = listOrders();
  if (orders.some((o) => o.id === order.id || (o.idempotencyKey && o.idempotencyKey === order.idempotencyKey && o.status === "paid"))) {
    return orders.find(
      (o) =>
        o.id === order.id ||
        (o.idempotencyKey === order.idempotencyKey && o.status === "paid")
    );
  }
  orders.unshift(order);
  writeJson(ordersPath(), { orders, updatedAt: new Date().toISOString() });
  return order;
}

/**
 * Record a successful New API 兌換碼 top-up for console「訂單紀錄」.
 * Idempotent on userId + code (normalized).
 * @param {{
 *   userId: string,
 *   code: string,
 *   creditUsd: number,
 *   deep?: number,
 *   quota?: number,
 * }} input
 */
export function recordRedeemOrder(input = {}) {
  const userId = String(input.userId || "").trim();
  const code = String(input.code || "").trim();
  if (!userId || !code) {
    return { ok: false, error: "user_id_and_code_required" };
  }
  const creditUsd = Number(input.creditUsd);
  if (!(creditUsd > 0) && !(Number(input.deep) > 0)) {
    return { ok: false, error: "credit_required" };
  }
  const deep =
    Number(input.deep) > 0
      ? Number(input.deep)
      : Math.round((creditUsd / 0.1 + Number.EPSILON) * 100) / 100;
  const usdLedger =
    Number.isFinite(creditUsd) && creditUsd > 0
      ? Math.round((creditUsd + Number.EPSILON) * 100) / 100
      : Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100;
  const codeKey = code.toUpperCase();
  const idempotencyKey = `redeem:${userId}:${codeKey}`;
  const existing = listOrders().find(
    (o) =>
      o.idempotencyKey === idempotencyKey ||
      (o.rail === "redeem" &&
        String(o.userId) === userId &&
        String(o.redeemCode || "").toUpperCase() === codeKey)
  );
  if (existing) {
    return { ok: true, already: true, order: existing };
  }
  const order = {
    id: `ord_redeem_${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    packId: null,
    packLabel: `${deep} Deep`,
    deep,
    gross: 0,
    fee: 0,
    net: 0,
    usdLedger,
    feeRate: 0,
    currency: "USD",
    rail: "redeem",
    status: "paid",
    note: `兌換碼 ${code}`,
    userId,
    idempotencyKey,
    redeemCode: code,
    tradeNo: null,
    skuId: null,
    checkoutSessionId: null,
    quota: input.quota != null ? Number(input.quota) : null,
  };
  appendOrder(order);
  return { ok: true, already: false, order };
}

/**
 * Map finance order → console CreditOrder shape.
 * @param {object} o
 */
export function toConsoleOrder(o) {
  if (!o || typeof o !== "object") return null;
  const rail = String(o.rail || "opcpay");
  const method =
    rail === "stripe"
      ? "stripe"
      : rail === "redeem"
        ? "redeem"
        : rail === "admin" || rail === "admin_credit"
          ? "admin_credit"
          : rail === "first_topup_bonus"
            ? "first_topup_bonus"
            : rail === "invitee_first_topup"
              ? "invitee_first_topup"
              : "opcpay";
  const statusRaw = String(o.status || "paid").toLowerCase();
  const status =
    statusRaw === "paid" || statusRaw === "success"
      ? "paid"
      : statusRaw === "failed"
        ? "failed"
        : statusRaw === "refunded"
          ? "refunded"
          : statusRaw === "expired"
            ? "expired"
            : "pending";
  return {
    id:
      method === "redeem" && o.redeemCode
        ? String(o.redeemCode)
        : String(o.id || o.idempotencyKey || ""),
    method,
    amountUsd: Number(o.usdLedger != null ? o.usdLedger : Number(o.deep || 0) * 0.1) || 0,
    deep: Number(o.deep) || 0,
    status,
    createdAt: o.createdAt || new Date().toISOString(),
    note: o.note || (method === "redeem" && o.redeemCode ? `兌換碼 ${o.redeemCode}` : ""),
    idempotencyKey: o.idempotencyKey || undefined,
    redeemCode: o.redeemCode || undefined,
  };
}

/**
 * @param {string} userId
 * @param {string} idempotencyKey
 */
export function getIntent(userId, idempotencyKey) {
  const data = readJson(intentsPath(), { intents: {} });
  const key = `${userId}::${idempotencyKey}`;
  return data.intents[key] || null;
}

/** Customer UI「確認中」window — hide from pending-purchases after this age (Kyle: 30m). */
export const CONFIRM_UI_TTL_MS = 30 * 60 * 1000;
/** settle-recover may still credit late PAID rails within this window. */
export const SETTLE_RECOVER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * @param {object} intent
 * @param {number} maxAgeMs
 * @param {number} [nowMs]
 */
export function intentWithinAge(intent, maxAgeMs, nowMs = Date.now()) {
  const t = Date.parse(intent?.createdAt || "");
  if (!Number.isFinite(t)) return false;
  return nowMs - t <= maxAgeMs;
}

/**
 * All purchase intents that are not yet settled (any user).
 * @returns {object[]}
 */
export function listUnsettledIntents() {
  const data = readJson(intentsPath(), { intents: {} });
  const map = data.intents && typeof data.intents === "object" ? data.intents : {};
  return Object.values(map).filter(
    (intent) =>
      intent &&
      typeof intent === "object" &&
      intent.idempotencyKey &&
      intent.userId &&
      !intent.settled
  );
}

/**
 * Unsettled intents for one pay-session user (cd_uid_*).
 * Defaults to CONFIRM_UI_TTL_MS so reload cannot resurrect stale「確認中」.
 * @param {string} userId
 * @param {{ maxAgeMs?: number|null }} [opts] — pass `null` to skip age filter
 */
export function listUnsettledIntentsForUser(userId, opts = {}) {
  const uid = String(userId || "");
  if (!uid) return [];
  const maxAgeMs =
    opts.maxAgeMs === null
      ? null
      : Number.isFinite(opts.maxAgeMs)
        ? opts.maxAgeMs
        : CONFIRM_UI_TTL_MS;
  const now = Date.now();
  return listUnsettledIntents().filter((i) => {
    if (String(i.userId) !== uid) return false;
    if (maxAgeMs == null) return true;
    return intentWithinAge(i, maxAgeMs, now);
  });
}

/**
 * Persist purchase intent before calling OPCPay purchase().
 */
export function saveIntent(intent) {
  const data = readJson(intentsPath(), { intents: {} });
  const key = `${intent.userId}::${intent.idempotencyKey}`;
  data.intents[key] = {
    ...intent,
    updatedAt: new Date().toISOString(),
  };
  writeJson(intentsPath(), data);
  return data.intents[key];
}

/**
 * Server-side Deep ledger credit (USD under the hood).
 * @param {string} userId
 * @param {number} deep
 * @param {string} idempotencyKey
 */
export function creditDeep(userId, deep, idempotencyKey) {
  const data = readJson(creditsPath(), { users: {}, creditedKeys: {} });
  if (data.creditedKeys[idempotencyKey]) {
    return {
      already: true,
      credit: data.creditedKeys[idempotencyKey],
      balanceDeep: data.users[userId]?.deep || 0,
      balanceUsd: data.users[userId]?.usd || 0,
    };
  }
  const usd = Number(deep) * 0.1;
  const row = data.users[userId] || { deep: 0, usd: 0 };
  row.deep = Math.round((row.deep + Number(deep) + Number.EPSILON) * 100) / 100;
  row.usd = Math.round((row.usd + usd + Number.EPSILON) * 100) / 100;
  row.updatedAt = new Date().toISOString();
  data.users[userId] = row;
  data.creditedKeys[idempotencyKey] = {
    userId,
    deep: Number(deep),
    usd,
    at: new Date().toISOString(),
  };
  writeJson(creditsPath(), data);
  return {
    already: false,
    credit: data.creditedKeys[idempotencyKey],
    balanceDeep: row.deep,
    balanceUsd: row.usd,
  };
}

export function getCreditBalance(userId) {
  const data = readJson(creditsPath(), { users: {} });
  const row = data.users[userId] || { deep: 0, usd: 0 };
  return { deep: row.deep || 0, usd: row.usd || 0 };
}

/**
 * User-id aliases for finance / credit lookups.
 * @param {string|number} userId
 * @returns {Set<string>}
 */
export function userIdAliases(userId) {
  const aliases = new Set();
  const apiId = toNewApiUserId(userId);
  if (apiId) {
    aliases.add(apiId);
    aliases.add(`cd_uid_${apiId}`);
  }
  const raw = String(userId || "").trim();
  if (raw) aliases.add(raw);
  return aliases;
}

/**
 * Cumulative **paid** Deep from OPCPay + Stripe finance orders only.
 * Excludes welcome / signup-invite / redeem / bonus ledger rows.
 * @param {string|number} userId
 * @returns {number}
 */
export function paidCumulativeDeep(userId) {
  const aliases = userIdAliases(userId);
  if (!aliases.size) return 0;
  let deep = 0;
  for (const o of listOrders()) {
    if (!aliases.has(String(o.userId || ""))) continue;
    if (String(o.status || "").toLowerCase() !== "paid") continue;
    const rail = String(o.rail || "").toLowerCase();
    if (rail !== "opcpay" && rail !== "stripe") continue;
    const d = Number(o.deep) || 0;
    if (d > 0) deep += d;
  }
  return Math.round((deep + Number.EPSILON) * 100) / 100;
}

/**
 * Cumulative top-up USD for a New API / pay-session user.
 * Prefers paid-rail Deep×0.1; falls back to full credit ledger max
 * (legacy invite progress — prefer paidCumulativeDeep for gates).
 * @param {string|number} userId
 */
export function cumulativeTopupUsd(userId) {
  // Invite progress / friend status: paid rails only (Deep × 0.1 USD).
  // Welcome / promo / bonuses never count.
  const paidDeep = paidCumulativeDeep(userId);
  return Math.round((paidDeep * 0.1 + Number.EPSILON) * 100) / 100;
}

/**
 * On PAID: credit sidecar ledger + New API wallet + invite free-card grant (idempotent).
 * Shared by OPCPay transactionQuery and Stripe checkout.session.completed.
 * @param {{
 *   userId: string,
 *   idempotencyKey: string,
 *   intent?: object,
 *   transaction?: object,
 *   rail?: "opcpay"|"stripe",
 *   deep?: number,
 *   gross?: number,
 *   packId?: string,
 *   tradeNo?: string,
 *   checkoutSessionId?: string,
 *   note?: string,
 * }} ctx
 */
export async function settlePaid(ctx) {
  const intent = ctx.intent || getIntent(ctx.userId, ctx.idempotencyKey);
  const rail =
    ctx.rail === "stripe" || intent?.rail === "stripe" ? "stripe" : "opcpay";
  const option = intent?.chargingOption || {};
  const deep =
    ctx.deep ??
    intent?.deep ??
    deepFromChargingOption(option) ??
    null;
  if (deep == null || !(deep > 0)) {
    return {
      ok: false,
      error: "cannot_resolve_deep_from_sku",
      intent,
    };
  }
  let gross =
    ctx.gross ??
    intent?.gross ??
    (option.price != null ? Number(option.price) : null) ??
    null;
  if (gross == null && rail === "stripe") {
    // Match Checkout: deep × 0.1 × 1.03 (customer markup).
    gross = Math.round((Number(deep) * 0.1 * 1.03 + Number.EPSILON) * 100) / 100;
  }
  if (gross == null) {
    return { ok: false, error: "cannot_resolve_gross", intent };
  }

  // Local ledger + New API under exclusive lock + reserved/ambiguous fence.
  // On lock timeout / ambiguous / New API failure: do NOT mark settled/PAID.
  const creditTag =
    rail === "stripe"
      ? `stripe:${ctx.idempotencyKey}`
      : `opcpay:${ctx.idempotencyKey}`;
  const fenced = await fencedPaidSkuNewApiCredit({
    userId: ctx.userId,
    deep,
    creditTag,
    applyLocalCredit: () => creditDeep(ctx.userId, deep, ctx.idempotencyKey),
  });
  const credit = fenced.credit;
  const newApiCredit = fenced.newApiCredit;
  if (!fenced.ok || !newApiCredit?.ok) {
    return {
      ok: false,
      error: newApiCredit?.error || "newapi_credit_pending",
      retryable:
        Boolean(newApiCredit?.retryable) ||
        newApiCredit?.error === "in_flight",
      needs_manual: Boolean(newApiCredit?.needs_manual),
      deep,
      gross,
      rail,
      credit,
      newApiCredit,
      settled: false,
    };
  }

  const apiUserId = toNewApiUserId(ctx.userId);
  const program = readInviteProgram();
  const orderIdPreview = `${
    rail === "stripe" ? "ord_stripe_" : "ord_opc_"
  }${ctx.idempotencyKey}`.slice(0, 64);
  const defaultNote =
    rail === "stripe"
      ? "Stripe Checkout checkout.session.completed"
      : "OPCPay PAID via transactionQuery";

  // Serialize crossing math + appendOrder under invite-ladder lock so concurrent
  // settles for the same user see each other's orders (combined ≥30/≥50).
  let paidBeforeDeep;
  let paidAfterDeep;
  let order;
  try {
    ({ paidBeforeDeep, paidAfterDeep, order } =
      await mutateInviteLadderLockedAsync(
        async () => {
          const existing = listOrders().find(
            (o) =>
              o.idempotencyKey === ctx.idempotencyKey &&
              String(o.status || "").toLowerCase() === "paid"
          );
          const cumulative = paidCumulativeDeep(ctx.userId);
          let before;
          let after;
          if (existing) {
            // Order already in ledger — never double-add this payment's deep
            const orderDeep = Number(existing.deep) || Number(deep) || 0;
            after = cumulative;
            before = Math.max(
              0,
              Math.round((after - orderDeep + Number.EPSILON) * 100) / 100
            );
          } else {
            before = cumulative;
            after =
              Math.round((before + Number(deep) + Number.EPSILON) * 100) / 100;
          }
          const nextOrder =
            existing ||
            appendOrder(
              buildFinanceOrder({
                id: orderIdPreview,
                deep,
                gross,
                rail,
                currency: rail === "stripe" ? "USD" : "CNY",
                packId: ctx.packId || intent?.packId || null,
                status: "paid",
                userId: ctx.userId,
                idempotencyKey: ctx.idempotencyKey,
                tradeNo: ctx.tradeNo || ctx.transaction?.trade_no || null,
                checkoutSessionId:
                  ctx.checkoutSessionId || intent?.checkoutSessionId || null,
                skuId: intent?.skuId || option.sku_id || null,
                note: ctx.note || defaultNote,
                createdAt: credit?.credit?.at || new Date().toISOString(),
              })
            );
          return {
            paidBeforeDeep: before,
            paidAfterDeep: after,
            order: nextOrder,
          };
        },
        { timeoutMs: CREDIT_TIMEOUT_MS + 30_000 }
      ));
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
        deep,
        gross,
        rail,
        credit,
        newApiCredit,
        settled: false,
      };
    }
    throw e;
  }

  // Invite ladder BEFORE intent PAID — retryable outcomes leave webhook unsettled.
  let inviteGrant = null;
  let inviteLadder = null;
  let inviteeBonus = null;
  if (apiUserId) {
    let inviterUserId = null;
    const resolved = await resolveInviterId(apiUserId);
    if (resolved && typeof resolved === "object" && resolved.error) {
      // Transient New API resolve — do not mark PAID without a chance to qualify
      inviteGrant = {
        ok: false,
        error: resolved.error,
        retryable: true,
        reason: "resolve_inviter_failed",
      };
      inviteLadder = {
        ok: false,
        error: resolved.error || "resolve_failed",
        retryable: true,
        reason: "resolve_inviter_failed",
      };
    } else {
      inviterUserId = resolved;
      // Kyle D3: grantOnFirstTopup no-ops when hitCardEnabled=false
      inviteGrant = grantOnFirstTopup({
        inviteeUserId: apiUserId,
        inviterUserId,
        cumulativeDeep: paidAfterDeep,
        paidBeforeDeep,
        paidAfterDeep,
        requireCross: true,
        deepThisTopup: deep,
        program,
      });
      inviteLadder = await grantInviteLadderOnSettle({
        inviteeUserId: apiUserId,
        inviterUserId,
        paidBeforeDeep,
        paidAfterDeep,
        orderId: order?.id || orderIdPreview,
        program,
      });
      inviteeBonus = inviteLadder?.inviteeGrant || inviteLadder;
    }
  }

  const inviteRetryable = isInviteSettleRetryable(inviteLadder);
  if (inviteRetryable) {
    // Wallet fenced done + order may exist — retry won't double New API / deep.
    return {
      ok: false,
      error: inviteLadder.error || "in_flight",
      reason: inviteLadder.reason || "invite_qualify_pending",
      retryable: true,
      deep,
      gross,
      rail,
      credit,
      order,
      newApiCredit,
      inviteGrant,
      inviteLadder,
      inviteeBonus,
      paidBeforeDeep,
      paidAfterDeep,
      settled: false,
    };
  }

  if (intent) {
    saveIntent({
      ...intent,
      settled: true,
      settledAt: new Date().toISOString(),
      status: "PAID",
      rail,
    });
  }

  let firstTopupBonus = null;
  if (apiUserId) {
    // Organic first-topup bonus stays ≥50 (not successMinDeep=30)
    if (program.organicFirstTopupBonusEnabled !== false) {
      firstTopupBonus = await grantFirstTopupBonus({
        userId: apiUserId,
        paidBeforeDeep,
        paidAfterDeep,
        minDeep: Number(program.organicFirstTopupMinDeep) || 50,
        deep:
          Number(program.organicFirstTopupDeep) ||
          Number(program.firstTopupBonusDeep) ||
          10,
      });
    } else {
      firstTopupBonus = { ok: false, error: "organic_disabled" };
    }
  }

  return {
    ok: true,
    deep,
    gross,
    rail,
    credit,
    order,
    newApiCredit,
    inviteGrant,
    inviteLadder,
    inviteeBonus,
    firstTopupBonus,
    paidBeforeDeep,
    paidAfterDeep,
    pageReturnIsNotPaid: rail === "opcpay",
  };
}

/**
 * Only terminal invite outcomes may settle PAID without a fresh qualification.
 * Transient resolve / pending_risk / lock → webhook must retry.
 */
function isInviteSettleRetryable(inviteLadder) {
  if (!inviteLadder || inviteLadder.ok !== false) return false;
  if (inviteLadder.retryable === true) return true;
  if (
    inviteLadder.error === "in_flight" ||
    inviteLadder.reason === "lock_busy"
  ) {
    return true;
  }
  if (inviteLadder.reason === "pending_risk") return true;
  if (
    inviteLadder.reason === "resolve_inviter_failed" ||
    inviteLadder.error === "resolve_failed"
  ) {
    return true;
  }
  return false;
}
