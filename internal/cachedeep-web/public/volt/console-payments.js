/**
 * CacheDeep console payment adapters.
 * Live: redeem codes, admin credit, OPCPay Deep top-up, Stripe Checkout via /api/pay/*.
 */

import { deepToUsd, formatDeep } from "./currency.js?v=deep-01";
import { t } from "./i18n.js?v=v7-18";
import {
  ensureAccessToken,
  loadApiSession,
} from "./console-api.js?v=passes-01";
import { stripeChargeHkd, stripeChargeUsd, stripeChargeCny, STRIPE_FEE_DEFAULTS } from "./finance-constants.js?v=v7-11";

/** @typedef {'pending'|'paid'|'failed'|'refunded'|'expired'|'stub'} OrderStatus */
/** @typedef {'redeem'|'admin_credit'|'stripe'|'opcpay'} PayMethod */

/**
 * @typedef {object} CreditOrder
 * @property {string} id
 * @property {PayMethod} method
 * @property {number} amountUsd
 * @property {OrderStatus} status
 * @property {string} createdAt
 * @property {string} [note]
 * @property {number} [deep]
 * @property {string} [idempotencyKey]
 * @property {string} [skuId]
 */

export const OPC_PAY_DOCS = "https://ai6666.com/opcpay/docs/";
export const OPC_PAY_HOME = "https://ai6666.com/opcpay/";
export const PAY_API = "/api/pay";
export const POLL_MIN_MS = 15_000;
/** Stop「確認中」poll / hide pending-purchases after this age (Kyle: 30m). */
export const OPC_CONFIRM_TTL_MS = 30 * 60 * 1000;
/** When confirmation poll ages out (do not claim unpaid). Resolved at call time via getter. */
export function opcConfirmTimeoutMsg() {
  return t("pay.timeout");
}
/** @deprecated use opcConfirmTimeoutMsg() — kept for older call sites */
export const OPC_CONFIRM_TIMEOUT_MSG = opcConfirmTimeoutMsg();

/**
 * @param {string} path
 * @param {RequestInit} [init]
 */
async function payFetch(path, init = {}) {
  const res = await fetch(`${PAY_API}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || data?.message || `pay_${res.status}`);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

/**
 * Claim welcome 1 Deep if register credit raced (idempotent no-op when already granted).
 * Server-side only — never invents balance in the browser.
 */
export async function claimWelcomeCredit() {
  try {
    const res = await fetch("/api/auth/welcome-credit", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

/**
 * Bind HttpOnly pay session to the authenticated New API identity (Bearer).
 * Client user_id/username are hints only; server rejects mismatches with 403.
 * @param {string|number|{ userId?: string|number, username?: string }} [_userOrOpts]
 */
export async function ensurePaySession(_userOrOpts) {
  const s = (await ensureAccessToken()) || loadApiSession();
  if (!s?.accessToken || !s?.userId) {
    const err = new Error("login_required");
    err.status = 401;
    throw err;
  }
  let hintUserId = String(s.userId);
  let hintUsername = String(s.username || "").trim();
  if (_userOrOpts != null && typeof _userOrOpts === "object") {
    if (_userOrOpts.userId != null && String(_userOrOpts.userId).trim()) {
      hintUserId = String(_userOrOpts.userId);
    }
    if (_userOrOpts.username) hintUsername = String(_userOrOpts.username).trim();
  } else if (_userOrOpts != null && String(_userOrOpts).trim()) {
    hintUsername = String(_userOrOpts).trim();
  }
  return payFetch("/session", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${s.accessToken}`,
      "New-Api-User": String(s.userId),
    },
    body: JSON.stringify({
      user_id: hintUserId || undefined,
      username: hintUsername || undefined,
    }),
  });
}

/** Clear HttpOnly pay cookie (best-effort; never blocks console logout). */
export async function clearPaySession() {
  try {
    await fetch(`${PAY_API}/session/logout`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {
    /* ignore */
  }
}

/** Live packs from product() — never invent SKUs. */
export async function fetchOpcPayProduct() {
  return payFetch("/product");
}

/**
 * Map live charging_options → UI packs (only mapped Deep).
 * @param {object} product
 */
export function packsFromProduct(product, stripeCfg = null) {
  const opts = Array.isArray(product?.charging_options)
    ? product.charging_options
    : [];
  const minStripeDeep = Number(stripeCfg?.minStripeDeep ?? STRIPE_FEE_DEFAULTS.minStripeDeep);
  return opts
    .map((o) => {
      const deep = o.cachedeep?.deep ?? o.quota_amount;
      if (!(deep > 0) || o.cachedeep?.mapped === false) return null;
      const d = Number(deep);
      return {
        skuId: o.sku_id,
        name: o.display_name || `${deep} Deep`,
        deep: d,
        cny: Number(o.price),
        currency: o.currency || "CNY",
        usdLedger: deepToUsd(d),
        chargeUsd: stripeChargeUsd(d, stripeCfg),
        chargeHkd: stripeChargeHkd(d, stripeCfg),
        chargeCny: stripeChargeCny(d, Number(o.price), stripeCfg),
        stripeEligible: d >= minStripeDeep,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.deep - b.deep);
}

/**
 * Start Alipay purchase. Page return is NOT paid.
 * @param {{ skuId: string, idempotencyKey?: string, callbackURL?: string }} opts
 */
export async function startOpcPayPurchase(opts) {
  const idempotencyKey =
    opts.idempotencyKey ||
    `purchase_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const headers = { "Idempotency-Key": idempotencyKey };
  // Prefer Next clean route; keep console.html fallback for legacy bookmarks.
  const defaultCallback = `${location.origin}/console?tab=credits&pay=return`;
  const data = await payFetch("/purchase", {
    method: "POST",
    headers,
    body: JSON.stringify({
      sku_id: opts.skuId,
      idempotency_key: idempotencyKey,
      callback_url: opts.callbackURL || defaultCallback,
    }),
  });
  const purchaseUrl = data.purchase_url || "";
  const purchaseQrCode =
    (typeof data.purchase_qr_code === "string" && data.purchase_qr_code.trim()) ||
    "";
  return {
    ...data,
    idempotencyKey: data.idempotency_key || idempotencyKey,
    purchaseUrl,
    purchaseQrCode,
    pageReturnIsNotPaid: true,
    pollMinMs: data.cachedeep?.poll_min_ms || POLL_MIN_MS,
    deep: data.cachedeep?.deep,
    grossCny: data.cachedeep?.gross_cny,
  };
}

/**
 * Open OPCPay purchase entry without blank/black navigation.
 * Desktop: prefer HTTPS purchase_qr_code (modal QR). Mobile: may deep-link alipays://.
 * Never assign location to alipays:// on the current tab.
 * @param {{ purchaseUrl?: string, purchaseQrCode?: string }} entry
 * @returns {{ openedApp: boolean, showQr: boolean, httpsUrl: string, deepLink: string }}
 */
export function resolvePurchaseEntry(entry) {
  const deepLink = String(entry?.purchaseUrl || "").trim();
  const qr = String(entry?.purchaseQrCode || "").trim();
  const isAlipays = /^alipays?:\/\//i.test(deepLink);
  const httpsFromQr = /^https?:\/\//i.test(qr) ? qr : "";
  const httpsFromUrl = /^https?:\/\//i.test(deepLink) ? deepLink : "";
  const httpsUrl = httpsFromQr || httpsFromUrl;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return {
    openedApp: Boolean(isMobile && isAlipays && deepLink),
    showQr: Boolean(httpsUrl || deepLink),
    httpsUrl,
    deepLink,
    isAlipays,
    isMobile,
  };
}

/**
 * Poll transactionQuery. On PAID, sidecar credits Deep + admin order.
 * @param {{ idempotencyKey: string }} opts
 */
export async function queryOpcPayTransaction(opts) {
  return payFetch("/transaction/query", {
    method: "POST",
    body: JSON.stringify({ idempotency_key: opts.idempotencyKey }),
  });
}

/**
 * Server-side unsettled OPCPay purchases for this pay session (resume after reload).
 */
export async function fetchPendingPurchases() {
  return payFetch("/pending-purchases");
}

export async function fetchPayBalance() {
  return payFetch("/balance");
}

/** Server free-card entitlements for the pay session user. */
export async function fetchFreeCards() {
  return payFetch("/free-cards");
}

/**
 * Referred friends (legacy Admin/reconcile). Console Invite must not call this.
 * @deprecated OpenAPI — stop using on Invite console page.
 */
export async function fetchInvitees() {
  return payFetch("/invitees");
}

/** Activate a held 命中換存卡 (POST /free-cards/:id/activate). */
export async function activateFreeCard(cardId) {
  return payFetch(`/free-cards/${encodeURIComponent(cardId)}/activate`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** Public invite program config (active reward type, thresholds). */
export async function fetchInviteProgram() {
  return payFetch("/invite-program");
}

/** Ladder console summary — only success_count / next_tier_remaining / invite_link / sync_state. */
export async function fetchInviteSummary() {
  return payFetch("/invite/summary");
}

/** Re-queue dead outbox for self and return fresh summary. */
export async function retryInviteSummary() {
  return payFetch("/invite/summary/retry", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** Commission ledger rows for the signed-in inviter (privacy-masked). */
export async function fetchInviteLedger(limit = 30, offset = 0) {
  return payFetch(`/invite/ledger?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
}

/** Bound friend list for the signed-in inviter (privacy-masked). */
export async function fetchInviteFriends(limit = 30, offset = 0) {
  return payFetch(`/invite/friends?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
}

/** Transfer mature pending commissions into the inviter's Deep balance. */
export async function claimInviteEarnings(idempotencyKey) {
  return payFetch("/invite/claim", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ idempotency_key: idempotencyKey }),
  });
}

/** Session finance + redeem rows for console「訂單紀錄」. */
export async function fetchPayOrders() {
  return payFetch("/orders");
}

/**
 * Map sidecar /api/pay/redeem errors → formal zh (never imply console logout
 * when only the pay cookie is missing).
 * @param {string} errCode
 * @param {string} [fallback]
 */
export function promoRedeemErrorMessage(errCode, fallback) {
  const messages = {
    already_redeemed: t("pay.redeem.used"),
    exhausted: t("pay.redeem.exhausted"),
    revoked: t("pay.redeem.revoked"),
    invalid_code: t("pay.redeem.invalid"),
    // Pay cookie missing ≠ console logout — avoid false「請先登入」.
    login_required: t("pay.session.invalid"),
    no_session: t("pay.session.invalid"),
    invalid_user: t("pay.bind.fail"),
    user_id_or_username_required: t("pay.bind.fail"),
  };
  return messages[errCode] || fallback || t("pay.redeem.fail");
}

/**
 * Redeem a sidecar shared promo (once per account).
 * Unknown codes return `{ ok:false, code:'not_promo' }` for New API fallback.
 * @param {string} code
 */
export async function redeemSharedPromo(code) {
  const key = String(code || "").trim();
  if (!key) return { ok: false, error: t("pay.redeem.empty"), code: "invalid_code" };
  try {
    const data = await payFetch("/redeem", {
      method: "POST",
      body: JSON.stringify({ code: key }),
    });
    const deep = Number(data?.deep) || 0;
    const creditUsd =
      Number(data?.credit ?? data?.deepUsd) > 0
        ? Number(data.credit ?? data.deepUsd)
        : deep * 0.1;
    return {
      ok: true,
      source: "promo",
      code: data?.code || key.toUpperCase(),
      deep,
      credit: creditUsd,
      deepUsd: creditUsd,
      quota: data?.quota,
      already: Boolean(data?.already),
      order: data?.order || null,
    };
  } catch (e) {
    const body = e?.body || {};
    const errCode = body.error || e.message || "redeem_failed";
    return {
      ok: false,
      error: promoRedeemErrorMessage(errCode, body.message || e.message),
      code: errCode,
      status: e.status,
      body,
    };
  }
}

/**
 * Persist a successful New API 兌換碼 into sidecar order history.
 * @param {{ code: string, creditUsd: number, deep?: number, quota?: number }} opts
 */
export async function recordRedeemOrder(opts) {
  return payFetch("/redeem-record", {
    method: "POST",
    body: JSON.stringify({
      code: opts.code,
      credit_usd: opts.creditUsd,
      deep: opts.deep,
      quota: opts.quota,
    }),
  });
}

/**
 * @deprecated Prefer redeemTopupCode from console-api.js (live New API wallet credit).
 * Kept as sync stub for any leftover callers — always fails closed.
 * @param {{ code: string, balance: number }} ctx
 */
export function redeemCode(ctx) {
  const code = String(ctx.code || "").trim();
  if (!code) return { ok: false, error: "請輸入兌換碼。" };
  return {
    ok: false,
    error: "請改用 live 兌換（/api/user/topup）。",
  };
}

/**
 * @param {{ amountUsd: number, balance: number, note?: string }} ctx
 */
export function applyAdminCredit(ctx) {
  const amount = Number(ctx.amountUsd);
  if (!(amount > 0)) return { ok: false, error: "金額須大於 0。" };
  return {
    ok: true,
    credit: amount,
    balance: Number(ctx.balance || 0) + amount,
    order: /** @type {CreditOrder} */ ({
      id: `ord_admin_${Date.now().toString(36)}`,
      method: "admin_credit",
      amountUsd: amount,
      status: "paid",
      createdAt: new Date().toISOString(),
      note: ctx.note || "admin_credit",
    }),
  };
}

/**
 * Public Stripe readiness (no secrets). When not configured, UI stays Coming soon.
 */
export async function fetchStripeStatus() {
  return payFetch("/stripe/status");
}

/**
 * Create Stripe hosted Checkout Session; redirect to returned url.
 * @param {{ packId?: string, deep: number, idempotencyKey?: string, email?: string }} opts
 */
export async function startStripeCheckout(opts) {
  const deep = Number(opts.deep);
  if (!(deep > 0)) throw new Error("deep_required");
  const packId = opts.packId || `pack_${deep}`;
  const idempotencyKey =
    opts.idempotencyKey ||
    `stripe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const data = await payFetch("/stripe/checkout", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({
      packId,
      deep,
      email: opts.email || undefined,
      idempotency_key: idempotencyKey,
    }),
  });
  if (!data?.url) {
    throw new Error(data?.error || "stripe_checkout_url_missing");
  }
  return {
    ok: true,
    url: data.url,
    sessionId: data.session_id,
    idempotencyKey: data.idempotency_key || idempotencyKey,
    deep: data.deep ?? deep,
    usd: data.usd ?? deepToUsd(deep),
    packId: data.pack_id || packId,
    rail: "stripe",
  };
}

/** @deprecated stub — use fetchOpcPayProduct + startOpcPayPurchase */
export const OPC_PAY_PACKAGES = [];

export function createOpcPayOrderStub() {
  return {
    ok: false,
    stub: true,
    message: "Use live OPCPay packs from /api/pay/product",
  };
}

/**
 * Human status for poll UI.
 * @param {string} status
 */
export function opcStatusLabel(status) {
  const map = {
    PAID: t("pay.status.paid"),
    PENDING: t("pay.status.pending"),
    REFUNDED: t("pay.status.refunded"),
    UNKNOWN: t("pay.status.confirming"),
    READY: t("pay.status.created"),
  };
  return map[status] || status;
}

/** Bind referral invite code prior to first paid order (POST /api/pay/invite/bind). */
export async function bindInviteCode({ code, deviceId = "" }) {
  const headers = deviceId ? { "X-CD-Device-Id": String(deviceId) } : {};
  return payFetch("/invite/bind", {
    method: "POST",
    headers,
    body: JSON.stringify({
      code: String(code || "").trim(),
      device_id: deviceId || undefined,
    }),
  });
}

/** Graceful email preference read/write (returns null when route not yet mounted). */
export async function fetchEmailPreferences() {
  try {
    const res = await fetch("/api/email/preferences", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (res.status === 404) return { unavailable: true };
    const data = await res.json().catch(() => null);
    if (!res.ok) return { unavailable: res.status === 404 || res.status === 501, error: data?.error || `http_${res.status}` };
    return data;
  } catch {
    return { unavailable: true };
  }
}

export async function saveEmailPreferences(prefs) {
  const res = await fetch("/api/email/preferences", {
    method: "PUT",
    credentials: "include",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(prefs || {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || `http_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/**
 * Label for console order table.
 * @param {string} status
 */
export function orderStatusLabel(status, method) {
  if (["checkin_bonus", "first_call_bonus", "comeback_30d", "winback_30d", "community_points"].includes(method)) {
    return status === "pending" ? t("pay.status.confirming") : "贈送 · 不可提現";
  }
  if (["redeem", "admin_credit", "first_topup_bonus", "invitee_first_topup", "invite_reward"].includes(method) && (status === "paid" || !status)) return t("pay.status.credited");
  const map = {
    pending: t("pay.status.confirming"),
    paid: t("pay.status.paid"),
    failed: t("pay.status.failed"),
    expired: t("pay.status.expired"),
    refunded: t("pay.status.refunded"),
    stub: t("pay.status.stub"),
  };
  return map[status] || status || "—";
}

/** Pass project status. Missing key → enabled false; Deep packs stay live. */
export async function fetchPassStatus() {
  return payFetch("/pass/status");
}

export async function fetchPassProduct() {
  return payFetch("/pass/product");
}

export async function fetchPassAccess() {
  return payFetch("/pass/access");
}

export async function fetchPassCards() {
  return payFetch("/pass/cards");
}

export async function fetchPassDashboard() {
  return payFetch("/pass/dashboard");
}

/** The server keys activation by card id, so a retry cannot open a second window. */
export async function activatePassCard(cardId) {
  return payFetch("/pass/cards/activate", {
    method: "POST",
    body: JSON.stringify({ card_id: cardId }),
  });
}

export async function savePassBillingMode({ tokenKey, mode }) {
  const s = (await ensureAccessToken()) || loadApiSession();
  return payFetch("/pass/billing-mode", {
    method: "POST",
    headers: s?.accessToken ? { Authorization: `Bearer ${s.accessToken}`, "New-Api-User": String(s.userId) } : {},
    body: JSON.stringify({ token_key: tokenKey, mode }),
  });
}

export async function fetchPassPending() {
  return payFetch("/pass/pending");
}

export async function fetchPassEntitlement() {
  return payFetch("/pass/entitlement");
}

export async function startPassPurchase(opts) {
  const idempotencyKey =
    opts.idempotencyKey ||
    `passbuy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const defaultCallback = `${location.origin}/console?tab=credits&pass=return`;
  const data = await payFetch("/pass/purchase", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({
      sku_id: opts.skuId,
      idempotency_key: idempotencyKey,
      callback_url: opts.callbackURL || defaultCallback,
    }),
  });
  return {
    ...data,
    idempotencyKey: data.idempotency_key || idempotencyKey,
    purchaseUrl: data.purchase_url || "",
    purchaseQrCode:
      (typeof data.purchase_qr_code === "string" && data.purchase_qr_code.trim()) ||
      "",
    pageReturnIsNotPaid: true,
    pollMinMs: data.poll_min_ms || POLL_MIN_MS,
    grossCny: data.gross_cny,
    displayName: data.charging_option?.display_name || "",
  };
}

export async function queryPassTransaction(opts) {
  return payFetch("/pass/transaction/query", {
    method: "POST",
    body: JSON.stringify({ idempotency_key: opts.idempotencyKey }),
  });
}

/**
 * Fetch logged-in user's split-welcome onboarding status.
 * Server automatically detects a completed first real API call and credits +2 Deep once.
 */
export async function fetchWelcomeOnboarding() {
  return payFetch("/welcome-onboarding", { method: "GET" });
}

/** Acknowledge (dismiss) the persistent in-app first-call unlock banner across devices. */
export async function ackWelcomeOnboarding() {
  return payFetch("/welcome-onboarding/ack", { method: "POST", body: "{}" });
}

export { formatDeep };

export const paymentAdapters = {
  redeem: redeemCode,
  adminCredit: applyAdminCredit,
  stripe: {
    fetchStatus: fetchStripeStatus,
    createCheckout: startStripeCheckout,
  },
  opcpay: {
    fetchProduct: fetchOpcPayProduct,
    startPurchase: startOpcPayPurchase,
    queryTransaction: queryOpcPayTransaction,
    ensureSession: ensurePaySession,
    resolveEntry: resolvePurchaseEntry,
    docs: OPC_PAY_DOCS,
    pollMinMs: POLL_MIN_MS,
    confirmTtlMs: OPC_CONFIRM_TTL_MS,
  },
};
