#!/usr/bin/env node
/**
 * CacheDeep pay sidecar — OPCPay Alipay + Stripe Checkout.
 * Secrets from /opt/cachedeep/secrets/* only. Never logs key values.
 * Routes under /api/pay/* (also /pay/* behind api.cachedeep.com).
 * Stripe webhook also at /api/stripe/webhook (raw body).
 */
import http from "node:http";
import { randomUUID } from "node:crypto";
import { requireSafeToken } from "./lib/order-id-validate.js";
import { opcpay, opcpayError } from "opcpay";
import { bootEnv } from "./lib/env.js";
import { handlePassHttp } from "./lib/pass-routes.js";
import { startPassRecover } from "./lib/pass-recover.js";
import {
  buildPassSummary,
  listAdminPasses,
  livePassOptions,
  getAdminPass,
  refundAdminCard,
  passOrderCard,
  passActor,
  userPassSummary,
} from "./lib/pass-admin.js";
import {
  mintSession,
  sessionFromRequest,
  setSessionCookieHeader,
  clearSessionCookieHeader,
  payUserIdForApiId,
  claimedUserMatchesAuth,
} from "./lib/session.js";
import {
  saveIntent,
  getIntent,
  intentMismatch,
  intentKeyTaken,
  isOpcPayIntent,
  settlePaid,
  listOrders,
  getCreditBalance,
  cumulativeTopupUsd,
  paidCumulativeDeep,
  recordRedeemOrder,
  toConsoleOrder,
  listUnsettledIntents,
  listUnsettledIntentsForUser,
  attachOrderVouchers,
  CONFIRM_UI_TTL_MS,
} from "./lib/store.js";
import { deepFromChargingOption, DEEP_PACKS, roundMoney, stripeChargeHkd } from "./lib/finance.js";
import {
  getStripeFeeConfig,
  saveStripeFeeConfig,
  computeStripeChargeHkd,
  computeStripeFeeEstimate,
} from "./lib/stripe-config.js";
import {
  stripeStatus,
  publicStripeStatus,
  createCheckoutSession,
  constructWebhookEvent,
  resolveStripePack,
  extractStripeVouchers,
} from "./lib/stripe.js";
import {
  getUserUsageSummary,
  getUserUsageRequests,
  exportUserUsageCsv,
} from "./lib/console-usage.js";
import {
  getCheckinConfig,
  saveCheckinConfig,
  setUserCheckinBan,
  grantBonusDeep,
  getCheckinStatus,
  claimCheckin,
  getCheckinHistory,
  getCheckinStats,
  listBonusLedgerOrdersForUser,
} from "./lib/checkin.js";
import { getEmailDb } from "./lib/email-db.js";
import { createEmailEngine } from "./lib/email-worker.js";
import { createSupportHandler } from "./lib/support-routes.js";
import { openCommunityDb } from "./lib/community-db.js";
import { createCommunityService } from "./lib/community-routes.js";
import { createCommunitySsr } from "./lib/community-ssr.js";
import { createChangelogService } from "./lib/changelog-routes.js";
import {
  startSettleRecover,
  getSettleRecoverStatus,
} from "./lib/settle-recover.js";
import {
  readSiteConfig,
  mergeSiteConfig,
  writeSiteConfig,
  syncNewApiCacheRatio,
  startCacheRatioRetry,
} from "./lib/site-config.js";
import {
  readPricing,
  mergePricing,
  writePricing,
  publicPricingPayload,
  syncNewApiGroupRatio,
  patchNewApiGroupRatio,
  startPricingWindowSync,
  runPricingWindowSyncOnce,
  getPricingWindowSyncStatus,
} from "./lib/pricing.js";
import {
  publicFreeApiPromo,
  startFreeApiPromoSync,
  getFreeApiPromoSyncStatus,
  publicFreeApiPromoSyncStatus,
} from "./lib/free-api-promo.js";
import {
  readProviders,
  mergeProviders,
  publicProvidersPayload,
  publicProvidersPayloadWithDrain,
  costVsSellHelper,
  validateAccountSave,
  parseCountdownToIso,
  normalizeAccount,
} from "./lib/providers.js";
import {
  parseOdScreenshot,
  hasProvidersChatKey,
} from "./lib/providers-vision.js";
import {
  listForUser,
  listRebatesForUser,
  activate as activateFreeCard,
  publicCard,
  userHasActiveCard,
  toNewApiUserId,
  grantForInvitee,
  inviteEarningsSummary,
} from "./lib/free-cards.js";
import {
  readInviteProgram,
  mergeInviteProgram,
  REWARD_REBATE_COMMISSION,
} from "./lib/invite-program.js";
import {
  getCommissionSummary,
  listCommissionEvents,
  listInvitedFriends,
  claimPendingCommissions,
  adminCommissionOverview,
  reverseCommissionById,
  reverseCommissionByOrder,
} from "./lib/invite-commission.js";
import {
  bindInvite,
  resolveInviteCode,
  publicInviteProgram,
  buildInviteSummary,
  inviteFeatureFlags,
} from "./lib/invite-ladder.js";
import {
  countOutboxByStatus,
  listDueOutbox,
  retryDeadForInviter,
} from "./lib/invite-outbox.js";
import {
  startFreeCardBilling,
  getBillingStatus,
  runFreeCardBillingOnce,
} from "./lib/free-card-billing.js";
import { consoleAuthorized, isConsoleRoute } from "./lib/console-auth.js";
import { normalizeConsoleModels, readConsoleModels, writeConsoleModels, normalizeConsoleTiers, readConsoleTiers, writeConsoleTiers } from "./lib/console-models.js";
import { createRefund, fullyRefunded, readRefunds, updateRefund } from "./lib/refunds.js";
import { allHolidayRanges, allMakeupWorkdays, coveredHolidayYears, extraHolidayYears, writeHolidayYear } from "./lib/cn-holidays.js";
import { validateAccountEmail } from "./lib/newapi-email-store.js";
import {
  hasNewApiAdmin,
  newApiBase,
  listUsers,
  searchUsers,
  getUserById,
  publicUser,
  updateUserFields,
  creditNewApiDeep,
  debitNewApiDeep,
  manageUserStatus,
  listRedemptions,
  createRedemptions,
  revokeRedemption,
  findRedemptionByCode,
  listUsersByInviterId,
  maskEmail,
  usernameExists,
  QUOTA_PER_DEEP,
} from "./lib/newapi.js";
import {
  assertNewAccount,
  grantWelcomeDeep,
  grantWelcomeForUsername,
  resolveUserIdByUsername,
  hasWelcomeGrant,
  welcomeDeepAmount,
  welcomeIdempotencyKey,
} from "./lib/welcome.js";
import {
  readWelcomeSplitConfig,
  enrollFirstCallBonus,
  getOnboardingStatus,
  ackOnboardingNotice,
  processFirstCallBonusForUser,
  getFirstCallBonusAdminSummary,
  startFirstCallBonusWorker,
} from "./lib/first-call-bonus.js";
import {
  lookupSignupInvite,
  listSignupInvites,
  upsertSignupInvite,
  deleteSignupInvite,
} from "./lib/signup-invite.js";
import { findGmailCanonicalConflict } from "./lib/gmail-normalize.js";
import {
  assertNotDisposableEmail,
  isDisposableEmailDomain,
  disposableEmailStats,
} from "./lib/disposable-email.js";
import {
  checkAuthRateLimit,
  AUTH_RATE,
  checkSendCodeRateLimits,
} from "./lib/auth-rate-limit.js";
import {
  markCaptchaGrant,
  hasCaptchaGrant,
} from "./lib/captcha-grant.js";
import {
  listPromos,
  createPromo,
  revokePromo,
  grantPromoRedeem,
  getPromo,
} from "./lib/promo.js";
import {
  clientIp,
  countryFromRequest,
  captchaModeForRequest,
  isMainlandChina,
} from "./lib/geo.js";
import {
  createSlideChallenge,
  verifySlideAndMintTicket,
  verifySlideTicket,
  getSlideCaptchaStats,
} from "./lib/slide-captcha.js";
import {
  checkOtpCooldown,
  markOtpSent,
  cooldownStatus,
  OTP_COOLDOWN_SEC,
} from "./lib/otp-cooldown.js";
import {
  TURNSTILE_SITEKEY,
  isLiveSitekey,
  verifyTurnstile,
} from "./lib/turnstile.js";
import {
  requireAdminSession,
  fetchSelfAsUser,
  ADMIN_ROLE_MIN,
} from "./lib/admin-gate.js";
import {
  publicPayHealth,
  resolveRedeemFaceValue,
  publicExtTrialHealth,
} from "./lib/public-pay-health.js";
import {
  requirePayAdminOrSend as requirePayAdminOrSendLib,
  requireSiteAdmin as requireSiteAdminLib,
  requireSiteAdminOrSession as requireSiteAdminOrSessionLib,
} from "./lib/pay-admin-auth.js";
import { createOtpCode, sendTransactional } from "./lib/resend-mail.js";
import {
  saveEmailChangeChallenge,
  consumeEmailChangeChallenge,
} from "./lib/email-change.js";
import { buildRouteMixReport } from "./lib/route-mix.js";
import { handlePassInternal } from "./lib/pass-internal.js";
import {
  readPassEngineConfig,
  writePassEngineConfig,
  readPassAudit,
} from "./lib/pass-engine-config.js";
import { passConfigured } from "./lib/pass-config.js";
import { sharedPoolState } from "./lib/pass-pool.js";
import {
  grantPass,
  pausePass,
  extendPass,
  revokePass,
  registerResetCard,
  listResetCards,
} from "./lib/pass-admin-ops.js";
import { reconcilePassHolds } from "./lib/pass-settle.js";
import { startPassMaintenance } from "./lib/pass-maintenance.js";
import { readUsageRows, sumOfficialMicro } from "./lib/pass-usage-ledger.js";
import { buildAdminDetectors } from "./lib/admin-detectors.js";
import { buildAdminUsageBoard } from "./lib/admin-usage-board.js";
import { buildUserUsageReport } from "./lib/user-usage.js";
import {
  buildHistory,
  runAndRecordProbe,
  runCachedLiveProbe,
  runKimiProbeNow,
  startStatusHistoryJob,
  getStatusHistoryJobStatus,
  setProbeIntervalMinutes,
  PUBLIC_MODEL as STATUS_PUBLIC_MODEL,
} from "./lib/status-history.js";
import {
  claimDeviceTrial,
  deviceTrialStatus,
  trialChat,
  settleTrialStream,
  refundTrialCharge,
  revokeDeviceTrial,
  hasTrialUpstream,
  TRIAL_DEEP,
  TRIAL_QUOTA,
  TRIAL_MODEL,
  CLAIMS_PER_IP_DAY,
  CLAIMS_PER_SOFT_FP_DAY,
} from "./lib/ext-trial.js";
import {
  UPSTREAM_BUSY_CODE,
  UPSTREAM_BUSY_RETRY_AFTER_S,
  upstreamBusyBody,
} from "./lib/ext-trial-stream.js";
import {
  bindExtensionAccount,
  bindAccountStatus,
  bindChat,
  revokeBind,
  extractBindToken,
  BIND_MODEL,
  BINDS_PER_USER_DAY,
  BINDS_PER_IP_DAY,
} from "./lib/ext-bind.js";

/** Official web origins for extension bind (browser Origin/Referer). */
const EXT_OFFICIAL_WEB_ORIGINS = new Set([
  "https://cachedeep.com",
  "https://www.cachedeep.com",
]);

/**
 * API-177: reject cross-site browser calls to privileged ext bind.
 * Same-origin console bind always sends Origin. Missing Origin (curl/ops) allowed
 * when Bearer present — rate limits still apply.
 */
function requireExtOfficialWebOrigin(req, res) {
  const origin = String(req.headers.origin || "").trim();
  if (origin) {
    if (!EXT_OFFICIAL_WEB_ORIGINS.has(origin)) {
      send(req, res, 403, {
        ok: false,
        error: "ext_origin_forbidden",
        message: "仅允许从 CacheDeep 官方站点绑定扩展。",
      });
      return false;
    }
    return true;
  }
  const referer = String(req.headers.referer || "").trim();
  if (referer) {
    try {
      const u = new URL(referer);
      if (!EXT_OFFICIAL_WEB_ORIGINS.has(u.origin)) {
        send(req, res, 403, {
          ok: false,
          error: "ext_origin_forbidden",
          message: "仅允许从 CacheDeep 官方站点绑定扩展。",
        });
        return false;
      }
    } catch {
      send(req, res, 403, { ok: false, error: "ext_origin_forbidden" });
      return false;
    }
  }
  return true;
}

// Data files are created as 0640 for the admin console group.
process.umask(0o027);

const PORT = Number(process.env.PORT || 8790);
const BIND = process.env.CD_PAY_BIND || "127.0.0.1";
const POLL_MIN_MS = 15_000;

const envBoot = bootEnv();
if (!envBoot.hasKey) {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "opcpay_api_key missing — set in secrets file (name only logged)",
      opcPath: envBoot.opcPath,
      loadedOpc: envBoot.loadedOpc,
    })
  );
  process.exit(1);
}
if (!envBoot.hasSession) {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "CD_PAY_SESSION_SECRET missing — set in opcpay-session.env",
      sessionPath: envBoot.sessionPath,
    })
  );
  process.exit(1);
}

const pay = new opcpay(); // reads process.env.opcpay_api_key

console.log(
  JSON.stringify({
    level: "info",
    msg: "opcpay-sidecar starting",
    port: PORT,
    secretNamesPresent: envBoot.secretNamesPresent,
    opcEnvLoaded: envBoot.loadedOpc,
    passConfigured: passConfigured(),
  })
);

const ALLOWED_ORIGINS = new Set(
  String(process.env.CD_PAY_CORS || "https://cachedeep.com,https://www.cachedeep.com")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);

function corsHeaders(req) {
  const origin = req?.headers?.origin || "";
  const allow = ALLOWED_ORIGINS.has(origin)
    ? origin
    : [...ALLOWED_ORIGINS][0] || "https://cachedeep.com";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Idempotency-Key, X-CD-Admin-Token, X-CD-Device-Id, X-CD-Soft-Fp, X-CD-Ext-Token, X-CD-Bind-Token, New-Api-User",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    Vary: "Origin",
  };
}

/** Public site-config paths (not under /api/pay). */
function siteConfigPath(pathname) {
  if (pathname === "/api/site-config" || pathname === "/site-config") return "/";
  if (pathname.startsWith("/api/site-config/")) {
    return pathname.slice("/api/site-config".length) || "/";
  }
  if (pathname.startsWith("/site-config/")) {
    return pathname.slice("/site-config".length) || "/";
  }
  return null;
}

/** Live pricing SSOT: GET /api/public/pricing (public), PUT /api/pricing (admin). */
function publicPricingPath(pathname) {
  if (
    pathname === "/api/public/pricing" ||
    pathname === "/public/pricing"
  ) {
    return "/";
  }
  if (pathname.startsWith("/api/public/pricing/")) {
    return pathname.slice("/api/public/pricing".length) || "/";
  }
  if (pathname.startsWith("/public/pricing/")) {
    return pathname.slice("/public/pricing".length) || "/";
  }
  return null;
}

function pricingApiPath(pathname) {
  if (pathname === "/api/pricing" || pathname === "/pricing") return "/";
  if (pathname.startsWith("/api/pricing/")) {
    return pathname.slice("/api/pricing".length) || "/";
  }
  if (pathname.startsWith("/pricing/") && !pathname.startsWith("/pricing-")) {
    return pathname.slice("/pricing".length) || "/";
  }
  return null;
}

/** Provider snapshots: /api/providers* (Admin; site-admin token or New API admin). */
function providersApiPath(pathname) {
  if (pathname === "/api/providers" || pathname === "/providers") return "/";
  if (pathname.startsWith("/api/providers/")) {
    return pathname.slice("/api/providers".length) || "/";
  }
  if (pathname.startsWith("/providers/")) {
    return pathname.slice("/providers".length) || "/";
  }
  return null;
}

/** Auth helpers: /api/auth/* */
function authPath(pathname) {
  if (pathname === "/api/auth" || pathname === "/auth") return "/";
  if (pathname.startsWith("/api/auth/")) return pathname.slice("/api/auth".length) || "/";
  if (pathname.startsWith("/auth/")) return pathname.slice("/auth".length) || "/";
  return null;
}

/** Public status history: /api/status-history/* */
function statusHistoryPath(pathname) {
  if (pathname === "/api/status-history" || pathname === "/status-history") {
    return "/";
  }
  if (pathname.startsWith("/api/status-history/")) {
    return pathname.slice("/api/status-history".length) || "/";
  }
  if (pathname.startsWith("/status-history/")) {
    return pathname.slice("/status-history".length) || "/";
  }
  return null;
}

/** Admin gate: /api/admin-gate/* */
function adminGatePath(pathname) {
  if (pathname === "/api/admin-gate" || pathname === "/admin-gate") return "/";
  if (pathname.startsWith("/api/admin-gate/")) {
    return pathname.slice("/api/admin-gate".length) || "/";
  }
  if (pathname.startsWith("/admin-gate/")) {
    return pathname.slice("/admin-gate".length) || "/";
  }
  return null;
}

/** Extension device trial: /api/ext/* */
function extApiPath(pathname) {
  if (pathname === "/api/ext" || pathname === "/ext") return "/";
  if (pathname.startsWith("/api/ext/")) {
    return pathname.slice("/api/ext".length) || "/";
  }
  if (pathname.startsWith("/ext/")) {
    return pathname.slice("/ext".length) || "/";
  }
  return null;
}

/**
 * Admin ops APIs under /api/admin/* (not New API stock admin).
 * Excludes /api/admin-gate which has its own handler.
 */
function adminApiPath(pathname) {
  if (pathname.startsWith("/api/admin-gate")) return null;
  if (pathname === "/api/admin" || pathname === "/admin") return "/";
  if (pathname.startsWith("/api/admin/")) {
    return pathname.slice("/api/admin".length) || "/";
  }
  if (pathname.startsWith("/admin/") && !pathname.startsWith("/admin-gate")) {
    // Avoid colliding with /api/pay/admin/* which is stripped by routePath
    return null;
  }
  return null;
}

function bearerAndUser(req) {
  const auth = req.headers.authorization || "";
  const accessToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const userId =
    req.headers["new-api-user"] ||
    req.headers["x-new-api-user"] ||
    "";
  return { accessToken, userId: String(userId || "").trim() };
}

/** Require New API role ≥ 10; returns admin identity or null (response already sent). */
async function requireAdminOrSend(req, res) {
  try {
    const { accessToken, userId } = bearerAndUser(req);
    return await requireAdminSession({ accessToken, userId });
  } catch (e) {
    send(req, res, e.status || 401, {
      ok: false,
      error: e.code || e.message || "admin_unauthorized",
      role: e.role,
      admin_role_min: ADMIN_ROLE_MIN,
    });
    return null;
  }
}

/** Match finance orders for a New API user id (cd_uid_N or bare N). */
function ordersForUser(userId) {
  const id = String(userId || "").trim();
  if (!id) return [];
  const numeric = id.replace(/^cd_uid_/, "");
  const aliases = new Set([id, numeric, `cd_uid_${numeric}`]);
  return listOrders().filter((o) => aliases.has(String(o.userId || "")));
}

/**
 * Captcha kinds this caller may use.
 * Default: offer both ["puzzle", "turnstile"] globally so Mainland China,
 * proxy/VPN, and Turnstile-blocked users can always verify with zero external dependency.
 * Set CD_CAPTCHA_CN_ONLY=1 to restrict the slide puzzle back to CF CN IPs only.
 */
function captchaKindsForRequest(req) {
  if (process.env.CD_CAPTCHA_CN_ONLY === "1") {
    return captchaModeForRequest(req) === "slide" ? ["puzzle", "turnstile"] : ["turnstile"];
  }
  return ["puzzle", "turnstile"];
}

/**
 * Verify captcha for auth actions. The server decides which kinds are allowed;
 * body.captcha_kind only picks among those.
 */
async function verifyCaptchaForAuth(req, body = {}) {
  const ip = clientIp(req);
  const slideTicket =
    body.slideTicket || body.captchaTicket || body.slide_ticket || "";
  const turnstileToken =
    body.turnstileToken || body["cf-turnstile-response"] || "";

  const allowed = captchaKindsForRequest(req);
  const asked = String(body.captcha_kind || body.captchaKind || body.captchaMode || "").trim().toLowerCase();
  let kind = allowed[0];
  if (kind === "puzzle" && (asked === "turnstile" || (turnstileToken && !slideTicket))) kind = "turnstile";

  if (kind === "puzzle") {
    const ticket = slideTicket || String(body.token || "").trim();
    if (!ticket) return { ok: false, error: "missing_slide_ticket" };
    return verifySlideTicket(ticket, { ip });
  }

  const token = turnstileToken || String(body.token || "").trim();
  return verifyTurnstile({ token, ip });
}

async function proxyNewApiVerification(email, turnstile) {
  const url = new URL(`${newApiBase()}/api/verification`);
  url.searchParams.set("email", email);
  if (turnstile) url.searchParams.set("turnstile", turnstile);
  const res = await fetch(url.toString(), { method: "GET", headers: { Accept: "application/json" } });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, ok: res.ok && data?.success !== false };
}

async function proxyNewApiReset(email, turnstile) {
  const url = new URL(`${newApiBase()}/api/reset_password`);
  url.searchParams.set("email", email);
  if (turnstile) url.searchParams.set("turnstile", turnstile);
  const res = await fetch(url.toString(), { method: "GET", headers: { Accept: "application/json" } });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, ok: res.ok && data?.success !== false };
}

/**
 * Map New API mail proxy failures to a client-visible status.
 * New API often returns HTTP 200 + success:false for Resend/domain errors;
 * treating that as 502 makes Cloudflare replace the JSON with a opaque Bad Gateway page.
 */
function authMailProxyStatus(proxied) {
  const upstream = Number(proxied?.status) || 0;
  if (upstream >= 400) return upstream;
  const msg = String(
    proxied?.data?.message || proxied?.data?.error || ""
  ).toLowerCase();
  if (/resend|email|deliver|domain is not verified|smtp/.test(msg)) {
    return 422;
  }
  // Non-transport application failure (validation, unknown user, etc.)
  if (upstream > 0 && upstream < 400) return 400;
  return 502;
}

/** API-220: no fail-open, no ?token= (XSS residual). */
function requireSiteAdmin(req, res, url) {
  return requireSiteAdminLib(req, res, url, send);
}

/** Site-admin token OR New API admin/root session (Admin UI). */
async function requireSiteAdminOrSession(req, res, url) {
  return requireSiteAdminOrSessionLib(req, res, url, send);
}

/** Unified pay-admin gate (Bearer role≥10 or deprecated header token). */
async function requirePayAdminOrSend(req, res, url) {
  return requirePayAdminOrSendLib(req, res, url, send);
}

function send(req, res, status, body, extraHeaders = {}) {
  const payload = body === null ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...corsHeaders(req),
    ...extraHeaders,
  });
  res.end(payload);
}

const JSON_BODY_LIMIT = 64 << 10;
const WEBHOOK_BODY_LIMIT = 1 << 20;
const EXT_CHAT_BODY_LIMIT = 16 << 20;
const SCREENSHOT_BODY_LIMIT = 6 << 20;

function readRawBody(req, limit = WEBHOOK_BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error("request_too_large"), { status: 413 });
    if (Number(req.headers["content-length"]) > limit) {
      req.resume();
      return reject(tooLarge());
    }
    const chunks = [];
    let size = 0;
    const onData = (c) => {
      size += c.length;
      if (size > limit) {
        chunks.length = 0;
        req.off("data", onData);
        req.resume();
        return reject(tooLarge());
      }
      chunks.push(c);
    };
    req.on("data", onData);
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req, limit = JSON_BODY_LIMIT) {
  const raw = await readRawBody(req, limit);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw Object.assign(new Error("invalid JSON"), { status: 400 });
  }
}

/** Normalize path: /api/pay/foo and /pay/foo → /foo */
function routePath(pathname) {
  if (pathname.startsWith("/api/pay")) return pathname.slice("/api/pay".length) || "/";
  if (pathname.startsWith("/pay")) return pathname.slice("/pay".length) || "/";
  return pathname;
}

/** Dedicated Stripe webhook paths (outside /api/pay strip). */
function isStripeWebhookPath(pathname) {
  return (
    pathname === "/api/stripe/webhook" ||
    pathname === "/stripe/webhook" ||
    pathname === "/api/pay/stripe/webhook" ||
    pathname === "/pay/stripe/webhook"
  );
}

/**
 * Handle checkout.session.completed → same settle/credit as OPCPay.
 */
async function handleStripeWebhook(req, res) {
  const signature = req.headers["stripe-signature"];
  if (!signature) {
    return send(req, res, 400, { error: "missing_stripe_signature" });
  }
  let event;
  try {
    const raw = await readRawBody(req);
    event = constructWebhookEvent(raw, signature);
  } catch (e) {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "stripe_webhook_verify_failed",
        detail: e.message,
        // never log raw body / secrets
      })
    );
    return send(req, res, e.status || 400, {
      error: "webhook_verify_failed",
    });
  }

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data?.object || {};
    const meta = session.metadata || {};
    const userId = String(meta.userId || session.client_reference_id || "").trim();
    const deep = Number(meta.deep);
    const packId = String(meta.packId || "").trim() || null;
    const idempotencyKey =
      String(meta.idempotencyKey || "").trim() ||
      `cs_${session.id || event.id}`;
    if (!userId || !(deep > 0)) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "stripe_webhook_missing_meta",
          hasUserId: Boolean(userId),
          deepOk: deep > 0,
          sessionId: session.id || null,
        })
      );
      return send(req, res, 200, {
        received: true,
        settled: false,
        error: "missing_metadata",
      });
    }
    if (session.payment_status && session.payment_status !== "paid") {
      return send(req, res, 200, {
        received: true,
        settled: false,
        payment_status: session.payment_status,
      });
    }
    const intent = getIntent(userId, idempotencyKey) || {
      userId,
      idempotencyKey,
      deep,
      packId,
      rail: "stripe",
      gross: stripeChargeHkd(deep),
      checkoutSessionId: session.id,
      createdAt: new Date().toISOString(),
      status: "STRIPE_CHECKOUT",
    };
    if (intentMismatch(intent, { rail: "stripe", packId: intent.packId == null ? null : packId })) {
      console.error(JSON.stringify({ level: "error", msg: "stripe_webhook_intent_mismatch", sessionId: session.id || null }));
      return send(req, res, 200, { received: true, settled: false, error: "intent_mismatch" });
    }
    const paidGross = session.amount_total != null
      ? Math.round((Number(session.amount_total) / 100 + Number.EPSILON) * 100) / 100
      : undefined;
    if (!intent.settled) {
      saveIntent({
        ...intent,
        rail: "stripe",
        checkoutSessionId: session.id,
        status: "STRIPE_PAID_WEBHOOK",
        paidGross: paidGross ?? null,
        tradeNo: session.payment_intent || session.id,
      });
    }
    const vouchers = await extractStripeVouchers(session);
    const settlement = await settlePaid({
      userId,
      idempotencyKey,
      intent: getIntent(userId, idempotencyKey) || intent,
      rail: "stripe",
      deep,
      packId,
      gross: paidGross,
      tradeNo: session.payment_intent || session.id,
      checkoutSessionId: session.id,
      ...vouchers,
      note: `Stripe Checkout ${event.type}`,
    });
    if (!settlement?.ok && settlement?.retryable) {
      return send(req, res, 503, { received: false, settled: false, error: "settlement_pending" });
    }
    return send(req, res, 200, {
      received: true,
      settled: Boolean(settlement?.ok),
      already: Boolean(settlement?.credit?.already),
      deep: settlement?.deep,
      // no secrets / full session dump
    });
  }

  if (event.type === "invoice.paid" || event.type === "invoice.finalized") {
    const inv = event.data?.object || {};
    const idem = String(inv.metadata?.idempotencyKey || "").trim() || null;
    attachOrderVouchers(
      { invoiceId: inv.id, ...(idem ? { idempotencyKey: idem } : {}) },
      {
        invoiceId: inv.id,
        hostedInvoiceUrl: inv.hosted_invoice_url,
        invoicePdfUrl: inv.invoice_pdf,
      }
    );
    return send(req, res, 200, { received: true, type: event.type });
  }

  if (event.type === "charge.succeeded" || event.type === "charge.updated") {
    const ch = event.data?.object || {};
    const idem = String(ch.metadata?.idempotencyKey || "").trim() || null;
    if (idem && ch.receipt_url) {
      attachOrderVouchers({ idempotencyKey: idem }, { receiptUrl: ch.receipt_url });
    }
    return send(req, res, 200, { received: true, type: event.type });
  }

  // Acknowledge other events without action
  return send(req, res, 200, { received: true, type: event.type });
}

// --- Lazy-safe unified module instances (email, support, community, changelog) ---
async function listAllUsersForEngine() {
  if (!hasNewApiAdmin()) return [];
  const all = [];
  for (let page = 1; page <= 20; page++) {
    try {
      const res = await listUsers({ page, pageSize: 100 });
      const items = Array.isArray(res?.items) ? res.items : [];
      all.push(...items);
      if (items.length < 100) break;
    } catch {
      break;
    }
  }
  return all;
}

function buildStripeFeePreview(cfg) {
  return DEEP_PACKS.map((p) => {
    const baseHkd = roundMoney(p.deep * 0.1 * cfg.hkdPerUsd);
    const chargeHkd = computeStripeChargeHkd(p.deep, cfg);
    const feeIntl = computeStripeFeeEstimate(chargeHkd, "intl_card", cfg);
    const feeHkCard = computeStripeFeeEstimate(chargeHkd, "hk_card", cfg);
    const feeWechat = computeStripeFeeEstimate(chargeHkd, "wechat_pay", cfg);
    return {
      packId: p.id,
      deep: p.deep,
      cny: p.cny,
      baseHkd,
      chargeHkd,
      enabledOnStripe: p.deep >= cfg.minStripeDeep,
      feeIntl,
      netIntl: roundMoney(chargeHkd - feeIntl),
      feeHkCard,
      netHkCard: roundMoney(chargeHkd - feeHkCard),
      feeWechat,
      netWechat: roundMoney(chargeHkd - feeWechat),
    };
  });
}

let _emailEngine = null;
function getEmailEngine() {
  if (_emailEngine) return _emailEngine;
  const emailDb = getEmailDb();
  _emailEngine = createEmailEngine({
    db: emailDb.db,
    listUsers: listAllUsersForEngine,
    getOrders: async () => listOrders(),
    getIntents: async () => listUnsettledIntents(),
    grantBonusDeep,
    isDisposable: isDisposableEmailDomain,
  });
  return _emailEngine;
}

let _supportHandler = null;
function getSupportHandler() {
  if (_supportHandler) return _supportHandler;
  _supportHandler = createSupportHandler({
    sendMail: async ({ to, replyTo, subject, text, idempotencyKey }) => {
      const k = String(idempotencyKey || "");
      if (k.startsWith("ticket-msg:")) {
        const m = String(subject || "").match(/#([A-Za-z0-9_-]+)/);
        const out = await getEmailEngine().sendTicketReplyEmail({
          userId: 0,
          email: to,
          username: "customer",
          ticketPublicId: m?.[1] || "support",
          subject,
          replyPreview: text,
          messageId: k.slice("ticket-msg:".length),
        });
        if (out?.ok) return out;
        if (out?.skipped && (out.reason?.startsWith("suppressed:") || out.reason === "trigger_disabled")) {
          return out;
        }
      }
      const apiKey = String(process.env.RESEND_API_KEY || "").trim();
      if (!apiKey) return { ok: true, skipped: true, mock: true };
      const from =
        process.env.CD_SUPPORT_MAIL_FROM ||
        process.env.RESEND_FROM ||
        "CacheDeep <noreply@cachedeep.com>";
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(k ? { "Idempotency-Key": k } : {}),
        },
        body: JSON.stringify({
          from,
          to: [to],
          ...(replyTo ? { reply_to: replyTo } : {}),
          subject,
          text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      return r.ok ? { ok: true } : { ok: false, error: `resend_${r.status}` };
    },
  });
  return _supportHandler;
}

let _communityDb = null;
function getCommunityDb() {
  if (!_communityDb) _communityDb = openCommunityDb();
  return _communityDb;
}

let _communitySvc = null;
function getCommunitySvc() {
  if (_communitySvc) return _communitySvc;
  _communitySvc = createCommunityService({
    db: getCommunityDb(),
    grantBonusDeep,
    debitBonusDeep: ({ newApiUserId, deep, note }) => debitNewApiDeep(newApiUserId, deep, note),
    getUserInfo: async (uid) => {
      const apiId = toNewApiUserId(uid);
      let createdAtMs = 0;
      let emailVerified = true;
      if (apiId && hasNewApiAdmin()) {
        try {
          const u = await getUserById(apiId);
          if (u?.created_at) {
            const raw = Number(u.created_at);
            createdAtMs = Number.isFinite(raw) ? (raw > 1e12 ? raw : raw * 1000) : Date.parse(String(u.created_at)) || 0;
          }
          emailVerified = Boolean(u?.email);
        } catch {
          /* best effort */
        }
      }
      return {
        createdAtMs,
        paidDeep: paidCumulativeDeep(uid),
        emailVerified,
      };
    },
  });
  return _communitySvc;
}

let _communitySsr = null;
function getCommunitySsr() {
  if (!_communitySsr) {
    _communitySsr = createCommunitySsr({
      db: getCommunityDb(),
      publicOrigin: "https://cachedeep.com",
    });
  }
  return _communitySsr;
}

let _changelogSvc = null;
function getChangelogSvc() {
  if (_changelogSvc) return _changelogSvc;
  _changelogSvc = createChangelogService({
    db: getCommunityDb(),
    notifyOptIn: async ({ entry, actor, preview, idempotencyKey }) => {
      if (!process.env.CD_EMAIL_UNSUB_SECRET || process.env.CD_EMAIL_UNSUB_SECRET.trim().length < 16) {
        return { available: false, error: "missing_unsub_secret" };
      }
      try {
        const eng = getEmailEngine();
        const url = `https://cachedeep.com/changelog/#${encodeURIComponent(entry.slug)}`;
        if (preview) {
          const pv = await eng.previewCampaign({
            templateSlug: "changelog_update",
            audience: "changelog_optin",
            segment: {
              audience: "changelog_optin",
              category: "marketing",
              changelog_id: String(entry.id),
              changelog_title: entry.title_zh || entry.title_en || "",
              changelog_summary: entry.summary_zh || entry.summary_en || "",
              changelog_url: url,
            },
          });
          return { available: true, total: pv.will_send || 0, preview: pv };
        }
        const camp = eng.queueChangelogBroadcast({
          entryId: entry.id,
          title: entry.title_zh || entry.title_en || "",
          summary: entry.summary_zh || entry.summary_en || "",
          url,
          locale: "zh-Hant",
          by: actor || "admin",
          dryRun: false,
        });
        return { available: true, broadcastId: camp?.id || idempotencyKey, total: camp?.total_count || 0 };
      } catch (e) {
        return { available: false, error: e?.message || "email_engine_unavailable" };
      }
    },
  });
  return _changelogSvc;
}

function rejectReusedKey(req, res, existing, next) {
  if (existing ? intentMismatch(existing, next) : intentKeyTaken(next.userId, next.idempotencyKey)) {
    send(req, res, 409, {
      error: existing ? "sku_mismatch" : "idempotency_key_conflict",
      message: "This purchase key is already in use. Start a new purchase.",
    });
    return true;
  }
  return false;
}

const DEFAULT_PAY_CALLBACK = "https://cachedeep.com/console?tab=credits&pay=return";
function payCallbackUrl(raw) {
  if (raw == null || raw === "") return DEFAULT_PAY_CALLBACK;
  let u;
  try { u = new URL(String(raw)); } catch { return null; }
  const allowed = new Set(["https://cachedeep.com", "https://www.cachedeep.com", ...String(process.env.CD_PAY_CORS || "").split(",").map((s) => s.trim()).filter((s) => s.startsWith("https://"))]);
  if (!allowed.has(u.origin) || u.username || u.password) return null;
  return u.href;
}

/** At most one OPCPay lookup per purchase in each POLL_MIN_MS window. */
const transactionPolls = new Map();
function throttledTransactionQuery(userId, idempotencyKey) {
  const key = `${userId}::${idempotencyKey}`;
  const now = Date.now();
  const hit = transactionPolls.get(key);
  // A small grace keeps a client polling on the same interval from skipping a beat.
  if (hit && now - hit.at < POLL_MIN_MS - 1000) return hit.promise;
  if (transactionPolls.size >= 2000) {
    for (const [k, v] of transactionPolls) if (now - v.at >= POLL_MIN_MS) transactionPolls.delete(k);
    if (transactionPolls.size >= 2000) transactionPolls.delete(transactionPolls.keys().next().value);
  }
  const promise = Promise.resolve(pay.transactionQuery({ user_id: userId, idempotency_key: idempotencyKey }));
  transactionPolls.set(key, { at: now, promise });
  promise.catch(() => { if (transactionPolls.get(key)?.promise === promise) transactionPolls.delete(key); });
  return promise;
}

function limitPublicRead(req, res, bucket) {
  const rl = checkAuthRateLimit(bucket, clientIp(req), AUTH_RATE.publicReadIp);
  if (rl.ok) return false;
  send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec }, { "Retry-After": String(rl.retryAfterSec) });
  return true;
}

function cachedCall(fn, ttlMs = 60_000) {
  let hit = null;
  return () => {
    if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
    const entry = { at: Date.now(), promise: Promise.resolve().then(fn) };
    hit = entry;
    entry.promise.catch(() => { if (hit === entry) hit = null; });
    return entry.promise;
  };
}
const cachedProduct = cachedCall(async () => annotateProduct(await pay.product()));
const cachedCapabilities = cachedCall(() => pay.capabilities());

function requireSession(req, res) {
  const session = sessionFromRequest(req);
  if (!session?.userId) {
    send(req, res, 401, {
      error: "login_required",
      message: "Establish pay session after console login (POST /api/pay/session).",
    });
    return null;
  }
  return session;
}

function mapOpcError(e) {
  if (e instanceof opcpayError) {
    return {
      status: e.status || 502,
      body: {
        error: e.message,
        error_code: e.code,
        request_id: e.requestId,
        retryable: e.retryable,
      },
    };
  }
  return {
    status: e.status || 500,
    body: { error: e.message || "internal_error" },
  };
}

/**
 * Annotate live product charging_options with our Deep mapping when resolvable.
 * Never invent SKUs — only annotate what product() returned.
 */
function annotateProduct(product) {
  const options = Array.isArray(product?.charging_options)
    ? product.charging_options.map((opt) => {
        const deep = deepFromChargingOption(opt);
        const pack = deep != null ? DEEP_PACKS.find((p) => p.deep === deep) : null;
        return {
          ...opt,
          cachedeep: deep != null
            ? {
                deep,
                usdLedger: Math.round(deep * 0.1 * 100) / 100,
                packId: pack?.id || null,
                mapped: true,
              }
            : { mapped: false, note: "Could not map SKU to Deep pack — do not invent" },
        };
      })
    : [];
  return {
    ...product,
    charging_options: options,
    cachedeep: {
      usd_per_deep: 0.1,
      poll_min_ms: POLL_MIN_MS,
      page_return_is_not_paid: true,
      locked_pack_hints: DEEP_PACKS,
    },
  };
}

async function handler(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const rawPath = url.pathname;

  if (rawPath.startsWith("/internal/pass")) {
    return handlePassInternal(req, res, url, { send, readJson });
  }

  if (req.method === "OPTIONS") return send(req, res, 204, null);

  // --- Stripe webhook (raw body; before JSON parsers) ---
  if (req.method === "POST" && isStripeWebhookPath(rawPath)) {
    return handleStripeWebhook(req, res);
  }

  // --- Public email routes (RFC 8058 unsubscribe, Resend Svix webhook, prefs) ---
  if (rawPath.startsWith("/api/email/") || rawPath.startsWith("/email/")) {
    const handled = await getEmailEngine().handlePublicEmailRoute({
      req,
      res,
      pathname: rawPath,
      url,
      readRawBody,
      readBody: readJson,
      getSession: async (r) => {
        const s = sessionFromRequest(r);
        if (!s?.userId) return null;
        let email = "";
        const apiId = toNewApiUserId(s.userId);
        if (apiId && hasNewApiAdmin()) {
          try {
            email = String((await getUserById(apiId))?.email || "");
          } catch {
            /* best effort */
          }
        }
        return { ...s, email };
      },
    });
    if (handled !== false) return;
  }

  // --- Support ticket-chat (/api/support*, /api/pay/admin/tickets*, /admin/tickets*, /api/support-agent*) ---
  if (await getSupportHandler().handle(req, res, url)) return;

  // --- Public Community SSR, Sitemap & RSS (/community*, /sitemap-community.xml) ---
  if (
    rawPath === "/community" ||
    rawPath.startsWith("/community/") ||
    rawPath === "/sitemap-community.xml"
  ) {
    if (getCommunitySsr().handleSsr(req, res, rawPath, url)) return;
  }

  // --- Public Community Forum (/api/community*) ---
  if (rawPath.startsWith("/api/community")) {
    const handled = await getCommunitySvc().handlePublic(req, res, rawPath, url, {
      send,
      readJson,
      readSession: sessionFromRequest,
      clientIp,
    });
    if (handled) return;
  }

  // --- Public Changelog & feeds (/api/changelog*, /changelog/rss.xml, /changelog/feed.json) ---
  if (
    rawPath.startsWith("/api/changelog") ||
    rawPath === "/changelog/rss.xml" ||
    rawPath === "/changelog/feed.json"
  ) {
    const handled = await getChangelogSvc().handlePublic(req, res, rawPath, url, { send });
    if (handled) return;
  }

  // --- P2: /api/user/groups login-gated (commercial ratios; was anonymous) ---
  if (
    req.method === "GET" &&
    (rawPath === "/api/user/groups" || rawPath === "/user/groups")
  ) {
    try {
      const { accessToken, userId } = bearerAndUser(req);
      await fetchSelfAsUser({ accessToken, userId });
      const upstream = await fetch(`${newApiBase()}/api/user/groups`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
          "New-Api-User": String(userId),
        },
        cache: "no-store",
      });
      const data = await upstream.json().catch(() => ({}));
      return send(req, res, upstream.status, data);
    } catch (e) {
      return send(req, res, e.status || 401, {
        ok: false,
        success: false,
        error: e.code || e.message || "login_required",
        message: "Login required",
      });
    }
  }

  // --- Admin gate (New API admin/root only) ---
  const agPath = adminGatePath(rawPath);
  if (agPath != null) {
    try {
      if (req.method === "GET" && (agPath === "/" || agPath === "/check" || agPath === "/me")) {
        const { accessToken, userId } = bearerAndUser(req);
        const me = await requireAdminSession({ accessToken, userId });
        return send(req, res, 200, me);
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 401, {
        ok: false,
        error: e.code || e.message || "admin_unauthorized",
        role: e.role,
        admin_role_min: ADMIN_ROLE_MIN,
      });
    }
  }

  // --- Admin ops: route-mix + detectors + 命中免計少收 (role ≥ 10) ---
  const adminPath = adminApiPath(rawPath);
  if (adminPath != null) {
    try {
      if (req.method === "GET" && adminPath === "/route-mix") {
        const me = await requireAdminOrSend(req, res);
        if (!me) return;
        if (!hasNewApiAdmin()) {
          return send(req, res, 503, { ok: false, error: "no_admin_token" });
        }
        const report = await buildRouteMixReport(url.searchParams.get("range") || "24h");
        return send(req, res, 200, {
          ...report,
          admin: { id: me.id, username: me.username, role: me.role },
        });
      }
      // API-230 / API-235 / API-242: OD concurrency + upstream channels + server state
      // Keep this route when editing server.js (API-188 denylist deploys must not drop it).
      if (req.method === "GET" && adminPath === "/detectors") {
        const me = await requireAdminOrSend(req, res);
        if (!me) return;
        const detectors = await buildAdminDetectors();
        return send(req, res, 200, {
          ...detectors,
          admin: { id: me.id, username: me.username, role: me.role },
        });
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        ok: false,
        error: e.message || "admin_api_error",
      });
    }
  }

  // --- Stock New API register (API-188): must not bypass disposable denylist ---
  // Caddy routes /api/user/register* here on cachedeep.com (before broad /api/user*).
  // FE uses /api/auth/register; stock path is closed after denylist check.
  if (
    rawPath === "/api/user/register" ||
    rawPath.startsWith("/api/user/register/")
  ) {
    try {
      if (req.method !== "POST") {
        return send(req, res, 405, {
          success: false,
          ok: false,
          error: "method_not_allowed",
        });
      }
      const body = (await readJson(req)) || {};
      const email = String(body.email || "")
        .trim()
        .toLowerCase();
      if (email) {
        const disposable = assertNotDisposableEmail(email);
        if (!disposable.ok) {
          return send(req, res, disposable.status || 403, {
            success: false,
            ok: false,
            error: disposable.error,
            message: disposable.message,
            domain: disposable.domain || undefined,
          });
        }
      }
      return send(req, res, 403, {
        success: false,
        ok: false,
        error: "use_auth_register",
        message: "請使用正式註冊流程",
      });
    } catch (e) {
      // readJson tags invalid JSON with status 400; keep real server faults as 500.
      return send(req, res, e.status || 500, {
        success: false,
        ok: false,
        error: e.message || "register_gate_error",
      });
    }
  }

  // --- Legacy New API mail paths (API-164): must not bypass captcha/rate limits ---
  // Caddy now routes /api/verification* + /api/reset_password* here on cachedeep.com.
  if (
    rawPath === "/api/verification" ||
    rawPath.startsWith("/api/verification/") ||
    rawPath === "/api/reset_password" ||
    rawPath.startsWith("/api/reset_password/")
  ) {
    try {
      const isReset =
        rawPath === "/api/reset_password" ||
        rawPath.startsWith("/api/reset_password/");
      let email = "";
      let body = {};
      if (req.method === "GET" || req.method === "HEAD") {
        email = String(url.searchParams.get("email") || "").trim().toLowerCase();
        body = {
          turnstileToken: url.searchParams.get("turnstile") || "",
          captcha_kind: url.searchParams.get("captcha_kind") || "turnstile",
          slideTicket:
            url.searchParams.get("slideTicket") ||
            url.searchParams.get("slide_ticket") ||
            "",
        };
      } else if (req.method === "POST") {
        body = await readJson(req);
        email = String(body.to || body.email || "").trim().toLowerCase();
      } else {
        return send(req, res, 405, { ok: false, error: "method_not_allowed" });
      }
      if (!email || !email.includes("@")) {
        return send(req, res, 400, { ok: false, error: "invalid_email" });
      }
      // API-188: reject disposable/temp domains before captcha / upstream OTP.
      const disposableLegacy = assertNotDisposableEmail(email);
      if (!disposableLegacy.ok) {
        return send(req, res, disposableLegacy.status || 403, {
          ok: false,
          success: false,
          error: disposableLegacy.error,
          message: disposableLegacy.message,
          domain: disposableLegacy.domain || undefined,
        });
      }
      const ip = clientIp(req);
      const rl = checkSendCodeRateLimits(ip, email);
      if (!rl.ok) {
        return send(req, res, 429, {
          ok: false,
          success: false,
          error: "rate_limited",
          message: "嘗試次數過多，請稍後再試",
          retryAfterSec: rl.retryAfterSec,
        });
      }
      const kind = isReset ? "password_reset" : "verify_email";
      // Never allow captcha-free legacy path (even with purpose/skip flags).
      const captcha = await verifyCaptchaForAuth(req, body);
      if (!captcha.ok) {
        return send(req, res, 400, {
          ok: false,
          success: false,
          error: captcha.error || "captcha_failed",
          message: "請完成人機驗證",
        });
      }
      const cd = checkOtpCooldown(kind, email);
      if (!cd.ok) {
        return send(req, res, 429, {
          ok: false,
          success: false,
          error: "otp_cooldown",
          message: "請稍候再寄驗證碼",
          retryAfterSec: cd.retryAfterSec,
          cooldownSec: cd.cooldownSec,
        });
      }
      const proxied = isReset
        ? await proxyNewApiReset(email, undefined)
        : await proxyNewApiVerification(email, undefined);
      if (!proxied.ok) {
        const status = authMailProxyStatus(proxied);
        return send(req, res, status, {
          ok: false,
          success: false,
          error: proxied.data?.message || "send_failed",
          message: proxied.data?.message || "send_failed",
          upstream: proxied.data,
        });
      }
      markOtpSent(kind, email);
      if (!isReset) {
        markOtpSent("resend_verify", email);
      }
      markCaptchaGrant(email);
      return send(req, res, 200, {
        ok: true,
        success: true,
        message: "ok",
        kind,
        to: email,
        cooldownSec: OTP_COOLDOWN_SEC,
        retryAfterSec: OTP_COOLDOWN_SEC,
      });
    } catch (e) {
      return send(req, res, e.status === 413 ? 413 : 500, {
        ok: false,
        success: false,
        error: e.message || "mail_proxy_error",
      });
    }
  }

  // --- Auth: geo captcha + OTP cooldown (+ New API proxy) ---
  const aPath = authPath(rawPath);
  if (aPath != null) {
    try {
      if (req.method === "GET" && (aPath === "/config" || aPath === "/")) {
        const country = countryFromRequest(req);
        const kinds = captchaKindsForRequest(req);
        const puzzleOk = kinds.includes("puzzle");
        const mode = puzzleOk ? "slide" : "turnstile";
        const sitekey = TURNSTILE_SITEKEY;
        const turnstileLive = isLiveSitekey(sitekey);
        // Offer both self-hosted slide puzzle (default, works in CN & behind proxies) and Turnstile.
        return send(req, res, 200, {
          ok: true,
          country: country || null,
          mainlandChina: isMainlandChina(country),
          captchaMode: mode,
          defaultCaptchaKind: puzzleOk ? "puzzle" : "turnstile",
          captchaSelectable: kinds.length > 1,
          captchaKinds: kinds,
          turnstileSitekey: turnstileLive ? sitekey : null,
          turnstileLive,
          slideAvailable: puzzleOk,
          puzzleAvailable: puzzleOk,
          otpCooldownSec: OTP_COOLDOWN_SEC,
          resendLive: Boolean(process.env.RESEND_API_KEY),
          mock: !turnstileLive || !process.env.TURNSTILE_SECRET_KEY,
        });
      }

      if (req.method === "GET" && aPath === "/geo") {
        const country = countryFromRequest(req);
        return send(req, res, 200, {
          ok: true,
          country: country || null,
          mainlandChina: isMainlandChina(country),
          captchaMode: captchaModeForRequest(req),
          ip_present: Boolean(clientIp(req)),
        });
      }

      if (req.method === "POST" && aPath === "/slide/challenge") {
        if (!captchaKindsForRequest(req).includes("puzzle")) {
          return send(req, res, 403, { ok: false, error: "captcha_kind_unavailable" });
        }
        const ip = clientIp(req);
        const rl = checkAuthRateLimit("slide_challenge", ip, AUTH_RATE.slideChallengeIp);
        if (!rl.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "rate_limited",
            retryAfterSec: rl.retryAfterSec,
            limit: rl.limit,
            windowSec: rl.windowSec,
          });
        }
        const ch = createSlideChallenge({ ip });
        return send(req, res, 200, { ok: true, ...ch });
      }

      if (req.method === "POST" && aPath === "/slide/verify") {
        const ip = clientIp(req);
        const rl = checkAuthRateLimit("slide_verify", ip, AUTH_RATE.slideVerifyIp);
        if (!rl.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "rate_limited",
            retryAfterSec: rl.retryAfterSec,
            limit: rl.limit,
            windowSec: rl.windowSec,
          });
        }
        const body = await readJson(req);
        const out = verifySlideAndMintTicket({
          token: body.token || body.challengeToken || "",
          offset: body.offset,
          ip,
          // Pass through so sealed verifier can reject plaintext gap answers.
          gap: Object.prototype.hasOwnProperty.call(body, "gap") ? body.gap : undefined,
        });
        if (!out.ok) return send(req, res, 400, out);
        return send(req, res, 200, out);
      }

      if (req.method === "GET" && aPath === "/cooldown") {
        const kind = url.searchParams.get("kind") || "verify_email";
        const email = url.searchParams.get("email") || "";
        return send(req, res, 200, {
          ok: true,
          kind,
          email: email ? email.toLowerCase() : null,
          ...cooldownStatus(kind, email),
        });
      }

      // Proxied send with captcha + cooldown (signup / resend verify)
      if (req.method === "POST" && (aPath === "/send-verification" || aPath === "/send-code")) {
        const body = await readJson(req);
        const email = String(body.to || body.email || "")
          .trim()
          .toLowerCase();
        if (!email || !email.includes("@")) {
          return send(req, res, 400, { ok: false, error: "invalid_email" });
        }
        // API-188: disposable/temp domain denylist (covers +aliases on those domains).
        const disposableSend = assertNotDisposableEmail(email);
        if (!disposableSend.ok) {
          return send(req, res, disposableSend.status || 403, {
            ok: false,
            error: disposableSend.error,
            message: disposableSend.message,
            domain: disposableSend.domain || undefined,
          });
        }
        const ip = clientIp(req);
        const rl = checkSendCodeRateLimits(ip, email);
        if (!rl.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "rate_limited",
            retryAfterSec: rl.retryAfterSec,
            limit: rl.limit,
            windowSec: rl.windowSec,
          });
        }
        const kind =
          body.kind === "password_reset"
            ? "password_reset"
            : body.purpose === "resend_verify"
              ? "resend_verify"
              : "verify_email";
        // API-164: never honor client skipCaptcha. Resend may skip only with a
        // live captcha grant from a prior captcha-gated send for this mailbox.
        const wantsResendSkip = body.purpose === "resend_verify";
        const skipCaptcha = wantsResendSkip && hasCaptchaGrant(email);
        if (!skipCaptcha) {
          const captcha = await verifyCaptchaForAuth(req, body);
          if (!captcha.ok) {
            return send(req, res, 400, {
              ok: false,
              error: captcha.error || "captcha_failed",
            });
          }
        }
        const cd = checkOtpCooldown(kind, email);
        if (!cd.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "otp_cooldown",
            retryAfterSec: cd.retryAfterSec,
            cooldownSec: cd.cooldownSec,
          });
        }
        // Captcha owned by CacheDeep — never require New API Turnstile on this path.
        const proxied =
          kind === "password_reset"
            ? await proxyNewApiReset(email, undefined)
            : await proxyNewApiVerification(email, undefined);
        if (!proxied.ok) {
          const status = authMailProxyStatus(proxied);
          return send(req, res, status, {
            ok: false,
            error: proxied.data?.message || "send_failed",
            upstream: proxied.data,
          });
        }
        markOtpSent(kind, email);
        // Also bind cooldown across related kinds for the same mailbox
        if (kind === "verify_email") markOtpSent("resend_verify", email);
        if (kind === "resend_verify") markOtpSent("verify_email", email);
        // Refresh grant so legitimate resend stays captcha-free within window.
        markCaptchaGrant(email);
        return send(req, res, 200, {
          ok: true,
          kind,
          to: email,
          cooldownSec: OTP_COOLDOWN_SEC,
          retryAfterSec: OTP_COOLDOWN_SEC,
          upstream: { success: true },
        });
      }

      if (req.method === "POST" && aPath === "/send-reset") {
        const body = await readJson(req);
        const email = String(body.to || body.email || "")
          .trim()
          .toLowerCase();
        if (!email || !email.includes("@")) {
          return send(req, res, 400, { ok: false, error: "invalid_email" });
        }
        const disposableReset = assertNotDisposableEmail(email);
        if (!disposableReset.ok) {
          return send(req, res, disposableReset.status || 403, {
            ok: false,
            error: disposableReset.error,
            message: disposableReset.message,
            domain: disposableReset.domain || undefined,
          });
        }
        const ip = clientIp(req);
        const rl = checkSendCodeRateLimits(ip, email);
        if (!rl.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "rate_limited",
            retryAfterSec: rl.retryAfterSec,
            limit: rl.limit,
            windowSec: rl.windowSec,
          });
        }
        const captcha = await verifyCaptchaForAuth(req, body);
        if (!captcha.ok) {
          return send(req, res, 400, {
            ok: false,
            error: captcha.error || "captcha_failed",
          });
        }
        const cd = checkOtpCooldown("password_reset", email);
        if (!cd.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "otp_cooldown",
            retryAfterSec: cd.retryAfterSec,
            cooldownSec: cd.cooldownSec,
          });
        }
        const proxied = await proxyNewApiReset(email, undefined);
        if (!proxied.ok) {
          const status = authMailProxyStatus(proxied);
          return send(req, res, status, {
            ok: false,
            error: proxied.data?.message || "send_failed",
            upstream: proxied.data,
          });
        }
        markOtpSent("password_reset", email);
        markCaptchaGrant(email);
        return send(req, res, 200, {
          ok: true,
          kind: "password_reset",
          to: email,
          cooldownSec: OTP_COOLDOWN_SEC,
          retryAfterSec: OTP_COOLDOWN_SEC,
        });
      }

      // Authenticated email change — OTP to *new* mailbox, then admin field update.
      if (req.method === "POST" && aPath === "/email-change/request") {
        const { accessToken, userId } = bearerAndUser(req);
        if (!accessToken || !userId) {
          return send(req, res, 401, { ok: false, error: "unauthorized" });
        }
        let self;
        try {
          self = await fetchSelfAsUser({ accessToken, userId });
        } catch (e) {
          return send(req, res, e.status || 401, {
            ok: false,
            error: e.code || "unauthorized",
          });
        }
        const body = await readJson(req);
        const checkedEmail = validateAccountEmail(body.email || body.to || "");
        if (!checkedEmail.ok) {
          return send(req, res, 400, { ok: false, error: "invalid_email" });
        }
        const email = checkedEmail.email;
        const currentEmail = String(self.email || "")
          .trim()
          .toLowerCase();
        if (currentEmail && email === currentEmail) {
          return send(req, res, 400, { ok: false, error: "same_email" });
        }
        // Soft uniqueness check via admin search (best-effort).
        if (hasNewApiAdmin()) {
          try {
            const found = await searchUsers({
              keyword: email,
              page: 1,
              pageSize: 20,
            });
            const clash = (found.items || []).some(
              (u) =>
                String(u.email || "")
                  .trim()
                  .toLowerCase() === email && Number(u.id) !== Number(self.id)
            );
            if (clash) {
              return send(req, res, 409, { ok: false, error: "email_in_use" });
            }
          } catch {
            /* ignore — confirm path still updates */
          }
        }
        const cd = checkOtpCooldown("email_change", email);
        if (!cd.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "otp_cooldown",
            retryAfterSec: cd.retryAfterSec,
            cooldownSec: cd.cooldownSec,
          });
        }
        const code = createOtpCode();
        saveEmailChangeChallenge({
          userId: Number(self.id),
          email,
          code,
        });
        const mailed = await sendTransactional({
          kind: "email_change",
          to: email,
          code,
        });
        if (!mailed.ok) {
          return send(req, res, 502, {
            ok: false,
            error: mailed.error || "send_failed",
          });
        }
        markOtpSent("email_change", email);
        return send(req, res, 200, {
          ok: true,
          kind: "email_change",
          to: email,
          cooldownSec: OTP_COOLDOWN_SEC,
          retryAfterSec: OTP_COOLDOWN_SEC,
          mock: Boolean(mailed.mock),
          // Only echo code when Resend is mocked.
          code: mailed.mock ? mailed.code : undefined,
        });
      }

      if (req.method === "POST" && aPath === "/email-change/confirm") {
        const { accessToken, userId } = bearerAndUser(req);
        if (!accessToken || !userId) {
          return send(req, res, 401, { ok: false, error: "unauthorized" });
        }
        let self;
        try {
          self = await fetchSelfAsUser({ accessToken, userId });
        } catch (e) {
          return send(req, res, e.status || 401, {
            ok: false,
            error: e.code || "unauthorized",
          });
        }
        const body = await readJson(req);
        const checkedEmail = validateAccountEmail(body.email || body.to || "");
        if (!checkedEmail.ok) {
          return send(req, res, 400, { ok: false, error: "invalid_email" });
        }
        const email = checkedEmail.email;
        const code = String(body.code || "").trim();
        const consumed = consumeEmailChangeChallenge({
          userId: Number(self.id),
          email,
          code,
        });
        if (!consumed.ok) {
          const status =
            consumed.error === "invalid_code"
              ? 400
              : consumed.error === "otp_expired"
                ? 410
                : 400;
          return send(req, res, status, {
            ok: false,
            error: consumed.error || "invalid_code",
          });
        }
        // Session identity must match challenge user.
        if (Number(consumed.userId) !== Number(self.id)) {
          return send(req, res, 403, { ok: false, error: "identity_mismatch" });
        }
        if (!hasNewApiAdmin()) {
          return send(req, res, 503, {
            ok: false,
            error: "no_admin_token",
          });
        }
        const previousEmail = String(self.email || "")
          .trim()
          .toLowerCase();
        const updated = await updateUserFields(self.id, {
          email: consumed.email,
        });
        if (!updated.ok) {
          return send(req, res, 502, {
            ok: false,
            error: updated.error || "update_failed",
          });
        }
        const savedEmail = String(updated.user?.email || "")
          .trim()
          .toLowerCase();
        const wantedEmail = String(consumed.email || "")
          .trim()
          .toLowerCase();
        if (!wantedEmail || savedEmail !== wantedEmail) {
          return send(req, res, 502, {
            ok: false,
            error: "email_not_saved",
          });
        }
        if (previousEmail && previousEmail.includes("@") && previousEmail !== consumed.email) {
          sendTransactional({
            kind: "email_change_notify",
            to: previousEmail,
            oldEmail: previousEmail,
          }).catch(() => {});
        }
        return send(req, res, 200, {
          ok: true,
          email: consumed.email,
          user: updated.user,
        });
      }

      // Public username availability (debounce-friendly). Never leaks other users.
      if (
        (req.method === "GET" || req.method === "POST") &&
        (aPath === "/check-username" || aPath === "/username-available")
      ) {
        let username = "";
        if (req.method === "GET") {
          username = String(url.searchParams.get("username") || "").trim();
        } else {
          const body = await readJson(req);
          username = String(body.username || body.user || "").trim();
        }
        const normalized = username.toLowerCase();
        if (!normalized) {
          return send(req, res, 400, {
            ok: false,
            available: false,
            reason: "empty",
            username: "",
          });
        }
        if (!/^[a-z0-9_\-.]{3,20}$/i.test(normalized)) {
          return send(req, res, 200, {
            ok: true,
            available: false,
            reason: "invalid",
            username: normalized,
          });
        }
        if (!hasNewApiAdmin()) {
          return send(req, res, 503, {
            ok: false,
            available: false,
            reason: "check_unavailable",
            username: normalized,
          });
        }
        try {
          const taken = await usernameExists(normalized);
          return send(req, res, 200, {
            ok: true,
            available: !taken,
            reason: taken ? "taken" : "available",
            username: normalized,
          });
        } catch (e) {
          return send(req, res, 503, {
            ok: false,
            available: false,
            reason: "check_failed",
            username: normalized,
            error: e.message || "check_failed",
          });
        }
      }

      // Proxy New API register → idempotent welcome 1 Deep (server-side only).
      if (req.method === "POST" && aPath === "/register") {
        const body = await readJson(req);
        const username = String(body.username || "").trim();
        const password = String(body.password || "");
        const email = String(body.email || "")
          .trim()
          .toLowerCase();
        const verification_code = String(
          body.verification_code || body.verificationCode || ""
        ).trim();
        if (!username || !password || !email || !verification_code) {
          return send(req, res, 400, {
            success: false,
            ok: false,
            error: "missing_fields",
            message: "username, password, email, verification_code required",
          });
        }
        // API-188: block disposable domains at register (even if OTP was issued earlier).
        const disposableReg = assertNotDisposableEmail(email);
        if (!disposableReg.ok) {
          return send(req, res, disposableReg.status || 403, {
            success: false,
            ok: false,
            error: disposableReg.error,
            message: disposableReg.message,
            domain: disposableReg.domain || undefined,
          });
        }
        const regIp = clientIp(req);
        const regRl = checkAuthRateLimit("register", regIp, AUTH_RATE.registerIp);
        if (!regRl.ok) {
          return send(req, res, 429, {
            success: false,
            ok: false,
            error: "rate_limited",
            message: "嘗試次數過多，請稍後再試",
            retryAfterSec: regRl.retryAfterSec,
            limit: regRl.limit,
            windowSec: regRl.windowSec,
          });
        }
        // Gmail + major +alias providers: reject duplicates before create
        // (welcome grant). Typed email still forwarded to New API for OTP match.
        if (hasNewApiAdmin()) {
          try {
            const clash = await findGmailCanonicalConflict(email);
            if (clash) {
              return send(req, res, 409, {
                success: false,
                ok: false,
                error: "email_already_registered",
                message: "此電郵已註冊",
                canonical: clash.canonical,
              });
            }
          } catch (e) {
            return send(req, res, 503, {
              success: false,
              ok: false,
              error: "email_uniqueness_check_failed",
              message: "暫時無法驗證電郵，請稍後再試",
              detail: e.message || "gmail_normalize_failed",
            });
          }
        }
        const turnstile =
          body.turnstile ||
          body.turnstileToken ||
          body["cf-turnstile-response"] ||
          "";
        const affRaw = String(body.aff_code || body.affCode || "").trim();
        const signupInvite = lookupSignupInvite(affRaw);
        // Special signup invites (e.g. FEIYU6767) are CacheDeep-only — do not
        // forward to New API aff (those are short per-user codes).
        let ladderInvite = null;
        try {
          ladderInvite = signupInvite ? null : resolveInviteCode(affRaw);
        } catch {
          ladderInvite = null;
        }
        const affForUpstream = signupInvite || ladderInvite ? undefined : affRaw || undefined;
        const registerUrl = new URL(`${newApiBase()}/api/user/register`);
        // Captcha already owned by CacheDeep on OTP send; New API turnstile_check=false.
        if (turnstile) registerUrl.searchParams.set("turnstile", turnstile);
        let upstream;
        try {
          const resUp = await fetch(registerUrl.toString(), {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              username,
              password,
              email,
              verification_code,
              aff_code: affForUpstream,
            }),
          });
          const data = await resUp.json().catch(() => ({}));
          upstream = { status: resUp.status, data, ok: resUp.ok && data?.success !== false };
        } catch (e) {
          return send(req, res, 502, {
            success: false,
            ok: false,
            error: "register_upstream_error",
            message: e.message || "register_failed",
          });
        }
        if (!upstream.ok) {
          const status =
            upstream.status && upstream.status >= 400 ? upstream.status : 400;
          return send(req, res, status, {
            success: false,
            ok: false,
            error: upstream.data?.message || upstream.data?.error || "register_failed",
            message: upstream.data?.message || "register_failed",
            upstream: upstream.data,
          });
        }

        if (ladderInvite) {
          try {
            const inviteeId = await resolveUserIdByUsername(username);
            if (inviteeId) {
              bindInvite({
                inviteeId,
                body: { code: affRaw },
                ip: regIp,
                deviceId: String(body.device_id || body.deviceId || req.headers["x-cd-device-id"] || "").trim(),
                inviteeEmail: email,
                bindSource: "register",
              });
            }
          } catch (e) {
            console.error(JSON.stringify({ level: "error", msg: "register_invite_bind_failed", error: String(e?.message || e).slice(0, 120) }));
          }
        }

        const splitCfg = readWelcomeSplitConfig();
        const useSplit = Boolean(splitCfg.enabled && !signupInvite);
        let welcome = null;
        try {
          // Special invite replaces default welcome amount (e.g. 5 Deep for FEIYU6767).
          // When welcome_split is enabled (without special invite), grant immediate_deep
          // now and unlock first_call_deep automatically after the first real API call.
          welcome = await grantWelcomeForUsername(
            username,
            signupInvite
              ? {
                  deep: signupInvite.deep,
                  note: `signup:${signupInvite.code}`,
                }
              : useSplit
              ? {
                  deep: splitCfg.immediate_deep,
                  note: "welcome_split:immediate",
                }
              : {}
          );
        } catch (e) {
          welcome = {
            ok: false,
            error: e.message || "welcome_grant_failed",
          };
        }

        let welcomeSplitOut = null;
        if (useSplit && welcome?.ok && welcome?.user_id) {
          try {
            const enrolled = enrollFirstCallBonus(welcome.user_id, {
              immediateDeep: splitCfg.immediate_deep,
              bonusDeep: splitCfg.first_call_deep,
            });
            if (enrolled.ok) {
              welcomeSplitOut = {
                enabled: true,
                status: enrolled.row?.status || "awaiting_call",
                immediate_deep: splitCfg.immediate_deep,
                bonus_deep: splitCfg.first_call_deep,
                total_deep: Math.round((splitCfg.immediate_deep + splitCfg.first_call_deep) * 100) / 100,
              };
            }
          } catch (e) {
            console.error(JSON.stringify({ level: "error", msg: "welcome_split_enroll_failed", error: String(e?.message || e).slice(0, 120) }));
          }
        }

        const grantedDeep = signupInvite
          ? signupInvite.deep
          : useSplit
          ? splitCfg.immediate_deep
          : welcomeDeepAmount();
        return send(req, res, 200, {
          success: true,
          ok: true,
          message: upstream.data?.message || "ok",
          data: upstream.data?.data ?? null,
          welcome_deep: grantedDeep,
          welcome_split: welcomeSplitOut,
          signup_invite: signupInvite
            ? { code: signupInvite.code, deep: signupInvite.deep }
            : null,
          welcome,
        });
      }

      // Authenticated retry / claim for welcome trial (idempotent; no double credit).
      if (req.method === "POST" && aPath === "/welcome-credit") {
        const session = sessionFromRequest(req);
        let userId = session?.userId || null;
        if (!userId) {
          const { accessToken, userId: hdrUid } = bearerAndUser(req);
          if (accessToken && hdrUid) {
            try {
              const self = await fetchSelfAsUser({
                accessToken,
                userId: hdrUid,
              });
              userId = self?.id || null;
            } catch {
              return send(req, res, 401, { ok: false, error: "unauthorized" });
            }
          }
        }
        if (!userId) {
          return send(req, res, 401, {
            ok: false,
            error: "unauthorized",
            message: "Pay session or New API bearer required",
          });
        }
        const apiId = toNewApiUserId(userId) || String(userId).replace(/^cd_uid_/, "");
        const splitCfg = readWelcomeSplitConfig();
        if (hasWelcomeGrant(apiId)) {
          const onboarding = await getOnboardingStatus(apiId).catch(() => ({ enrolled: false }));
          return send(req, res, 200, {
            ok: true,
            already: true,
            deep: onboarding?.enrolled ? onboarding.immediate_deep : welcomeDeepAmount(),
            user_id: Number(apiId) || apiId,
            idempotency_key: welcomeIdempotencyKey(apiId),
            welcome_split: onboarding?.enrolled ? onboarding : null,
          });
        }
        const gate = await assertNewAccount(apiId);
        if (!gate.ok) {
          return send(req, res, 403, {
            ...gate,
            welcome_deep: welcomeDeepAmount(),
          });
        }
        const result = await grantWelcomeDeep(
          apiId,
          splitCfg.enabled
            ? { deep: splitCfg.immediate_deep, note: "welcome_split:immediate" }
            : {}
        );
        let welcomeSplitOut = null;
        if (splitCfg.enabled && result.ok) {
          try {
            const enrolled = enrollFirstCallBonus(apiId, {
              immediateDeep: splitCfg.immediate_deep,
              bonusDeep: splitCfg.first_call_deep,
            });
            if (enrolled.ok) {
              welcomeSplitOut = {
                enabled: true,
                status: enrolled.row?.status || "awaiting_call",
                immediate_deep: splitCfg.immediate_deep,
                bonus_deep: splitCfg.first_call_deep,
                total_deep: Math.round((splitCfg.immediate_deep + splitCfg.first_call_deep) * 100) / 100,
              };
            }
          } catch (e) {
            console.error(JSON.stringify({ level: "error", msg: "welcome_split_enroll_retry_failed", error: String(e?.message || e).slice(0, 120) }));
          }
        }
        const status = result.ok ? 200 : 502;
        return send(req, res, status, {
          ...result,
          welcome_deep: splitCfg.enabled ? splitCfg.immediate_deep : welcomeDeepAmount(),
          welcome_split: welcomeSplitOut,
        });
      }

      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        ok: false,
        error: e.message || "auth_error",
      });
    }
  }

  // --- Public model status history (uptime day segments) ---
  const shPath = statusHistoryPath(rawPath);
  if (shPath != null) {
    try {
      if (req.method === "GET" && (shPath === "/" || shPath === "/public")) {
        if (limitPublicRead(req, res, "status_history")) return;
        const days = url.searchParams.get("days");
        return send(req, res, 200, buildHistory({ days }));
      }
      if (
        (req.method === "POST" || req.method === "GET") &&
        (shPath === "/probe" || shPath === "/check")
      ) {
        const body = req.method === "POST" ? ((await readJson(req).catch(() => null)) || {}) : {};
        const forceAdmin = (body.force === true || req.headers["x-cd-force-probe"] === "1") && Boolean(req.headers.authorization || req.headers["x-cd-sidecar-token"]);
        if (forceAdmin) {
          if (!(await requireAdminOrSend(req, res))) return;
          if (body.model === "kimi") {
            const kr = await runKimiProbeNow("admin");
            return send(req, res, 200, {
              ok: kr?.ok !== false,
              model: "kimi-k3.2-flash",
              sample: kr?.sample || kr,
              error: kr?.error || null,
              cached: false,
            });
          }
          const result = await runAndRecordProbe("admin");
          const kimi = body.model === "all" ? await runKimiProbeNow("admin") : null;
          return send(req, res, 200, {
            ok: true,
            model: STATUS_PUBLIC_MODEL,
            sample: result.sample,
            kimi: kimi?.sample || null,
            history: result.history,
            busy: result.busy || false,
            cached: false,
          });
        }
        const ip = clientIp(req);
        const rl = checkAuthRateLimit(
          "status_probe",
          ip,
          AUTH_RATE.statusProbeIp
        );
        if (!rl.ok) {
          return send(req, res, 429, {
            ok: false,
            error: "rate_limited",
            retryAfterSec: rl.retryAfterSec,
            limit: rl.limit,
            windowSec: rl.windowSec,
          });
        }
        const result = await runCachedLiveProbe("live_check");
        return send(req, res, 200, {
          ok: true,
          model: STATUS_PUBLIC_MODEL,
          sample: result.sample,
          history: result.history,
          busy: result.busy || false,
          cached: Boolean(result.cached),
        });
      }
      if (req.method === "GET" && shPath === "/job") {
        if (!(await requireAdminOrSend(req, res))) return;
        return send(req, res, 200, {
          ok: true,
          ...getStatusHistoryJobStatus(),
        });
      }
      if (req.method === "PUT" && shPath === "/interval") {
        if (!(await requireAdminOrSend(req, res))) return;
        const body = (await readJson(req)) || {};
        try {
          const saved = setProbeIntervalMinutes(body.intervalMinutes ?? body.interval_minutes);
          return send(req, res, 200, { ok: true, ...saved });
        } catch (e) {
          return send(req, res, e.status || 400, { ok: false, error: e.message || "interval_invalid" });
        }
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        ok: false,
        error: e.message || "status_history_error",
      });
    }
  }

  // --- Provider snapshots (OpenDesign screenshot/manual + local drain) ---
  const provPath = providersApiPath(rawPath);
  if (provPath != null) {
    try {
      if (!(await requireSiteAdminOrSession(req, res, url))) return;
      if (req.method === "GET" && (provPath === "/" || provPath === "/public")) {
        const cfg = readProviders();
        const flashShare = url.searchParams.get("flashShare");
        const ecoShare = url.searchParams.get("ecoShare");
        const skipDrain = url.searchParams.get("drain") === "0";
        const opts = {
          flashShare: flashShare != null ? Number(flashShare) : undefined,
          ecoShare: ecoShare != null ? Number(ecoShare) : undefined,
        };
        const payload = skipDrain
          ? publicProvidersPayload(cfg, opts)
          : await publicProvidersPayloadWithDrain(cfg, opts);
        return send(req, res, 200, {
          ...payload,
          vision_autofill: hasProvidersChatKey(),
        });
      }
      if (req.method === "GET" && provPath === "/helper") {
        const cfg = readProviders();
        const numParam = (k) => {
          const raw = url.searchParams.get(k);
          if (raw == null || raw === "") return undefined;
          const n = Number(raw);
          return Number.isFinite(n) ? n : undefined;
        };
        const helper = costVsSellHelper(
          {
            flashShare: numParam("flashShare"),
            ecoShare: numParam("ecoShare"),
            monthlyCostUsd: numParam("monthlyCostUsd"),
            codingRemainPct: numParam("codingRemainPct"),
          },
          cfg.costModel
        );
        return send(req, res, 200, { ok: true, helper, costModel: cfg.costModel });
      }
      if (req.method === "POST" && provPath === "/parse-screenshot") {
        const body = await readJson(req, SCREENSHOT_BODY_LIMIT);
        const result = await parseOdScreenshot({
          imageBase64: body?.imageBase64 || body?.image || body?.dataUrl,
          mimeType: body?.mimeType || body?.mime,
        });
        if (!result.ok) {
          return send(req, res, result.status || 502, result);
        }
        return send(req, res, 200, result);
      }
      if (req.method === "POST" && provPath === "/parse-countdown") {
        const body = await readJson(req);
        const iso = parseCountdownToIso(
          body?.countdownText || body?.text || "",
          body?.now ? Date.parse(body.now) : Date.now()
        );
        if (!iso) {
          return send(req, res, 400, {
            ok: false,
            error: "countdown_unparsed",
            message: "無法解析倒數（例：6d 1h、6天1小时）",
          });
        }
        return send(req, res, 200, { ok: true, windowResetsAt: iso });
      }
      if (req.method === "PUT" && provPath === "/") {
        const body = await readJson(req);
        const force = Boolean(body?.force);
        const now = Date.now();
        if (body?.account && typeof body.account === "object") {
          const acc = { ...body.account };
          if (acc.windowCountdownText && !acc.windowResetsAt) {
            const iso = parseCountdownToIso(acc.windowCountdownText, now);
            if (iso) acc.windowResetsAt = iso;
          }
          const check = validateAccountSave(normalizeAccount({ ...acc }), { force, now });
          if (!check.ok) {
            return send(req, res, 400, check);
          }
          body.account = acc;
        }
        if (Array.isArray(body?.accounts)) {
          for (let i = 0; i < body.accounts.length; i++) {
            const raw = body.accounts[i];
            let acc = { ...raw };
            if (acc.windowCountdownText && !acc.windowResetsAt) {
              const iso = parseCountdownToIso(acc.windowCountdownText, now);
              if (iso) acc.windowResetsAt = iso;
            }
            const normalized = normalizeAccount(acc);
            const check = validateAccountSave(normalized, { force, now });
            if (!check.ok) {
              return send(req, res, 400, {
                ...check,
                account_id: normalized.id,
              });
            }
            // Write back only windowResetsAt (countdown→ISO). Replacing the whole
            // row with normalizeAccount() would invent codingSnapshotAt/updatedAt
            // and let stampCodingSnapshot clobber stored drain baselines.
            if (acc.windowResetsAt) {
              body.accounts[i] = { ...raw, windowResetsAt: acc.windowResetsAt };
            }
          }
        }
        const next = mergeProviders(body || {}, { force, now });
        const payload = await publicProvidersPayloadWithDrain(next);
        return send(req, res, 200, {
          ...payload,
          saved: true,
          vision_autofill: hasProvidersChatKey(),
        });
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        ok: false,
        error: e.message || "providers_error",
      });
    }
  }

  // --- Live public pricing SSOT (amounts + GroupRatio sync) ---
  const pubPricePath = publicPricingPath(rawPath);
  if (pubPricePath != null) {
    try {
      if (req.method === "GET" && (pubPricePath === "/" || pubPricePath === "/public")) {
        const cfg = readPricing();
        return send(req, res, 200, publicPricingPayload(cfg), {
          "Cache-Control": "no-store",
        });
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        error: e.message || "pricing_error",
      });
    }
  }

  const pricePath = pricingApiPath(rawPath);
  if (pricePath != null) {
    try {
      if (req.method === "GET" && (pricePath === "/" || pricePath === "/public")) {
        const cfg = readPricing();
        return send(req, res, 200, publicPricingPayload(cfg), {
          "Cache-Control": "no-store",
        });
      }
      if (req.method === "PUT" && pricePath === "/") {
        if (!(await requireSiteAdminOrSession(req, res, url))) return;
        const body = await readJson(req);
        const forceSync =
          body?.force_billing_sync === true ||
          body?.sync === true ||
          url.searchParams.get("sync") === "1";
        const prev = readPricing();
        const next = mergePricing(body || {});
        const ratioChanged =
          Number(prev.standard?.group_ratio) !== Number(next.standard?.group_ratio) ||
          Number(prev.promo?.group_ratio) !== Number(next.promo?.group_ratio);
        // Sync when ratios change, tier fields were posted, or caller forces it.
        if (forceSync || ratioChanged || body?.standard || body?.promo) {
          const sync = await syncNewApiGroupRatio(next);
          const latest = readPricing();
          const hooked = {
            ...latest,
            billing_hook: {
              ...latest.billing_hook,
              last_sync: new Date().toISOString(),
              last_error: sync.ok ? null : sync.detail,
            },
          };
          writePricing(hooked);
          return send(req, res, 200, {
            ok: true,
            pricing: publicPricingPayload(hooked),
            billing_sync: sync,
          });
        }
        return send(req, res, 200, {
          ok: true,
          pricing: publicPricingPayload(next),
          billing_sync: null,
        });
      }
      if (req.method === "POST" && pricePath === "/sync") {
        if (!(await requireSiteAdminOrSession(req, res, url))) return;
        const cfg = readPricing();
        const sync = await syncNewApiGroupRatio(cfg);
        const latest = readPricing();
        const hooked = {
          ...latest,
          billing_hook: {
            ...latest.billing_hook,
            last_sync: new Date().toISOString(),
            last_error: sync.ok ? null : sync.detail,
            last_window: cfg.active_window,
          },
        };
        writePricing(hooked);
        return send(req, res, 200, {
          ok: sync.ok,
          pricing: publicPricingPayload(hooked),
          billing_sync: sync,
        });
      }
      if (req.method === "POST" && pricePath === "/window-sync") {
        if (!(await requireSiteAdminOrSession(req, res, url))) return;
        const body = await readJson(req).catch(() => ({}));
        const result = await runPricingWindowSyncOnce({
          force: body?.force === true || url.searchParams.get("force") === "1",
        });
        return send(req, res, 200, {
          ok: true,
          ...result,
          status: getPricingWindowSyncStatus(),
          pricing: publicPricingPayload(readPricing()),
        });
      }
      if (req.method === "GET" && pricePath === "/window") {
        const cfg = readPricing();
        return send(req, res, 200, {
          active_window: cfg.active_window,
          active_window_meta: cfg.active_window_meta,
          standard_group_ratio: cfg.standard.group_ratio,
          peak: cfg.standard.peak,
          off_peak: cfg.standard.off_peak,
          status: getPricingWindowSyncStatus(),
        }, { "Cache-Control": "no-store" });
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        error: e.message || "pricing_error",
      });
    }
  }

  // --- Extension device trial (1 Deep / device; server ledger) ---
  const ePath = extApiPath(rawPath);
  if (ePath != null) {
    try {
      if (req.method === "GET" && (ePath === "/" || ePath === "/health")) {
        return send(
          req,
          res,
          200,
          publicExtTrialHealth({
            trial_deep: TRIAL_DEEP,
            model: TRIAL_MODEL,
            bind_model: BIND_MODEL,
            upstream_configured: hasTrialUpstream(),
          })
        );
      }

      // --- Account bind (login → opaque cdx_ token; no typed sk- in UI) ---
      if (req.method === "POST" && ePath === "/bind") {
        if (!requireExtOfficialWebOrigin(req, res)) return;
        const body = await readJson(req);
        const auth = String(req.headers.authorization || "");
        const accessToken = auth.startsWith("Bearer ")
          ? auth.slice(7).trim()
          : String(body.access_token || body.accessToken || "").trim();
        const userId =
          req.headers["new-api-user"] ||
          body.user_id ||
          body.userId ||
          "";
        const result = await bindExtensionAccount({
          accessToken,
          userId,
          device_id:
            body.device_id ||
            body.deviceId ||
            req.headers["x-cd-device-id"] ||
            "",
          soft_fp:
            body.soft_fp || body.softFp || req.headers["x-cd-soft-fp"] || "",
          ip: clientIp(req),
        });
        // Never leak upstream sk in error payloads.
        if (result && result.api_key) delete result.api_key;
        return send(req, res, result.ok ? 200 : result.status || 400, result);
      }

      if (
        (req.method === "GET" || req.method === "POST") &&
        (ePath === "/account" || ePath === "/bind/status")
      ) {
        let body = {};
        if (req.method === "POST") {
          try {
            body = await readJson(req);
          } catch {
            body = {};
          }
        }
        const token = extractBindToken(req, body);
        const result = bindAccountStatus(token);
        return send(
          req,
          res,
          result.ok ? 200 : result.need_login ? 401 : 400,
          result
        );
      }

      if (req.method === "POST" && ePath === "/unbind") {
        const body = await readJson(req);
        const token = extractBindToken(req, body);
        const result = revokeBind(token);
        return send(req, res, result.ok ? 200 : 400, result);
      }

      if (req.method === "POST" && ePath === "/chat") {
        const body = await readJson(req, EXT_CHAT_BODY_LIMIT);
        const token = extractBindToken(req, body);
        const wantStream = Boolean(body.stream);
        const result = await bindChat({
          bind_token: token,
          messages: body.messages,
          temperature: body.temperature,
          stream: wantStream,
          thinking: body.thinking,
          action: body.action,
          has_vision: Boolean(body.has_vision || body.hasVision),
        });
        if (!result.ok) {
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
            need_login: Boolean(result.need_login),
            message: result.message || result.detail || result.error,
            console_url: "https://cachedeep.com/console/?ext=1",
          });
        }
        if (result.stream && result.upstreamRes) {
          const up = result.upstreamRes;
          const cors = corsHeaders(req);
          res.writeHead(up.status, {
            "Content-Type":
              up.headers.get("content-type") || "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "Access-Control-Allow-Origin": cors["Access-Control-Allow-Origin"],
            Vary: "Origin",
            "X-CD-Public-Model": result.public_model || "deepseek-v4.1-flash",
            "X-CD-Route": result.route || "",
          });
          if (up.body && typeof up.body.getReader === "function") {
            const reader = up.body.getReader();
            const pump = async () => {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                res.write(Buffer.from(value));
              }
              res.end();
            };
            pump().catch(() => {
              try {
                res.end();
              } catch {
                /* ignore */
              }
            });
            return;
          }
          const text = await up.text();
          res.end(text);
          return;
        }
        return send(req, res, 200, {
          ...result.completion,
          ok: true,
          account: result.account,
          spent_deep: result.spent_deep,
          model: result.public_model || "deepseek-v4.1-flash",
        });
      }

      if (req.method === "POST" && ePath === "/trial/claim") {
        const body = await readJson(req);
        const deviceId =
          body.device_id ||
          body.deviceId ||
          req.headers["x-cd-device-id"] ||
          "";
        const auth = String(req.headers.authorization || "");
        const accessToken = auth.startsWith("Bearer ")
          ? auth.slice(7).trim()
          : String(body.access_token || body.accessToken || "").trim();
        const bindToken = extractBindToken(req, body);
        const result = claimDeviceTrial({
          device_id: deviceId,
          ip: clientIp(req),
          // Caddy injects X-CD-Remote-IP ({remote_host}); never trust client x-cd-remote-host.
          remote_host: req.headers["x-cd-remote-ip"],
          headers: req.headers,
          user_agent: req.headers["user-agent"],
          accept_language: req.headers["accept-language"],
          soft_fp: body.soft_fp || body.softFp || req.headers["x-cd-soft-fp"],
          access_token: accessToken,
          bind_token: bindToken,
        });
        const status = result.ok
          ? 200
          : result.error === "ip_claim_rate_limited" ||
              result.error === "fp_claim_rate_limited" ||
              result.error === "global_claim_rate_limited"
            ? 429
            : 400;
        return send(req, res, status, result);
      }

      if (
        req.method === "GET" &&
        (ePath === "/trial/status" || ePath === "/trial")
      ) {
        const deviceId =
          url.searchParams.get("device_id") ||
          req.headers["x-cd-device-id"] ||
          "";
        const result = deviceTrialStatus(deviceId);
        return send(req, res, result.ok === false ? 400 : 200, result);
      }

      if (req.method === "POST" && ePath === "/trial/status") {
        const body = await readJson(req);
        const deviceId =
          body.device_id ||
          body.deviceId ||
          req.headers["x-cd-device-id"] ||
          "";
        const result = deviceTrialStatus(deviceId);
        return send(req, res, result.ok === false ? 400 : 200, result);
      }

      if (req.method === "POST" && ePath === "/trial/chat") {
        const body = await readJson(req, EXT_CHAT_BODY_LIMIT);
        const deviceId =
          body.device_id ||
          body.deviceId ||
          req.headers["x-cd-device-id"] ||
          "";
        const wantStream = Boolean(body.stream);
        const auth = String(req.headers.authorization || "");
        const accessToken = auth.startsWith("Bearer ")
          ? auth.slice(7).trim()
          : String(body.access_token || body.accessToken || "").trim();
        const clientGone = new AbortController();
        const onClientClose = () => clientGone.abort();
        res.on("close", onClientClose);
        const result = await trialChat({
          signal: clientGone.signal,
          device_id: deviceId,
          messages: body.messages,
          temperature: body.temperature,
          action: body.action,
          thinking: body.thinking,
          stream: wantStream,
          has_vision: Boolean(body.has_vision || body.hasVision),
          ip: clientIp(req),
          // Caddy injects X-CD-Remote-IP ({remote_host}); never trust client x-cd-remote-host.
          remote_host: req.headers["x-cd-remote-ip"],
          headers: req.headers,
          user_agent: req.headers["user-agent"],
          accept_language: req.headers["accept-language"],
          soft_fp: body.soft_fp || body.softFp || req.headers["x-cd-soft-fp"],
          access_token: accessToken,
          bind_token: extractBindToken(req, body),
        });
        if (!(result.ok && result.stream && result.upstreamRes)) {
          res.off("close", onClientClose);
        }
        if (res.destroyed) {
          if (result.ok && result.stream) {
            result.upstreamRes?.body?.cancel?.().catch(() => {});
            refundTrialCharge(result.device_hash, result.request_id);
          }
          return;
        }
        const sendBusy = (body) =>
          send(req, res, 503, body, {
            "Retry-After": String(UPSTREAM_BUSY_RETRY_AFTER_S),
            "X-CD-Request-Id": body.request_id || "",
          });
        if (!result.ok) {
          if (result.error === UPSTREAM_BUSY_CODE) {
            return sendBusy(
              upstreamBusyBody({
                request_id: result.request_id,
                trial: result.trial,
              })
            );
          }
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
            need_login: Boolean(result.need_login),
            message: result.message || result.detail || result.error,
            console_url: result.console_url || "https://cachedeep.com/console/",
            trial: result.remaining_quota != null
              ? {
                  remaining_quota: result.remaining_quota,
                  remaining_deep: result.remaining_deep,
                  exhausted: result.exhausted,
                }
              : undefined,
            detail: result.detail,
          });
        }
        if (result.stream && result.upstreamRes) {
          const primed = await settleTrialStream(result, {
            signal: clientGone.signal,
          });
          res.off("close", onClientClose);
          if (!primed.ok) {
            if (res.destroyed) return;
            return sendBusy(primed.body);
          }
          if (res.destroyed) {
            primed.reader?.cancel().catch(() => {});
            refundTrialCharge(result.device_hash, result.request_id);
            return;
          }
          const cors = corsHeaders(req);
          res.writeHead(200, {
            "Content-Type":
              result.upstreamRes.headers.get("content-type") ||
              "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "Access-Control-Allow-Origin": cors["Access-Control-Allow-Origin"],
            Vary: "Origin",
            "X-CD-Public-Model": result.public_model || "deepseek-v4.1-flash",
            "X-CD-Route": result.route || "",
            "X-CD-Request-Id": result.request_id || "",
          });
          for (const chunk of primed.initial) res.write(Buffer.from(chunk));
          if (!primed.reader) {
            res.end();
            return;
          }
          const reader = primed.reader;
          res.on("close", () => {
            reader.cancel().catch(() => {});
          });
          (async () => {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              res.write(Buffer.from(value));
            }
            res.end();
          })().catch(() => {
            try {
              res.end();
            } catch {
              /* ignore */
            }
          });
          return;
        }
        // OpenAI-shaped completion + trial envelope for the extension.
        return send(req, res, 200, {
          ...result.completion,
          ok: true,
          trial: result.trial,
          need_login: Boolean(result.need_login),
          model: result.public_model || "deepseek-v4.1-flash",
        });
      }

      if (req.method === "POST" && ePath === "/trial/revoke") {
        // Site-admin token only — rotate/revoke abused devices.
        if (!requireSiteAdmin(req, res, url)) return;
        const body = await readJson(req);
        const result = revokeDeviceTrial(
          body.device_id || body.deviceId || body.hash || body.ledger_key
        );
        return send(req, res, result.ok === false ? 404 : 200, result);
      }

      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        ok: false,
        error: e.message || "ext_trial_error",
      });
    }
  }

  // --- Live site config (announcement + cache-hit free promo) ---
  const scPath = siteConfigPath(rawPath);
  if (scPath != null) {
    try {
      if (req.method === "GET" && (scPath === "/" || scPath === "/public")) {
        const cfg = readSiteConfig();
        const freeApi = publicFreeApiPromo();
        return send(req, res, 200, {
          announcement: cfg.announcement,
          promo: {
            ...cfg.promo,
            freeApi,
          },
          welcome_deep: cfg.welcome_deep ?? welcomeDeepAmount(),
          welcome_split: cfg.welcome_split || { enabled: false, immediate_deep: 1, first_call_deep: 2 },
          updated_at: cfg.updated_at,
          billing_hook: {
            option_key: cfg.billing_hook.option_key,
            model: cfg.billing_hook.model,
            normal_cache_ratio: cfg.billing_hook.normal_cache_ratio,
            promo_cache_ratio: cfg.billing_hook.promo_cache_ratio,
            last_sync: cfg.billing_hook.last_sync,
            // never expose admin tokens / raw errors with secrets
            sync_ok: cfg.billing_hook.last_error == null,
          },
        });
      }
      if (req.method === "PUT" && scPath === "/") {
        // Admin UI uses New API session; site-admin token still accepted.
        if (!(await requireSiteAdminOrSession(req, res, url))) return;
        const body = await readJson(req);
        const prev = readSiteConfig();
        const next = mergeSiteConfig(body);
        let sync = null;
        if (
          Boolean(prev.promo?.cacheHitFree) !== Boolean(next.promo?.cacheHitFree) ||
          body?.promo?.force_billing_sync === true
        ) {
          sync = await syncNewApiCacheRatio(next.promo.cacheHitFree);
          next.billing_hook = {
            ...next.billing_hook,
            last_sync: new Date().toISOString(),
            last_error: sync.ok ? null : sync.detail,
          };
          writeSiteConfig(next);
        }
        return send(req, res, 200, {
          ok: true,
          announcement: next.announcement,
          promo: next.promo,
          welcome_deep: next.welcome_deep,
          welcome_split: next.welcome_split,
          updated_at: next.updated_at,
          billing_sync: sync,
        });
      }
      return send(req, res, 404, { error: "not_found", path: rawPath });
    } catch (e) {
      return send(req, res, e.status || 500, {
        error: e.message || "site_config_error",
      });
    }
  }

  const pathname = routePath(rawPath);

  try {
    // Public health — scrub ops leaks (P1 #7). Keep liveness for overlays.
    if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
      return send(req, res, 200, publicPayHealth());
    }

    // 通行證 count project — separate key. Missing key disables only this path.
    if (pathname === "/pass" || pathname.startsWith("/pass/")) {
      return await handlePassHttp(req, res, url, pathname, {
        send,
        requireSession,
        readJson,
      });
    }

    // Admin-only ops dump (replaces former unauth fat GET /api/pay/).
    if (req.method === "GET" && pathname === "/admin/status") {
      const gate = await requirePayAdminOrSend(req, res, url);
      if (!gate) return;
      const billing = getBillingStatus();
      return send(req, res, 200, {
        ok: true,
        service: "opcpay-sidecar",
        auth: gate.kind,
        ext_trial: {
          configured: hasTrialUpstream(),
          trial_deep: TRIAL_DEEP,
          trial_quota: TRIAL_QUOTA,
          model: TRIAL_MODEL,
        },
        poll_min_ms: POLL_MIN_MS,
        page_return_is_not_paid: true,
        stripe: publicPayHealth().stripe,
        free_cards: {
          billing_running: billing.running,
          admin_token_present: hasNewApiAdmin(),
          last_billing_at: billing.last_run?.at || null,
        },
        free_api_promo: publicFreeApiPromoSyncStatus(),
        settle_recover: getSettleRecoverStatus(),
        slide_captcha: getSlideCaptchaStats(),
        disposable_email: disposableEmailStats(),
      });
    }

    // --- Stripe Checkout (optional; Coming soon when secrets empty) ---
    if (req.method === "GET" && pathname === "/stripe/status") {
      return send(req, res, 200, { ok: true, ...publicStripeStatus() });
    }

    if (req.method === "POST" && pathname === "/stripe/checkout") {
      const status = stripeStatus();
      if (!status.configured) {
        return send(req, res, 503, {
          error: "stripe_not_configured",
          message: "Stripe is coming soon. Please use another payment method.",
          coming_soon: true,
          stripe_ready: false,
        });
      }
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readJson(req);
      if (body.user_id || body.userId) {
        return send(req, res, 400, {
          error: "user_id_not_allowed",
          message: "user_id comes from server session only",
        });
      }
      const pack = resolveStripePack(body);
      if (!pack) {
        return send(req, res, 400, {
          error: "invalid_pack",
          message: "Provide packId or deep matching locked packs 10/30/50/100/500",
          packs: status.packs,
        });
      }
      const feeCfg = getStripeFeeConfig();
      if (pack.deep < feeCfg.minStripeDeep) {
        return send(req, res, 400, {
          error: "pack_not_supported_on_stripe",
          message: `Stripe Checkout starts at ${feeCfg.minStripeDeep} Deep. Please use Alipay for smaller packs.`,
          min_stripe_deep: feeCfg.minStripeDeep,
        });
      }
      const headerKey = req.headers["idempotency-key"];
      const rawIdem =
        (typeof headerKey === "string" && headerKey.trim()) ||
        (typeof body.idempotency_key === "string" && body.idempotency_key.trim()) ||
        (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
        "";
      let idempotencyKey;
      if (rawIdem) {
        const idCheck = requireSafeToken(rawIdem, "idempotency_key");
        if (!idCheck.ok) {
          return send(req, res, 400, {
            error: idCheck.error,
            message: idCheck.message,
          });
        }
        idempotencyKey = idCheck.value;
      } else {
        idempotencyKey = `stripe_${session.userId}_${pack.id}_${randomUUID()}`;
      }

      const existing = getIntent(session.userId, idempotencyKey);
      const stripeIntent = { userId: session.userId, idempotencyKey, packId: pack.id, rail: "stripe" };
      if (rejectReusedKey(req, res, existing, stripeIntent)) return;
      if (existing?.settled) {
        return send(req, res, 200, {
          status: "ALREADY_PAID",
          idempotency_key: idempotencyKey,
          message: "This Stripe purchase key was already settled",
        });
      }

      const intent = existing || saveIntent({
        ...stripeIntent,
        deep: pack.deep,
        gross: stripeChargeHkd(pack.deep),
        currency: "HKD",
        createdAt: new Date().toISOString(),
        status: "STRIPE_INTENT",
      });

      const created = await createCheckoutSession({
        userId: session.userId,
        pack,
        idempotencyKey,
        customerEmail: body.email || body.customer_email || undefined,
      });

      const latest = getIntent(session.userId, idempotencyKey) || intent;
      if (!latest.settled && latest.status !== "STRIPE_PAID_WEBHOOK") {
        saveIntent({ ...latest, checkoutSessionId: created.session.id, status: "STRIPE_CHECKOUT" });
      }

      return send(req, res, 200, {
        ok: true,
        url: created.session.url,
        session_id: created.session.id,
        idempotency_key: idempotencyKey,
        user_id: session.userId,
        pack_id: pack.id,
        deep: pack.deep,
        currency: "hkd",
        hkd: created.hkd,
        charge_hkd: created.chargeHkd ?? created.hkd,
        usd_face: created.usdFace ?? created.usd,
        charge_usd_face: created.usdFace ?? created.usd,
        ledger_usd: created.ledgerUsd,
        rail: "stripe",
        cachedeep: {
          deep: pack.deep,
          currency: "hkd",
          hkd: created.hkd,
          chargeHkd: created.chargeHkd ?? created.hkd,
          usdFace: created.usdFace ?? created.usd,
          ledgerUsd: created.ledgerUsd,
          packId: pack.id,
          guidance:
            "Redirect browser to url (Stripe hosted Checkout, HKD). Webhook checkout.session.completed credits wallet — page return is not proof of payment. Deep credited equals pack Deep.",
        },
      });
    }

    // --- Session (bind cookie to authenticated New API identity only) ---
    if (req.method === "POST" && pathname === "/session") {
      const body = await readJson(req);
      const { accessToken, userId: hdrUid } = bearerAndUser(req);
      // Body token fallback only when headers omitted (legacy callers); still verified via /self.
      const tokenIn =
        accessToken ||
        String(body.access_token || body.accessToken || "").trim();
      const hdrOrBodyUid =
        hdrUid ||
        String(body.auth_user_id || body.authUserId || "").trim();
      if (!tokenIn || !hdrOrBodyUid) {
        return send(req, res, 401, {
          ok: false,
          error: "unauthorized",
          message:
            "New API Bearer + New-Api-User required to open a pay session",
        });
      }
      let self;
      try {
        self = await fetchSelfAsUser({
          accessToken: tokenIn,
          userId: hdrOrBodyUid,
        });
      } catch (e) {
        return send(req, res, e.status || 401, {
          ok: false,
          error: e.code || "unauthorized",
          message: e.message || "New API login required",
        });
      }
      const authApiId = String(self?.id ?? "").trim();
      const userId = payUserIdForApiId(authApiId);
      if (!userId) {
        return send(req, res, 401, {
          ok: false,
          error: "unauthorized",
          message: "Authenticated identity missing numeric user id",
        });
      }

      // Compatibility: reject mismatched client user_id (never silent body takeover).
      const claimed = body.user_id ?? body.userId;
      if (!claimedUserMatchesAuth(claimed, authApiId)) {
        return send(req, res, 403, {
          ok: false,
          error: "user_mismatch",
          message: "user_id does not match authenticated New API identity",
        });
      }

      // Username is display-only and must match self when provided (no ledger aliasing).
      const username = String(body.username || "").trim();
      const selfName = String(self.username || "").trim();
      if (
        username &&
        selfName &&
        username.toLowerCase() !== selfName.toLowerCase()
      ) {
        return send(req, res, 403, {
          ok: false,
          error: "user_mismatch",
          message: "username does not match authenticated New API identity",
        });
      }
      // Username-only session minting is removed (ledger key collision: uid_N → cd_uid_N).

      const token = mintSession({
        userId,
        username: (selfName || username).toLowerCase() || userId,
      });
      const secure = process.env.CD_PAY_COOKIE_SECURE !== "0";
      return send(
        req,
        res,
        200,
        {
          ok: true,
          user_id: userId,
          api_user_id: Number(authApiId) || authApiId,
          poll_min_ms: POLL_MIN_MS,
          page_return_is_not_paid: true,
        },
        { "Set-Cookie": setSessionCookieHeader(token, secure) }
      );
    }

    if (req.method === "POST" && pathname === "/session/logout") {
      const secure = process.env.CD_PAY_COOKIE_SECURE !== "0";
      return send(
        req,
        res,
        200,
        { ok: true },
        { "Set-Cookie": clearSessionCookieHeader(secure) }
      );
    }

    if (req.method === "GET" && pathname === "/session") {
      const session = sessionFromRequest(req);
      if (!session) return send(req, res, 401, { error: "no_session" });
      const balance = getCreditBalance(session.userId);
      return send(req, res, 200, {
        ok: true,
        user_id: session.userId,
        username: session.username,
        balance_deep: balance.deep,
        balance_usd: balance.usd,
        poll_min_ms: POLL_MIN_MS,
      });
    }

    // --- Public-ish product (session optional but preferred) ---
    if (req.method === "GET" && pathname === "/product") {
      if (limitPublicRead(req, res, "pay_product")) return;
      return send(req, res, 200, await cachedProduct());
    }

    if (req.method === "GET" && pathname === "/capabilities") {
      if (limitPublicRead(req, res, "pay_capabilities")) return;
      return send(req, res, 200, await cachedCapabilities());
    }

    // --- Session-required OPCPay wrappers ---
    if (req.method === "GET" && pathname === "/access") {
      const session = requireSession(req, res);
      if (!session) return;
      const amount = Number(url.searchParams.get("amount") || 1);
      const access = await pay.access(session.userId, amount);
      const balance = getCreditBalance(session.userId);
      return send(req, res, 200, {
        ...access,
        user_id: session.userId,
        cachedeep_ledger: balance,
        page_return_is_not_paid: true,
      });
    }

    if (req.method === "POST" && pathname === "/purchase") {
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readJson(req);
      // Reject client-supplied user_id
      if (body.user_id || body.userId) {
        return send(req, res, 400, {
          error: "user_id_not_allowed",
          message: "user_id comes from server session only",
        });
      }
      const skuId = body.sku_id || body.skuId;
      if (!skuId) return send(req, res, 400, { error: "sku_id_required" });

      const headerKey = req.headers["idempotency-key"];
      const rawIdem =
        (typeof headerKey === "string" && headerKey.trim()) ||
        (typeof body.idempotency_key === "string" && body.idempotency_key.trim()) ||
        (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
        "";
      let idempotencyKey;
      if (rawIdem) {
        const idCheck = requireSafeToken(rawIdem, "idempotency_key");
        if (!idCheck.ok) {
          return send(req, res, 400, {
            error: idCheck.error,
            message: idCheck.message,
          });
        }
        idempotencyKey = idCheck.value;
      } else {
        idempotencyKey = `purchase_${session.userId}_${randomUUID()}`;
      }

      // Load product to bind price/deep from live SKU — never invent
      const product = await pay.product();
      const option = (product.charging_options || []).find(
        (o) => o.sku_id === skuId
      );
      if (!option) {
        return send(req, res, 400, {
          error: "unknown_sku",
          message: "sku_id not in live product()",
        });
      }
      const deep = deepFromChargingOption(option);
      const gross = option.price != null ? Number(option.price) : null;

      const existing = getIntent(session.userId, idempotencyKey);
      const opcIntent = { userId: session.userId, idempotencyKey, skuId, rail: "opcpay" };
      if (rejectReusedKey(req, res, existing, opcIntent)) return;
      if (existing?.settled) {
        return send(req, res, 200, {
          status: "ALREADY_PAID",
          idempotency_key: idempotencyKey,
          message: "This purchase key was already settled as PAID",
          page_return_is_not_paid: true,
        });
      }

      const callbackURL = payCallbackUrl(body.callback_url || body.callbackURL);
      if (!callbackURL) {
        return send(req, res, 400, { error: "invalid_callback_url" });
      }

      const intent = existing || saveIntent({
        ...opcIntent,
        deep,
        gross,
        chargingOption: option,
        callbackURL,
        createdAt: new Date().toISOString(),
        status: "INTENT",
      });

      const purchase = await pay.purchase({
        userId: session.userId,
        idempotencyKey,
        skuId,
        callbackURL,
      });

      saveIntent({
        ...intent,
        callbackURL,
        purchaseStatus: purchase.status,
        purchaseUrl: purchase.purchase_url || null,
        purchaseQrCode: purchase.purchase_qr_code || null,
        status: purchase.status || "READY",
      });

      return send(req, res, 200, {
        ...purchase,
        purchase_url: purchase.purchase_url || null,
        purchase_qr_code: purchase.purchase_qr_code || null,
        idempotency_key: idempotencyKey,
        user_id: session.userId,
        sku_id: skuId,
        cachedeep: {
          deep: intent.deep,
          gross_cny: intent.gross,
          poll_min_ms: POLL_MIN_MS,
          page_return_is_not_paid: true,
          guidance:
            "Show purchase_qr_code in-panel (or open HTTPS QR page). Use purchase_url (alipays://) only as mobile deep-link — never navigate the current tab to it. Returning to callback is NOT payment success. Poll POST /api/pay/transaction/query every ≥15s until PAID/REFUNDED; UNKNOWN means pending confirmation.",
        },
      });
    }

    // Customer: unsettled OPCPay purchases for this session (resume poll after reload).
    // Age-capped to CONFIRM_UI_TTL_MS (30m) so stale intents do not resurrect「確認中」forever.
    if (req.method === "GET" && pathname === "/pending-purchases") {
      const session = requireSession(req, res);
      if (!session) return;
      const pending = listUnsettledIntentsForUser(session.userId, {
        maxAgeMs: CONFIRM_UI_TTL_MS,
      }).filter((i) => i.status !== "STRIPE_INTENT" && i.status !== "INTENT" && i.status !== "VOID_RETURNED").map((i) => {
        const rail = i.rail === "stripe" ? "stripe" : "opcpay";
        return {
          idempotency_key: i.idempotencyKey,
          sku_id: i.skuId || null,
          deep: i.deep ?? null,
          rail,
          // OPCPay: CNY gross. Stripe: charged HKD (deep × 0.1 × 1.03 × 7.8).
          gross_cny: rail === "opcpay" ? (i.gross ?? null) : null,
          gross_hkd: rail === "stripe" ? (i.gross ?? null) : null,
          gross_usd: null,
          status: i.status || i.purchaseStatus || "READY",
          created_at: i.createdAt || null,
          settled: Boolean(i.settled),
        };
      });
      return send(req, res, 200, {
        ok: true,
        pending,
        poll_min_ms: POLL_MIN_MS,
        confirm_ttl_ms: CONFIRM_UI_TTL_MS,
        page_return_is_not_paid: true,
      });
    }

    if (req.method === "POST" && pathname === "/transaction/query") {
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readJson(req);
      if (body.user_id || body.userId) {
        return send(req, res, 400, {
          error: "user_id_not_allowed",
          message: "user_id comes from server session only",
        });
      }
      const idCheck = requireSafeToken(
        body.idempotency_key || body.idempotencyKey,
        "idempotency_key"
      );
      if (!idCheck.ok) {
        return send(req, res, 400, {
          error:
            idCheck.error === "idempotency_key_invalid"
              ? "idempotency_key_required"
              : idCheck.error,
          message: idCheck.message,
        });
      }
      const idempotencyKey = idCheck.value;

      const intent = getIntent(session.userId, idempotencyKey);
      if (!isOpcPayIntent(intent)) {
        return send(req, res, intent ? 409 : 404, {
          error: intent ? "rail_mismatch" : "purchase_not_found",
        });
      }
      const transaction = await throttledTransactionQuery(session.userId, idempotencyKey);

      let settlement = null;
      if (transaction.status === "PAID") {
        settlement = await settlePaid({
          userId: session.userId,
          idempotencyKey,
          intent,
          transaction,
          rail: "opcpay",
        });
      }

      return send(req, res, 200, {
        ...transaction,
        user_id: session.userId,
        cachedeep: {
          poll_min_ms: POLL_MIN_MS,
          page_return_is_not_paid: true,
          unknown_is_not_unpaid: true,
          settlement,
          intent: intent
            ? {
                skuId: intent.skuId,
                deep: intent.deep,
                gross: intent.gross,
                settled: Boolean(intent.settled),
              }
            : null,
        },
      });
    }

    // --- Admin finance feed (unified auth; no fail-open; no ?token=) ---
    if (req.method === "GET" && pathname === "/admin/orders") {
      const gate = await requirePayAdminOrSend(req, res, url);
      if (!gate) return;
      const userFilter = url.searchParams.get("user_id") || url.searchParams.get("userId");
      const keyword =
        url.searchParams.get("q") ||
        url.searchParams.get("keyword") ||
        url.searchParams.get("search") ||
        "";
      const raw = userFilter ? ordersForUser(userFilter) : listOrders();
      let orders;
      try {
        const { enrichAdminOrders, filterOrdersByKeyword } = await import(
          "./lib/admin-orders-enrich.js"
        );
        orders = await enrichAdminOrders(raw);
        orders = filterOrdersByKeyword(orders, keyword);
      } catch (e) {
        // Never fail the feed — fall back to raw orders if enrich breaks.
        orders = raw;
        console.error("[admin/orders] enrich failed", e?.message || e);
      }
      return send(req, res, 200, {
        ok: true,
        orders,
        source: "opcpay-sidecar",
        rails: ["opcpay", "stripe", "first_topup_bonus", "invite_success_inviter", "invite_success_invitee"],
        count: orders.length,
        user_id: userFilter || undefined,
        q: keyword || undefined,
        auth: gate.kind,
      });
    }


    // --- Admin global usage board (all users + username/email) ---
    // Keep this route when editing server.js (API-243; do not drop on detectors/denylist deploys).
    if (req.method === "GET" && pathname === "/admin/usage") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, { ok: false, error: "no_admin_token" });
      }
      try {
        const report = await buildAdminUsageBoard({
          rangeRaw: url.searchParams.get("range") || "24h",
          username:
            url.searchParams.get("username") ||
            url.searchParams.get("q") ||
            url.searchParams.get("keyword") ||
            "",
          page: url.searchParams.get("p") || url.searchParams.get("page") || 1,
          pageSize:
            url.searchParams.get("page_size") ||
            url.searchParams.get("size") ||
            100,
        });
        if (!report.ok) {
          return send(req, res, report.status || 400, report);
        }
        return send(req, res, 200, {
          ...report,
          admin: { id: me.id, username: me.username, role: me.role },
        });
      } catch (e) {
        return send(req, res, e.status || 502, {
          ok: false,
          error: e.code || e.message || "usage_board_failed",
        });
      }
    }

    // Pass admin routes answer only the console, which names the operator for the pass audit log.
    if (pathname.startsWith("/admin/passes") && !consoleAuthorized(req.headers)) return send(req, res, 403, { ok: false, error: "console_only" });
    if (req.method === "GET" && pathname === "/admin/passes/summary") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, buildPassSummary());
    }
    if (req.method === "GET" && pathname === "/admin/passes") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(
        req,
        res,
        200,
        listAdminPasses({
          status: url.searchParams.get("status") || "",
          sku: url.searchParams.get("sku") || "",
          user: url.searchParams.get("user") || url.searchParams.get("q") || "",
          from: url.searchParams.get("from") || "",
          to: url.searchParams.get("to") || "",
        })
      );
    }
    const passOrderCardMatch = pathname.match(/^\/admin\/passes\/order-card\/([^/]+)$/);
    if (req.method === "GET" && passOrderCardMatch) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const order = listOrders().find((o) => o.id === decodeURIComponent(passOrderCardMatch[1]));
      const found = passOrderCard(order);
      if (!found) return send(req, res, 404, { ok: false, error: "not_a_pass_order" });
      return send(req, res, 200, { ok: true, ...found });
    }
    if (req.method === "GET" && pathname === "/admin/passes/engine") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const config = readPassEngineConfig();
      const since = Date.now() - 24 * 3600 * 1000;
      const day = sumOfficialMicro(readUsageRows(), { sinceMs: since });
      const pool = await sharedPoolState(config);
      let resetCountdownMs = null;
      try {
        const accounts = readProviders()?.accounts || [];
        const resets = accounts
          .map((acc) => Date.parse(acc.windowResetsAt || ""))
          .filter((ms) => Number.isFinite(ms) && ms > Date.now());
        if (resets.length) resetCountdownMs = Math.min(...resets) - Date.now();
      } catch {
        resetCountdownMs = null;
      }
      pool.reset_countdown_ms = resetCountdownMs;
      const hitPct =
        day.prompt_tokens > 0 ? Math.round((day.cache_tokens / day.prompt_tokens) * 1000) / 10 : 0;
      const downgrade = day.fast + day.eco > 0 ? Math.round((day.eco / (day.fast + day.eco)) * 1000) / 10 : 0;
      return send(req, res, 200, {
        ok: true,
        config,
        pool,
        audit: readPassAudit(40),
        reset_cards: listResetCards(),
        live_options: await livePassOptions(),
        pilot: {
          official_micro_usd_24h: day.official_micro_usd,
          cache_hit_pct: hitPct,
          downgrade_pct: downgrade,
          upstream_micro_usd_24h: day.upstream_micro_usd,
        },
      });
    }
    if (req.method === "PUT" && pathname === "/admin/passes/engine") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      const saved = writePassEngineConfig(body.config || body, passActor(body, me));
      return send(req, res, 200, { ok: true, config: saved });
    }
    if (req.method === "POST" && pathname === "/admin/passes/grant") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      return send(req, res, 200, grantPass({ userId: body.user_id, planId: body.plan_id, actor: passActor(body, me) }));
    }
    if (req.method === "POST" && pathname === "/admin/passes/pause") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      return send(req, res, 200, pausePass({ userId: body.user_id, paused: body.paused !== false, actor: passActor(body, me) }));
    }
    if (req.method === "POST" && pathname === "/admin/passes/extend") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      return send(req, res, 200, extendPass({ userId: body.user_id, hours: body.hours, actor: passActor(body, me) }));
    }
    if (req.method === "POST" && pathname === "/admin/passes/revoke") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      return send(req, res, 200, revokePass({ userId: body.user_id, actor: passActor(body, me) }));
    }
    if (req.method === "POST" && pathname === "/admin/passes/refund-card") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      try {
        return send(
          req,
          res,
          200,
          await refundAdminCard({
            userId: body.user_id,
            cardId: body.card_id,
            reason: body.reason,
            actor: passActor(body, me),
          })
        );
      } catch (e) {
        if (e?.body && e?.status) return send(req, res, e.status, e.body);
        throw e;
      }
    }
    if (req.method === "POST" && pathname === "/admin/passes/reset-card") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      return send(req, res, 200, registerResetCard({ owner: body.owner, note: body.note, actor: passActor(body, me) }));
    }
    const passDetail = pathname.match(/^\/admin\/passes\/([^/]+)$/);
    if (req.method === "GET" && passDetail) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const detail = await getAdminPass(decodeURIComponent(passDetail[1]));
      if (!detail) return send(req, res, 404, { ok: false, error: "not_found" });
      return send(req, res, 200, detail);
    }

    // --- Admin user ops (New API proxies; role ≥ 10 + server admin token) ---
    if (req.method === "GET" && pathname === "/admin/users") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, { ok: false, error: "no_admin_token" });
      }
      const page = Math.max(1, Number(url.searchParams.get("p") || url.searchParams.get("page") || 1));
      const pageSize = Math.min(
        100,
        Math.max(1, Number(url.searchParams.get("page_size") || url.searchParams.get("size") || 20))
      );
      const keyword = String(url.searchParams.get("keyword") || url.searchParams.get("q") || "").trim();
      const group = String(url.searchParams.get("group") || "").trim();
      const status = url.searchParams.get("status");
      const role = url.searchParams.get("role");
      try {
        const result =
          keyword || group || status || role
            ? await searchUsers({
                keyword,
                group,
                status: status != null && status !== "" ? Number(status) : undefined,
                role: role != null && role !== "" ? Number(role) : undefined,
                page,
                pageSize,
              })
            : await listUsers({ page, pageSize });
        return send(req, res, 200, { ok: true, ...result, admin: me.username });
      } catch (e) {
        return send(req, res, e.status || 502, {
          ok: false,
          error: e.code || e.message || "list_users_failed",
        });
      }
    }

    const userMatch = pathname.match(
      /^\/admin\/users\/([^/]+)(?:\/(orders|credit|debit|manage|usage))?$/
    );
    if (userMatch) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, { ok: false, error: "no_admin_token" });
      }
      const targetId = decodeURIComponent(userMatch[1]);
      const sub = userMatch[2] || "";

      if (req.method === "GET" && sub === "usage") {
        try {
          const range = url.searchParams.get("range") || "7d";
          const report = await buildUserUsageReport(targetId, range);
          if (!report.ok) {
            return send(req, res, report.status || 400, report);
          }
          return send(req, res, 200, report);
        } catch (e) {
          return send(req, res, e.status || 502, {
            ok: false,
            error: e.code || e.message || "usage_failed",
          });
        }
      }

      if (req.method === "GET" && !sub) {
        try {
          const user = await getUserById(targetId);
          if (!user) return send(req, res, 404, { ok: false, error: "not_found" });
          return send(req, res, 200, {
            ok: true,
            user: publicUser(user),
            orders_count: ordersForUser(user.id).filter((o) => o.product !== "pass").length,
            pass: userPassSummary(user.id),
          });
        } catch (e) {
          return send(req, res, e.status || 502, {
            ok: false,
            error: e.code || e.message || "get_user_failed",
          });
        }
      }

      if (req.method === "GET" && sub === "orders") {
        try {
          const user = await getUserById(targetId);
          if (!user) return send(req, res, 404, { ok: false, error: "not_found" });
          const raw = ordersForUser(user.id).filter((o) => o.product !== "pass");
          let orders = raw;
          try {
            const { enrichAdminOrders } = await import("./lib/admin-orders-enrich.js");
            orders = await enrichAdminOrders(raw);
          } catch (e) {
            console.error("[admin/users/orders] enrich failed", e?.message || e);
          }
          return send(req, res, 200, {
            ok: true,
            user_id: user.id,
            pay_user_id: `cd_uid_${user.id}`,
            orders,
            count: orders.length,
          });
        } catch (e) {
          return send(req, res, e.status || 502, {
            ok: false,
            error: e.code || e.message || "orders_failed",
          });
        }
      }

      if (req.method === "PUT" && !sub) {
        const body = await readJson(req);
        const result = await updateUserFields(targetId, {
          email: body.email,
          group: body.group,
          display_name: body.display_name ?? body.displayName,
          username: body.username,
          quota_deep: body.quota_deep ?? body.deep ?? body.quotaDeep,
        });
        if (!result.ok) {
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
            code: result.code,
          });
        }
        return send(req, res, 200, { ok: true, user: result.user });
      }

      if (req.method === "POST" && sub === "credit") {
        const body = await readJson(req);
        const deep = Number(body.deep ?? body.amount);
        const note = String(body.note || "admin_credit");
        const result = await creditNewApiDeep(targetId, deep, note);
        if (!result.ok) {
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
            detail: result.detail,
          });
        }
        const user = publicUser(await getUserById(targetId));
        return send(req, res, 200, { ok: true, credited: result, user });
      }

      if (req.method === "POST" && sub === "debit") {
        const body = await readJson(req);
        const deep = Number(body.deep ?? body.amount);
        const note = String(body.note || "admin_debit");
        const result = await debitNewApiDeep(targetId, deep, note);
        if (!result.ok) {
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
          });
        }
        const user = publicUser(await getUserById(targetId));
        return send(req, res, 200, { ok: true, debited: result, user });
      }

      if (req.method === "POST" && sub === "manage") {
        const body = await readJson(req);
        let action = String(body.action || "").toLowerCase();
        if (action === "disable" || body.disable === true) action = "disable";
        if (action === "enable" || body.enable === true) action = "enable";
        // Prefer caller's session for step-up proof (password belongs to operator).
        const { accessToken, userId: opId } = bearerAndUser(req);
        const result = await manageUserStatus({
          accessToken,
          operatorUserId: opId || me.id,
          targetUserId: targetId,
          action,
          password: body.password,
          code: body.code || body.totp,
          method: body.method,
        });
        if (!result.ok) {
          const status =
            result.error === "password_required" || result.error === "code_required"
              ? 400
              : result.status || 403;
          return send(req, res, status, {
            ok: false,
            error: result.error,
            detail: result.detail,
            needs_proof: true,
          });
        }
        return send(req, res, 200, {
          ok: true,
          action: result.action,
          user: result.user,
        });
      }

      return send(req, res, 405, { ok: false, error: "method_not_allowed" });
    }

    if (req.method === "GET" && pathname === "/balance") {
      const session = requireSession(req, res);
      if (!session) return;
      const balance = getCreditBalance(session.userId);
      return send(req, res, 200, {
        user_id: session.userId,
        deep: balance.deep,
        usd: balance.usd,
        usd_per_deep: 0.1,
      });
    }

    // --- Console order history (session; includes redeem / OPCPay / Stripe + bonus ledger) ---
    if (req.method === "GET" && pathname === "/orders") {
      const session = requireSession(req, res);
      if (!session) return;
      const refunds = readRefunds();
      const paidOrders = ordersForUser(session.userId)
        .filter((o) => o.product !== "pass")
        .map((o) => toConsoleOrder(fullyRefunded(o, refunds) ? { ...o, status: "refunded" } : o))
        .filter(Boolean);
      let bonusOrders = [];
      try {
        bonusOrders = listBonusLedgerOrdersForUser(session.userId, { limit: 100 });
      } catch (e) {
        console.error(JSON.stringify({ level: "error", msg: "orders_bonus_merge_failed", error: String(e?.message || e).slice(0, 120) }));
      }
      const orders = [...paidOrders, ...bonusOrders].sort((a, b) =>
        String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
      );
      return send(req, res, 200, {
        ok: true,
        user_id: session.userId,
        orders,
      });
    }

    if (req.method === "POST" && pathname === "/redeem-record") {
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readJson(req);
      if (body.user_id || body.userId) {
        return send(req, res, 400, {
          error: "user_id_not_allowed",
          message: "user_id comes from server session only",
        });
      }
      const codeCheck = requireSafeToken(body.code || body.key, "code");
      if (!codeCheck.ok) {
        return send(req, res, 400, {
          ok: false,
          error: codeCheck.error === "code_invalid" ? "code_required" : codeCheck.error,
          message: codeCheck.message,
        });
      }
      const code = codeCheck.value;
      // P1 #9: ignore client deep/credit_usd/quota — server resolves face value.
      const face = await resolveRedeemFaceValue(code);
      if (!face) {
        return send(req, res, 400, {
          ok: false,
          error: "unknown_code_value",
          message: "Cannot resolve redeem face value server-side",
        });
      }
      if (face.source !== "newapi_redemption" || !face.usedBy || String(toNewApiUserId(face.usedBy)) !== String(toNewApiUserId(session.userId))) {
        return send(req, res, 409, { ok: false, error: "code_not_redeemed", message: "This code was not redeemed by this account" });
      }
      const result = recordRedeemOrder({
        userId: session.userId,
        code,
        creditUsd: face.creditUsd,
        deep: face.deep,
        quota: face.quota,
      });
      if (!result.ok) {
        return send(req, res, 400, { ok: false, error: result.error });
      }
      return send(req, res, 200, {
        ok: true,
        already: Boolean(result.already),
        order: toConsoleOrder(result.order),
        source: face.source,
      });
    }

    // --- Shared promo redeem (session; once per account; max_uses) ---
    if (req.method === "POST" && pathname === "/redeem") {
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readJson(req);
      if (body.user_id || body.userId) {
        return send(req, res, 400, {
          error: "user_id_not_allowed",
          message: "user_id comes from server session only",
        });
      }
      const codeCheck = requireSafeToken(body.code || body.key, "code");
      if (!codeCheck.ok) {
        return send(req, res, 400, {
          ok: false,
          error: "invalid_code",
          message: codeCheck.message,
        });
      }
      const code = codeCheck.value;
      const result = await grantPromoRedeem(session.userId, code);
      if (!result.ok) {
        const status = result.status || 400;
        // Never echo used/max/ledger on failure (enumeration / ops leak surface).
        return send(req, res, status, {
          ok: false,
          error: result.error,
          code: result.code,
          deep: result.deep,
          detail: result.detail,
        });
      }
      return send(req, res, 200, {
        ok: true,
        already: Boolean(result.already),
        code: result.code,
        deep: result.deep,
        credit: result.credit,
        deepUsd: result.deepUsd,
        quota: result.quota,
        order: result.order ? toConsoleOrder(result.order) : null,
        // Public redeem: code + deep only — omit used/max from promo row.
        promo: result.promo
          ? {
              code: result.promo.code,
              deep: result.promo.deep,
              status: result.promo.status,
            }
          : null,
      });
    }

    // --- Invite free cards (session) ---
    if (req.method === "GET" && pathname === "/free-cards") {
      const session = requireSession(req, res);
      if (!session) return;
      const cards = listForUser(session.userId).map(publicCard);
      const rebates = listRebatesForUser(session.userId);
      const program = readInviteProgram();
      return send(req, res, 200, {
        ok: true,
        user_id: session.userId,
        newapi_user_id: toNewApiUserId(session.userId),
        cards,
        rebates,
        active_card: userHasActiveCard(session.userId),
        program: {
          activeType: program.activeType,
          minTopupDeep: program.minTopupDeep,
          minTopupUsd: program.minTopupUsd,
          unusedExpiresDays: program.unusedExpiresDays,
          activeWindowDays: program.activeWindowDays,
          inviteeBonusDeep: program.inviteeBonusDeep,
          firstTopupBonusDeep: program.firstTopupBonusDeep,
        },
      });
    }

    // --- Invite ladder summary (console three-slot; OpenAPI frozen) ---
    if (req.method === "GET" && pathname === "/invite/summary") {
      const session = sessionFromRequest(req);
      if (!session?.userId) {
        return send(req, res, 401, {
          ok: false,
          error: { code: "AUTH_REQUIRED", message: "請先登入" },
        });
      }
      const inviterId = toNewApiUserId(session.userId);
      if (!inviterId) {
        return send(req, res, 403, {
          ok: false,
          error: {
            code: "FORBIDDEN",
            message: "權限不足",
          },
        });
      }
      // Ignore any user_id query — self only
      const flags = inviteFeatureFlags(readInviteProgram());
      if (!flags.inviteLadderUiEnabled) {
        return send(req, res, 503, {
          ok: false,
          error: {
            code: "INVITE_LADDER_DISABLED",
            message: "邀請功能暫時關閉",
          },
        });
      }
      let inviteToken = "";
      try {
        if (hasNewApiAdmin()) {
          const user = await getUserById(inviterId);
          inviteToken = String(user?.aff_code || "").trim();
        }
      } catch {
        /* high-entropy token still minted */
      }
      const program = readInviteProgram();
      const summary = buildInviteSummary({ inviterId, inviteToken });
      if (program.activeType === REWARD_REBATE_COMMISSION) {
        const comm = getCommissionSummary(inviterId, { program });
        return send(req, res, 200, {
          ...summary,
          mode: REWARD_REBATE_COMMISSION,
          success_count: comm.invited_count,
          ...comm,
        });
      }
      // Legacy OpenAPI shape when ladder mode active
      return send(req, res, 200, summary);
    }

    // --- Invite commission ledger / friends / claim ---
    if (req.method === "GET" && pathname === "/invite/ledger") {
      const session = sessionFromRequest(req);
      if (!session?.userId) return send(req, res, 401, { ok: false, error: { code: "AUTH_REQUIRED", message: "請先登入" } });
      const inviterId = toNewApiUserId(session.userId);
      if (!inviterId) return send(req, res, 403, { ok: false, error: { code: "FORBIDDEN", message: "權限不足" } });
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      return send(req, res, 200, { ok: true, ...listCommissionEvents(inviterId, { limit, offset }) });
    }

    if (req.method === "GET" && pathname === "/invite/friends") {
      const session = sessionFromRequest(req);
      if (!session?.userId) return send(req, res, 401, { ok: false, error: { code: "AUTH_REQUIRED", message: "請先登入" } });
      const inviterId = toNewApiUserId(session.userId);
      if (!inviterId) return send(req, res, 403, { ok: false, error: { code: "FORBIDDEN", message: "權限不足" } });
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      return send(req, res, 200, { ok: true, ...listInvitedFriends(inviterId, { limit, offset }) });
    }

    if (req.method === "POST" && pathname === "/invite/claim") {
      const session = sessionFromRequest(req);
      if (!session?.userId) return send(req, res, 401, { ok: false, error: { code: "AUTH_REQUIRED", message: "請先登入" } });
      const inviterId = toNewApiUserId(session.userId);
      if (!inviterId) return send(req, res, 403, { ok: false, error: { code: "FORBIDDEN", message: "權限不足" } });
      const body = await readJson(req);
      const idemKey = String(req.headers["idempotency-key"] || body?.idempotency_key || body?.idempotencyKey || "").trim();
      const result = await claimPendingCommissions({ inviterId, idempotencyKey: idemKey });
      if (!result.ok) return send(req, res, result.http || 400, result);
      return send(req, res, 200, { ...result, summary: getCommissionSummary(inviterId) });
    }

    if (req.method === "GET" && pathname === "/admin/invite/commissions") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 40));
      return send(req, res, 200, { ok: true, ...adminCommissionOverview({ limit }) });
    }

    {
      const revMatch = pathname.match(/^\/admin\/invite\/commissions\/([^/]+)\/reverse$/);
      if (req.method === "POST" && revMatch) {
        const me = await requireAdminOrSend(req, res);
        if (!me) return;
        const body = await readJson(req);
        const resRev = reverseCommissionById(decodeURIComponent(revMatch[1]), body?.reason || "admin_reverse");
        if (!resRev.ok) return send(req, res, resRev.error === "not_found" ? 404 : 400, resRev);
        return send(req, res, 200, resRev);
      }
    }

    // Console retry: re-queue dead outbox for self + re-read summary
    if (req.method === "POST" && pathname === "/invite/summary/retry") {
      const session = sessionFromRequest(req);
      if (!session?.userId) {
        return send(req, res, 401, {
          ok: false,
          error: { code: "AUTH_REQUIRED", message: "請先登入" },
        });
      }
      const inviterId = toNewApiUserId(session.userId);
      if (!inviterId) {
        return send(req, res, 403, {
          ok: false,
          error: { code: "FORBIDDEN", message: "權限不足" },
        });
      }
      retryDeadForInviter(inviterId);
      let inviteToken = "";
      try {
        if (hasNewApiAdmin()) {
          const user = await getUserById(inviterId);
          inviteToken = String(user?.aff_code || "").trim();
        }
      } catch {
        /* empty */
      }
      const retrySummary = buildInviteSummary({ inviterId, inviteToken });
      const retryProgram = readInviteProgram();
      if (retryProgram.activeType === REWARD_REBATE_COMMISSION) {
        const comm = getCommissionSummary(inviterId, { program: retryProgram });
        return send(req, res, 200, {
          ...retrySummary,
          mode: REWARD_REBATE_COMMISSION,
          success_count: comm.invited_count,
          ...comm,
        });
      }
      return send(req, res, 200, retrySummary);
    }

    // --- Invite bind (Kyle D1 pre-first-paid; risk + rate limit) ---
    if (req.method === "POST" && pathname === "/invite/bind") {
      const session = sessionFromRequest(req);
      if (!session?.userId) {
        return send(req, res, 401, {
          ok: false,
          error: { code: "AUTH_REQUIRED", message: "請先登入" },
        });
      }
      const body = await readJson(req);
      let captchaOk = true;
      const hasCaptchaFields = Boolean(
        body?.turnstile ||
          body?.turnstileToken ||
          body?.["cf-turnstile-response"] ||
          body?.slideTicket ||
          body?.captchaTicket ||
          body?.captcha_kind ||
          body?.captchaKind
      );
      if (hasCaptchaFields) {
        const captcha = await verifyCaptchaForAuth(req, body);
        captchaOk = Boolean(captcha?.ok);
        if (!captchaOk) {
          return send(req, res, 400, {
            ok: false,
            error: {
              code: "INVITE_CAPTCHA_FAILED",
              message: "驗證失敗，請重試",
            },
          });
        }
      }
      let inviteeEmail = "";
      let inviterEmail = "";
      try {
        if (hasNewApiAdmin()) {
          const me = await getUserById(toNewApiUserId(session.userId));
          inviteeEmail = String(me?.email || "");
        }
      } catch {
        /* optional for risk */
      }
      const result = bindInvite({
        inviteeId: session.userId,
        body,
        ip: clientIp(req),
        deviceId: String(
          body?.device_id || body?.deviceId || req.headers["x-cd-device-id"] || ""
        ).trim(),
        payFingerprint: String(
          body?.pay_fingerprint || body?.payFingerprint || ""
        ).trim(),
        inviteeEmail,
        inviterEmail,
        captchaOk,
        bindSource: "bind_api",
        clientIdempotencyKey: String(
          req.headers["idempotency-key"] || ""
        ).trim() || null,
      });
      if (!result.ok) {
        return send(req, res, result.http || 400, {
          ok: false,
          error: result.error,
        });
      }
      // Resolve inviter email after bind for graph only if needed later
      return send(req, res, 200, {
        ok: true,
        status: result.status,
      });
    }

    // Outbox observability (admin) — Agent5 / ops
    if (req.method === "GET" && pathname === "/admin/invite/outbox") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, {
        ok: true,
        counts: countOutboxByStatus(),
        due: listDueOutbox({ limit: 20 }),
      });
    }

    // --- Invitee friend status (session; admin token lists by inviter_id) ---
    if (req.method === "GET" && pathname === "/invitees") {
      const session = requireSession(req, res);
      if (!session) return;
      const inviterId = toNewApiUserId(session.userId);
      if (!inviterId) {
        return send(req, res, 400, {
          ok: false,
          error: "invalid_user",
          message: "Pay session must bind a New API user id",
        });
      }
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, {
          ok: false,
          error: "no_admin_token",
          invitees: [],
        });
      }
      try {
        const program = readInviteProgram();
        const minTopupDeep = Number(program.minTopupDeep) || 50;
        const minTopupUsd = Number(program.minTopupUsd) || minTopupDeep * 0.1;
        const users = await listUsersByInviterId(inviterId);
        const ids = users.map((u) => String(u.id));
        const earnings = inviteEarningsSummary(inviterId, ids);
        const invitees = users.map((u) => {
          const id = String(u.id);
          const grant = grantForInvitee(id);
          const paidDeep = paidCumulativeDeep(id);
          const firstTopupUsd = cumulativeTopupUsd(id);
          const rewarded = Boolean(grant);
          const earn = earnings.byInvitee[id] || {
            earnedDeep: 0,
            rebateDeep: 0,
            cardRebateDeep: 0,
            rewardType: null,
            cardId: null,
            cardStatus: null,
            rewarded: false,
          };
          return {
            id,
            email: maskEmail(u.email, u.username),
            username: u.username ? maskEmail("", u.username) : undefined,
            registered: true,
            firstTopupUsd,
            paidCumulativeDeep: paidDeep,
            rewarded,
            rewardType: grant?.rewardType || earn.rewardType || null,
            cardStatus: earn.cardStatus || null,
            earnedDeep: Number(earn.earnedDeep) || 0,
            rebateDeep: Number(earn.rebateDeep) || 0,
            cardRebateDeep: Number(earn.cardRebateDeep) || 0,
            pendingGrant:
              !rewarded && paidDeep >= minTopupDeep ? true : false,
          };
        });
        return send(req, res, 200, {
          ok: true,
          user_id: session.userId,
          newapi_user_id: inviterId,
          invitees,
          earnings: {
            totalEarnedDeep: earnings.totalEarnedDeep,
            cardsHeld: earnings.cardsHeld,
            cardsActive: earnings.cardsActive,
            cardsUsed: earnings.cardsUsed,
          },
          program: {
            activeType: program.activeType,
            minTopupDeep: program.minTopupDeep,
            minTopupUsd: program.minTopupUsd,
            inviteeBonusDeep: program.inviteeBonusDeep,
            firstTopupBonusDeep: program.firstTopupBonusDeep,
          },
        });
      } catch (e) {
        const status = e.code === "no_admin_token" ? 503 : 502;
        return send(req, res, status, {
          ok: false,
          error: e.code || e.message || "invitees_failed",
          invitees: [],
        });
      }
    }

    const activateMatch = pathname.match(/^\/free-cards\/([^/]+)\/activate$/);
    if (req.method === "POST" && activateMatch) {
      const session = requireSession(req, res);
      if (!session) return;
      const cardId = decodeURIComponent(activateMatch[1]);
      const result = activateFreeCard(cardId, session.userId);
      if (!result.ok) {
        const status =
          result.error === "not_found"
            ? 404
            : result.error === "forbidden"
              ? 403
              : 400;
        return send(req, res, status, {
          error: result.error,
          card: publicCard(result.card),
        });
      }
      return send(req, res, 200, {
        ok: true,
        already: Boolean(result.already),
        card: publicCard(result.card),
      });
    }

    // --- Invite program config ---
    if (req.method === "GET" && pathname === "/invite-program") {
      const program = publicInviteProgram();
      return send(req, res, 200, { ok: true, ...program, program });
    }

    if (req.method === "PUT" && pathname === "/invite-program") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      mergeInviteProgram(body?.program || body || {});
      const program = publicInviteProgram();
      return send(req, res, 200, { ok: true, ...program, program });
    }

    // --- Admin signup invites (register aff → welcome Deep bonus) ---
    if (req.method === "GET" && pathname === "/admin/signup-invites") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, listSignupInvites());
    }

    if (req.method === "POST" && pathname === "/admin/signup-invites") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      const result = upsertSignupInvite({
        code: body.code || body.key,
        deep: body.deep ?? body.quota_deep ?? body.amount,
        note: body.note,
      });
      if (!result.ok) {
        return send(req, res, result.status || 400, {
          ok: false,
          error: result.error,
        });
      }
      return send(req, res, 200, result);
    }

    {
      const signupInviteMatch = pathname.match(
        /^\/admin\/signup-invites\/([^/]+)$/
      );
      if (
        signupInviteMatch &&
        (req.method === "PUT" || req.method === "PATCH")
      ) {
        const me = await requireAdminOrSend(req, res);
        if (!me) return;
        const body = await readJson(req);
        const code = decodeURIComponent(signupInviteMatch[1]);
        const existing = lookupSignupInvite(code);
        if (!existing) {
          return send(req, res, 404, { ok: false, error: "not_found" });
        }
        const result = upsertSignupInvite({
          code,
          deep: body.deep ?? body.quota_deep ?? body.amount ?? existing.deep,
          note: body.note != null ? body.note : existing.note,
        });
        if (!result.ok) {
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
          });
        }
        return send(req, res, 200, result);
      }

      if (req.method === "DELETE" && signupInviteMatch) {
        const me = await requireAdminOrSend(req, res);
        if (!me) return;
        const result = deleteSignupInvite(
          decodeURIComponent(signupInviteMatch[1])
        );
        if (!result.ok) {
          return send(req, res, result.status || 400, {
            ok: false,
            error: result.error,
          });
        }
        return send(req, res, 200, result);
      }
    }

    // --- Admin shared promos (custom code, once/account, max_uses) ---
    if (req.method === "GET" && pathname === "/admin/promos") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const result = listPromos();
      return send(req, res, 200, result);
    }

    if (req.method === "POST" && pathname === "/admin/promos") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      const result = createPromo({
        code: body.code || body.key,
        deep: body.deep ?? body.quota_deep ?? body.amount,
        max_uses: body.max_uses ?? body.maxUses ?? body.count,
        name: body.name,
        note: body.note,
        expires_at: body.expires_at,
      });
      if (!result.ok) {
        return send(req, res, result.status || 400, {
          ok: false,
          error: result.error,
          promo: result.promo,
        });
      }
      return send(req, res, 200, result);
    }

    const promoRevokeMatch = pathname.match(
      /^\/admin\/promos\/([^/]+)\/revoke$/
    );
    if (req.method === "POST" && promoRevokeMatch) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const result = revokePromo(decodeURIComponent(promoRevokeMatch[1]));
      if (!result.ok) {
        return send(req, res, result.status || 400, {
          ok: false,
          error: result.error,
        });
      }
      return send(req, res, 200, result);
    }

    // --- Admin redemption codes (Deep face value → New API quota) ---
    if (req.method === "GET" && pathname === "/admin/redemptions") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, { ok: false, error: "no_admin_token" });
      }
      try {
        const page = Math.max(1, Number(url.searchParams.get("p") || 1));
        const pageSize = Math.min(
          100,
          Math.max(1, Number(url.searchParams.get("page_size") || 50))
        );
        const result = await listRedemptions({ page, pageSize });
        return send(req, res, 200, { ok: true, ...result });
      } catch (e) {
        return send(req, res, e.status || 502, {
          ok: false,
          error: e.code || e.message || "list_redemptions_failed",
        });
      }
    }

    if (req.method === "POST" && pathname === "/admin/redemptions") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, { ok: false, error: "no_admin_token" });
      }
      const body = await readJson(req);
      const deep = Number(body.deep ?? body.quota_deep ?? body.amount);
      const result = await createRedemptions({
        deep,
        count: body.count,
        name: body.name || body.note || body.prefix || "cd",
        expired_time: body.expired_time,
      });
      if (!result.ok) {
        return send(req, res, result.status || 400, {
          ok: false,
          error: result.error,
          code: result.code,
        });
      }
      return send(req, res, 200, result);
    }

    const redeemMatch = pathname.match(/^\/admin\/redemptions\/([^/]+)\/revoke$/);
    if (req.method === "POST" && redeemMatch) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (!hasNewApiAdmin()) {
        return send(req, res, 503, { ok: false, error: "no_admin_token" });
      }
      const result = await revokeRedemption(decodeURIComponent(redeemMatch[1]));
      if (!result.ok) {
        return send(req, res, result.status || 400, {
          ok: false,
          error: result.error,
        });
      }
      return send(req, res, 200, result);
    }

    if (isConsoleRoute(pathname) && !consoleAuthorized(req.headers)) return send(req, res, 403, { ok: false, error: "console_only" });
    if (req.method === "GET" && pathname === "/admin/console-ops") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, {
        ok: true,
        features: [
          "refunds",
          "group_ratio",
          "holidays",
          "model_pricing",
          "tier_ratio",
          "promo_expiry",
          "tickets",
          "community",
          "changelog",
          "checkin",
          "email",
          "stripe-config",
        ],
      });
    }

    // --- Customer Usage & Savings Proof (/api/pay/usage/*) ---
    if (req.method === "GET" && pathname === "/usage/summary") {
      const session = requireSession(req, res);
      if (!session) return;
      const out = await getUserUsageSummary(session.userId, Object.fromEntries(url.searchParams), { username: session.username });
      return send(req, res, out.ok === false ? out.status || 400 : 200, out);
    }
    if (req.method === "GET" && pathname === "/usage/requests") {
      const session = requireSession(req, res);
      if (!session) return;
      const out = await getUserUsageRequests(session.userId, Object.fromEntries(url.searchParams), { username: session.username });
      return send(req, res, out.ok === false ? out.status || 400 : 200, out);
    }
    if (req.method === "GET" && pathname === "/usage/export.csv") {
      const session = requireSession(req, res);
      if (!session) return;
      const out = await exportUserUsageCsv(session.userId, Object.fromEntries(url.searchParams), { username: session.username });
      if (out?.ok === false) return send(req, res, out.status || 400, out);
      const csv = typeof out === "string" ? out : out?.csv || "";
      const filename = (typeof out === "object" && out?.filename) || "cachedeep-usage.csv";
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${String(filename).replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        "Cache-Control": "no-store",
        ...corsHeaders(req),
      });
      return res.end(csv);
    }

    // --- Customer First-Call Welcome Split Onboarding (/api/pay/welcome-onboarding*) ---
    if (req.method === "GET" && pathname === "/welcome-onboarding") {
      const session = requireSession(req, res);
      if (!session) return;
      const out = await getOnboardingStatus(session.userId);
      return send(req, res, 200, { ok: true, ...out });
    }
    if (req.method === "POST" && pathname === "/welcome-onboarding/ack") {
      const session = requireSession(req, res);
      if (!session) return;
      const out = ackOnboardingNotice(session.userId);
      return send(req, res, out.ok === false ? 400 : 200, out);
    }

    // --- Admin First-Call Welcome Bonus (/admin/welcome-first-call*) ---
    if (req.method === "GET" && pathname === "/admin/welcome-first-call") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, getFirstCallBonusAdminSummary());
    }
    const wfcRetryMatch = pathname.match(/^\/admin\/welcome-first-call\/([^/]+)\/retry$/);
    if (req.method === "POST" && wfcRetryMatch) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const uid = decodeURIComponent(wfcRetryMatch[1]);
      const out = await processFirstCallBonusForUser(uid);
      return send(req, res, out.ok === false ? 502 : 200, out);
    }

    // --- Customer Daily Check-in (/api/pay/checkin/*) ---
    if (req.method === "GET" && pathname === "/checkin/status") {
      const session = requireSession(req, res);
      if (!session) return;
      const out = await getCheckinStatus(session.userId);
      return send(req, res, out.ok === false ? out.status || 400 : 200, out);
    }
    if (req.method === "POST" && pathname === "/checkin/claim") {
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readJson(req);
      const out = await claimCheckin(session.userId, {
        ip: clientIp(req),
        deviceId: body.device_id || req.headers["x-cd-device-id"] || "",
        userAgent: req.headers["user-agent"] || "",
        captcha_kind: body.captcha_kind,
        turnstileToken: body.turnstileToken,
        slideTicket: body.slideTicket,
      });
      return send(req, res, out.ok === false ? out.status || 400 : 200, out);
    }
    if (req.method === "GET" && pathname === "/checkin/history") {
      const session = requireSession(req, res);
      if (!session) return;
      const limit = Number(url.searchParams.get("limit")) || 30;
      const out = getCheckinHistory(session.userId, { limit });
      return send(req, res, out.ok === false ? out.status || 400 : 200, out);
    }

    // --- Admin Daily Check-in (/admin/checkin/*) ---
    if (req.method === "GET" && pathname === "/admin/checkin/stats") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, getCheckinStats({ day: url.searchParams.get("day") || undefined }));
    }
    if (pathname === "/admin/checkin/config" && (req.method === "GET" || req.method === "PUT")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (req.method === "GET") return send(req, res, 200, { ok: true, config: getCheckinConfig() });
      const body = await readJson(req);
      const next = saveCheckinConfig(body?.config || body);
      return send(req, res, 200, { ok: true, config: next });
    }
    const checkinBanMatch = pathname.match(/^\/admin\/checkin\/user\/([^/]+)\/ban$/);
    if (req.method === "POST" && checkinBanMatch) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      const uid = decodeURIComponent(checkinBanMatch[1]);
      return send(req, res, 200, setUserCheckinBan(uid, body?.banned !== false));
    }

    // --- Admin Stripe Fee Config (/admin/stripe-config) ---
    if (pathname === "/admin/stripe-config" && (req.method === "GET" || req.method === "PUT")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (req.method === "GET") {
        const config = getStripeFeeConfig();
        return send(req, res, 200, { ok: true, config, preview: buildStripeFeePreview(config) });
      }
      const body = await readJson(req);
      const config = saveStripeFeeConfig(body?.config || body);
      return send(req, res, 200, { ok: true, config, preview: buildStripeFeePreview(config) });
    }

    // --- Admin Email Engine (/admin/email/*) ---
    if (pathname.startsWith("/admin/email")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const handled = await getEmailEngine().handleAdminEmailRoute({
        req,
        res,
        pathname,
        url,
        readBody: readJson,
      });
      if (handled !== false) return;
    }

    // --- Admin Community & Changelog (/admin/community/*, /admin/changelog/*) ---
    if (pathname.startsWith("/admin/community")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const actor = String(req.headers["x-cd-operator"] || req.headers["x-cd-admin-operator"] || me?.username || "admin");
      if (await getCommunitySvc().handleAdmin(req, res, pathname, url, { send, readJson, actor })) return;
    }
    if (pathname.startsWith("/admin/changelog")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const actor = String(req.headers["x-cd-operator"] || req.headers["x-cd-admin-operator"] || me?.username || "admin");
      if (await getChangelogSvc().handleAdmin(req, res, pathname, url, { send, readJson, actor })) return;
    }

    // --- Admin Growth Funnel Snapshot (/admin/analytics/funnel) ---
    if (req.method === "GET" && pathname === "/admin/analytics/funnel") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const orders = listOrders();
      const paidOrders = orders.filter(
        (o) => String(o.status || "").toLowerCase() === "paid" && (o.rail === "opcpay" || o.rail === "stripe")
      );
      const userCounts = new Map();
      const packBreakdown = {};
      for (const o of paidOrders) {
        const k = String(o.userId || "");
        userCounts.set(k, (userCounts.get(k) || 0) + 1);
        const pk = o.packId || `pack_${o.deep}`;
        packBreakdown[pk] = (packBreakdown[pk] || 0) + 1;
      }
      const repeatPaidUsers = [...userCounts.values()].filter((c) => c >= 2).length;
      const users = await listAllUsersForEngine();
      let checkinUsers = 0;
      let openTickets = 0;
      let forumThreads = 0;
      try { checkinUsers = getCheckinStats({}).creditedUsers || getCheckinStats({}).totalUsers || 0; } catch {}
      try { openTickets = getSupportHandler().store.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE status IN ('open','waiting_admin')").get().n; } catch {}
      try { forumThreads = getCommunityDb().db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE status = 'published'").get().n; } catch {}
      return send(req, res, 200, {
        ok: true,
        pending: false,
        registered: users.length || null,
        paidUsers: userCounts.size,
        repeatPaidUsers,
        openIntents: listUnsettledIntents().length,
        paidOrdersCount: paidOrders.length,
        paidOpcpayOrders: paidOrders.filter((o) => o.rail === "opcpay").length,
        paidStripeOrders: paidOrders.filter((o) => o.rail === "stripe").length,
        packBreakdown,
        checkinUsers,
        openTickets,
        forumThreads,
        generatedAt: new Date().toISOString(),
      });
    }
    if (req.method === "GET" && pathname === "/admin/refunds") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, { ok: true, refunds: readRefunds() });
    }
    const refundMatch = pathname.match(/^\/admin\/refunds\/([^/]+)$/);
    if (refundMatch && (req.method === "POST" || req.method === "PATCH")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const body = await readJson(req);
      const id = decodeURIComponent(refundMatch[1]);
      const result = req.method === "POST" ? await createRefund(listOrders(), id, body) : await updateRefund(id, body);
      if (result?.ok && req.method === "POST") {
        try {
          reverseCommissionByOrder(id, "refund");
        } catch {
          /* never fail refund */
        }
      }
      return send(req, res, result.ok ? 200 : result.status || 400, result);
    }
    if (req.method === "PATCH" && pathname === "/admin/group-ratio") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const patch = (await readJson(req))?.groups || {};
      const entries = Object.entries(patch);
      if (!entries.length || entries.some(([g, v]) => !/^[A-Za-z0-9_-]{1,32}$/.test(g) || ["default", "standard", "promo", "pentest"].includes(g) || typeof v !== "number" || !(v >= 0 && v <= 10))) {
        return send(req, res, 400, { ok: false, error: "invalid_groups" });
      }
      const result = await patchNewApiGroupRatio(patch);
      return send(req, res, result.ok ? 200 : 502, result);
    }
    if (pathname === "/admin/group-ratio/tiers" && (req.method === "GET" || req.method === "PUT")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (req.method === "GET") return send(req, res, 200, { ok: true, tiers: readConsoleTiers() });
      const tiers = normalizeConsoleTiers((await readJson(req))?.tiers);
      if (!tiers) return send(req, res, 400, { ok: false, error: "invalid_tiers" });
      writeConsoleTiers(tiers);
      const sync = await syncNewApiGroupRatio(readPricing());
      const cfg = readPricing();
      writePricing({ ...cfg, billing_hook: { ...cfg.billing_hook, last_sync: new Date().toISOString(), last_error: sync.ok ? null : sync.detail } });
      return send(req, res, sync.ok ? 200 : 502, { ok: sync.ok, tiers, error: sync.ok ? undefined : sync.detail });
    }
    if (pathname === "/admin/console-models" && (req.method === "GET" || req.method === "PUT")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (req.method === "GET") return send(req, res, 200, { ok: true, models: readConsoleModels() });
      const models = normalizeConsoleModels((await readJson(req))?.models);
      if (!models) return send(req, res, 400, { ok: false, error: "invalid_models" });
      writeConsoleModels(models);
      const group = await syncNewApiGroupRatio(readPricing());
      const cache = await syncNewApiCacheRatio(Boolean(readSiteConfig().promo?.cacheHitFree));
      const ok = group.ok && cache.ok;
      return send(req, res, ok ? 200 : 502, { ok, models, error: ok ? undefined : (group.ok ? cache.detail : group.detail) });
    }
    if (pathname === "/admin/holidays" && (req.method === "GET" || req.method === "PUT")) {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      if (req.method === "PUT") {
        const body = await readJson(req);
        const year = Number(body?.year);
        const ymd = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && d.startsWith(`${year}-`);
        if (!Number.isInteger(year) || year < 2027 || year > 2100) return send(req, res, 400, { ok: false, error: "invalid_year" });
        if (body.remove) writeHolidayYear(year, null);
        else {
          const ranges = Array.isArray(body.holiday_ranges) ? body.holiday_ranges : [];
          const makeup = Array.isArray(body.makeup_workdays) ? body.makeup_workdays : [];
          if (!ranges.length || ranges.length > 40 || makeup.length > 40 || ranges.some((r) => !Array.isArray(r) || !ymd(r[0]) || !ymd(r[1]) || r[0] > r[1]) || makeup.some((d) => !ymd(d))) {
            return send(req, res, 400, { ok: false, error: "invalid_holidays" });
          }
          writeHolidayYear(year, { holiday_ranges: ranges.map((r) => [r[0], r[1]]), makeup_workdays: makeup, source: String(body.source || "").slice(0, 200) });
        }
        writePricing(readPricing());
        await syncNewApiGroupRatio(readPricing());
      }
      return send(req, res, 200, { ok: true, covered_years: coveredHolidayYears(), holiday_ranges: allHolidayRanges(), makeup_workdays: [...allMakeupWorkdays()], extra: extraHolidayYears() });
    }

    // Admin: trigger one billing tick (ops / smoke)
    if (req.method === "POST" && pathname === "/admin/free-card-billing/run") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      const result = await runFreeCardBillingOnce();
      return send(req, res, 200, { ok: true, result, status: getBillingStatus() });
    }

    if (req.method === "GET" && pathname === "/admin/free-card-billing") {
      const me = await requireAdminOrSend(req, res);
      if (!me) return;
      return send(req, res, 200, { ok: true, status: getBillingStatus() });
    }

    return send(req, res, 404, { error: "not_found", path: pathname });
  } catch (e) {
    const mapped = mapOpcError(e);
    console.error(
      JSON.stringify({
        level: "error",
        msg: mapped.body.error || e.message,
        code: mapped.body.error_code,
        status: mapped.status,
        // never include env / key
      })
    );
    return send(req, res, mapped.status, mapped.body);
  }
}

const server = http.createServer((req, res) => {
  handler(req, res).catch((e) => {
    if (e?.status === 413 && !res.headersSent) return send(req, res, 413, { error: "request_too_large" });
    console.error(JSON.stringify({ level: "error", msg: e.message }));
    send(req, res, 500, { error: "internal_error" });
  });
});

server.listen(PORT, BIND, () => {
  console.log(
    JSON.stringify({
      level: "info",
      msg: "listening",
      bind: `${BIND}:${PORT}`,
      newapi_admin_token_present: hasNewApiAdmin(),
    })
  );
  startFreeCardBilling();
  startSettleRecover(pay);
  startPassRecover();
  startPassMaintenance();
  let reconciling = false;
  const reconcile = () => {
    if (reconciling) return;
    reconciling = true;
    Promise.resolve()
      .then(() => reconcilePassHolds())
      .catch((e) => console.error(JSON.stringify({ level: "error", msg: "pass_reconcile", error: e.message })))
      .finally(() => {
        reconciling = false;
      });
  };
  reconcile();
  setInterval(reconcile, 30_000).unref?.();
  startStatusHistoryJob();
  startFirstCallBonusWorker({ intervalMs: 15_000 });
  startPricingWindowSync();
  startCacheRatioRetry();
  // API-134: keep GroupRatio=0 inside free window; restore when it ends.
  startFreeApiPromoSync({ syncGroupRatio: syncNewApiGroupRatio });
  try { getEmailEngine().start(15_000); } catch (e) { console.error(JSON.stringify({ level: "error", msg: "email_engine_start_failed", error: e.message })); }
});
// api218-restore 20261128T133901Z
