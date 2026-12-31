/**
 * Persistent purchase intents + admin finance orders (JSON files).
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { buildFinanceOrder, deepFromChargingOption, stripeChargeHkd } from "./finance.js";
import { grantOnFirstTopup, toNewApiUserId } from "./free-cards.js";
import { resolveInviterId } from "./newapi.js";
import { grantFirstTopupBonus } from "./first-topup-bonus.js";
import { readInviteProgram, REWARD_REBATE_COMMISSION } from "./invite-program.js";
import { recordCommissionForOrder } from "./invite-commission.js";
import { getRelation } from "./invite-ladder.js";
import {
  grantInviteLadderOnSettle,
  fencedPaidSkuNewApiCredit,
  CREDIT_TIMEOUT_MS,
  enqueueCrossingQualifyOutbox,
  processPendingCrossingQualifyOutboxes,
  markCrossingOutboxDone,
  pickInviterAfterResolve,
} from "./invite-qualify.js";
import { mutateInviteLadderLockedAsync } from "./invite-ladder-store.js";
import { crossesPaidThreshold } from "./first-topup-bonus.js";
import { patchOutboxPayload } from "./invite-outbox.js";
import { isSafeToken, requireSafeToken, scrubToken } from "./order-id-validate.js";
import { readRefunds, refundedDeep } from "./refunds.js";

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
  const codeCheck = requireSafeToken(input.code, "code");
  if (!userId) {
    return { ok: false, error: "user_id_and_code_required" };
  }
  if (!codeCheck.ok) {
    return { ok: false, error: codeCheck.error || "code_invalid" };
  }
  const code = codeCheck.value;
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
              : rail.startsWith("invite")
                ? "invite_reward"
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
  const XSSISH = /[<>]|onload|onerror|javascript:/i;
  const rawRedeem = o.redeemCode != null ? String(o.redeemCode) : "";
  const safeRedeem = rawRedeem && isSafeToken(rawRedeem) ? rawRedeem : "";
  const rawId = String(o.id || o.idempotencyKey || "");
  // Charset gate belongs on write. On read, only neutralize XSS-ish payloads —
  // keep legitimate long/server ids (e.g. ord_opc_<key>) unchanged for support match.
  let displayId;
  if (method === "redeem" && safeRedeem) {
    displayId = safeRedeem;
  } else if (method === "redeem" && rawRedeem && XSSISH.test(rawRedeem)) {
    displayId = String(o.id || "redeem_sanitized");
  } else if (XSSISH.test(rawId)) {
    displayId = scrubToken(rawId, "ord").value;
  } else {
    displayId = rawId;
  }
  const safeHttps = (raw) => {
    if (typeof raw !== "string") return null;
    const s = raw.trim();
    if (!s) return null;
    try {
      const u = new URL(s);
      return u.protocol === "https:" ? u.toString() : null;
    } catch {
      return null;
    }
  };
  return {
    id: displayId,
    method,
    amountUsd: Number(o.usdLedger != null ? o.usdLedger : Number(o.deep || 0) * 0.1) || 0,
    deep: Number(o.deep) || 0,
    gross: o.gross != null && Number.isFinite(Number(o.gross)) ? Number(o.gross) : null,
    currency: o.currency ? String(o.currency) : method === "stripe" ? "HKD" : "CNY",
    invoiceId: o.invoiceId ? String(o.invoiceId) : null,
    hostedInvoiceUrl: safeHttps(o.hostedInvoiceUrl),
    invoicePdfUrl: safeHttps(o.invoicePdfUrl),
    receiptUrl: safeHttps(o.receiptUrl),
    status,
    createdAt: o.createdAt || new Date().toISOString(),
    note:
      o.note && !XSSISH.test(String(o.note))
        ? String(o.note)
        : method === "redeem" && safeRedeem
          ? `兌換碼 ${safeRedeem}`
          : method === "redeem"
            ? "兌換碼 [sanitized]"
            : "",
    idempotencyKey: o.idempotencyKey || undefined,
    redeemCode: safeRedeem || undefined,
  };
}

function safeVoucherUrl(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function normalizeVouchers(v = {}) {
  return {
    invoiceId: typeof v.invoiceId === "string" && v.invoiceId.trim() ? v.invoiceId.trim() : null,
    hostedInvoiceUrl: safeVoucherUrl(v.hostedInvoiceUrl),
    invoicePdfUrl: safeVoucherUrl(v.invoicePdfUrl),
    receiptUrl: safeVoucherUrl(v.receiptUrl),
  };
}

/**
 * Backfill Stripe invoice / receipt voucher fields onto an existing order row.
 * Matches by checkoutSessionId, invoiceId, idempotencyKey, or order id.
 */
export function attachOrderVouchers(match = {}, vouchers = {}) {
  const norm = normalizeVouchers(vouchers);
  if (!norm.invoiceId && !norm.hostedInvoiceUrl && !norm.invoicePdfUrl && !norm.receiptUrl) {
    return null;
  }
  const data = readJson(ordersPath(), { orders: [] });
  const orders = Array.isArray(data.orders) ? data.orders : [];
  let updated = null;
  for (const o of orders) {
    const hit =
      (match.id && o.id === match.id) ||
      (match.idempotencyKey && o.idempotencyKey === match.idempotencyKey) ||
      (match.checkoutSessionId && o.checkoutSessionId === match.checkoutSessionId) ||
      (match.invoiceId && o.invoiceId === match.invoiceId);
    if (!hit) continue;
    let changed = false;
    for (const k of ["invoiceId", "hostedInvoiceUrl", "invoicePdfUrl", "receiptUrl"]) {
      if (norm[k] && o[k] !== norm[k]) {
        o[k] = norm[k];
        changed = true;
      }
    }
    if (changed) updated = o;
  }
  if (updated) {
    writeJson(ordersPath(), { orders, updatedAt: new Date().toISOString() });
  }
  return updated;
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

export function intentRail(intent) {
  return intent?.rail === "stripe" ? "stripe" : "opcpay";
}

/** Whether an intent is an OPCPay purchase that transactionQuery may settle. */
export function isOpcPayIntent(intent) {
  return Boolean(intent) && intentRail(intent) === "opcpay" && intent.kind !== "consume";
}

const INTENT_FIXED = ["userId", "idempotencyKey", "skuId", "packId", "deep", "gross", "chargingOption", "kind", "createdAt"];

/** The field on which a reused purchase key disagrees with the stored intent, or null. */
export function intentMismatch(stored, next) {
  if (!stored) return null;
  if (intentRail(stored) !== intentRail(next)) return "rail";
  for (const k of ["skuId", "packId", "kind"]) {
    if ((stored[k] ?? null) !== (next[k] ?? null)) return k;
  }
  return null;
}

/** Whether another user already holds this purchase key. */
export function intentKeyTaken(userId, idempotencyKey) {
  const data = readJson(intentsPath(), { intents: {} });
  const suffix = `::${idempotencyKey}`;
  const own = `${userId}${suffix}`;
  if (Object.keys(data.intents || {}).some((k) => k !== own && k.endsWith(suffix))) return true;
  const aliases = userIdAliases(userId);
  return listOrders().some((o) => o.idempotencyKey === idempotencyKey && !aliases.has(String(o.userId || "")));
}

/**
 * Persist purchase intent before calling OPCPay purchase().
 * Once created, an intent keeps its rail, SKU, pack, and amounts.
 */
export function saveIntent(intent) {
  const data = readJson(intentsPath(), { intents: {} });
  const key = `${intent.userId}::${intent.idempotencyKey}`;
  const stored = data.intents[key];
  let next = intent;
  if (stored) {
    const field = intentMismatch(stored, intent);
    if (field) throw Object.assign(new Error("sku_mismatch"), { status: 409, code: "sku_mismatch", field });
    next = { ...stored, ...intent, rail: stored.rail ?? intent.rail };
    for (const k of INTENT_FIXED) {
      if (k in stored) next[k] = stored[k];
      else delete next[k];
    }
    if (next.rail === undefined) delete next.rail;
    if (stored.settled) {
      next.settled = true;
      next.settledAt = stored.settledAt;
      next.status = stored.status;
    }
  }
  data.intents[key] = {
    ...next,
    updatedAt: new Date().toISOString(),
  };
  writeJson(intentsPath(), data);
  return data.intents[key];
}

function clearPendingBonus(userId, idempotencyKey) {
  const cur = getIntent(userId, idempotencyKey);
  if (cur?.pendingFirstTopupBonus) saveIntent({ ...cur, pendingFirstTopupBonus: null });
}

/** Retries first top-up bonuses that hit a transient failure after settlement. */
export async function retryPendingFirstTopupBonuses({ limit = 8, now = Date.now() } = {}) {
  const data = readJson(intentsPath(), { intents: {} });
  const due = Object.values(data.intents || {})
    .filter((i) => i?.settled && i.pendingFirstTopupBonus && now - (Date.parse(i.settledAt) || 0) <= SETTLE_RECOVER_MAX_AGE_MS)
    .slice(0, limit);
  let granted = 0;
  for (const i of due) {
    try {
      const r = await grantFirstTopupBonus(i.pendingFirstTopupBonus);
      if (r?.ok) granted += 1;
      if (!r?.retryable) clearPendingBonus(i.userId, i.idempotencyKey);
    } catch {
      // Try again on the next run.
    }
  }
  return { checked: due.length, granted };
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
  const refunds = readRefunds();
  for (const o of listOrders()) {
    if (!aliases.has(String(o.userId || ""))) continue;
    if (String(o.status || "").toLowerCase() !== "paid") continue;
    const rail = String(o.rail || "").toLowerCase();
    if (rail !== "opcpay" && rail !== "stripe") continue;
    const d = (Number(o.deep) || 0) - refundedDeep(o, refunds);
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
  const intent = getIntent(ctx.userId, ctx.idempotencyKey) || ctx.intent;
  const rail = ctx.rail ? (ctx.rail === "stripe" ? "stripe" : "opcpay") : intentRail(intent);
  if (intent && (intentRail(intent) !== rail || intent.kind === "consume")) {
    return { ok: false, error: "rail_mismatch", rail, settled: false };
  }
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
    gross = stripeChargeHkd(Number(deep));
  }
  const voucherFields = normalizeVouchers({
    invoiceId: ctx.invoiceId ?? ctx.vouchers?.invoiceId,
    hostedInvoiceUrl: ctx.hostedInvoiceUrl ?? ctx.vouchers?.hostedInvoiceUrl,
    invoicePdfUrl: ctx.invoicePdfUrl ?? ctx.vouchers?.invoicePdfUrl,
    receiptUrl: ctx.receiptUrl ?? ctx.vouchers?.receiptUrl,
  });
  if (gross == null) {
    return { ok: false, error: "cannot_resolve_gross", intent };
  }

  // Local ledger + New API under exclusive lock + reserved/ambiguous fence.
  // On lock timeout / ambiguous / New API failure: do NOT mark settled/PAID.
  const owner = toNewApiUserId(ctx.userId) || ctx.userId;
  const other = rail === "stripe" ? "opcpay" : "stripe";
  const creditTag = `${rail}:${owner}:${ctx.idempotencyKey}`;
  const legacyCredit = readJson(creditsPath(), { creditedKeys: {} }).creditedKeys?.[ctx.idempotencyKey];
  const legacyOwned = !legacyCredit || userIdAliases(ctx.userId).has(String(legacyCredit.userId || ""));
  const priorTags = [`${other}:${owner}:${ctx.idempotencyKey}`];
  if (legacyOwned) priorTags.push(`${rail}:${ctx.idempotencyKey}`, `${other}:${ctx.idempotencyKey}`);
  const fenced = await fencedPaidSkuNewApiCredit({
    userId: ctx.userId,
    deep,
    creditTag,
    priorTags,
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
  const minInviteDeep = Number(program.successMinDeep) || 30;

  // Round-14: under lock — crossing SNAPSHOT on order + durable qualify outbox.
  // Wallet already OK → appendOrder → then PAID (invite never blocks payment).
  let paidBeforeDeep;
  let paidAfterDeep;
  let order;
  let crossingOutbox = null;
  try {
    ({ paidBeforeDeep, paidAfterDeep, order, crossingOutbox } =
      await mutateInviteLadderLockedAsync(
        async () => {
          const existing = listOrders().find(
            (o) =>
              o.idempotencyKey === ctx.idempotencyKey &&
              String(o.status || "").toLowerCase() === "paid"
          );
          let before;
          let after;
          const snap = existing?.inviteCrossingSnapshot;
          if (snap && snap.paidAfterDeep != null) {
            // Frozen at first append — never poison with later packs
            before = Number(snap.paidBeforeDeep) || 0;
            after = Number(snap.paidAfterDeep) || 0;
          } else if (existing) {
            const cumulative = paidCumulativeDeep(ctx.userId);
            const orderDeep = Number(existing.deep) || Number(deep) || 0;
            after = cumulative;
            before = Math.max(
              0,
              Math.round((after - orderDeep + Number.EPSILON) * 100) / 100
            );
          } else {
            const cumulative = paidCumulativeDeep(ctx.userId);
            before = cumulative;
            after =
              Math.round((before + Number(deep) + Number.EPSILON) * 100) / 100;
          }
          const snapshot = {
            paidBeforeDeep: before,
            paidAfterDeep: after,
            deep: Number(deep),
            at: new Date().toISOString(),
          };
          let nextOrder = existing;
          if (!existing) {
            nextOrder = appendOrder(
              buildFinanceOrder({
                id: orderIdPreview,
                deep,
                gross,
                rail,
                currency: rail === "stripe" ? "HKD" : "CNY",
                packId: ctx.packId || intent?.packId || null,
                status: "paid",
                userId: ctx.userId,
                idempotencyKey: ctx.idempotencyKey,
                tradeNo: ctx.tradeNo || ctx.transaction?.trade_no || null,
                checkoutSessionId:
                  ctx.checkoutSessionId || intent?.checkoutSessionId || null,
                skuId: intent?.skuId || option.sku_id || null,
                invoiceId: voucherFields.invoiceId,
                hostedInvoiceUrl: voucherFields.hostedInvoiceUrl,
                invoicePdfUrl: voucherFields.invoicePdfUrl,
                receiptUrl: voucherFields.receiptUrl,
                note: ctx.note || defaultNote,
                createdAt: credit?.credit?.at || new Date().toISOString(),
                inviteCrossingSnapshot: snapshot,
              })
            );
          } else {
            let dirty = false;
            const data = readJson(ordersPath(), { orders: [] });
            const orders = Array.isArray(data.orders) ? data.orders : [];
            for (const o of orders) {
              if (o.idempotencyKey === ctx.idempotencyKey) {
                if (!existing.inviteCrossingSnapshot) {
                  o.inviteCrossingSnapshot = snapshot;
                  dirty = true;
                }
                for (const k of ["invoiceId", "hostedInvoiceUrl", "invoicePdfUrl", "receiptUrl"]) {
                  if (voucherFields[k] && o[k] !== voucherFields[k]) {
                    o[k] = voucherFields[k];
                    dirty = true;
                  }
                }
                nextOrder = o;
              }
            }
            if (dirty) {
              writeJson(ordersPath(), {
                orders,
                updatedAt: new Date().toISOString(),
              });
            } else {
              nextOrder = existing;
            }
          }
          let obx = null;
          if (
            apiUserId &&
            crossesPaidThreshold({
              paidBeforeDeep: before,
              paidAfterDeep: after,
              minDeep: minInviteDeep,
            })
          ) {
            obx = enqueueCrossingQualifyOutbox({
              inviteeId: apiUserId,
              orderId: nextOrder?.id || orderIdPreview,
              paidBeforeDeep: before,
              paidAfterDeep: after,
              deep,
              idempotencyKey: ctx.idempotencyKey,
              inviterId: null,
            });
          }
          return {
            paidBeforeDeep: before,
            paidAfterDeep: after,
            order: { ...nextOrder, inviteCrossingSnapshot: snapshot },
            crossingOutbox: obx,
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

  const bonusOpts = apiUserId && program.organicFirstTopupBonusEnabled !== false ? {
    userId: apiUserId,
    paidBeforeDeep,
    paidAfterDeep,
    minDeep: Number(program.organicFirstTopupMinDeep) || 50,
    deep:
      Number(program.organicFirstTopupDeep) ||
      Number(program.firstTopupBonusDeep) ||
      10,
    relatedOrderId: order?.id || orderIdPreview || null,
  } : null;
  const bonusDue = Boolean(bonusOpts && crossesPaidThreshold({ paidBeforeDeep, paidAfterDeep, minDeep: bonusOpts.minDeep }));

  // Payment settled when wallet + order OK — invite is best-effort / outbox.
  if (intent) {
    saveIntent({
      ...intent,
      settled: true,
      settledAt: new Date().toISOString(),
      status: "PAID",
      rail,
      pendingFirstTopupBonus: bonusDue ? bonusOpts : null,
      inviteCrossingSnapshot: {
        paidBeforeDeep,
        paidAfterDeep,
        deep: Number(deep),
      },
    });
  }

  // Organic ≥50 independent of invite retryable (uses SNAPSHOT only)
  let firstTopupBonus = null;
  if (apiUserId) {
    if (bonusOpts) {
      firstTopupBonus = await grantFirstTopupBonus(bonusOpts);
      if (intent && bonusDue && !firstTopupBonus?.retryable) clearPendingBonus(ctx.userId, ctx.idempotencyKey);
    } else {
      firstTopupBonus = { ok: false, error: "organic_disabled" };
    }
  }

  // Invite ladder from SNAPSHOT (outbox durable if this attempt fails)
  let inviteGrant = null;
  let inviteLadder = null;
  let inviteeBonus = null;
  if (apiUserId) {
    let inviterUserId = null;
    const resolved = await resolveInviterId(apiUserId);
    const payloadInviter = crossingOutbox?.payload?.inviter_id || null;
    const picked = pickInviterAfterResolve(
      apiUserId,
      resolved,
      payloadInviter
    );
    if (picked.kind === "transient" || picked.kind === "hold") {
      const reason =
        picked.kind === "hold"
          ? picked.reason || "pending_risk"
          : "resolve_inviter_failed";
      // Persist known inviter on outbox for later (e.g. after risk clears)
      if (crossingOutbox?.id && picked.inviterId) {
        patchOutboxPayload(crossingOutbox.id, {
          inviter_id: String(picked.inviterId),
        });
      }
      inviteGrant = {
        ok: false,
        error: picked.error || reason,
        retryable: true,
        reason,
      };
      inviteLadder = {
        ok: false,
        error: picked.error || reason,
        retryable: true,
        reason,
        crossing_outbox_id: crossingOutbox?.id || null,
      };
      // Keep crossing outbox pending — never mark done on hold/transient
    } else if (picked.kind === "organic") {
      // True organic: remote null + no local relation + no payload inviter
      markCrossingOutboxDone(apiUserId, order?.id || orderIdPreview);
      inviteGrant = {
        ok: false,
        error: "INVITE_NOT_ELIGIBLE",
        reason: "organic",
        retryable: false,
      };
      inviteLadder = {
        ok: false,
        error: "INVITE_NOT_ELIGIBLE",
        reason: "organic",
        retryable: false,
        crossing_outbox_id: crossingOutbox?.id || null,
      };
    } else {
      inviterUserId = picked.inviterId;
      // Persist inviter onto crossing outbox for later scanners
      if (crossingOutbox?.id && inviterUserId) {
        patchOutboxPayload(crossingOutbox.id, {
          inviter_id: String(inviterUserId),
        });
      }
      if (program.activeType === REWARD_REBATE_COMMISSION) {
        const rel = getRelation(apiUserId);
        const comm = recordCommissionForOrder({
          inviterId: inviterUserId,
          inviteeId: apiUserId,
          orderId: order?.id || orderIdPreview,
          sourceKind: "topup",
          baseDeep: Number(deep),
          boundAt: rel?.created_at || rel?.bound_at || null,
          program,
        });
        markCrossingOutboxDone(apiUserId, order?.id || orderIdPreview);
        inviteGrant = {
          ok: Boolean(comm?.ok),
          mode: REWARD_REBATE_COMMISSION,
          commission: comm?.commission || null,
          already: Boolean(comm?.already),
          skipped: Boolean(comm?.skipped),
          reason: comm?.reason || null,
        };
        inviteLadder = {
          ok: Boolean(comm?.ok),
          mode: REWARD_REBATE_COMMISSION,
          commission: comm?.commission || null,
          crossing_outbox_id: crossingOutbox?.id || null,
          inviter_source: picked.source || null,
        };
        if (Number(program.rebateInviteeBonusDeep) > 0) {
          const { grantInviteeFirstTopupReward } = await import("./invitee-topup-reward.js");
          inviteeBonus = await grantInviteeFirstTopupReward({
            inviteeUserId: apiUserId,
            inviterUserId,
            paidBeforeDeep,
            paidAfterDeep,
            deep: Number(program.rebateInviteeBonusDeep),
            program,
          });
        }
      } else {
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
          confirmedOrganic: false,
        });
        inviteeBonus = inviteLadder?.inviteeGrant || inviteLadder;
        if (inviteLadder) {
          inviteLadder.crossing_outbox_id = crossingOutbox?.id || null;
          inviteLadder.inviter_source = picked.source || null;
        }
      }
    }
  }

  // Round-15: after PAID, opportunistically drain due crossing outboxes
  // (periodic settle-recover also calls processPendingCrossingQualifyOutboxes).
  let crossingRecover = null;
  try {
    crossingRecover = await processPendingCrossingQualifyOutboxes({
      limit: 8,
      program,
    });
  } catch {
    crossingRecover = { ok: false, error: "crossing_recover_failed" };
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
    settled: true,
    crossingOutbox,
    crossingRecover,
    pageReturnIsNotPaid: rail === "opcpay",
  };
}
