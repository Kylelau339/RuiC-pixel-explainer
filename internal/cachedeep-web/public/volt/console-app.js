/**
 * CacheDeep customer console — live New API auth/keys/balance + Deep display.
 * Model: deepseek-v4.1-flash. Force light / zh-Hant via page + overlay.
 */
import {
  ensurePaySession,
  claimWelcomeCredit,
  fetchWelcomeOnboarding,
  ackWelcomeOnboarding,
  fetchOpcPayProduct,
  packsFromProduct,
  startOpcPayPurchase,
  startStripeCheckout,
  fetchStripeStatus,
  queryOpcPayTransaction,
  resolvePurchaseEntry,
  fetchPayBalance,
  fetchFreeCards,
  activateFreeCard,
  fetchInviteProgram,
  fetchInviteSummary,
  retryInviteSummary,
  fetchPayOrders,
  recordRedeemOrder,
  redeemSharedPromo,
  promoRedeemErrorMessage,
  fetchPendingPurchases,
  fetchPassStatus,
  fetchPassProduct,
  fetchPassAccess,
  fetchPassCards,
  fetchPassDashboard,
  activatePassCard,
  savePassBillingMode,
  fetchPassPending,
  startPassPurchase,
  queryPassTransaction,
  opcStatusLabel,
  orderStatusLabel,
  POLL_MIN_MS,
  OPC_CONFIRM_TTL_MS,
  opcConfirmTimeoutMsg,
  OPC_CONFIRM_TIMEOUT_MSG,
  clearPaySession,
  bindInviteCode,
  fetchEmailPreferences,
  saveEmailPreferences,
} from "./console-payments.js?v=fc-03";
import {
  renderOverviewInviteCard,
  createInvitePageController,
} from "./console-invite.js?v=inv-v2-02";
import { mountUsageWorkbench, mountSavingsProofCard, mountRecentCallsCard } from "./console-usage.js?v=usg-v3-02";
import {
  mountCheckinHeaderPill,
  mountCheckinStrip,
} from "./console-checkin.js?v=fc-03";
import { mountSupportPanel } from "./console-support.js?v=sup-ed-01";
import { mountCommunityPanel } from "./console-community.js?v=cm-11";
import { mountKeysWorkbench } from "./console-keys.js?v=keys-v2-03";
import { pickPassResumeKey } from "./pass-resume.js?v=passes-01";
import {
  clockOffset,
  formatDuration,
  formatWhen,
  pocketStale,
  remainingMs,
} from "./pass-cards.js?v=passes-01";
import { qrDataUrl } from "./qr-lite.js?v=stripe-01";
import {
  bootAuthChrome,
  mountTurnstile,
  getUsernameCheckState,
  showAuthPanel,
  passwordStrength,
  bindSettingsPasswordMeter,
  readCaptchaOk,
  readCaptchaToken,
  resetCaptcha,
  checkClientRateLimit,
  clearClientRateLimit,
  setVerifyHint,
  captchaPayload,
  sendAuthMail,
  startResendCountdown,
  otpCooldownSec,
} from "./console-auth.js?v=auth-ed-03";
import {
  bootAccountMotion,
  pulseFeedback,
  prefersReducedMotion,
} from "./console-account-motion.js?v=acct-motion-03";
import {
  loadApiSession,
  clearApiSession,
  loginUser,
  logoutUser,
  registerUser,
  sendVerificationEmail,
  sendPasswordResetEmail,
  fetchSelf,
  fetchApiStatus,
  listTokens,
  createTokenWithKey,
  updateToken,
  fetchSelfUsageLogs,
  fetchSelfQuotaData,
  rollupQuotaDataByDay,
  redeemTopupCode,
  deleteToken,
  setTokenStatus,
  revealTokenKey,
  mapSelfToConsoleUser,
  ensureAffCode,
  savePendingRegister,
  loadPendingRegister,
  resolvePendingRegister,
  hydrateSignupFormFromPending,
  updateSelfPassword,
  requestEmailChange,
  confirmEmailChange,
  bootSessionRefresh,
  scheduleProactiveRefresh,
  revokeOtherSessions,
  usdToQuota,
  LLM_BASE,
  MODEL as API_MODEL,
  KIMI_MODEL,
  PUBLIC_MODELS,
  publicFacingModelName,
} from "./console-api.js?v=keys-v2-01";
import { formatDeep, usdToDeep, deepToUsd } from "./currency.js?v=deep-01";
import { t, getLang, onLangChange } from "./i18n.js?v=v7-24";
import { stripeChargeHkd, stripeChargeCny, STRIPE_FEE_DEFAULTS } from "./finance-constants.js?v=v7-11";

const LIVE_REFRESH_MS = 8000;
/** @type {ReturnType<typeof setInterval> | null} */
let liveRefreshTimer = null;
/** @type {string} */
let liveRefreshTab = "";
/** In-flight guards — debounce multi-click on slow CN links. */
let loginInFlight = false;
let signupInFlight = false;
let verifyInFlight = false;
let quickKeyInFlight = false;
/** Last usage-log fetch error (null when ok / no session). */
let usageFetchError = null;

/** New API Turnstile flag — gated by server `turnstile_check`. */
let apiTurnstileRequired = false;
async function refreshTurnstilePolicy() {
  try {
    const st = await fetchApiStatus();
    apiTurnstileRequired = Boolean(st?.data?.turnstile_check);
  } catch {
    apiTurnstileRequired = false;
  }
}
function captchaRequiredOk(panel) {
  // CacheDeep owns captcha (Turnstile or CN slide). Always require widget when mounted.
  const host = panel?.querySelector?.("[data-captcha]");
  if (!host) return true;
  return readCaptchaOk(panel) && Boolean(readCaptchaToken(panel));
}

/** Only forward Cloudflare Turnstile tokens to New API — never puzzle/slide tickets. */
function turnstileForNewApi(panel) {
  const host = panel?.querySelector?.("[data-captcha]");
  const kind = String(host?.dataset?.captchaKind || host?.dataset?.captchaMode || "");
  if (kind === "slide" || kind === "puzzle") return undefined;
  const tok = readCaptchaToken(panel);
  return tok && tok !== "mock_checkbox_ok" ? tok : undefined;
}

function applyCooldownToButton(btn, retryAfterSec, label) {
  startResendCountdown(btn, retryAfterSec ?? otpCooldownSec(), label);
}

/**
 * Browser cache for session UI only. Auth / keys / balance are New API
 * (no local user registry as source of truth).
 */
const STORE = "cachedeep-console-v4";
const MODEL = API_MODEL || "deepseek-v4.1-flash";
const BASE_URL = LLM_BASE;
const TABS = ["dash", "quick", "tokens", "usage", "credits", "invite", "community", "support", "settings"];

let mountedForUserId = null;
let checkinPillCtrl = null;
let checkinStripCtrl = null;
let savingsProofCtrl = null;
let recentCallsCtrl = null;
let usageWorkbenchCtrl = null;
let supportCtrl = null;
let communityCtrl = null;
let keysCtrl = null;
let communityGuestCtrl = null;
let guestCommunityForceAuth = false;
let v7ChromeWired = false;
let emailPrefsLoadedFor = null;
let inviteBoundDismissed = false;
/** @type {object | null} */
let stripeFeeCfg = null;
let lastRevealedQuickKey = "";
/** @type {object|null} */
let welcomeOnboarding = null;
/** @type {{ enabled: boolean, immediate_deep: number, first_call_deep: number }|null} */
let welcomeSplitCfg = null;
let welcomeOnboardingInFlight = false;
let welcomeOnboardingLoadedFor = "";

function fcLang() {
  const l = getLang();
  return l === "en" ? "en" : l === "zh-Hans" ? "zh-Hans" : "zh-Hant";
}

function fcText(key, vars = {}) {
  const lang = fcLang();
  const dict = {
    "zh-Hant": {
      awaitKicker: "新手任務 · 還差一步",
      awaitTitle: "已入帳 {imm} Deep · 完成首次 API 呼叫立即解鎖額外 {bonus} Deep",
      awaitSubNoKey: "合計 {total} Deep 免費試用。只需建立 API 金鑰並完成第 1 次請求，系統將於約 15 秒內自動入帳。",
      awaitSubHasKey: "您已建立 API 金鑰！用該金鑰完成第 1 次請求後，系統將於約 15 秒內自動發放額外 {bonus} Deep。",
      pendingSub: "已偵測到您的首次呼叫，正在確認 {bonus} Deep 入帳中，請稍候。",
      stepVerify: "驗證 Email",
      stepKey: "建立 API 金鑰",
      stepCall: "首次呼叫解鎖 +{bonus} Deep",
      ctaQuick: "前往快速開始 →",
      ctaKey: "建立金鑰",
      quickKicker: "完成即送 +{bonus} Deep",
      quickLead: "目前帳戶已入帳 {imm} Deep；完成第 3 步並發出第 1 次真實請求後，系統將自動發放額外 {bonus} Deep（合計 {total} Deep，無需手動領取）。",
      unlockedKicker: "獎勵已入帳",
      unlockedTitle: "首次 API 呼叫成功！已發放 {bonus} Deep 獎勵（合計 {total} Deep 已全數入帳）",
      unlockedSub: "偵測到首次呼叫{model}，獎勵已直接加至帳戶餘額。",
      unlockedToast: "首次 API 呼叫成功！額外 {bonus} Deep 已自動入帳（合計 {total} Deep）。",
      ctaUsage: "查看數據看板",
      ctaDismiss: "知道了",
      registerToast: "註冊成功！{imm} Deep 已入帳，完成首次 API 呼叫立即再領 {bonus} Deep（合計 {total} Deep）。",
      creditsNote: "新帳號註冊即贈 {imm} Deep，完成首次 API 呼叫再贈 {bonus} Deep（合計 {total} Deep）；首次累計儲值滿 50 Deep，另贈 10 Deep（每位帳戶一次）。",
    },
    "zh-Hans": {
      awaitKicker: "新手任务 · 还差一步",
      awaitTitle: "已入账 {imm} Deep · 完成首次 API 调用立即解锁额外 {bonus} Deep",
      awaitSubNoKey: "合计 {total} Deep 免费试用。只需创建 API 密钥并完成第 1 次请求，系统将于约 15 秒内自动入账。",
      awaitSubHasKey: "您已创建 API 密钥！用该密钥完成第 1 次请求后，系统将于约 15 秒内自动发放额外 {bonus} Deep。",
      pendingSub: "已检测到您的首次调用，正在确认 {bonus} Deep 入账中，请稍候。",
      stepVerify: "验证 Email",
      stepKey: "创建 API 密钥",
      stepCall: "首次调用解锁 +{bonus} Deep",
      ctaQuick: "前往快速开始 →",
      ctaKey: "创建密钥",
      quickKicker: "完成即送 +{bonus} Deep",
      quickLead: "当前账户已入账 {imm} Deep；完成第 3 步并发出第 1 次真实请求后，系统将自动发放额外 {bonus} Deep（合计 {total} Deep，无需手动领取）。",
      unlockedKicker: "奖励已入账",
      unlockedTitle: "首次 API 调用成功！已发放 {bonus} Deep 奖励（合计 {total} Deep 已全数入账）",
      unlockedSub: "检测到首次调用{model}，奖励已直接加至账户余额。",
      unlockedToast: "首次 API 调用成功！额外 {bonus} Deep 已自动入账（合计 {total} Deep）。",
      ctaUsage: "查看数据看板",
      ctaDismiss: "知道了",
      registerToast: "注册成功！{imm} Deep 已入账，完成首次 API 调用立即再领 {bonus} Deep（合计 {total} Deep）。",
      creditsNote: "新账号注册即赠 {imm} Deep，完成首次 API 调用再赠 {bonus} Deep（合计 {total} Deep）；首次累计充值满 50 Deep，另赠 10 Deep（每位账户一次）。",
    },
    en: {
      awaitKicker: "Onboarding · One step left",
      awaitTitle: "{imm} Deep credited · Make your first API call to unlock +{bonus} Deep",
      awaitSubNoKey: "{total} Deep total free trial. Create an API key and send 1 request — the extra {bonus} Deep unlocks automatically within ~15s.",
      awaitSubHasKey: "Your API key is ready! Send 1 request with it and the extra {bonus} Deep unlocks automatically within ~15s.",
      pendingSub: "First call detected — confirming your +{bonus} Deep bonus now.",
      stepVerify: "Verify email",
      stepKey: "Create API key",
      stepCall: "First call (+{bonus} Deep)",
      ctaQuick: "Open Quick Start →",
      ctaKey: "Create key",
      quickKicker: "Bonus +{bonus} Deep",
      quickLead: "{imm} Deep is already in your balance. Complete step 3 and send your first real request to unlock +{bonus} Deep automatically ({total} Deep total).",
      unlockedKicker: "Bonus credited",
      unlockedTitle: "First API call complete! +{bonus} Deep added ({total} Deep total)",
      unlockedSub: "Detected your first call{model}. Your bonus is now in your balance.",
      unlockedToast: "First API call detected! +{bonus} Deep has been credited ({total} Deep total).",
      ctaUsage: "View Usage",
      ctaDismiss: "Got it",
      registerToast: "Registered! {imm} Deep credited. Make your first API call to unlock +{bonus} Deep ({total} Deep total).",
      creditsNote: "New accounts receive {imm} Deep on signup plus +{bonus} Deep after the first API call ({total} Deep total). First cumulative top-up ≥ 50 Deep grants +10 Deep.",
    },
  };
  let s = dict[lang][key] || dict["zh-Hant"][key] || key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v ?? ""));
  return s;
}

function renderFirstCallOnboarding(user) {
  const dashEl = document.getElementById("firstCallBanner");
  const quickEl = document.getElementById("firstCallQuickCard");
  const ob = welcomeOnboarding;
  const active = Boolean(ob && ob.enrolled);
  if (!active) {
    if (dashEl) dashEl.hidden = true;
    if (quickEl) quickEl.hidden = true;
    return;
  }
  const imm = ob.immediate_deep ?? 1;
  const bonus = ob.bonus_deep ?? 2;
  const total = ob.total_deep ?? Math.round((imm + bonus) * 100) / 100;
  const vars = { imm, bonus, total };
  const keys = (user?.keys || []).filter((k) => k.status === "active");
  const hasKey = keys.length > 0 || Boolean(ob.has_key_hint);
  const isCredited = ob.status === "credited";
  const showUnlocked = isCredited && Boolean(ob.unread_notice);
  const isPending = ob.status === "pending";

  const paintNode = (el, mode) => {
    if (!el) return;
    if (isCredited && !showUnlocked) {
      el.hidden = true;
      el.classList.remove("is-unlocked");
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    el.classList.toggle("is-unlocked", showUnlocked);
    if (showUnlocked) {
      const modelTxt = ob.first_call_model ? `（${escapeHtml(ob.first_call_model)}）` : "";
      el.innerHTML = `
        <div class="cd-fc-head">
          <div>
            <p class="cd-fc-kicker">${escapeHtml(fcText("unlockedKicker"))}</p>
            <h3 class="cd-fc-title">${escapeHtml(fcText("unlockedTitle", vars))}</h3>
            <p class="cd-fc-sub">${fcText("unlockedSub", { model: modelTxt })}</p>
          </div>
          <div class="cd-fc-actions">
            ${mode === "dash" ? `<button type="button" class="cd-c-btn cd-c-btn--sm" data-fc-act="usage">${escapeHtml(fcText("ctaUsage"))}</button>` : ""}
            <button type="button" class="cd-c-btn cd-c-btn--primary cd-c-btn--sm" data-fc-act="ack">${escapeHtml(fcText("ctaDismiss"))}</button>
          </div>
        </div>
      `;
      el.querySelector('[data-fc-act="usage"]')?.addEventListener("click", () => setTab("usage"));
      el.querySelector('[data-fc-act="ack"]')?.addEventListener("click", async () => {
        try {
          const out = await ackWelcomeOnboarding();
          if (out?.enrolled) welcomeOnboarding = out;
          else if (welcomeOnboarding) welcomeOnboarding.unread_notice = false;
        } catch {
          if (welcomeOnboarding) welcomeOnboarding.unread_notice = false;
        }
        renderFirstCallOnboarding(user);
      });
      return;
    }

    const sub = isPending
      ? fcText("pendingSub", vars)
      : hasKey
      ? fcText("awaitSubHasKey", vars)
      : fcText("awaitSubNoKey", vars);
    const step2Cls = hasKey ? "cd-fc-step is-done" : "cd-fc-step is-active";
    const step3Cls = hasKey ? "cd-fc-step is-active" : "cd-fc-step";
    const actionsHtml =
      mode === "dash"
        ? hasKey
          ? `<button type="button" class="cd-c-btn cd-c-btn--primary cd-c-btn--sm" data-fc-act="quick">${escapeHtml(fcText("ctaQuick"))}</button>`
          : `<button type="button" class="cd-c-btn cd-c-btn--primary cd-c-btn--sm" data-fc-act="key">${escapeHtml(fcText("ctaKey"))}</button>
             <button type="button" class="cd-c-btn cd-c-btn--sm" data-fc-act="quick">${escapeHtml(fcText("ctaQuick"))}</button>`
        : "";
    el.innerHTML = `
      <div class="cd-fc-head">
        <div>
          <p class="cd-fc-kicker">${escapeHtml(fcText(mode === "quick" ? "quickKicker" : "awaitKicker", vars))}</p>
          <h3 class="cd-fc-title">${escapeHtml(fcText("awaitTitle", vars))}</h3>
          <p class="cd-fc-sub">${escapeHtml(sub)}</p>
        </div>
        ${actionsHtml ? `<div class="cd-fc-actions">${actionsHtml}</div>` : ""}
      </div>
      <ol class="cd-fc-steps">
        <li class="cd-fc-step is-done"><span class="cd-fc-dot">✓</span><span>${escapeHtml(fcText("stepVerify"))}</span></li>
        <li class="${step2Cls}"><span class="cd-fc-dot">${hasKey ? "✓" : "2"}</span><span>${escapeHtml(fcText("stepKey"))}</span></li>
        <li class="${step3Cls}"><span class="cd-fc-dot">3</span><span>${escapeHtml(fcText("stepCall", vars))}</span></li>
      </ol>
    `;
    el.querySelector('[data-fc-act="quick"]')?.addEventListener("click", () => setTab("quick"));
    el.querySelector('[data-fc-act="key"]')?.addEventListener("click", () => setTab("tokens"));
  };

  paintNode(dashEl, "dash");
  paintNode(quickEl, "quick");

  const lead = document.getElementById("firstUseLead");
  if (lead) {
    lead.textContent = isCredited
      ? t("console.firstUse.lead", { welcome: total })
      : fcText("quickLead", vars);
  }
  const welcomeEl = document.getElementById("firstUseWelcome");
  if (welcomeEl) welcomeEl.textContent = String(isCredited ? total : imm);
}

function showFirstCallToast(msg) {
  let el = document.getElementById("cdFirstCallToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "cdFirstCallToast";
    el.className = "cd-fc-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.hidden = false;
  el.innerHTML = `<span class="cd-fc-toast__dot" aria-hidden="true"></span><span class="cd-fc-toast__msg">${escapeHtml(msg)}</span><button type="button" class="cd-fc-toast__close" aria-label="關閉">×</button>`;
  el.querySelector(".cd-fc-toast__close")?.addEventListener("click", () => {
    el.hidden = true;
  });
  clearTimeout(showFirstCallToast._t);
  showFirstCallToast._t = setTimeout(() => {
    if (el) el.hidden = true;
  }, 10000);
}

async function refreshWelcomeOnboarding({ force = false } = {}) {
  if (!loadApiSession() || welcomeOnboardingInFlight) return welcomeOnboarding;
  const uid = String(loadApiSession()?.userId || "");
  if (!force && welcomeOnboarding && !welcomeOnboarding.enrolled && welcomeOnboardingLoadedFor === uid) {
    return welcomeOnboarding;
  }
  if (!force && welcomeOnboarding?.enrolled && welcomeOnboarding.status === "credited" && !welcomeOnboarding.unread_notice) {
    return welcomeOnboarding;
  }
  welcomeOnboardingInFlight = true;
  const prevStatus = welcomeOnboarding?.status || "";
  try {
    const data = await fetchWelcomeOnboarding();
    if (data && typeof data === "object") {
      welcomeOnboarding = data;
      welcomeOnboardingLoadedFor = uid;
      const justUnlocked =
        Boolean(data.unlocked_just_now) ||
        (prevStatus && prevStatus !== "credited" && data.status === "credited");
      if (justUnlocked) {
        const imm = data.immediate_deep ?? 1;
        const bonus = data.bonus_deep ?? 2;
        const total = data.total_deep ?? Math.round((imm + bonus) * 100) / 100;
        const toastMsg = fcText("unlockedToast", { imm, bonus, total });
        flash(toastMsg, 9000);
        showFirstCallToast(toastMsg);
        try {
          await refreshFromApi();
        } catch {
          /* ignore */
        }
      }
      const user = userRecord(ensureSeed(load()));
      if (user) {
        renderFirstCallOnboarding(user);
        renderActivation(user);
        paintWelcomeNote();
        if (justUnlocked) {
          renderDash(user);
          renderCredits(user, { hydrate: false });
        }
      }
      const activeTab = normalizeTab((location.hash || "").replace("#", ""));
      syncLiveRefresh(activeTab);
    }
  } catch {
    /* keep previous state when pay session not yet bound */
  } finally {
    welcomeOnboardingInFlight = false;
  }
  return welcomeOnboarding;
}

function hashTabName(name) {
  return String(name || "")
    .replace(/^#/, "")
    .split("/")[0]
    .toLowerCase();
}

function isCommunityHash(name = location.hash) {
  const raw = String(name || "").replace(/^#/, "").toLowerCase();
  return raw === "community" || raw.startsWith("community/") || /^t-\d+$/.test(raw);
}

function normalizeTab(name) {
  const n = hashTabName(name);
  if (n === "billing") return "credits";
  return TABS.includes(n) ? n : "dash";
}

function teardownV6Modules() {
  try { checkinPillCtrl?.destroy?.(); } catch { /* ignore */ }
  try { checkinStripCtrl?.destroy?.(); } catch { /* ignore */ }
  try { supportCtrl?.destroy?.(); } catch { /* ignore */ }
  try { communityCtrl?.destroy?.(); } catch { /* ignore */ }
  try { keysCtrl?.destroy?.(); } catch { /* ignore */ }
  checkinPillCtrl = null;
  checkinStripCtrl = null;
  savingsProofCtrl = null;
  recentCallsCtrl = null;
  usageWorkbenchCtrl = null;
  supportCtrl = null;
  communityCtrl = null;
  keysCtrl = null;
  mountedForUserId = null;
  emailPrefsLoadedFor = null;
  lastRevealedQuickKey = "";
  welcomeOnboarding = null;
  welcomeOnboardingLoadedFor = "";
  const fcDash = document.getElementById("firstCallBanner");
  if (fcDash) fcDash.hidden = true;
  const fcQuick = document.getElementById("firstCallQuickCard");
  if (fcQuick) fcQuick.hidden = true;
  const badge = document.getElementById("supportUnreadBadge");
  if (badge) { badge.hidden = true; badge.textContent = "0"; }
}

function ensureV6ModulesMounted(user) {
  const uid = String(user?.id || "");
  if (!uid || mountedForUserId === uid) return;
  teardownV6Modules();
  mountedForUserId = uid;

  const pillEl = document.getElementById("checkinHeaderPill");
  if (pillEl) {
    checkinPillCtrl = mountCheckinHeaderPill(pillEl, {
      onOpen: () => setTab("dash"),
    });
  }
  const stripEl = document.getElementById("checkinStripMount");
  if (stripEl) {
    checkinStripCtrl = mountCheckinStrip(stripEl, {
      mountCaptcha: mountTurnstile,
      onGoSettings: () => setTab("settings"),
      onOpenLedger: () => {
        setTab("credits");
        setTimeout(() => {
          document.getElementById("creditsOrdersHeading")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 80);
      },
      onClaimed: async () => {
        try {
          await refreshFromApi();
          const curUser = userRecord(ensureSeed(load()));
          if (curUser) {
            await mergeOrdersFromSidecar(curUser);
            paintOrdersBody(curUser.orders);
          }
          paintLive();
        } catch {
          /* ignore */
        }
      },
    });
  }
  const proofEl = document.getElementById("savingsProofMount");
  if (proofEl) {
    savingsProofCtrl = mountSavingsProofCard(proofEl, {
      range: "30d",
      compact: true,
      onOpenUsage: () => setTab("usage"),
      onSummary: (data) => {
        const elSaved = document.getElementById("kpiSavedOfficial");
        const elPct = document.getElementById("kpiSavedPct");
        const savedUsd = Number(data?.savings?.saved_vs_official_usd || 0);
        const pct = Number(data?.savings?.saved_vs_official_pct || 0);
        if (elSaved) {
          const dv = savedUsd / 0.1;
          elSaved.textContent = `${dv.toLocaleString("en-US", { minimumFractionDigits: dv > 0 && dv < 0.01 ? 3 : 2, maximumFractionDigits: dv > 0 && dv < 0.01 ? 3 : 2 })} Deep`;
        }
        if (elPct) elPct.textContent = pct > 0 ? `較官方 -${pct}%` : "對比 DeepSeek 官方";
      },
    });
  }
  const recentEl = document.getElementById("dashRecentCallsMount");
  if (recentEl) {
    recentCallsCtrl = mountRecentCallsCard(recentEl, {
      limit: 5,
      onOpenUsage: () => setTab("usage"),
      onOpenQuick: () => setTab("quick"),
    });
  }
  const usageEl = document.getElementById("usageWorkbenchMount");
  if (usageEl) {
    usageWorkbenchCtrl = mountUsageWorkbench(usageEl);
  }
  const supEl = document.getElementById("supportPanelMount");
  if (supEl) {
    supportCtrl = mountSupportPanel(supEl, {
      lang: getLang,
      onUnreadChange: (count) => {
        const badge = document.getElementById("supportUnreadBadge");
        if (!badge) return;
        const n = Number(count || 0);
        badge.hidden = !(n > 0);
        badge.textContent = n > 99 ? "99+" : String(n);
      },
    });
  }
  const communityEl = document.getElementById("communityPanelMount");
  if (communityEl) {
    communityCtrl = mountCommunityPanel(communityEl, {
      signedIn: true,
      onNeedLogin: () => {},
    });
  }
  const keysEl = document.getElementById("keysWorkbenchMount");
  if (keysEl) {
    keysCtrl = mountKeysWorkbench(keysEl, {
      getLang,
      getKeys: () => userRecord(ensureSeed(load()))?.keys || [],
      refresh: async () => {
        await refreshFromApi();
        render();
      },
      requireVerified: () => {
        const u = userRecord(ensureSeed(load()));
        return Boolean(u && requireVerified(u));
      },
      flash,
      createTokenWithKey,
      updateToken,
      deleteToken,
      setTokenStatus,
      revealTokenKey,
      usdToQuota,
      deepToUsd,
      usdToDeep,
    });
  }
}

function paidCumulativeFromOrders(orders) {
  let deep = 0;
  for (const o of orders || []) {
    if (!o || o.status !== "paid") continue;
    if (o.method !== "opcpay" && o.method !== "stripe") continue;
    const d = Number(o.deep) || (Number(o.amountUsd) || 0) * 10;
    if (d > 0) deep += d;
  }
  return deep;
}

function safeHttpsUrl(raw) {
  const s = String(raw || "").trim();
  return /^https:\/\//i.test(s) ? s : "";
}

/** Invite program + ladder feature flags (OpenAPI InviteProgram). */
let INVITE_PROGRAM = {
  activeType: "cache_hit_free_3d",
  minTopupDeep: 50,
  minTopupUsd: 5,
  unusedExpiresDays: 180,
  activeWindowDays: 3,
  inviteeBonusDeep: 5,
  firstTopupBonusDeep: 10,
  successMinDeep: 30,
  perFriendInviterDeep: 5,
  perFriendInviteeDeep: 5,
  hitCardEnabled: false,
  rewardsEnabled: true,
  inviteLadderUiEnabled: true,
  grayscalePercent: 100,
};

let invitePageCtrl = null;
function ensureInvitePageCtrl() {
  if (invitePageCtrl) return invitePageCtrl;
  const mount = document.getElementById("invitePanelMount");
  if (!mount) return null;
  invitePageCtrl = createInvitePageController(mount, {
    onRefresh: (o) => void refreshInviteSummary(o),
    onClaimed: () => {
      void refreshInviteSummary();
      void refreshFromApi().then(() => render()).catch(() => {});
    },
    onFlash: (msg) => flash(msg),
  });
  return invitePageCtrl;
}

/** Last successful invite summary from GET /invite/summary. */
let INVITE_SUMMARY = {
  mode: "rebate_commission",
  success_count: null,
  next_tier_remaining: null,
  invite_link: "",
  sync_state: "ready",
  pending_deep: 0,
  pending_usd: 0,
  holding_deep: 0,
  claimed_deep: 0,
  lifetime_deep: 0,
  lifetime_usd: 0,
  invited_count: 0,
  paid_invited_count: 0,
  rebate_percent: 5,
  min_claim_deep: 0.01,
  hold_hours: 0,
  include_passes: true,
  can_claim: false,
  loaded: false,
  error: null,
  loading: false,
};

async function refreshInviteProgram() {
  try {
    const data = await fetchInviteProgram();
    const p = data?.program || data;
    if (p && typeof p === "object") {
      INVITE_PROGRAM = {
        ...INVITE_PROGRAM,
        activeType: p.activeType || INVITE_PROGRAM.activeType,
        minTopupDeep: Number(p.minTopupDeep) || INVITE_PROGRAM.minTopupDeep,
        minTopupUsd: Number(p.minTopupUsd) || INVITE_PROGRAM.minTopupUsd,
        unusedExpiresDays:
          Number(p.unusedExpiresDays) || INVITE_PROGRAM.unusedExpiresDays,
        activeWindowDays:
          Number(p.activeWindowDays) || INVITE_PROGRAM.activeWindowDays,
        inviteeBonusDeep:
          Number(p.inviteeBonusDeep) ||
          Number(p.perFriendInviteeDeep) ||
          INVITE_PROGRAM.inviteeBonusDeep,
        firstTopupBonusDeep:
          Number(p.firstTopupBonusDeep) || INVITE_PROGRAM.firstTopupBonusDeep,
        successMinDeep:
          Number(p.successMinDeep) || INVITE_PROGRAM.successMinDeep,
        perFriendInviterDeep:
          Number(p.perFriendInviterDeep) || INVITE_PROGRAM.perFriendInviterDeep,
        perFriendInviteeDeep:
          Number(p.perFriendInviteeDeep) || INVITE_PROGRAM.perFriendInviteeDeep,
        hitCardEnabled: false,
        rewardsEnabled: p.rewardsEnabled !== false,
        inviteLadderUiEnabled: p.inviteLadderUiEnabled !== false,
        grayscalePercent:
          Number.isFinite(Number(p.grayscalePercent))
            ? Number(p.grayscalePercent)
            : 100,
      };
    }
  } catch {
    /* keep defaults */
  }
}

async function refreshInviteSummary({ retry = false } = {}) {
  INVITE_SUMMARY = { ...INVITE_SUMMARY, loading: true, error: null };
  renderInvitePanel();
  try {
    await ensurePaySession({
      userId: userRecord(ensureSeed(load()))?.id,
      username: userRecord(ensureSeed(load()))?.username,
    });
    const data = retry ? await retryInviteSummary() : await fetchInviteSummary();
    if (!data?.ok) {
      throw new Error(data?.error?.message || data?.error || "summary_failed");
    }
    INVITE_SUMMARY = {
      mode: data.mode || INVITE_PROGRAM.activeType || "rebate_commission",
      success_count: Number(data.invited_count ?? data.success_count) || 0,
      next_tier_remaining:
        data.next_tier_remaining == null
          ? 0
          : Math.max(0, Number(data.next_tier_remaining) || 0),
      invite_link: String(data.invite_link || "").trim(),
      sync_state: ["ready", "syncing", "error"].includes(data.sync_state)
        ? data.sync_state
        : "ready",
      pending_deep: Number(data.pending_deep ?? 0),
      pending_usd: Number(data.pending_usd ?? 0),
      holding_deep: Number(data.holding_deep ?? 0),
      claimed_deep: Number(data.claimed_deep ?? 0),
      lifetime_deep: Number(data.lifetime_deep ?? 0),
      lifetime_usd: Number(data.lifetime_usd ?? 0),
      invited_count: Number(data.invited_count ?? data.success_count ?? 0),
      paid_invited_count: Number(data.paid_invited_count ?? 0),
      rebate_percent: Number(data.rebate_percent ?? INVITE_PROGRAM.rebatePercent ?? 5),
      min_claim_deep: Number(data.min_claim_deep ?? INVITE_PROGRAM.rebateMinClaimDeep ?? 0.01),
      hold_hours: Number(data.hold_hours ?? INVITE_PROGRAM.rebateHoldHours ?? 0),
      include_passes: data.include_passes !== false,
      can_claim: Boolean(data.can_claim),
      loaded: true,
      error: null,
      loading: false,
    };
  } catch (e) {
    INVITE_SUMMARY = {
      ...INVITE_SUMMARY,
      loading: false,
      loaded: false,
      error: e?.message || "summary_failed",
    };
  }
  renderInvitePanel();
  return INVITE_SUMMARY;
}

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORE) || "{}");
  } catch {
    return {};
  }
}
function save(state) {
  // Never persist a local account registry — New API is canonical.
  if (state && "users" in state) delete state.users;
  localStorage.setItem(STORE, JSON.stringify(state));
}
function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}
function ensureSeed(state) {
  // Drop legacy localStorage account seeds (demo / offline registry).
  if (state.users) delete state.users;
  if (!state.session) state.session = null;
  if (!state.liveUser) state.liveUser = null;
  if (!state.pendingVerify) state.pendingVerify = null;
  return state;
}
function userRecord(state) {
  const api = loadApiSession();
  if (!api) return null;
  if (state.liveUser && Number(state.liveUser.id) === Number(api.userId)) {
    return state.liveUser;
  }
  // Minimal stub until refreshFromApi fills balance/keys from New API
  return (
    {
      id: api.userId,
      username: api.username,
      email: api.email || "",
      emailVerified: true,
      balance: 0,
      usedLifetime: 0,
      todayCalls: 0,
      todayCredits: 0,
      avgLatencyMs: 0,
      lifetimeRequests: 0,
      health: "healthy",
      keys: [],
      usage: [],
      orders: [],
      inviteCode: api.affCode || "",
      invitees: [],
      freeCards: [],
      firstTopupUsd: 0,
    }
  );
}

/** Merge sidecar free-cards onto console user (server is source of truth). */
async function mergeFreeCardsFromSidecar(user) {
  if (!user) return user;
  try {
    await ensurePaySession({
      userId: user.id,
      username: user.username || user.email,
    });
    const data = await fetchFreeCards();
    user.freeCards = Array.isArray(data?.cards) ? data.cards : [];
    user.rebates = Array.isArray(data?.rebates) ? data.rebates : [];
    user.activeFreeCard = Boolean(data?.active_card);
    if (data?.program?.activeType) {
      INVITE_PROGRAM = {
        ...INVITE_PROGRAM,
        activeType: data.program.activeType,
        minTopupDeep: Number(data.program.minTopupDeep) || INVITE_PROGRAM.minTopupDeep,
        minTopupUsd: Number(data.program.minTopupUsd) || INVITE_PROGRAM.minTopupUsd,
        unusedExpiresDays:
          Number(data.program.unusedExpiresDays) || INVITE_PROGRAM.unusedExpiresDays,
        activeWindowDays:
          Number(data.program.activeWindowDays) || INVITE_PROGRAM.activeWindowDays,
      };
    }
  } catch {
    // Keep previous cards if sidecar unreachable — never wipe to []
    if (!Array.isArray(user.freeCards)) user.freeCards = [];
    if (!Array.isArray(user.rebates)) user.rebates = [];
  }
  return user;
}

/** Pull self + tokens + usage logs from New API into local liveUser cache. */
async function refreshFromApi() {
  const api = loadApiSession();
  if (!api) return null;
  const state = ensureSeed(load());
  if (state.liveUser && Number(state.liveUser.id) !== Number(api.userId)) state.liveUser = null;
  try {
    const self = await fetchSelf();
    const listed = await listTokens({ page: 0, pageSize: 50 });
    const items = listed?.items || [];
    let usageRows = [];
    let dailyStats = Array.isArray(state.liveUser?.dailyStats) ? state.liveUser.dailyStats : [];
    try {
      // Usage table only needs a recent page (New API hard-caps page_size at 100).
      const logs = await fetchSelfUsageLogs({ page: 1, pageSize: 100 });
      usageRows = logs.items || [];
      usageFetchError = null;
    } catch (err) {
      usageFetchError = err?.message || "usage_logs_unavailable";
      // Keep prior rows if any; do not invent mock data.
      usageRows = Array.isArray(state.liveUser?.usage) ? state.liveUser.usage : [];
    }
    try {
      // Overview charts/heatmap/today KPIs need full-day rollups, not the 100-row log page.
      const quota = await fetchSelfQuotaData({ defaultTime: "day" });
      // Measured quota_data only (no prompt-share invent / cache clip).
      dailyStats = rollupQuotaDataByDay(quota.items || []);
    } catch {
      // Keep prior dailyStats if any; charts will fall back to usage rows.
      if (!dailyStats.length) dailyStats = [];
    }
    const mapped = mapSelfToConsoleUser(self, items, usageRows, dailyStats);
    // Legacy accounts (e.g. root bootstrap) may lack aff_code — mint via stock GET /api/user/aff.
    if (!mapped.inviteCode) {
      mapped.inviteCode = await ensureAffCode("");
    }
    // Never persist plaintext revealed keys into localStorage across refreshes.
    // Preserve freeCards across New API refresh until sidecar merge fills them
    mapped.freeCards = Array.isArray(state.liveUser?.freeCards)
      ? state.liveUser.freeCards
      : [];
    mapped.rebates = Array.isArray(state.liveUser?.rebates)
      ? state.liveUser.rebates
      : [];
    mapped.activeFreeCard = Boolean(state.liveUser?.activeFreeCard);
    mapped.invitees = Array.isArray(state.liveUser?.invitees)
      ? state.liveUser.invitees
      : [];
    mapped.firstTopupUsd = Number(state.liveUser?.firstTopupUsd) || 0;
    // Preserve local order history across New API refresh (API has no order list).
    mapped.orders = mergeOrders(
      Array.isArray(state.liveUser?.orders) ? state.liveUser.orders : [],
      []
    );
    mapped.redeemHistory = Array.isArray(state.liveUser?.redeemHistory)
      ? state.liveUser.redeemHistory
      : [];
    await mergeFreeCardsFromSidecar(mapped);
    await mergeOrdersFromSidecar(mapped);
    if (Number(loadApiSession()?.userId) !== Number(api.userId)) return null;
    state.liveUser = mapped;
    state.session = String(mapped.username || mapped.id);
    save(state);
    return mapped;
  } catch (err) {
    // apiFetch already tried /api/user/auth/refresh once on 401.
    // Clear localStorage only when refresh could not restore the session.
    if (err?.status === 401 || err?.code === "AUTH_UNAUTHORIZED") {
      stopOpcPoll();
      clearPendingPollJob();
      clearApiSession();
      state.liveUser = null;
      state.session = null;
      save(state);
      stopLiveRefresh();
    }
    throw err;
  }
}

function stopLiveRefresh() {
  if (liveRefreshTimer) {
    clearInterval(liveRefreshTimer);
    liveRefreshTimer = null;
  }
  liveRefreshTab = "";
}

/** Auto-refresh balance + usage while on 總覽 / 數據看板 / 餘額. */
function syncLiveRefresh(tab) {
  const awaitingFirstCall = Boolean(
    welcomeOnboarding?.enrolled && welcomeOnboarding.status !== "credited"
  );
  const want = tab === "dash" || tab === "usage" || tab === "credits" || (tab === "quick" && awaitingFirstCall);
  if (!want || !loadApiSession()) {
    stopLiveRefresh();
    return;
  }
  if (liveRefreshTimer && liveRefreshTab === tab) return;
  stopLiveRefresh();
  liveRefreshTab = tab;
  liveRefreshTimer = setInterval(async () => {
    if (document.hidden) return;
    try {
      await refreshFromApi();
      // Live poll must NOT full-render (keys stagger / chart SVG / credits→withUser loop).
      paintLive();
      if (welcomeOnboarding?.enrolled && welcomeOnboarding.status !== "credited") {
        void refreshWelcomeOnboarding({ force: true });
      }
    } catch {
      /* keep previous paint */
    }
  }, LIVE_REFRESH_MS);
}

async function bindPaySession(user) {
  if (!user) return;
  await ensurePaySession({
    userId: user.id,
    username: user.username || user.email,
  });
}

function requireVerified(user) {
  return Boolean(user?.emailVerified);
}

function showAuthError(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = !msg;
  el.textContent = msg || "";
}
function maskKey(k) {
  if (!k || k.length < 12) return k;
  return `${k.slice(0, 7)}…${k.slice(-4)}`;
}
function daysFrom(iso, days) {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}
/** Display layer: Deep only (1 Deep = 0.1 USD ledger → ×10). */
function fmtMoney(n) {
  return formatDeep(n);
}

/** Format latency ms → formal zh seconds (e.g. 4.0 秒 / 12 秒). */
function formatLatency(ms) {
  const n = Number(ms) || 0;
  if (!(n > 0)) return "—";
  const sec = n / 1000;
  if (sec < 10) return t("rt.sec", { n: sec.toFixed(1) });
  return t("rt.sec", { n: Math.round(sec) });
}

/** Latency band class (Kyle): green ≤50s, orange/yellow 51–90s, red ≥91s. */
function latencyBandClass(ms) {
  const n = Number(ms) || 0;
  if (!(n > 0)) return "";
  // Inclusive green through 50.0s (ms <= 50000); warn through 90.0s; else red.
  if (n <= 50000) return "is-lat-ok";
  if (n <= 90000) return "is-lat-warn";
  return "is-lat-bad";
}

/** Integer token counts with thousands separators. */
function formatTokenCount(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  return v.toLocaleString("zh-Hant");
}

/** Two-line Token cell: prompt / completion + muted 快取↓ when &gt;0. */
function formatUsageTokensCell(u) {
  const prompt = formatTokenCount(u.promptTokens ?? 0);
  const completion = formatTokenCount(u.completionTokens ?? 0);
  const cache = Math.max(0, Number(u.cacheTokens) || 0);
  const cacheLine =
    cache > 0
      ? `<span class="cd-usage-tokens_cache">${t("rt.cache.down", { n: formatTokenCount(cache) })}</span>`
      : "";
  return `<div class="cd-usage-tokens"><span class="cd-usage-tokens_io">${prompt} / ${completion}</span>${cacheLine}</div>`;
}

/** Digits for Deep display of tiny per-order hit costs. */
function hitCostDigits(usd) {
  const deep = Math.abs(usdToDeep(usd));
  // Sub-0.01 Deep is common for hit-only portions — keep enough digits to differ by order.
  if (deep > 0 && deep < 0.01) return 4;
  if (deep > 0 && deep < 0.1) return 3;
  return 2;
}
function fmtWhen(iso) {
  try {
    return new Date(iso).toLocaleString("zh-Hant", { hour12: false });
  } catch {
    return iso;
  }
}

function flash(msg, ms = 3600) {
  const authView = document.getElementById("authView");
  if (authView && !authView.hidden) {
    const panel = authView.querySelector("[data-auth-panel].is-active");
    if (panel) {
      let note = panel.querySelector("[data-auth-flash]");
      if (!note) {
        note = document.createElement("p");
        note.className = "volt-muted";
        note.dataset.authFlash = "";
        note.setAttribute("role", "status");
        panel.appendChild(note);
      }
      note.hidden = false;
      note.textContent = msg;
      clearTimeout(note._t);
      note._t = setTimeout(() => { note.hidden = true; }, Math.max(Number(ms) || 0, 8000));
      return;
    }
  }
  const el = document.getElementById("stubMsg");
  if (!el) return;
  el.hidden = false;
  el.textContent = msg;
  clearTimeout(flash._t);
  const hold = Number(ms) > 0 ? Number(ms) : 3600;
  flash._t = setTimeout(() => {
    el.hidden = true;
  }, hold);
}

/**
 * Credits redeem feedback must appear NEXT TO the form.
 * #stubMsg sits above the tab nav — invisible when scrolled to 兌換碼 →
 * Kyle saw only a brief flash / “no response”.
 * Sticky until the next redeem attempt (no auto-hide).
 * @param {string} msg
 * @param {"ok"|"err"|"pending"|""} [kind]
 */
function flashRedeem(msg, kind = "") {
  const el = document.getElementById("redeemStatus");
  if (el) {
    el.hidden = !msg;
    el.textContent = msg || "";
    el.classList.remove("is-ok", "is-err", "is-pending");
    if (kind === "ok") el.classList.add("is-ok");
    else if (kind === "err") el.classList.add("is-err");
    else if (kind === "pending") el.classList.add("is-pending");
    if (msg) pulseFeedback(el);
    try {
      el.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    } catch {
      /* ignore */
    }
  }
  // Mirror to top stub for a11y / other tabs — but do not auto-hide redeem panel.
  if (msg) flash(msg, 12000);
}

function healthLabel(h) {
  if (h === "elevated") return { text: t("rt.health.elevated"), cls: "is-warn" };
  if (h === "maintenance") return { text: t("rt.health.maintenance"), cls: "is-bad" };
  return { text: t("rt.health.ok"), cls: "is-ok" };
}

function limitLabel(n) {
  const v = Number(n) || 0;
  return v > 0 ? fmtMoney(v) : t("rt.unlimited");
}

/** Local calendar day key YYYY-MM-DD. */
function dayKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/**
 * Honest upstream cache hit rate from New API mapped tokens.
 * hit% = Σ cache_tokens / Σ prompt_tokens (= hit / (hit+miss)).
 * Never invent hits from call counts or CacheRatio billing.
 */
function tokenHitRate(hitTokens, promptTokens) {
  const hit = Math.max(0, Number(hitTokens) || 0);
  const prompt = Math.max(0, Number(promptTokens) || 0);
  if (!(prompt > 0)) return null;
  return Math.min(1, hit / prompt);
}

function formatHitPct(rate) {
  if (rate == null || !Number.isFinite(rate)) return "—";
  return `${Math.round(rate * 100)}%`;
}

/** Aggregate last 7 calendar days from dailyStats (preferred) or usage log rows. */
function aggregateUsageSeries(user) {
  const daily = Array.isArray(user?.dailyStats) ? user.dailyStats : [];
  const usage = Array.isArray(user?.usage) ? user.usage : [];
  const empty = daily.length === 0 && usage.length === 0;
  const today = startOfLocalDay();
  const days = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    days.push({
      key: dayKey(d),
      date: d,
      label: weekdayLabel(d),
      dateLabel: shortDateLabel(d),
      spend: 0,
      calls: 0,
      /**
       * Traffic orange bar height uses token hit-rate × calls (matches 命中率 KPI).
       * Tooltip still exposes raw hit-call count when derived from logs.
       */
      hits: 0,
      hitTokens: 0,
      promptTokens: 0,
      hitRate: 0,
    });
  }
  const byKey = Object.fromEntries(days.map((row) => [row.key, row]));
  if (daily.length) {
    daily.forEach((row) => {
      const bucket = byKey[row?.key];
      if (!bucket) return;
      bucket.spend += Number(row.spend) || 0;
      bucket.calls += Number(row.calls) || 0;
      const prompt = Math.max(0, Number(row.promptTokens) || 0);
      const cacheTok = Math.max(0, Number(row.hitTokens) || 0);
      bucket.promptTokens += prompt;
      bucket.hitTokens += Math.min(cacheTok, prompt || cacheTok);
    });
  } else {
    usage.forEach((row) => {
      const when = row?.when ? new Date(row.when) : null;
      if (!when || Number.isNaN(when.getTime())) return;
      const key = dayKey(when);
      const bucket = byKey[key];
      if (!bucket) return;
      bucket.spend += Number(row.cost) || 0;
      bucket.calls += 1;
      const prompt = Math.max(0, Number(row.promptTokens) || 0);
      const cacheTok = Math.max(0, Number(row.cacheTokens) || 0);
      bucket.promptTokens += prompt;
      bucket.hitTokens += Math.min(cacheTok, prompt || cacheTok);
      if (row.cache === "hit" || cacheTok > 0) bucket.hits += 1;
    });
  }
  days.forEach((row) => {
    row.spend = +row.spend.toFixed(4);
    row.hitRate = tokenHitRate(row.hitTokens, row.promptTokens) || 0;
    // Orange bar = token-weighted hit calls so height tracks 命中率, not "any cache token" count.
    if (daily.length || !(row.hits > 0)) {
      row.hits = Math.round(row.calls * row.hitRate);
    }
  });
  return { empty, days };
}

/** Heatmap week count: prefer ~1y; shrink toward 26w when history is short. */
const HEATMAP_MAX_WEEKS = 53;
const HEATMAP_MIN_WEEKS = 26;

function monthLabelShort(d) {
  try {
    return d.toLocaleDateString(getLang(), { month: "short" });
  } catch {
    return t("rt.month", { n: d.getMonth() + 1 });
  }
}

function fullDateLabel(d) {
  try {
    return d.toLocaleDateString(getLang(), { year: "numeric", month: "long", day: "numeric", weekday: "short" });
  } catch {
    return dayKey(d);
  }
}

/** Map positive values → intensity 1..4 via quartile thresholds; 0 stays 0. */
function intensityLevel(value, thresholds) {
  const v = Number(value) || 0;
  if (v <= 0) return 0;
  if (v <= thresholds[0]) return 1;
  if (v <= thresholds[1]) return 2;
  if (v <= thresholds[2]) return 3;
  return 4;
}

function quartileThresholds(values) {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return [0, 0, 0];
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  return [at(0.25), at(0.5), at(0.75)];
}

/**
 * GitHub-style contribution grid from dailyStats (preferred) or usage logs.
 * Columns = weeks (Sun→Sat rows); empty days stay level 0 (gray).
 */
function aggregateContributionHeatmap(user, { maxWeeks = HEATMAP_MAX_WEEKS, minWeeks = HEATMAP_MIN_WEEKS } = {}) {
  const daily = Array.isArray(user?.dailyStats) ? user.dailyStats : [];
  const usage = Array.isArray(user?.usage) ? user.usage : [];
  const byDay = new Map();
  if (daily.length) {
    daily.forEach((row) => {
      if (!row?.key) return;
      const prev = byDay.get(row.key) || { tokens: 0, calls: 0 };
      prev.tokens += Math.max(0, Number(row.tokens) || Number(row.promptTokens) || 0);
      prev.calls += Math.max(0, Number(row.calls) || 0);
      byDay.set(row.key, prev);
    });
  } else {
    usage.forEach((row) => {
      const when = row?.when ? new Date(row.when) : null;
      if (!when || Number.isNaN(when.getTime())) return;
      const key = dayKey(when);
      const prev = byDay.get(key) || { tokens: 0, calls: 0 };
      const tokens =
        Number(row.tokens) ||
        (Number(row.promptTokens) || 0) + (Number(row.completionTokens) || 0);
      prev.tokens += Math.max(0, tokens);
      prev.calls += 1;
      byDay.set(key, prev);
    });
  }

  const today = startOfLocalDay();
  // Align end column to this week's Sunday…Saturday (GitHub layout).
  const endSat = new Date(today);
  endSat.setDate(today.getDate() + ((6 - today.getDay() + 7) % 7));
  endSat.setHours(0, 0, 0, 0);

  let earliest = null;
  byDay.forEach((_v, key) => {
    const d = new Date(`${key}T00:00:00`);
    if (Number.isNaN(d.getTime())) return;
    if (!earliest || d < earliest) earliest = d;
  });

  let weeks = maxWeeks;
  if (earliest) {
    const spanDays = Math.floor((endSat - earliest) / 86400000) + 1;
    const needed = Math.ceil(spanDays / 7) + 1;
    weeks = Math.min(maxWeeks, Math.max(minWeeks, needed));
  } else {
    weeks = minWeeks;
  }

  const totalDays = weeks * 7;
  const start = new Date(endSat);
  start.setDate(endSat.getDate() - (totalDays - 1));

  const days = [];
  for (let i = 0; i < totalDays; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = dayKey(d);
    const bucket = byDay.get(key);
    const tokens = bucket?.tokens || 0;
    const calls = bucket?.calls || 0;
    const inFuture = d > today;
    days.push({
      key,
      date: d,
      dateLabel: fullDateLabel(d),
      shortLabel: shortDateLabel(d),
      tokens,
      calls,
      active: !inFuture && (tokens > 0 || calls > 0),
      inRange: !inFuture,
      level: 0,
    });
  }

  const thresholds = quartileThresholds(days.filter((d) => d.inRange).map((d) => d.tokens));
  days.forEach((row) => {
    if (!row.inRange) {
      row.level = -1;
      return;
    }
    row.level = intensityLevel(row.tokens, thresholds);
  });

  let lifetimeTokens = 0;
  let peak = null;
  days.forEach((row) => {
    if (!row.inRange) return;
    lifetimeTokens += row.tokens;
    if (!peak || row.tokens > peak.tokens || (row.tokens === peak.tokens && row.calls > peak.calls)) {
      peak = row;
    }
  });
  if (peak && peak.tokens <= 0) peak = null;

  // Streaks: consecutive calendar days with any usage.
  let longestStreak = 0;
  let run = 0;
  days.forEach((row) => {
    if (!row.inRange) return;
    if (row.active) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
  });

  let currentStreak = 0;
  const inRangeDays = days.filter((d) => d.inRange);
  for (let i = inRangeDays.length - 1; i >= 0; i -= 1) {
    const row = inRangeDays[i];
    if (row.active) {
      currentStreak += 1;
      continue;
    }
    // Today with no usage yet does not break an ongoing streak.
    if (row.key === dayKey(today) && currentStreak === 0) continue;
    break;
  }

  return {
    empty: byDay.size === 0,
    weeks,
    days,
    thresholds,
    lifetimeTokens,
    peak,
    currentStreak,
    longestStreak,
  };
}

function weekdayLabel(d) {
  try {
    return d.toLocaleDateString(getLang(), { weekday: "short" });
  } catch {
    return [t("rt.weekday.0"), t("rt.weekday.1"), t("rt.weekday.2"), t("rt.weekday.3"), t("rt.weekday.4"), t("rt.weekday.5"), t("rt.weekday.6")][d.getDay()];
  }
}

function shortDateLabel(d) {
  try {
    return d.toLocaleDateString(getLang(), { month: "numeric", day: "numeric" });
  } catch {
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
}

function niceTicks(max, count = 3) {
  const m = Math.max(max, 0.01);
  const raw = m / Math.max(count - 1, 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.ceil(raw / pow) * pow;
  const top = step * Math.max(count - 1, 1);
  const ticks = [];
  for (let i = 0; i < count; i += 1) ticks.push(+(i * step).toFixed(4));
  if (ticks[ticks.length - 1] < m) ticks[ticks.length - 1] = +top.toFixed(4);
  return { ticks, top: Math.max(ticks[ticks.length - 1], m) };
}

function pathFromPoints(pts, h, padBottom) {
  if (!pts.length) return { line: "", area: "" };
  const base = h - padBottom;
  if (pts.length === 1) {
    const p = pts[0];
    return { line: `M${p.x.toFixed(1)},${p.y.toFixed(1)}`, area: `M${p.x.toFixed(1)},${base.toFixed(1)} Z` };
  }
  const n = pts.length;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const ds = [];
  const ms = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) {
    ds.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  }
  ms[0] = ds[0];
  ms[n - 1] = ds[n - 2];
  for (let i = 1; i < n - 1; i++) {
    ms[i] = ds[i - 1] * ds[i] <= 0 ? 0 : (ds[i - 1] + ds[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(ds[i]) < 1e-6) {
      ms[i] = 0;
      ms[i + 1] = 0;
    } else {
      const a = ms[i] / ds[i];
      const b = ms[i + 1] / ds[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        ms[i] = t * a * ds[i];
        ms[i + 1] = t * b * ds[i];
      }
    }
  }
  let line = `M${xs[0].toFixed(1)},${ys[0].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (xs[i + 1] - xs[i]) / 3;
    const cy1 = Math.min(base, ys[i] + ms[i] * dx);
    const cy2 = Math.min(base, ys[i + 1] - ms[i + 1] * dx);
    line += ` C${(xs[i] + dx).toFixed(1)},${cy1.toFixed(1)} ${(xs[i + 1] - dx).toFixed(1)},${cy2.toFixed(1)} ${xs[i + 1].toFixed(1)},${ys[i + 1].toFixed(1)}`;
  }
  const area = `${line} L${xs[n - 1].toFixed(1)},${base.toFixed(1)} L${xs[0].toFixed(1)},${base.toFixed(1)} Z`;
  return { line, area };
}

function animateCount(el, target, { money = false, suffix = "", duration = 700 } = {}) {
  if (!el) return;
  const to = Number(target) || 0;
  const from = Number(el.dataset.countFrom || 0);
  // Skip no-op tweens — live refresh used to re-run 700ms rAF every tick.
  if (from === to && el.dataset.countReady === "1") {
    el.textContent = money ? fmtMoney(to) : `${Math.round(to)}${suffix}`;
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = from + (to - from) * eased;
    el.textContent = money ? fmtMoney(val) : `${Math.round(val)}${suffix}`;
    if (t < 1) requestAnimationFrame(tick);
    else {
      el.textContent = money ? fmtMoney(to) : `${Math.round(to)}${suffix}`;
      el.dataset.countFrom = String(to);
      el.dataset.countReady = "1";
    }
  };
  requestAnimationFrame(tick);
}

/** One-shot chart paint animation (first paint only). */
let chartsDidAnimate = false;
let chartSeriesDim = { calls: false, hits: false };

function chartTooltipEl() {
  return document.getElementById("chartTooltip");
}

function hideChartTooltip() {
  const tip = chartTooltipEl();
  if (!tip) return;
  tip.hidden = true;
  tip.textContent = "";
}

function showChartTooltip(html, clientX, clientY, anchorEl) {
  const tip = chartTooltipEl();
  if (!tip) return;
  tip.hidden = false;
  tip.innerHTML = html;
  const pad = 12;
  let x = clientX;
  let y = clientY;
  if (anchorEl && (clientX == null || clientY == null)) {
    const r = anchorEl.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top;
  }
  const tw = tip.offsetWidth || 140;
  const th = tip.offsetHeight || 48;
  const left = Math.min(window.innerWidth - tw - pad, Math.max(pad, x - tw / 2));
  const top = Math.max(pad, y - th - 14);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function chartEmptyMarkup(msg) {
  return `<div class="cd-chart_empty" role="status">${msg}</div>`;
}

function bindSpendInteractions(mount, days) {
  const svg = mount.querySelector("svg");
  if (!svg) return;
  const clearActive = () => {
    svg.querySelectorAll(".cd-chart_point.is-active, .cd-chart_crosshair.is-on").forEach((el) => {
      el.classList.remove("is-active", "is-on");
    });
    hideChartTooltip();
  };
  mount.querySelectorAll("[data-day-i]").forEach((el) => {
    const i = Number(el.getAttribute("data-day-i"));
    const row = days[i];
    if (!row) return;
    const activate = (evt) => {
      clearActive();
      el.classList.add("is-active");
      const cross = svg.querySelector(`.cd-chart_crosshair[data-day-i="${i}"]`);
      cross?.classList.add("is-on");
      const cx = evt?.clientX;
      const cy = evt?.clientY;
      showChartTooltip(
        `<strong>${row.dateLabel}</strong><span>${fmtMoney(row.spend)}</span>`,
        cx,
        cy,
        el
      );
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", () => activate(null));
    el.addEventListener("pointerleave", clearActive);
    el.addEventListener("blur", clearActive);
  });
  svg.addEventListener("pointerleave", clearActive);
}

function bindTrafficInteractions(mount, days) {
  const svg = mount.querySelector("svg");
  if (!svg) return;
  const clearActive = () => {
    svg.querySelectorAll(".cd-chart_bar-group.is-active").forEach((el) => el.classList.remove("is-active"));
    hideChartTooltip();
  };
  mount.querySelectorAll(".cd-chart_bar-group").forEach((el) => {
    const i = Number(el.getAttribute("data-day-i"));
    const row = days[i];
    if (!row) return;
    const activate = (evt) => {
      clearActive();
      el.classList.add("is-active");
      const rate = formatHitPct(tokenHitRate(row.hitTokens, row.promptTokens));
      const hitTok = formatTokenCount(row.hitTokens || 0);
      const promptTok = formatTokenCount(row.promptTokens || 0);
      showChartTooltip(
        `<strong>${row.dateLabel}</strong><span>${t("rt.heat.tip.calls", { date: row.dateLabel, calls: row.calls, hits: row.hits, rate, hitTok, promptTok })}</span>`,
        evt?.clientX,
        evt?.clientY,
        el
      );
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", () => activate(null));
    el.addEventListener("pointerleave", clearActive);
    el.addEventListener("blur", clearActive);
  });
  svg.addEventListener("pointerleave", clearActive);
}

function bindTrafficLegend(fig, mount) {
  const legend = document.getElementById("chartCallsLegend");
  if (!legend || !fig) return;
  legend.hidden = false;
  legend.querySelectorAll("[data-series]").forEach((btn) => {
    const series = btn.getAttribute("data-series");
    btn.classList.toggle("is-active", !chartSeriesDim[series]);
    btn.setAttribute("aria-pressed", chartSeriesDim[series] ? "false" : "true");
    btn.onpointerenter = () => {
      mount.classList.add("is-dimming");
      mount.classList.toggle("is-dim-calls", series === "hits");
      mount.classList.toggle("is-dim-hits", series === "calls");
    };
    btn.onpointerleave = () => {
      mount.classList.remove("is-dimming", "is-dim-calls", "is-dim-hits");
    };
    btn.onclick = () => {
      chartSeriesDim[series] = !chartSeriesDim[series];
      btn.classList.toggle("is-active", !chartSeriesDim[series]);
      btn.setAttribute("aria-pressed", chartSeriesDim[series] ? "false" : "true");
      mount.classList.toggle("is-hide-calls", chartSeriesDim.calls);
      mount.classList.toggle("is-hide-hits", chartSeriesDim.hits);
    };
  });
  mount.classList.toggle("is-hide-calls", chartSeriesDim.calls);
  mount.classList.toggle("is-hide-hits", chartSeriesDim.hits);
}

function bindHeatmapInteractions(mount, days) {
  if (!mount) return;
  const clearActive = () => {
    mount.querySelectorAll(".cd-heatmap_cell.is-active").forEach((el) => el.classList.remove("is-active"));
    hideChartTooltip();
  };
  mount.querySelectorAll(".cd-heatmap_cell[data-day-i]").forEach((el) => {
    const i = Number(el.getAttribute("data-day-i"));
    const row = days[i];
    if (!row || row.level < 0) return;
    const activate = (evt) => {
      clearActive();
      el.classList.add("is-active");
      const tok = formatTokenCount(row.tokens);
      const calls = row.calls;
      showChartTooltip(
        `<strong>${row.dateLabel}</strong><span>${t("rt.heat.tip.tokens", { date: row.dateLabel, tok, calls })}</span>`,
        evt?.clientX,
        evt?.clientY,
        el
      );
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", () => activate(null));
    el.addEventListener("pointerleave", clearActive);
    el.addEventListener("blur", clearActive);
  });
  mount.addEventListener("pointerleave", clearActive);
}

/**
 * Stretch 用量熱圖 across the Activity card: columns = 1fr × weeks,
 * cell height tracks column width so squares fill the full card width.
 */
function layoutHeatmapWidth(mount, weekCount) {
  if (!mount || !(weekCount > 0)) return;
  mount.style.setProperty("--heat-weeks", String(weekCount));
  mount.dataset.heatWeeks = String(weekCount);
  const weeksEl = mount.querySelector(".cd-heatmap_weeks");
  const scroll = mount.closest(".cd-heatmap_scroll") || mount.parentElement;
  const gapRaw = getComputedStyle(mount).getPropertyValue("--heat-gap").trim();
  const cellGap = Number.parseFloat(gapRaw) || 5;
  const widthSource = weeksEl || scroll || mount;
  const avail = Math.max(0, widthSource.clientWidth || 0);
  const cell = Math.max(6, (avail - Math.max(0, weekCount - 1) * cellGap) / weekCount);
  mount.style.setProperty("--heat-cell", `${cell}px`);
}

function ensureHeatmapResize(mount, weekCount) {
  if (!mount) return;
  layoutHeatmapWidth(mount, weekCount);
  // Second pass after layout paints so clientWidth is real (avoids stuck 11px).
  requestAnimationFrame(() => {
    layoutHeatmapWidth(mount, weekCount);
    requestAnimationFrame(() => layoutHeatmapWidth(mount, weekCount));
  });
  if (typeof ResizeObserver === "undefined") return;
  const scroll = mount.closest(".cd-heatmap_scroll") || mount.parentElement;
  if (!scroll) return;
  if (mount._heatRo) mount._heatRo.disconnect();
  const ro = new ResizeObserver(() => layoutHeatmapWidth(mount, weekCount));
  mount._heatRo = ro;
  ro.observe(scroll);
  if (mount.querySelector(".cd-heatmap_weeks")) {
    ro.observe(mount.querySelector(".cd-heatmap_weeks"));
  }
}

function renderContributionHeatmap(heat) {
  const mount = document.getElementById("contribHeatmap");
  const fig = document.getElementById("contribHeatmapFig");
  if (!mount || !fig) return;

  const days = heat?.days || [];
  fig.classList.toggle("is-empty", Boolean(heat?.empty));
  const heatSig = `${getLang()}|${heat?.empty ? 1 : 0}|${heat?.lifetimeTokens || 0}|${heat?.currentStreak || 0}|${days
    .map((d) => `${d.level}:${d.tokens || 0}:${d.calls || 0}`)
    .join(",")}`;
  if (mount.dataset.heatSig === heatSig && mount.querySelector(".cd-heatmap_cells")) {
    ensureHeatmapResize(mount, heat?.weeks || Math.ceil(days.length / 7) || HEATMAP_MIN_WEEKS);
    return;
  }
  mount.dataset.heatSig = heatSig;

  const wdayLabels = [t("rt.weekday.0"), t("rt.weekday.1"), t("rt.weekday.2"), t("rt.weekday.3"), t("rt.weekday.4"), t("rt.weekday.5"), t("rt.weekday.6")];
  const wdayHtml = wdayLabels
    .map((label, i) => {
      // Show Mon / Wed / Fri only (GitHub-style density).
      const show = i === 1 || i === 3 || i === 5;
      return `<span class="cd-heatmap_wday${show ? "" : " is-blank"}">${label}</span>`;
    })
    .join("");

  const weekCount = heat?.weeks || Math.ceil(days.length / 7);
  const monthMarks = [];
  let lastMonth = -1;
  for (let w = 0; w < weekCount; w += 1) {
    const cell = days[w * 7];
    if (!cell) {
      monthMarks.push("");
      continue;
    }
    const m = cell.date.getMonth();
    if (m !== lastMonth) {
      monthMarks.push(monthLabelShort(cell.date));
      lastMonth = m;
    } else {
      monthMarks.push("");
    }
  }

  const monthsHtml = monthMarks.map((label) => `<span class="cd-heatmap_month">${label}</span>`).join("");
  const cellsHtml = days
    .map((row, i) => {
      if (row.level < 0) {
        return `<span class="cd-heatmap_cell is-out" aria-hidden="true"></span>`;
      }
      const level = row.level;
      const aria = t("rt.heat.day", { date: row.dateLabel, tokens: formatTokenCount(row.tokens), calls: row.calls });
      return `<button type="button" class="cd-heatmap_cell is-l${level}" data-day-i="${i}" data-level="${level}" aria-label="${aria}"></button>`;
    })
    .join("");

  mount.style.setProperty("--heat-weeks", String(weekCount));
  mount.dataset.heatWeeks = String(weekCount);
  mount.innerHTML = `
    <div class="cd-heatmap_wdays" aria-hidden="true">${wdayHtml}</div>
    <div class="cd-heatmap_weeks">
      <div class="cd-heatmap_months" aria-hidden="true">${monthsHtml}</div>
      <div class="cd-heatmap_cells">${cellsHtml}</div>
    </div>
  `;
  mount.setAttribute(
    "aria-label",
    heat?.empty
      ? t("rt.heat.empty")
      : t("rt.heat.aria", { weeks: weekCount, tokens: formatTokenCount(heat.lifetimeTokens) })
  );

  const lifeEl = document.getElementById("heatLifetimeTokens");
  const peakEl = document.getElementById("heatPeakDay");
  const curEl = document.getElementById("heatCurrentStreak");
  const longEl = document.getElementById("heatLongestStreak");
  if (lifeEl) lifeEl.textContent = formatTokenCount(heat?.lifetimeTokens || 0);
  if (peakEl) {
    peakEl.textContent = heat?.peak
      ? `${heat.peak.shortLabel} · ${formatTokenCount(heat.peak.tokens)}`
      : "—";
  }
  if (curEl) curEl.textContent = t("rt.heat.days", { n: heat?.currentStreak || 0 });
  if (longEl) longEl.textContent = t("rt.heat.days", { n: heat?.longestStreak || 0 });

  bindHeatmapInteractions(mount, days);
  ensureHeatmapResize(mount, weekCount);
}

function renderSpendChart(days, { animate = false, empty = false } = {}) {
  const mount = document.getElementById("chartSpend");
  const fig = document.getElementById("chartSpendFig") || mount?.closest(".cd-chart");
  if (!mount) return;
  if (empty) {
    if (fig) fig.classList.add("is-empty");
    mount.innerHTML = chartEmptyMarkup(t("rt.chart.empty"));
    return;
  }
  if (fig) fig.classList.remove("is-empty");
  const seriesSig = `${getLang()}|` + days.map((d) => `${d.label}:${Number(d.spend) || 0}`).join("|");
  if (!animate && mount.dataset.seriesSig === seriesSig && mount.querySelector("svg")) {
    return;
  }
  mount.dataset.seriesSig = seriesSig;
  const w = 760;
  const h = 216;
  const padL = 44;
  const padR = 16;
  const padT = 14;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxSpend = Math.max(...days.map((d) => d.spend), 0);
  const { ticks, top } = niceTicks(maxSpend, 3);
  const step = days.length > 1 ? plotW / (days.length - 1) : plotW;
  const pts = days.map((d, i) => {
    const x = padL + i * step;
    const y = padT + plotH - (top ? (d.spend / top) * plotH : 0);
    return { x, y, ...d, i };
  });
  const { line, area } = pathFromPoints(pts, h, padB);
  const guides = ticks
    .map((t) => {
      const y = padT + plotH - (top ? (t / top) * plotH : 0);
      return `<line class="cd-chart_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
        <text class="cd-chart_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${(() => { const d = usdToDeep(t); return d % 1 === 0 ? d.toFixed(0) : d.toFixed(2); })()}</text>`;
    })
    .join("");
  const xLabels = pts
    .map(
      (p) =>
        `<text class="cd-chart_xlabel" x="${p.x.toFixed(1)}" y="${h - 8}" text-anchor="middle">${p.label}</text>`
    )
    .join("");
  const points = pts
    .map((p) => {
      const aria = t("rt.spend.point", { date: p.dateLabel, spend: fmtMoney(p.spend) });
      return `<g class="cd-chart_point" data-day-i="${p.i}" tabindex="0" role="listitem" aria-label="${aria}">
        <line class="cd-chart_crosshair" data-day-i="${p.i}" x1="${p.x.toFixed(1)}" x2="${p.x.toFixed(1)}" y1="${padT}" y2="${(h - padB).toFixed(1)}"></line>
        <circle class="cd-chart_hitpad" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="14"></circle>
        <circle class="cd-chart_dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5"></circle>
      </g>`;
    })
    .join("");
  const total = days.reduce((s, d) => s + d.spend, 0);
  const trend = t("rt.spend.trend", { total: fmtMoney(total), max: fmtMoney(maxSpend) });
  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${trend}">
    <defs>
      <linearGradient id="cdSpendGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.24" />
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
      </linearGradient>
    </defs>
    ${guides}
    <path class="cd-chart_area" d="${area}" style="fill:url(#cdSpendGrad)"></path>
    <path class="cd-chart_path" pathLength="1" d="${line}"></path>
    ${xLabels}
    <g role="list" aria-label="${t("rt.spend.aria")}">${points}</g>
  </svg>`;
  if (fig) {
    fig.classList.toggle("is-animating", animate);
    if (animate) {
      void fig.offsetWidth;
      fig.classList.add("is-animating");
    }
  }
  bindSpendInteractions(mount, days);
}

function renderCallsChart(days, { animate = false, empty = false } = {}) {
  const mount = document.getElementById("chartCalls");
  const fig = document.getElementById("chartCallsFig") || mount?.closest(".cd-chart");
  const legend = document.getElementById("chartCallsLegend");
  if (!mount) return;
  if (empty) {
    if (fig) fig.classList.add("is-empty");
    if (legend) legend.hidden = true;
    mount.innerHTML = chartEmptyMarkup(t("rt.chart.empty"));
    return;
  }
  if (fig) fig.classList.remove("is-empty");
  const seriesSig = `${getLang()}|` + days
    .map((d) => `${d.label}:${Number(d.calls) || 0}:${Number(d.hits) || 0}:${Number(d.hitRate) || 0}`)
    .join("|");
  if (!animate && mount.dataset.seriesSig === seriesSig && mount.querySelector("svg")) {
    if (legend) legend.hidden = false;
    return;
  }
  mount.dataset.seriesSig = seriesSig;
  const w = 360;
  const h = 220;
  const padL = 36;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxCalls = Math.max(...days.map((d) => d.calls), 1);
  const { ticks, top } = niceTicks(maxCalls, 3);
  const groupW = plotW / days.length;
  const barW = Math.min(18, groupW * 0.32);
  const guides = ticks
    .map((t) => {
      const y = padT + plotH - (top ? (t / top) * plotH : 0);
      return `<line class="cd-chart_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
        <text class="cd-chart_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${Math.round(t)}</text>`;
    })
    .join("");
  const groups = days
    .map((d, i) => {
      const cx = padL + i * groupW + groupW / 2;
      const callsH = Math.max(d.calls ? 3 : 0, (d.calls / top) * plotH);
      // Hit bar uses token-rate × calls (set on day.hits in aggregateUsageSeries).
      const hitCalls = Math.max(0, Number(d.hits) || 0);
      const hitsH = Math.max(hitCalls ? 2 : 0, (hitCalls / top) * plotH);
      const callsY = padT + plotH - callsH;
      const hitsY = padT + plotH - hitsH;
      const xCalls = cx - barW - 1.5;
      const xHits = cx + 1.5;
      const rate = formatHitPct(tokenHitRate(d.hitTokens, d.promptTokens));
      const aria = t("rt.calls.point", { date: d.dateLabel, calls: d.calls, hits: d.hits, rate, hitTok: formatTokenCount(d.hitTokens || 0), promptTok: formatTokenCount(d.promptTokens || 0) });
      return `<g class="cd-chart_bar-group" data-day-i="${i}" tabindex="0" role="listitem" aria-label="${aria}">
        <rect class="cd-chart_bar is-calls" data-bar-y="${callsY.toFixed(1)}" data-bar-h="${callsH.toFixed(1)}" x="${xCalls.toFixed(1)}" y="${(padT + plotH).toFixed(1)}" width="${barW.toFixed(1)}" height="0" rx="3"></rect>
        <rect class="cd-chart_bar is-hits" data-bar-y="${hitsY.toFixed(1)}" data-bar-h="${hitsH.toFixed(1)}" x="${xHits.toFixed(1)}" y="${(padT + plotH).toFixed(1)}" width="${barW.toFixed(1)}" height="0" rx="3"></rect>
        <text class="cd-chart_xlabel" x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle">${d.label}</text>
      </g>`;
    })
    .join("");
  const totalCalls = days.reduce((s, d) => s + d.calls, 0);
  const totalHits = days.reduce((s, d) => s + d.hits, 0);
  const trend = t("rt.calls.trend", { calls: totalCalls, hits: totalHits });
  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${trend}">
    ${guides}
    <g role="list" aria-label="${t("rt.calls.aria")}">${groups}</g>
  </svg>`;
  const paintBars = (animated) => {
    mount.querySelectorAll("[data-bar-h]").forEach((el, i) => {
      const targetH = Number(el.getAttribute("data-bar-h"));
      const targetY = Number(el.getAttribute("data-bar-y"));
      if (!animated) {
        el.setAttribute("height", String(targetH));
        el.setAttribute("y", String(targetY));
        return;
      }
      const delay = i * 35;
      setTimeout(() => {
        el.style.transition = "height 0.55s cubic-bezier(0.22, 1, 0.36, 1), y 0.55s cubic-bezier(0.22, 1, 0.36, 1)";
        el.setAttribute("height", String(targetH));
        el.setAttribute("y", String(targetY));
      }, delay);
    });
  };
  if (fig) {
    fig.classList.toggle("is-animating", animate);
    if (animate) void fig.offsetWidth;
  }
  requestAnimationFrame(() => paintBars(animate));
  bindTrafficInteractions(mount, days);
  bindTrafficLegend(fig, mount);
}

function wireV7Chrome() {
  if (v7ChromeWired) return;
  v7ChromeWired = true;
  document.getElementById("railToggleBtn")?.addEventListener("click", () => {
    document.body.classList.toggle("is-rail-open");
  });
  document.getElementById("railBackdrop")?.addEventListener("click", () => {
    document.body.classList.remove("is-rail-open");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.body.classList.remove("is-rail-open");
  });
  document.querySelectorAll("[data-goto-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.getAttribute("data-goto-tab")));
  });
  document.querySelectorAll("[data-dash-chart-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-dash-chart-tab");
      document.querySelectorAll("[data-dash-chart-tab]").forEach((b) => {
        const on = b.getAttribute("data-dash-chart-tab") === target;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      const spend = document.getElementById("chartSpendFig");
      const calls = document.getElementById("chartCallsFig");
      if (spend) spend.hidden = target !== "spend";
      if (calls) calls.hidden = target !== "calls";
    });
  });
}

function setTab(name, { animate = true } = {}) {
  wireV7Chrome();
  const tab = normalizeTab(name);
  let activeLabel = "";
  let activeBtn = null;
  document.querySelectorAll("[data-console-tab]").forEach((btn) => {
    const isAct = btn.getAttribute("data-console-tab") === tab;
    btn.classList.toggle("is-active", isAct);
    if (isAct) {
      activeBtn = btn;
      activeLabel = (btn.querySelector("span")?.textContent || btn.textContent || "").trim();
    }
  });
  // Slide single 2px editorial rail indicator smoothly between tabs.
  const rail = document.querySelector(".cd-v7-rail");
  if (rail && activeBtn && window.innerWidth > 1024) {
    let railInd = rail.querySelector(".cd-ed-rail-ind");
    if (!railInd) {
      railInd = document.createElement("span");
      railInd.className = "cd-ed-rail-ind";
      railInd.setAttribute("aria-hidden", "true");
      rail.appendChild(railInd);
    }
    const rRect = rail.getBoundingClientRect();
    const bRect = activeBtn.getBoundingClientRect();
    const y = bRect.top - rRect.top + rail.scrollTop + (bRect.height - 22) / 2;
    railInd.style.opacity = "1";
    railInd.style.transform = `translateY(${Math.round(y)}px)`;
  }
  const titleEl = document.getElementById("topbarPageTitle");
  if (titleEl && activeLabel) {
    const titleChanged = titleEl.textContent !== activeLabel;
    titleEl.textContent = activeLabel;
    titleEl.classList.remove("is-entering");
    if (animate && titleChanged) {
      void titleEl.offsetWidth;
      titleEl.classList.add("is-entering");
    }
  }
  document.body.classList.remove("is-rail-open");
  document.querySelectorAll("[data-console-panel]").forEach((panel) => {
    const match = panel.getAttribute("data-console-panel") === tab;
    const wasHidden = panel.hidden;
    panel.hidden = !match;
    panel.classList.remove("is-entering", "is-panel-enter");
    if (match && animate && wasHidden) {
      void panel.offsetWidth;
      panel.classList.add("is-entering", "is-panel-enter");
    }
  });
  try {
    const current = String(location.hash || "").replace(/^#/, "");
    const keepCommunity = tab === "community" && current.startsWith("community/");
    history.replaceState(null, "", keepCommunity ? `#${current}` : `#${tab}`);
  } catch {
    /* ignore */
  }
  syncLiveRefresh(tab);
  if (tab === "invite" && loadApiSession()) {
    void refreshInviteSummary();
    void ensureInvitePageCtrl()?.loadRecords?.();
  }
  if (tab === "usage" && loadApiSession()) {
    void usageWorkbenchCtrl?.refresh?.();
  }
  if (tab === "support" && loadApiSession()) {
    void supportCtrl?.refresh?.();
  }
  if (tab === "community") {
    void communityCtrl?.openFromHash?.();
  }
  if ((tab === "dash" || tab === "quick") && loadApiSession()) {
    void refreshWelcomeOnboarding();
  }
}

function ensureActivationCard() {
  let el = document.getElementById("cdActivation");
  if (el) return el;
  const dash = document.querySelector('[data-console-panel="dash"]');
  const host =
    dash?.querySelector(".cd-dash_head") ||
    dash?.querySelector("h2")?.parentElement ||
    dash;
  if (!host) return null;
  el = document.createElement("aside");
  el.id = "cdActivation";
  el.className = "cd-activation";
  el.hidden = true;
  el.innerHTML = `
    <h3 data-i18n="console.activate.title">${t("console.activate.title")}</h3>
    <ol class="cd-activation_steps">
      <li data-step="verify"><span data-i18n="console.activate.verify">${t("console.activate.verify")}</span></li>
      <li data-step="key"><span data-i18n="console.activate.key">${t("console.activate.key")}</span></li>
      <li data-step="curl"><span data-i18n="console.activate.curl">${t("console.activate.curl")}</span></li>
      <li data-step="spend"><span data-i18n="console.activate.spend">${t("console.activate.spend")}</span></li>
    </ol>
    <div class="cd-activation_actions">
      <button type="button" class="volt-btn" data-act="quick" data-i18n="console.activate.cta.quick">${t("console.activate.cta.quick")}</button>
      <button type="button" class="volt-btn is-ghost" data-act="key" data-i18n="console.activate.cta.key">${t("console.activate.cta.key")}</button>
    </div>
    <pre class="cd-activation_curl" hidden></pre>
  `;
  host.insertAdjacentElement("afterend", el);
  el.querySelector('[data-act="quick"]')?.addEventListener("click", () => setTab("quick"));
  el.querySelector('[data-act="key"]')?.addEventListener("click", () => setTab("tokens"));
  return el;
}

function renderActivation(user) {
  const el = ensureActivationCard();
  if (!el) return;
  if (welcomeOnboarding?.enrolled) {
    el.hidden = true;
    return;
  }
  const keys = (user.keys || []).filter((k) => k.status === "active");
  const hasUsage = (user.lifetimeRequests || 0) > 0 || (user.todayCalls || 0) > 0;
  const need = !user.emailVerified || keys.length === 0 || !hasUsage;
  el.hidden = !need;
  if (!need) return;
  el.querySelectorAll("[data-step]").forEach((li) => {
    const step = li.getAttribute("data-step");
    let done = false;
    if (step === "verify") done = Boolean(user.emailVerified);
    if (step === "key") done = keys.length > 0;
    if (step === "curl" || step === "spend") done = hasUsage;
    li.classList.toggle("is-done", done);
  });
  const pre = el.querySelector(".cd-activation_curl");
  if (pre && keys.length) {
    pre.hidden = false;
    pre.textContent = `curl ${BASE_URL}/chat/completions \\
  -H "Authorization: Bearer ${maskKey(keys[0].token || "sk-…")}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${MODEL}","messages":[{"role":"user","content":"hi"}]}'`;
  } else if (pre) {
    pre.hidden = true;
  }
}

function renderDash(user) {
  animateCount(document.getElementById("kpiBalance"), user.balance, { money: true });
  animateCount(document.getElementById("kpiTodayCredits"), user.todayCredits, { money: true });
  {
    const latEl = document.getElementById("kpiLatency");
    if (latEl) {
      const avgMs = user.avgLatencyMs ?? 0;
      latEl.textContent = formatLatency(avgMs);
      latEl.classList.remove("is-lat-ok", "is-lat-warn", "is-lat-bad", "cd-usage-latency");
      const band = latencyBandClass(avgMs);
      if (band) {
        latEl.classList.add("cd-usage-latency", band);
      }
    }
  }
  document.getElementById("kpiUsed").textContent = fmtMoney(user.usedLifetime);
  document.getElementById("kpiTodayCalls").textContent = String(user.todayCalls ?? 0);
  const lifetimeEl = document.getElementById("kpiLifetimeCalls");
  if (lifetimeEl) lifetimeEl.textContent = String(user.lifetimeRequests ?? 0);
  const keys = (user.keys || []).filter((k) => k.status !== "deleted");
  document.getElementById("kpiKeys").textContent = String(keys.filter((k) => k.status === "active").length);
  if (lastPassDash) paintOverviewPassStrip(lastPassDash);
  else void refreshPassDashboard();
  const series = aggregateUsageSeries(user);
  const totalHitTok = series.days.reduce((s, d) => s + (d.hitTokens || 0), 0);
  const totalPromptTok = series.days.reduce((s, d) => s + (d.promptTokens || 0), 0);
  document.getElementById("kpiHitRate").textContent = series.empty
    ? "—"
    : formatHitPct(tokenHitRate(totalHitTok, totalPromptTok));
  const h = healthLabel(user.health || "healthy");
  const chip = document.getElementById("healthChip");
  chip.textContent = h.text;
  chip.className = `cd-health ${h.cls}`;
  const animate = !chartsDidAnimate && !series.empty;
  renderSpendChart(series.days, { animate, empty: series.empty });
  renderCallsChart(series.days, { animate, empty: series.empty });
  renderContributionHeatmap(aggregateContributionHeatmap(user));
  if (animate) chartsDidAnimate = true;
  renderActivation(user);
}

/** @type {'chooser' | 'normal' | 'dsh' | 'opencode' | 'workbuddy'} */
let quickView = "chooser";

const QUICK_VIEWS = new Set(["normal", "dsh", "opencode", "workbuddy"]);

function setQuickView(next) {
  quickView = QUICK_VIEWS.has(next) ? next : "chooser";
  const chooser = document.getElementById("quickChooser");
  const normal = document.getElementById("quickPathNormal");
  const dsh = document.getElementById("quickPathDsh");
  const opencode = document.getElementById("quickPathOpencode");
  const workbuddy = document.getElementById("quickPathWorkbuddy");
  if (chooser) chooser.hidden = quickView !== "chooser";
  if (normal) normal.hidden = quickView !== "normal";
  if (dsh) dsh.hidden = quickView !== "dsh";
  if (opencode) opencode.hidden = quickView !== "opencode";
  if (workbuddy) workbuddy.hidden = quickView !== "workbuddy";
}

let quickModel = "deepseek-v4.1-flash";

function activeQuickKey(user) {
  if (lastRevealedQuickKey && !lastRevealedQuickKey.includes("*")) return lastRevealedQuickKey;
  const keys = (user?.keys || []).filter((k) => k.status === "active");
  const full = keys.find((k) => k.token && !k.token.includes("*"));
  return full?.token || keys[0]?.token || "sk-YOUR_KEY";
}

function renderFirstUse(user) {
  const ob = welcomeOnboarding;
  const welcomeEl = document.getElementById("firstUseWelcome");
  const lead = document.getElementById("firstUseLead");
  if (ob?.enrolled && ob.status !== "credited") {
    const imm = ob.immediate_deep ?? 1;
    const bonus = ob.bonus_deep ?? 2;
    const total = ob.total_deep ?? Math.round((imm + bonus) * 100) / 100;
    if (welcomeEl) welcomeEl.textContent = String(imm);
    if (lead) lead.textContent = fcText("quickLead", { imm, bonus, total });
  } else {
    const shownTotal = ob?.enrolled ? (ob.total_deep ?? welcomeDeep) : welcomeDeep;
    if (welcomeEl) welcomeEl.textContent = String(shownTotal);
    if (lead) lead.textContent = t("console.firstUse.lead", { welcome: shownTotal });
  }
  renderFirstCallOnboarding(user);
  const sample = activeQuickKey(user);
  const revealed = Boolean(lastRevealedQuickKey && !lastRevealedQuickKey.includes("*"));
  const keyOut = document.getElementById("firstUseKey");
  if (keyOut) keyOut.textContent = revealed ? lastRevealedQuickKey : sample.includes("*") ? maskKey(sample) : sample;
  const curl = document.getElementById("firstUseCurl");
  if (curl) {
    const bearer = revealed ? lastRevealedQuickKey : "sk-YOUR_KEY";
    curl.textContent = `curl ${BASE_URL}/chat/completions \\
  -H "Authorization: Bearer ${bearer}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"deepseek-v4.1-flash","messages":[{"role":"user","content":"Hello"}]}'`;
  }
  const hasKey = (user?.keys || []).some((k) => k.status === "active") || revealed;
  const dashBtn = document.getElementById("firstUseOpenDash");
  if (dashBtn) dashBtn.hidden = !hasKey;
}

function renderQuick(user) {
  renderFirstUse(user);
  const sample = activeQuickKey(user);
  const fullOrPlaceholder = sample.includes("*") ? "sk-YOUR_KEY" : sample;
  const snip = document.getElementById("quickSnippet");
  if (snip) {
    snip.textContent = `curl ${BASE_URL}/chat/completions \\
  -H "Authorization: Bearer ${fullOrPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${quickModel}","messages":[{"role":"user","content":"Hello"}]}'`;
  }
  const pySnip = document.getElementById("quickSnippetPython");
  if (pySnip) {
    pySnip.textContent = `from openai import OpenAI

client = OpenAI(
    api_key="${fullOrPlaceholder}",
    base_url="${BASE_URL}",
)
resp = client.chat.completions.create(
    model="${quickModel}",
    messages=[{"role": "user", "content": "Hello"}],
)
print(resp.choices[0].message.content)`;
  }
  const jsSnip = document.getElementById("quickSnippetJs");
  if (jsSnip) {
    jsSnip.textContent = `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: "${fullOrPlaceholder}",
  baseURL: "${BASE_URL}",
});
const resp = await client.chat.completions.create({
  model: "${quickModel}",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(resp.choices[0].message.content);`;
  }
  const cursorSnip = document.getElementById("quickSnippetCursor");
  if (cursorSnip) {
    cursorSnip.textContent = `Provider: OpenAI-Compatible
Base URL: ${BASE_URL}
API Key:  ${fullOrPlaceholder}
Model ID: ${quickModel}
# Works identically in Cursor, Cline, and Continue`;
  }
  const ocJson = document.getElementById("quickOpencodeJson");
  if (ocJson) {
    ocJson.textContent = JSON.stringify({
      $schema: "https://opencode.ai/config.json",
      provider: {
        cachedeep: {
          npm: "@ai-sdk/openai-compatible",
          name: "CacheDeep",
          options: { baseURL: BASE_URL, apiKey: fullOrPlaceholder },
          models: {
            "deepseek-v4.1-flash": {
              name: "deepseek-v4.1-flash",
              limit: { context: 1048576, output: 8192 },
              modalities: { input: ["text", "image"], output: ["text"] },
            },
            "kimi-k3.2-flash": {
              name: "kimi-k3.2-flash",
              limit: { context: 232000, output: 32000 },
              modalities: { input: ["text", "image"], output: ["text"] },
            },
          },
        },
      },
    }, null, 2);
  }
  const wbJson = document.getElementById("quickWorkbuddyJson");
  if (wbJson) {
    wbJson.textContent = JSON.stringify({
      models: [
        {
          id: "deepseek-v4.1-flash",
          name: "deepseek-v4.1-flash",
          vendor: "CacheDeep",
          apiKey: fullOrPlaceholder,
          url: `${BASE_URL}/chat/completions`,
          supportsToolCall: true,
          supportsImages: true,
        },
        {
          id: "kimi-k3.2-flash",
          name: "kimi-k3.2-flash",
          vendor: "CacheDeep",
          apiKey: fullOrPlaceholder,
          url: `${BASE_URL}/chat/completions`,
          supportsToolCall: true,
          supportsImages: true,
        },
      ],
    }, null, 2);
  }
  const keyOut = document.getElementById("quickLiveKey");
  if (keyOut) {
    keyOut.textContent = sample.includes("*") ? maskKey(sample) : sample;
  }
  const base = document.getElementById("quickBase");
  const model = document.getElementById("quickModel");
  const baseDsh = document.getElementById("quickBaseDsh");
  const modelDsh = document.getElementById("quickModelDsh");
  if (base) base.textContent = BASE_URL;
  if (model) model.textContent = MODEL;
  if (baseDsh) baseDsh.textContent = BASE_URL;
  if (modelDsh) modelDsh.textContent = MODEL;
  for (const id of ["quickModelKimi", "quickModelDshKimi"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = KIMI_MODEL;
  }
  setQuickView(quickView);
}

// Legacy renderTokens / keyForm helpers replaced by console-keys.js (keys-v2-01).

function usageTableSignature(usage) {
  return (usage || [])
    .map((u) =>
      [
        u.when,
        publicFacingModelName(u.model),
        u.promptTokens ?? u.tokens ?? "",
        u.completionTokens ?? "",
        u.cache,
        u.cost,
        u.latencyMs,
        u.cacheHitCost,
        u.listHitCost,
        u.freeCard ? 1 : 0,
      ].join(":")
    )
    .join("|");
}

function renderUsage(user) {
  const body = document.getElementById("usageBody");
  const usageEmpty = document.getElementById("usageEmpty");
  if (!body) return;
  const usage = user.usage || [];
  const cardWindows = (user.freeCards || [])
    .filter((c) => c?.activatedAt && c?.endsAt)
    .map((c) => [Date.parse(c.activatedAt), Date.parse(c.endsAt)]);
  const sig = `${getLang()}|${usageFetchError ? "err" : "ok"}|${cardWindows.join(";")}|${usageTableSignature(usage)}`;
  if (!usage.length) {
    if (body.dataset.usageSig === sig) return;
    body.dataset.usageSig = sig;
    body.innerHTML = "";
    usageEmpty.hidden = false;
    usageEmpty.textContent = usageFetchError
      ? t("rt.usage.loadFail")
      : t("rt.usage.empty");
    return;
  }
  if (body.dataset.usageSig === sig && body.children.length === usage.length) {
    usageEmpty.hidden = true;
    return;
  }
  body.dataset.usageSig = sig;
  body.innerHTML = "";
  usageEmpty.hidden = true;
  usage.forEach((u) => {
    const tr = document.createElement("tr");
    let hitCell = "—";
    const at = Date.parse(u.when);
    const cardFree = Boolean(u.freeCard) || cardWindows.some(([a, b]) => at >= a && at <= b);
    if (u.cache === "hit") {
      const hitFree = cardFree || Number(u.cacheHitCost) === 0;
      // Per-order would-be / actual hit cost — never the $/1M rate badge.
      const listCost = Number(u.listHitCost);
      const actualCost = Number(u.cacheHitCost);
      const wouldBe =
        Number.isFinite(listCost) && listCost > 0
          ? listCost
          : Number.isFinite(actualCost) && actualCost > 0
            ? actualCost
            : 0;
      if (hitFree) {
        const struck =
          wouldBe > 0
            ? `<s>${formatDeep(wouldBe, { digits: hitCostDigits(wouldBe) })}</s> `
            : "";
        hitCell = `<span class="cd-free-chip" title="${t("rt.usage.freeHit")}">${struck}${t("rt.usage.free", { deep: formatDeep(0, { digits: 0 }) })}</span>`;
      } else {
        hitCell = formatDeep(actualCost || 0, { digits: hitCostDigits(actualCost || 0) });
      }
    } else {
      hitCell = t("rt.usage.miss");
    }
    const latBand = latencyBandClass(u.latencyMs);
    const latClass = latBand ? `cd-usage-latency ${latBand}` : "cd-usage-latency";
    tr.innerHTML = `
      <td>${fmtWhen(u.when)}</td>
      <td><code>${publicFacingModelName(u.model)}</code></td>
      <td>${formatUsageTokensCell(u)}</td>
      <td>${hitCell}</td>
      <td>${fmtMoney(u.cost)}</td>
      <td><span class="${latClass}">${formatLatency(u.latencyMs)}</span></td>`;
    if (cardFree) tr.classList.add("is-free-card-row");
    body.appendChild(tr);
  });
}

/** @type {Array<{skuId:string,name:string,deep:number,cny:number,usdLedger:number}>} */
let opcLivePacks = [];
/** Avoid re-fetching / rebuilding pack tiles on every live render. */
let opcPacksLoaded = false;
/** @type {Promise<void> | null} */
let opcPacksInflight = null;
/** @type {string | null} */
let selectedPackSku = null;
/** @type {'opcpay'|'stripe'} */
let selectedPayRail = "opcpay";
/** Stripe live when server reports configured (secrets stay on VPS only). */
let stripeConfigured = false;
/** @type {ReturnType<typeof setInterval> | null} */
let opcPollTimer = null;
/** @type {string | null} */
let opcPollKey = null;
const OPC_PENDING_POLL_KEY = "cachedeep-opc-pending-poll-v1";
const STRIPE_CHECKOUT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Merge order lists by idempotencyKey/id — keep newest status (paid wins).
 * @param {object[]} prev
 * @param {object[]} next
 */
function mergeOrders(prev, next) {
  const out = new Map();
  const statusRank = (s) =>
    s === "refunded"
      ? 4
      : s === "paid"
      ? 3
      : s === "failed" || s === "expired"
        ? 2
        : 1;
  // Prefer explicit rails over generic stubs (stripe > opcpay).
  const methodRank = (m) => (m === "stripe" ? 2 : m === "opcpay" ? 1 : 0);
  const put = (o) => {
    if (!o || typeof o !== "object") return;
    const key =
      (o.method === "redeem" && o.redeemCode && `redeem:${String(o.redeemCode).trim().toUpperCase()}`) ||
      (o.idempotencyKey && String(o.idempotencyKey)) ||
      (o.id && String(o.id)) ||
      "";
    if (!key) return;
    const existing = out.get(key);
    if (!existing) {
      out.set(key, { ...o });
      return;
    }
    const srNext = statusRank(o.status);
    const srPrev = statusRank(existing.status);
    let preferNext = srNext > srPrev;
    if (srNext === srPrev) {
      preferNext = methodRank(o.method) >= methodRank(existing.method);
    }
    const merged = preferNext ? { ...existing, ...o } : { ...o, ...existing };
    // Never let an opcpay stub clobber an existing Stripe row identity.
    if (existing.method === "stripe" && o.method === "opcpay") {
      merged.method = "stripe";
      merged.id = existing.id;
      if (existing.note && (!merged.note || merged.note === "awaiting_alipay")) {
        merged.note = existing.note;
      }
      if (existing.amountUsd != null) merged.amountUsd = existing.amountUsd;
    } else if (o.method === "stripe" && existing.method === "opcpay") {
      merged.method = "stripe";
      merged.id = o.id || existing.id;
      if (o.note) merged.note = o.note;
      if (o.amountUsd != null) merged.amountUsd = o.amountUsd;
    }
    out.set(key, merged);
  };
  (prev || []).forEach(put);
  (next || []).forEach(put);
  return Array.from(out.values()).sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  );
}

function readPendingPollJob() {
  try {
    const raw = sessionStorage.getItem(OPC_PENDING_POLL_KEY);
    if (!raw) return null;
    const job = JSON.parse(raw);
    if (!job?.idempotencyKey) return null;
    if (job.userId != null && Number(job.userId) !== Number(loadApiSession()?.userId)) {
      sessionStorage.removeItem(OPC_PENDING_POLL_KEY);
      return null;
    }
    return job;
  } catch {
    return null;
  }
}

function writePendingPollJob(job) {
  try {
    if (!job?.idempotencyKey) {
      sessionStorage.removeItem(OPC_PENDING_POLL_KEY);
      return;
    }
    sessionStorage.setItem(OPC_PENDING_POLL_KEY, JSON.stringify({ ...job, userId: loadApiSession()?.userId ?? null }));
  } catch {
    /* ignore quota */
  }
}

function clearPendingPollJob(key) {
  const cur = readPendingPollJob();
  if (!key || cur?.idempotencyKey === key) {
    writePendingPollJob(null);
  }
}
/** @type {ReturnType<typeof setTimeout> | null} */
let sessionChipHideTimer = null;
let sessionChipShownForUser = null;

function setOpcStatus(text, show = true) {
  const el = document.getElementById("opcPayStatus");
  if (el) {
    el.hidden = !show;
    el.textContent = text || "";
    if (text && text === t("rt.pay.modal.creating")) el.dataset.payCreating = "1";
    else delete el.dataset.payCreating;
  }
  const modalStatus = document.getElementById("payModalStatus");
  if (modalStatus) {
    modalStatus.hidden = !show;
    modalStatus.textContent = text || "";
  }
}

/** @type {{ httpsUrl: string, deepLink: string } | null} */
let activePayEntry = null;

function qrImageSrc(payload) {
  try {
    return qrDataUrl(payload, { cell: 5, margin: 2 });
  } catch {
    return "";
  }
}

/** @type {WeakMap<Element, number>} */
const modalMotionTimers = new WeakMap();

function revealConsoleModal(modal) {
  if (!modal) return;
  const pending = modalMotionTimers.get(modal);
  if (pending) {
    window.clearTimeout(pending);
    modalMotionTimers.delete(modal);
  }
  modal.hidden = false;
  modal.classList.remove("is-leaving");
  modal.classList.add("is-open");
  modal.classList.remove("is-entering");
  void modal.offsetWidth;
  modal.classList.add("is-entering");
  const ms = prefersReducedMotion() ? 180 : 380;
  modalMotionTimers.set(
    modal,
    window.setTimeout(() => {
      modal.classList.remove("is-entering");
      modalMotionTimers.delete(modal);
    }, ms)
  );
}

function concealConsoleModal(modal, afterHide) {
  if (!modal) {
    afterHide?.();
    return;
  }
  if (modal.hidden && !modal.classList.contains("is-leaving")) {
    afterHide?.();
    return;
  }
  const pending = modalMotionTimers.get(modal);
  if (pending) {
    window.clearTimeout(pending);
    modalMotionTimers.delete(modal);
  }
  modal.classList.remove("is-entering", "is-open");
  const finish = () => {
    modal.classList.remove("is-leaving");
    modal.hidden = true;
    modalMotionTimers.delete(modal);
    afterHide?.();
  };
  modal.classList.add("is-leaving");
  modalMotionTimers.set(
    modal,
    window.setTimeout(finish, prefersReducedMotion() ? 160 : 200)
  );
}

/** In-flight Alipay checkout generation. Close or a newer click drops a late fill. */
let payCheckoutSeq = 0;
let payCheckoutOpenSeq = 0;
/** Raw checkout error kept so a language switch can rewrite the failure, not the creating label. */
let payModalCreateError = "";

function payModalLoadingEl() {
  return document.getElementById("payModalLoading");
}

function setPayModalPreparing(preparing) {
  const modal = document.getElementById("payModal");
  const loading = payModalLoadingEl();
  const text = document.getElementById("payModalLoadingText");
  if (modal) {
    modal.classList.toggle("is-preparing", preparing);
    modal.classList.remove("is-error");
    modal.setAttribute("aria-busy", preparing ? "true" : "false");
  }
  if (loading) {
    loading.hidden = !preparing;
    loading.classList.remove("is-error");
  }
  if (text && preparing) {
    payModalCreateError = "";
    text.setAttribute("data-i18n", "rt.pay.modal.creating");
    text.textContent = t("rt.pay.modal.creating");
  }
  const modalStatus = document.getElementById("payModalStatus");
  if (modalStatus && preparing) {
    modalStatus.hidden = true;
    modalStatus.textContent = "";
  }
}

function setPayBuyBusy(btn, busy) {
  if (!btn) return;
  btn.classList.toggle("is-busy", busy);
  btn.setAttribute("aria-busy", busy ? "true" : "false");
  if (busy) {
    btn.disabled = true;
    btn.textContent = t("rt.pay.modal.creating");
  }
}

function showPayModalError(message, errDetail) {
  const modal = document.getElementById("payModal");
  const loading = payModalLoadingEl();
  const text = document.getElementById("payModalLoadingText");
  if (!modal) return;
  payModalCreateError = errDetail || "";
  modal.classList.remove("is-preparing");
  modal.classList.add("is-error");
  modal.setAttribute("aria-busy", "false");
  if (loading) {
    loading.hidden = false;
    loading.classList.add("is-error");
  }
  if (text) {
    // overlay.js rewrites every [data-i18n] node on a language switch.
    text.removeAttribute("data-i18n");
    text.textContent = message;
  }
  const modalStatus = document.getElementById("payModalStatus");
  if (modalStatus) {
    modalStatus.hidden = true;
    modalStatus.textContent = "";
  }
  if (modal.hidden || !modal.classList.contains("is-open")) revealConsoleModal(modal);
}

function beginPayCheckout(summary) {
  const seq = ++payCheckoutSeq;
  payCheckoutOpenSeq = seq;
  const modal = document.getElementById("payModal");
  const summaryEl = document.getElementById("payModalSummary");
  if (summaryEl && summary) summaryEl.textContent = summary;
  setPayModalPreparing(true);
  if (modal) revealConsoleModal(modal);
  return seq;
}

function payCheckoutStillOpen(seq) {
  const modal = document.getElementById("payModal");
  return Boolean(
    seq &&
      seq === payCheckoutOpenSeq &&
      modal &&
      !modal.hidden &&
      !modal.classList.contains("is-leaving")
  );
}

function payStatusStillCreating(el) {
  if (!el) return false;
  if (el.dataset.payCreating === "1") return true;
  return ["en", "zh-Hant", "zh-Hans"].some(
    (lang) => el.textContent === t("rt.pay.modal.creating", undefined, lang)
  );
}

/** Clear a closed checkout's page status. Never touch an open payment modal. */
function clearClosedPayCheckoutStatus(kind) {
  if (kind === "pass") {
    const el = document.getElementById("passPayStatus");
    if (payStatusStillCreating(el)) setPassStatus("", false);
    return;
  }
  const el = document.getElementById("opcPayStatus");
  if (!payStatusStillCreating(el)) return;
  el.hidden = true;
  el.textContent = "";
  delete el.dataset.payCreating;
}

function closePayModal() {
  const modal = document.getElementById("payModal");
  if (!modal) return;
  payCheckoutOpenSeq = 0;
  concealConsoleModal(modal, () => {
    const img = document.getElementById("payModalQrImg");
    const frame = document.getElementById("payModalQrFrame");
    const fallback = document.getElementById("payModalQrFallback");
    if (img) {
      img.hidden = true;
      img.removeAttribute("src");
    }
    if (frame) {
      frame.hidden = true;
      frame.removeAttribute("src");
    }
    if (fallback) fallback.hidden = true;
    setPayModalPreparing(false);
    modal.classList.remove("is-error");
    const loading = payModalLoadingEl();
    if (loading) {
      loading.hidden = true;
      loading.classList.remove("is-error");
    }
    activePayEntry = null;
  });
}

/**
 * Show in-console Alipay entry: QR / HTTPS page — never blank-navigate alipays://.
 * @param {{ purchaseUrl?: string, purchaseQrCode?: string, deep?: number, cny?: number }} purchase
 */
function openPayModal(purchase) {
  const modal = document.getElementById("payModal");
  if (!modal) return;
  setPayModalPreparing(false);
  const loading = payModalLoadingEl();
  if (loading) loading.hidden = true;
  const resolved = resolvePurchaseEntry(purchase);
  activePayEntry = {
    httpsUrl: resolved.httpsUrl,
    deepLink: resolved.deepLink,
  };

  document.getElementById("payModalClose")?.setAttribute("aria-label", t("rt.pay.modal.close"));
  document.getElementById("payModalQrImg")?.setAttribute("alt", t("rt.pay.modal.qr"));
  document.getElementById("payModalQrFrame")?.setAttribute("title", t("rt.pay.modal.title"));
  const summary = document.getElementById("payModalSummary");
  if (summary) {
    const deep = purchase.deep != null ? formatDeep(deepToUsd(purchase.deep), { digits: 0 }) : "";
    const cny = purchase.cny != null ? ` · ¥${purchase.cny}` : "";
    summary.textContent = purchase.summary
      ? purchase.summary
      : deep
        ? t("rt.pay.scanDeep", { deep, cny })
        : t("rt.pay.scan");
  }

  const img = document.getElementById("payModalQrImg");
  const frame = document.getElementById("payModalQrFrame");
  const fallback = document.getElementById("payModalQrFallback");
  if (img) {
    img.hidden = true;
    img.removeAttribute("src");
  }
  if (frame) {
    frame.hidden = true;
    frame.removeAttribute("src");
  }
  if (fallback) fallback.hidden = true;

  // Prefer local QR of purchase entry (alipays:// or https). Never navigate this tab.
  const qrPayload = resolved.deepLink || resolved.httpsUrl;
  const dataUrl = qrPayload ? qrImageSrc(qrPayload) : "";
  if (dataUrl && img) {
    img.src = dataUrl;
    img.hidden = false;
  } else if (resolved.httpsUrl && frame) {
    // Fallback: embed Alipay HTTPS QR page when local encode fails.
    frame.src = resolved.httpsUrl;
    frame.hidden = false;
  } else if (fallback) {
    fallback.hidden = false;
  }

  const openApp = document.getElementById("payModalOpenApp");
  if (openApp) {
    if (resolved.isAlipays && resolved.deepLink) {
      openApp.href = resolved.deepLink;
      openApp.hidden = false;
    } else if (resolved.httpsUrl) {
      openApp.href = resolved.httpsUrl;
      openApp.hidden = false;
    } else {
      openApp.removeAttribute("href");
      openApp.hidden = true;
    }
  }

  const openHttps = document.getElementById("payModalOpenHttps");
  if (openHttps) {
    openHttps.hidden = !resolved.httpsUrl;
  }

  if (modal.hidden || !modal.classList.contains("is-open")) revealConsoleModal(modal);

  // Mobile: also attempt app deep-link without navigating this tab away.
  if (resolved.openedApp && resolved.deepLink) {
    const win = window.open(resolved.deepLink, "_blank", "noopener");
    if (!win) {
      // Popup blocked — modal QR remains the path.
      setOpcStatus(t("rt.pay.scanOrOpen"), true);
    }
  }
}

function syncStripeRailUi() {
  const stripeBtn = document.getElementById("payRailStripe");
  const label = document.getElementById("payRailStripeLabel");
  if (!stripeBtn) return;
  if (stripeConfigured) {
    stripeBtn.disabled = false;
    stripeBtn.removeAttribute("aria-disabled");
    stripeBtn.classList.remove("is-soon");
    stripeBtn.title = t("rt.pay.stripe.card");
    if (label) label.textContent = t("rt.pay.stripe.host");
  } else {
    stripeBtn.disabled = true;
    stripeBtn.setAttribute("aria-disabled", "true");
    stripeBtn.classList.add("is-soon");
    stripeBtn.title = t("rt.pay.soon");
    if (label) label.textContent = t("rt.pay.soon");
    if (selectedPayRail === "stripe") selectedPayRail = "opcpay";
  }
  const opcBtn = document.getElementById("payRailOpc");
  [opcBtn, stripeBtn].forEach((el) => {
    if (!el) return;
    const rail = el.getAttribute("data-rail");
    const on = rail === selectedPayRail && !el.disabled;
    el.classList.toggle("is-selected", on);
    el.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function selectPayRail(rail) {
  if (rail === "stripe" && !stripeConfigured) return;
  if (rail !== "opcpay" && rail !== "stripe") return;
  selectedPayRail = rail;
  const minStripe = Number(stripeFeeCfg?.minStripeDeep ?? STRIPE_FEE_DEFAULTS.minStripeDeep);
  if (rail === "stripe" && selectedPackSku) {
    const cur = opcLivePacks.find((p) => p.skuId === selectedPackSku);
    if (cur && cur.deep < minStripe) selectedPackSku = null;
  }
  paintOpcPackTiles();
  syncPayMethodStep();
}

let creditsOfferMotion = 0;
let creditsOfferAnimating = false;
let creditsOfferTargetDeep = false;
let creditsOfferTargetPass = false;

function creditsPrefersReducedMotion() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function settleCreditsOfferPanel(el, show) {
  if (!el) return;
  el.classList.remove("is-offer-enter", "is-offer-leave");
  el.hidden = !show;
}

function animateCreditsOfferPanels(showDeep, showPass) {
  const gen = ++creditsOfferMotion;
  creditsOfferAnimating = true;
  creditsOfferTargetDeep = showDeep;
  creditsOfferTargetPass = showPass;
  const deepFlow = document.getElementById("creditsDeepFlow");
  const passPanel = document.getElementById("passPanel");
  const panels = [
    { el: deepFlow, show: showDeep },
    { el: passPanel, show: showPass },
  ];
  const leaving = panels.filter(({ el, show }) => el && !el.hidden && !show).map(({ el }) => el);
  const entering = panels.filter(({ el, show }) => el && show && (el.hidden || el.classList.contains("is-offer-leave"))).map(({ el }) => el);

  const enterNext = () => {
    if (gen !== creditsOfferMotion) return;
    leaving.forEach((el) => settleCreditsOfferPanel(el, false));
    if (!entering.length) {
      creditsOfferAnimating = false;
      return;
    }
    let entered = 0;
    entering.forEach((el) => {
      el.hidden = false;
      el.classList.remove("is-offer-leave");
      void el.offsetWidth;
      el.classList.add("is-offer-enter");
      let settled = false;
      const done = (ev) => {
        if (ev && ev.target !== el) return;
        if (settled || gen !== creditsOfferMotion) return;
        settled = true;
        el.classList.remove("is-offer-enter");
        entered += 1;
        if (entered >= entering.length) creditsOfferAnimating = false;
      };
      el.addEventListener("animationend", done);
      window.setTimeout(() => done(), 280);
    });
  };

  if (!leaving.length) {
    enterNext();
    return;
  }
  let left = 0;
  leaving.forEach((el) => {
    el.classList.remove("is-offer-enter");
    el.classList.add("is-offer-leave");
    let settled = false;
    const done = (ev) => {
      if (ev && ev.target !== el) return;
      if (settled || gen !== creditsOfferMotion) return;
      settled = true;
      left += 1;
      if (left >= leaving.length) enterNext();
    };
    el.addEventListener("animationend", done);
    window.setTimeout(() => done(), 220);
  });
}

function syncCreditsOffer(opts = {}) {
  const animate = Boolean(opts.animate);
  const choice = document.getElementById("creditsOfferChoice");
  const deepFlow = document.getElementById("creditsDeepFlow");
  const passPanel = document.getElementById("passPanel");
  const passChoice = document.getElementById("creditsChoicePass");
  const billingBlock = document.getElementById("passBillingBlock");
  if (passChoice) passChoice.hidden = !passesEnabled;
  if (billingBlock) billingBlock.hidden = !passesEnabled;
  if (!passesEnabled && selectedOffer === "pass") selectedOffer = "deep";
  // 1:1 NB3 Billing: show Deep packs & Day Cards side-by-side simultaneously (zero hidden step gate).
  if (choice) choice.hidden = true;
  const showDeep = true;
  const showPass = passesEnabled;
  const bindCard = document.getElementById("billingInviteBindCard");
  if (bindCard && !selectedOffer) bindCard.hidden = true;
  creditsOfferAnimating = false;
  creditsOfferMotion += 1;
  creditsOfferTargetDeep = showDeep;
  creditsOfferTargetPass = showPass;
  if (deepFlow) deepFlow.hidden = false;
  if (passPanel) passPanel.hidden = !showPass;
  void animate;
  settleCreditsOfferPanel(deepFlow, showDeep);
  settleCreditsOfferPanel(passPanel, showPass);
}

function syncInviteBindCard() {
  const bindCard = document.getElementById("billingInviteBindCard");
  if (!bindCard) return;
  const user = userRecord(ensureSeed(load()));
  bindCard.hidden = !selectedOffer || !user || inviteBoundDismissed || paidCumulativeFromOrders(user.orders) > 0;
}

function selectOffer(kind) {
  if (kind === "pass" && !passesEnabled) return;
  if (kind !== "deep" && kind !== "pass") return;
  if (selectedOffer === kind) return;
  selectedOffer = kind;
  syncCreditsOffer({ animate: true });
  syncInviteBindCard();
  if (kind === "deep") {
    paintOpcPackTiles();
    syncPayMethodStep();
  } else {
    paintPassPacks();
    syncPassBuyBtn();
  }
}

function resetOfferChoice() {
  if (!selectedOffer) return;
  selectedOffer = "";
  syncCreditsOffer({ animate: true });
  syncInviteBindCard();
}

function syncPayMethodStep() {
  const step = document.getElementById("payMethodStep");
  const summary = document.getElementById("payPackSummary");
  const continueBtn = document.getElementById("payContinueBtn");
  const picked = document.getElementById("payPickedLine");
  const pack = opcLivePacks.find((p) => p.skuId === selectedPackSku);
  syncStripeRailUi();
  if (!step) return;
  // Rail-first UX: always keep rail selector visible so users pick CNY vs HKD first.
  step.hidden = false;
  if (!pack) {
    if (summary) {
      summary.textContent = selectedPayRail === "stripe"
        ? t("console.credits.stripePackLead")
        : t("console.credits.alipayPackLead");
    }
    if (picked) picked.textContent = t("console.credits.pickPackCta");
    if (continueBtn) {
      continueBtn.disabled = true;
      continueBtn.textContent = t("console.credits.pickPackCta");
    }
    document.querySelectorAll("[data-opc-sku]").forEach((el) => {
      el.classList.remove("is-selected");
      el.setAttribute("aria-selected", "false");
    });
    return;
  }
  const usd = Number(pack.usdLedger);
  const chargeCny = stripeChargeCny(pack.deep, pack.cny, stripeFeeCfg);
  if (summary) {
    summary.textContent =
      selectedPayRail === "stripe"
        ? t("rt.pay.selected.stripeCny", { deep: formatDeep(usd, { digits: 0 }), cny: chargeCny.toFixed(2) })
        : t("rt.pay.selected.cny", { deep: formatDeep(usd, { digits: 0 }), cny: pack.cny });
  }
  if (picked) {
    picked.textContent = t("console.credits.selected") + " " + formatDeep(usd, { digits: 0 });
  }
  if (continueBtn) {
    continueBtn.disabled = false;
    continueBtn.textContent =
      selectedPayRail === "stripe"
        ? t("rt.pay.go.stripeCny", { cny: chargeCny.toFixed(2) })
        : t("rt.pay.go.alipay", { cny: pack.cny });
  }
  document.querySelectorAll("[data-opc-sku]").forEach((el) => {
    const on = el.getAttribute("data-opc-sku") === selectedPackSku;
    el.classList.toggle("is-selected", on);
    el.setAttribute("aria-selected", on ? "true" : "false");
  });
}

function selectPack(skuId) {
  selectedPackSku = skuId || null;
  syncPayMethodStep();
}

async function refreshStripeStatus() {
  try {
    const st = await fetchStripeStatus();
    stripeConfigured = Boolean(st?.configured);
    stripeFeeCfg = st?.fees || st?.config || null;
  } catch {
    stripeConfigured = false;
    stripeFeeCfg = null;
  }
  syncStripeRailUi();
  paintOpcPackTiles();
  syncPayMethodStep();
}

function paintOpcPackTiles() {
  const pkgBox = document.getElementById("opcPackages");
  if (!pkgBox) return;
  if (!opcLivePacks.length) {
    pkgBox.innerHTML = `<span class="volt-muted">${t("rt.pay.packs.empty")}</span>`;
    return;
  }
  const minStripe = Number(stripeFeeCfg?.minStripeDeep ?? STRIPE_FEE_DEFAULTS.minStripeDeep);
  const railNote = document.getElementById("stripeMinPackNote");
  if (railNote) railNote.hidden = selectedPayRail !== "stripe";
  const skuSig = [getLang(), selectedPayRail, minStripe, ...opcLivePacks.map((p) => p.skuId)].join("|");
  const existingSig = pkgBox.dataset.skuSig || "";
  if (existingSig === skuSig && pkgBox.querySelectorAll("[data-opc-sku]").length) {
    pkgBox.querySelectorAll("[data-opc-sku]").forEach((el) => {
      const on = el.getAttribute("data-opc-sku") === selectedPackSku;
      el.classList.toggle("is-selected", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
    });
    syncPayMethodStep();
    return;
  }
  pkgBox.innerHTML = "";
  pkgBox.dataset.skuSig = skuSig;
  if (selectedPackSku && !opcLivePacks.some((p) => p.skuId === selectedPackSku)) {
    selectedPackSku = null;
  }
  const recFirstDeep = 50;
  const valueDeep = 500;
  opcLivePacks.forEach((p) => {
    const blockedOnStripe = selectedPayRail === "stripe" && p.deep < minStripe;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cd-pack-tile";
    btn.dataset.opcSku = p.skuId;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", selectedPackSku === p.skuId ? "true" : "false");
    if (blockedOnStripe) {
      btn.disabled = true;
      btn.hidden = true;
    }
    if (selectedPackSku === p.skuId) btn.classList.add("is-selected");
    if (p.deep === recFirstDeep) btn.classList.add("is-featured");
    if (p.deep === valueDeep) btn.classList.add("is-value");
    const chargeCny = stripeChargeCny(p.deep, p.cny, stripeFeeCfg);
    const effectiveDeep = p.deep === recFirstDeep ? p.deep + 10 : p.deep;
    const perDeep =
      p.deep > 0
        ? selectedPayRail === "stripe"
          ? p.deep === recFirstDeep
            ? `首充實得 60 Deep · ¥${(chargeCny / effectiveDeep).toFixed(2)} / Deep · 含通道費`
            : `¥${(chargeCny / p.deep).toFixed(2)} / Deep · 含通道費`
          : p.deep === recFirstDeep
            ? `首充實得 60 Deep · ¥${(Number(p.cny) / effectiveDeep).toFixed(3)} / Deep`
            : t("rt.pay.perDeep", { v: (Number(p.cny) / Number(p.deep)).toFixed(2).replace(/\.?0+$/, "") })
        : "—";
    const badge =
      p.deep === recFirstDeep
        ? `<span class="cd-pack-tile_badge">推薦首充 · +10 Deep</span>`
        : p.deep === valueDeep
          ? `<span class="cd-pack-tile_badge cd-pack-tile_badge--value">${t("rt.pay.badge.value")}</span>`
          : "";
    const priceLabel = selectedPayRail === "stripe" ? `¥${chargeCny.toFixed(2)}` : `¥${escapeHtml(String(p.cny))}`;
    btn.innerHTML = `
      ${badge}
      <strong>${escapeHtml(String(p.deep))} <span class="cd-pack-tile_unit-label">Deep</span></strong>
      <em class="cd-pack-tile_price">${priceLabel}</em>
      <span class="cd-pack-tile_hint">${escapeHtml(perDeep)}</span>`;
    pkgBox.appendChild(btn);
  });
  syncPayMethodStep();
}

let passLivePacks = [];
let selectedPassSku = null;
let selectedOffer = "";
let passesEnabled = true;
let passPollTimer = null;
let passPollKey = null;

function setPassStatus(text, show = true) {
  const el = document.getElementById("passPayStatus");
  if (!el) return;
  el.hidden = !show || !text;
  el.textContent = text || "";
  if (text && text === t("rt.pay.modal.creating")) el.dataset.payCreating = "1";
  else delete el.dataset.payCreating;
}

let passPocket = null;
let passClockOffset = 0;
let passActivating = "";
let passPocketTimer = null;

function passKindLabel(kind) {
  return t(`console.pass.kind.${["day", "week", "month"].includes(kind) ? kind : "day"}`);
}

function finitePassNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function publicPassModelId(value) {
  const model = String(value || "").trim();
  if (!model || /eco|kimi/i.test(model) || model.includes("/") || model.includes("\\")) return "";
  return model;
}

function passLimits(pack) {
  return {
    model: publicPassModelId(pack?.model),
    concurrency: finitePassNumber(pack?.concurrency),
    tokS: finitePassNumber(pack?.tokS),
    softUsd: finitePassNumber(pack?.softUsd),
    softTokS: finitePassNumber(pack?.softTokS),
    hardUsd: finitePassNumber(pack?.hardUsd),
    maxInput: finitePassNumber(pack?.maxInput),
    ecoConcurrency: finitePassNumber(pack?.ecoConcurrency),
    ecoTokS: finitePassNumber(pack?.ecoTokS),
    throttleUsd: finitePassNumber(pack?.throttleUsd),
  };
}

function passHasServerLimits(pack) {
  const limits = passLimits(pack);
  return Boolean(limits.model && limits.concurrency && limits.tokS && limits.maxInput && limits.hardUsd);
}

function passIsFast(pack) {
  return pack?.planId === "day_fast" || /高速/.test(pack?.name || "");
}

function passIsDeepSeekDay(pack) {
  if (pack?.kind && pack.kind !== "day") return false;
  if (/kimi/i.test(`${pack?.model || ""} ${pack?.name || ""} ${pack?.planId || ""}`)) return false;
  return pack?.planId === "day_std" || pack?.planId === "day_fast" || /deepseek/i.test(pack?.model || "");
}

function formatPassCny(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "").replace(/\.$/, "");
}

function formatPassCount(value) {
  return Number(value).toLocaleString("en-US");
}

function passUsdToCny(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 7.2);
}

function passUsdToOfficialDeep(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // 1 Deep = $0.10 ledger USD → $25 = 250 Deep, $40 = 400 Deep (matches pass-savings.js cap_deep).
  return Math.round(n * 10);
}

function passSpecLines(pack) {
  const limits = passLimits(pack);
  const lines = [];
  if (limits.hardUsd) {
    const hardCny = passUsdToCny(limits.hardUsd);
    const ratio = Number(pack?.cny) > 0 ? Math.max(1, Math.round(hardCny / Number(pack.cny))) : 0;
    const deepEq = passUsdToOfficialDeep(limits.hardUsd);
    lines.push(t("console.pass.spec.hardCap", { cny: formatPassCount(hardCny), ratio, deep: formatPassCount(deepEq) }));
  }
  if (pack.windowMs) lines.push(t("console.pass.spec.window", { window: formatDuration(pack.windowMs, t) }));
  if (limits.concurrency) lines.push(t("console.pass.spec.concurrency", { n: formatPassCount(limits.concurrency) }));
  if (limits.tokS) lines.push(t("console.pass.spec.speed", { n: formatPassCount(limits.tokS) }));
  if (limits.softUsd && limits.softTokS && !passIsFast(pack)) {
    lines.push(t("console.pass.spec.speedLater", { cny: formatPassCount(passUsdToCny(limits.softUsd)), n: formatPassCount(limits.softTokS) }));
  }
  if (passIsFast(pack) && limits.softUsd && limits.ecoConcurrency && limits.ecoTokS) {
    lines.push(
      t("console.pass.spec.fastDrop", {
        cny: formatPassCount(passUsdToCny(limits.softUsd)),
        concurrency: formatPassCount(limits.ecoConcurrency),
        speed: formatPassCount(limits.ecoTokS),
      })
    );
  }
  if (passIsFast(pack) && limits.throttleUsd && limits.softTokS) {
    lines.push(t("console.pass.spec.throttle", { cny: formatPassCount(passUsdToCny(limits.throttleUsd)), n: formatPassCount(limits.softTokS) }));
  }
  if (limits.maxInput) lines.push(t("console.pass.spec.maxInput", { n: formatPassCount(limits.maxInput) }));
  if (limits.model) lines.push(t("console.pass.spec.model", { model: limits.model }));
  lines.push(t("console.pass.spec.kimi"));
  return lines;
}

function passSellName(pack) {
  return passIsFast(pack) ? t("console.pass.fastName") : t("console.pass.stdName");
}

function syncPassChoicePrice() {
  const priceEl = document.getElementById("creditsChoicePassPrice");
  if (!priceEl) return;
  const prices = passLivePacks.map((p) => Number(p.cny)).filter((n) => n > 0);
  if (!prices.length) {
    priceEl.textContent = t("console.credits.choicePassPrice");
    return;
  }
  priceEl.textContent = t("console.credits.choicePassFrom", { cny: formatPassCny(Math.min(...prices)) });
}

function syncPassBuyBtn() {
  const buyBtn = document.getElementById("passBuyBtn");
  const picked = document.getElementById("passPickedLine");
  const pack = passLivePacks.find((p) => p.skuId === selectedPassSku);
  document.querySelectorAll("[data-pass-sku]").forEach((el) => {
    const on = el.getAttribute("data-pass-sku") === selectedPassSku;
    el.classList.toggle("is-selected", on);
    el.setAttribute("aria-selected", on ? "true" : "false");
  });
  if (!pack) {
    if (picked) picked.textContent = t("console.pass.pick");
    if (buyBtn) {
      buyBtn.disabled = true;
      buyBtn.textContent = t("console.pass.pick");
    }
    return;
  }
  const selectedText = t("console.pass.selected", { name: passSellName(pack), cny: formatPassCny(pack.cny) });
  if (picked) picked.textContent = selectedText;
  if (buyBtn) {
    buyBtn.disabled = false;
    buyBtn.textContent = t("console.pass.buyFor", { cny: formatPassCny(pack.cny) });
  }
}

function paintPassPacks() {
  const box = document.getElementById("passPackages");
  if (!box) return;
  box.innerHTML = "";
  if (!passLivePacks.length) {
    box.innerHTML = `<span class="volt-muted">${t("console.pass.empty")}</span>`;
    syncPassBuyBtn();
    syncPassChoicePrice();
    return;
  }
  if (!selectedPassSku || !passLivePacks.some((p) => p.skuId === selectedPassSku)) {
    const cheapest = [...passLivePacks].sort((a, b) => Number(a.cny) - Number(b.cny))[0];
    selectedPassSku = cheapest?.skuId || null;
  }
  passLivePacks.forEach((pack) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cd-pass-tile";
    btn.dataset.passSku = pack.skuId;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", selectedPassSku === pack.skuId ? "true" : "false");
    if (selectedPassSku === pack.skuId) btn.classList.add("is-selected");
    if (!passIsFast(pack)) btn.classList.add("is-featured");
    const badge = passIsFast(pack) ? t("console.pass.fastBadge") : t("console.pass.stdBadge");
    const specs = passSpecLines(pack)
      .map((line) => `<li>${escapeHtml(line)}</li>`)
      .join("");
    btn.innerHTML = `
      <span class="cd-pass-tile_badge">${escapeHtml(badge)}</span>
      <strong>${escapeHtml(passSellName(pack))}</strong>
      <em class="cd-pass-tile_price">¥${escapeHtml(formatPassCny(pack.cny))}</em>
      <ul class="cd-pass-tile_specs">${specs}</ul>
      <span class="cd-pack-tile_picked">${escapeHtml(t("console.credits.selected"))}</span>`;
    box.appendChild(btn);
  });
  syncPassBuyBtn();
  syncPassChoicePrice();
}

function passWhen(iso) {
  return formatWhen(iso, getLang());
}

function passCardName(card) {
  return card.name || passKindLabel(card.kind);
}

function passCardHtml(card) {
  const status = card.status;
  let time = "";
  let meta = "";
  if (status === "active") {
    time = t("console.pass.left", { d: formatDuration(remainingMs(card, passClockOffset), t) });
    meta = card.paused ? t("console.pass.paused") : t("console.pass.until", { at: passWhen(card.valid_until) });
  } else if (status === "queued") {
    time = t("console.pass.startsAt", { at: passWhen(card.valid_from) });
    meta = t("console.pass.until", { at: passWhen(card.valid_until) });
  } else if (status === "expired") {
    time = t("console.pass.endedAt", { at: passWhen(card.valid_until) });
  } else {
    time = t("console.pass.window", { d: formatDuration(card.window_ms, t) });
    meta = t("console.pass.paidAt", { at: passWhen(card.paid_at) });
  }
  const busy = passActivating === card.id;
  const action =
    status === "unused"
      ? `<button class="volt-btn" type="button" data-pass-activate="${escapeHtml(card.id)}"${passActivating ? " disabled" : ""}>${escapeHtml(
          t(busy ? "console.pass.activating" : "console.pass.activate")
        )}</button>`
      : "";
  const kind = [passKindLabel(card.kind), card.channel].filter(Boolean).join(" · ");
  const cs = card.savings;
  const savingsLine =
    cs && (Number(cs.requests) > 0 || Number(cs.official_deep) > 0)
      ? cs.is_broken_even
        ? `<p class="cd-pass-card_savings">${escapeHtml(t("console.pass.savings.cardSaved", { deep: fmtDeep1(cs.saved_deep) }))}</p>`
        : `<p class="cd-pass-card_savings is-progress">${escapeHtml(t("console.pass.savings.cardUsed", { deep: fmtDeep1(cs.official_deep) }))}</p>`
      : "";
  return `<li class="cd-pass-card cd-pass-card--${escapeHtml(status)}" data-pass-card="${escapeHtml(card.id)}">
      <div class="cd-pass-card_top">
        <span class="cd-pass-card_kind">${escapeHtml(kind)}</span>
        <span class="cd-pass-card_status">${escapeHtml(t(`console.pass.status.${status}`))}</span>
      </div>
      <strong class="cd-pass-card_name">${escapeHtml(passCardName(card))}</strong>
      <p class="cd-pass-card_time">${escapeHtml(time)}</p>
      ${meta ? `<p class="cd-pass-card_meta">${escapeHtml(meta)}</p>` : ""}
      ${savingsLine}
      ${action}
    </li>`;
}

function fmtDeep1(v) {
  const n = Math.max(0, Number(v) || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function fmtTokenShort(v) {
  const n = Math.max(0, Math.floor(Number(v) || 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

let lastPassDash = null;

function paintOverviewPassStrip(dash) {
  const el = document.getElementById("overviewPassStrip");
  if (!el) return;
  const s = dash?.active ? dash.savings : null;
  if (!s) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const saved = Math.max(0, Number(s.saved_deep) || 0);
  const official = Math.max(0, Number(s.official_deep) || 0);
  const hero = s.is_broken_even
    ? t("console.pass.savings.savedHero", { deep: fmtDeep1(saved) })
    : t("console.pass.savings.usedHero", { deep: fmtDeep1(official) });
  const left = dash.remaining_ms > 0 ? t("console.pass.savings.stripLeft", { left: formatDuration(dash.remaining_ms, t) }) : "";
  const sub = s.is_broken_even
    ? t("console.pass.savings.multiplier", { ratio: Math.max(1, Number(s.value_multiplier) || 1).toFixed(1) })
    : t("console.pass.savings.progress", { left: fmtDeep1(s.remaining_to_break_even_deep), pct: Math.max(0, Math.min(100, Number(s.break_even_pct) || 0)) });
  el.hidden = false;
  el.innerHTML = `
    <div class="cd-pass-strip_left">
      <span class="cd-badge cd-badge--ok">${escapeHtml(t("console.pass.savings.active"))}</span>
      <strong>${escapeHtml(dash.card_name || t("console.pass.title"))}</strong>
      <span class="cd-pass-strip_val">${escapeHtml(hero)}</span>
      <span class="cd-pass-strip_meta">${escapeHtml([left, sub].filter(Boolean).join(" · "))}</span>
    </div>
    <button type="button" class="cd-c-btn cd-c-btn--sm cd-c-btn--ghost" data-goto-tab="credits">${escapeHtml(t("console.pass.savings.viewDetail"))}</button>`;
}

function paintPassSavingsPanel(dash) {
  const el = document.getElementById("passSavingsPanel");
  if (!el) return;
  const active = Boolean(dash?.active && dash?.savings);
  const src = active ? dash : dash?.last_expired?.savings ? { ...dash.last_expired, active: false } : null;
  const s = src?.savings;
  if (!s) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const isSaved = Boolean(s.is_broken_even);
  const savedDeep = Math.max(0, Number(s.saved_deep) || 0);
  const officialDeep = Math.max(0, Number(s.official_deep) || 0);
  const paidDeep = Math.max(0, Number(s.paid_deep) || 0);
  const capDeep = Math.max(0, Number(s.cap_deep) || 0);
  const pct = Math.max(0, Math.min(100, Number(s.break_even_pct) || 0));
  const capPct = Math.max(0, Math.min(100, Number(s.cap_used_pct) || 0));
  const hero = isSaved
    ? t("console.pass.savings.savedHero", { deep: fmtDeep1(savedDeep) })
    : t("console.pass.savings.usedHero", { deep: fmtDeep1(officialDeep) });
  const sub = isSaved
    ? t("console.pass.savings.breakdown", { used: fmtDeep1(officialDeep), paid: fmtDeep1(paidDeep) })
    : t("console.pass.savings.progress", { left: fmtDeep1(s.remaining_to_break_even_deep), pct });
  const badge = active ? t("console.pass.savings.active") : t("console.pass.savings.ended");
  const multBadge = isSaved
    ? `<span class="cd-badge cd-badge--ok">${escapeHtml(t("console.pass.savings.multiplier", { ratio: Math.max(1, Number(s.value_multiplier) || 1).toFixed(1) }))}</span>`
    : "";
  const timeMeta =
    active && dash.remaining_ms > 0
      ? t("console.pass.savings.stripLeft", { left: formatDuration(dash.remaining_ms, t) })
      : src.valid_until
        ? passWhen(src.valid_until)
        : "";
  el.hidden = false;
  el.classList.toggle("is-saved", isSaved);
  el.innerHTML = `
    <div class="cd-pass-savings_head">
      <div class="cd-pass-savings_titlewrap">
        <span class="cd-c-kicker" style="margin:0">${escapeHtml(t("console.pass.savings.kicker"))}</span>
        <h4 class="cd-pass-savings_title">${escapeHtml(src.card_name || t("console.pass.title"))}</h4>
        <span class="cd-badge ${active ? "cd-badge--ok" : ""}">${escapeHtml(badge)}</span>
        ${multBadge}
      </div>
      <span class="cd-pass-savings_meta">${escapeHtml(timeMeta)}</span>
    </div>
    <div class="cd-pass-savings_hero">
      <strong class="cd-pass-savings_big">${escapeHtml(hero)}</strong>
      <span class="cd-pass-savings_sub">${escapeHtml(sub)}</span>
    </div>
    <div class="cd-pass-savings_bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
      <span style="width:${pct}%"></span>
    </div>
    <ul class="cd-pass-savings_stats">
      <li><span>${escapeHtml(t("console.pass.savings.statCalls"))}</span><strong>${escapeHtml(String(Math.max(0, Number(s.requests) || 0)))}</strong></li>
      <li><span>${escapeHtml(t("console.pass.savings.statTokens"))}</span><strong>${escapeHtml(fmtTokenShort(s.prompt_tokens))} (${escapeHtml(String(Math.max(0, Number(s.cache_hit_pct) || 0)))}%)</strong></li>
      <li><span>${escapeHtml(t("console.pass.savings.statCap"))}</span><strong>${escapeHtml(fmtDeep1(officialDeep))} / ${escapeHtml(fmtDeep1(capDeep))} Deep (${capPct}%)</strong></li>
      <li><span>${escapeHtml(t("console.pass.savings.statPaid"))}</span><strong>${escapeHtml(fmtDeep1(paidDeep))} Deep</strong></li>
    </ul>
    <p class="cd-pass-savings_note">${escapeHtml(t("console.pass.savings.note"))}</p>`;
}

async function refreshPassDashboard() {
  try {
    const dash = await fetchPassDashboard();
    lastPassDash = dash;
    paintOverviewPassStrip(dash);
    paintPassSavingsPanel(dash);
  } catch {
    /* hide gracefully if unavailable */
  }
}

function paintPassPocket() {
  const section = document.getElementById("passPocket");
  const list = document.getElementById("passCards");
  const countsEl = document.getElementById("passPocketCounts");
  const note = document.getElementById("passPocketNote");
  if (!section || !list || !passPocket) return;
  section.hidden = false;
  const cards = Array.isArray(passPocket.cards) ? passPocket.cards : [];
  const counts = passPocket.counts || {};
  if (countsEl) {
    countsEl.textContent =
      t("console.pass.pocketCounts", {
        unused: counts.unused || 0,
        active: counts.active || 0,
        expired: counts.expired || 0,
      }) + (counts.queued ? t("console.pass.pocketQueued", { queued: counts.queued }) : "");
  }
  if (note) {
    note.hidden = cards.length > 0;
    note.textContent = cards.length ? "" : t("console.pass.pocketEmpty");
  }
  list.innerHTML = cards.map(passCardHtml).join("");
}

function setPassPocket(pocket) {
  passPocket = pocket;
  passClockOffset = clockOffset(pocket?.now);
  paintPassPocket();
  if (lastPassDash) {
    paintOverviewPassStrip(lastPassDash);
    paintPassSavingsPanel(lastPassDash);
  }
  if (!passPocketTimer) {
    passPocketTimer = setInterval(() => {
      if (!passPocket || passActivating) return;
      if (pocketStale(passPocket.cards, passClockOffset)) void loadPassPocket();
      else if (passPocket.counts?.active) paintPassPocket();
    }, 30_000);
  }
}

async function loadPassPocket() {
  try {
    setPassPocket(await fetchPassCards());
  } catch (err) {
    const section = document.getElementById("passPocket");
    const note = document.getElementById("passPocketNote");
    if (section) section.hidden = false;
    if (note) {
      note.hidden = false;
      note.textContent = t("console.pass.pocketFail", { err: err.body?.message || err.message || "error" });
    }
  }
}

async function activatePocketCard(cardId) {
  if (passActivating || !passPocket) return;
  const card = (passPocket.cards || []).find((row) => row.id === cardId);
  if (!card || card.status !== "unused") return;
  const user = userRecord(ensureSeed(load()));
  if (!user) return;
  const queued = passPocket.next_is_queued && Date.parse(passPocket.next_start_at) > Date.now() + passClockOffset;
  const name = passCardName(card);
  const prompt = queued
    ? t("console.pass.queueConfirm", { name, at: passWhen(passPocket.next_start_at) })
    : t("console.pass.activateConfirm", { name, d: formatDuration(card.window_ms, t) });
  passActivating = cardId;
  if (!window.confirm(prompt)) {
    passActivating = "";
    return;
  }
  paintPassPocket();
  if (lastPassDash) {
    paintOverviewPassStrip(lastPassDash);
    paintPassSavingsPanel(lastPassDash);
  }
  try {
    await bindPaySession(user);
    const result = await activatePassCard(cardId);
    passActivating = "";
    if (result.pocket) setPassPocket(result.pocket);
    else await loadPassPocket();
    if (result.already) setPassStatus(t("console.pass.activateAlready"), true);
    else if (result.queued) setPassStatus(t("console.pass.queueOk", { at: passWhen(result.card?.valid_from) }), true);
    else setPassStatus(t("console.pass.activateOk"), true);
  } catch (err) {
    passActivating = "";
    const code = err.body?.error || err.message;
    if (code === "purchase_required") setPassStatus(t("console.pass.needBuy"), true);
    else setPassStatus(err.body?.message || err.message || "error", true);
    paintPassPocket();
  if (lastPassDash) {
    paintOverviewPassStrip(lastPassDash);
    paintPassSavingsPanel(lastPassDash);
  }
    await loadPassPocket();
    void refreshPassDashboard();
  }
}

function paintPassEntitlement(access) {
  const line = document.getElementById("passEntitlementLine");
  if (!line) return;
  const capped = access?.gate?.status === "capped";
  line.hidden = !capped;
  line.textContent = capped ? t("console.pass.capped") : "";
}

async function refreshPassPanel(user) {
  const statusLine = document.getElementById("passStatusLine");
  const buyBtn = document.getElementById("passBuyBtn");
  if (!statusLine) return;
  try {
    const status = await fetchPassStatus();
    // While passes are switched off, customers see no pass section at all.
    passesEnabled = Boolean(status?.enabled);
    syncCreditsOffer();
    if (!status?.enabled) {
      statusLine.hidden = false;
      statusLine.textContent = t("console.pass.disabled");
      passLivePacks = [];
      paintPassPacks();
      if (buyBtn) buyBtn.disabled = true;
      return;
    }
    await bindPaySession(user);
    const product = await fetchPassProduct();
    passLivePacks = (product.product?.charging_options || [])
      .map((opt) => ({
        skuId: opt.sku_id,
        name: opt.display_name || opt.sku_id,
        cny: opt.price,
        channel: opt.channel || "",
        kind: opt.kind,
        windowMs: opt.window_ms,
        planId: opt.plan_id || "",
        model: opt.model || "",
        concurrency: opt.concurrency,
        tokS: opt.tok_s,
        softUsd: opt.soft_usd,
        softTokS: opt.soft_tok_s,
        hardUsd: opt.hard_usd,
        maxInput: opt.max_input,
        ecoConcurrency: opt.eco_concurrency,
        ecoTokS: opt.eco_tok_s,
        throttleUsd: opt.throttle_usd,
      }))
      .filter((pack) => passIsDeepSeekDay(pack) && passHasServerLimits(pack));
    if (selectedPassSku && !passLivePacks.some((p) => p.skuId === selectedPassSku)) {
      selectedPassSku = null;
    }
    paintPassPacks();
    statusLine.hidden = Boolean(product.sellable);
    statusLine.textContent = product.sellable ? "" : t("console.pass.empty");
    syncPassBuyBtn();
    if (buyBtn && !product.sellable) buyBtn.disabled = true;
    const pending = await fetchPassPending();
    const open = Array.isArray(pending?.pending) ? pending.pending : [];
    let savedKey = "";
    try {
      savedKey = sessionStorage.getItem("cd_pass_pending") || "";
    } catch {
      savedKey = "";
    }
    // Keep the purchase already being confirmed, including the key saved for Alipay return.
    if (!passPollKey) {
      const resumeKey = pickPassResumeKey(open, { savedKey });
      if (resumeKey) startPassPoll(resumeKey);
    }
    await loadPassPocket();
    void refreshPassDashboard();
    try {
      paintPassEntitlement(await fetchPassAccess());
    } catch {
      /* the 卡包 above already shows each card's window */
    }
  } catch (err) {
    statusLine.hidden = false;
    statusLine.textContent = t("console.pass.loadFail", {
      err: err.message || "error",
    });
    if (buyBtn) buyBtn.disabled = true;
  }
}

function stopPassPoll() {
  if (passPollTimer) {
    clearInterval(passPollTimer);
    passPollTimer = null;
  }
  passPollKey = null;
}

function startPassPoll(idempotencyKey) {
  stopPassPoll();
  passPollKey = idempotencyKey;
  const started = Date.now();
  const tick = async () => {
    if (passPollKey !== idempotencyKey) return;
    if (Date.now() - started > OPC_CONFIRM_TTL_MS) {
      stopPassPoll();
      setPassStatus(opcConfirmTimeoutMsg(), true);
      return;
    }
    try {
      const tx = await queryPassTransaction({ idempotencyKey });
      if (tx.status === "PAID") {
        stopPassPoll();
        closePayModal();
        setPassStatus(t("console.pass.paid"), true);
        const state = ensureSeed(load());
        const user = userRecord(state);
        if (user) void refreshPassPanel(user);
        return;
      }
      if (tx.status === "REFUNDED") {
        stopPassPoll();
        setPassStatus(t("rt.pay.status", { status: "REFUNDED" }), true);
      }
    } catch {
      /* keep polling; UNKNOWN and transient errors are not unpaid */
    }
  };
  void tick();
  passPollTimer = setInterval(() => void tick(), POLL_MIN_MS);
}

async function refreshOpcPacks(user, { force = false } = {}) {
  const pkgBox = document.getElementById("opcPackages");
  if (!pkgBox) return;
  if (opcPacksLoaded && opcLivePacks.length && !force) {
    paintOpcPackTiles();
    return;
  }
  if (opcPacksInflight && !force) {
    await opcPacksInflight;
    if (opcPacksLoaded) paintOpcPackTiles();
    return;
  }
  const run = (async () => {
    if (!opcLivePacks.length) {
      pkgBox.innerHTML = `<span class="volt-muted">${t("rt.pay.packs.loading")}</span>`;
      delete pkgBox.dataset.skuSig;
    }
    try {
      await bindPaySession(user);
      void refreshStripeStatus();
      const product = await fetchOpcPayProduct();
      opcLivePacks = packsFromProduct(product, stripeFeeCfg).sort((a, b) => a.deep - b.deep);
      opcPacksLoaded = true;
      paintOpcPackTiles();
    } catch (e) {
      opcPacksLoaded = false;
      pkgBox.innerHTML = `<span class="volt-muted">${t("rt.pay.packs.fail", { err: escapeHtml(e.message || "error") })}</span>`;
      delete pkgBox.dataset.skuSig;
      selectPack(null);
    }
  })();
  const flight = run.finally(() => {
    if (opcPacksInflight === flight) opcPacksInflight = null;
  });
  opcPacksInflight = flight;
  await flight;
}

function stopOpcPoll() {
  if (opcPollTimer) {
    clearInterval(opcPollTimer);
    opcPollTimer = null;
  }
  opcPollKey = null;
}

/**
 * Age out a pending OPCPay order when confirmation TTL elapses.
 * Does not claim the user was unpaid — only that confirmation timed out.
 * @param {string} key
 * @param {{ deep?: number, expectedUsd?: number }} [job]
 */
function expireOpcConfirmPoll(key, job = {}) {
  if (!key) return;
  stopOpcPoll();
  clearPendingPollJob(key);
  closePayModal();
  withUser((user) => {
    const existing = (user.orders || []).find(
      (o) => o.idempotencyKey === key && o.method === "opcpay"
    );
    if (existing && existing.status === "pending") {
      existing.status = "expired";
      existing.note = "confirm_timeout";
    } else if (!existing) {
      user.orders = user.orders || [];
      const deep = Number(job.deep) || 0;
      user.orders.unshift({
        id: `ord_opc_${key}`.slice(0, 48),
        method: "opcpay",
        amountUsd: job.expectedUsd ?? deepToUsd(deep),
        deep,
        status: "expired",
        createdAt: new Date().toISOString(),
        note: "confirm_timeout",
        idempotencyKey: key,
      });
    }
  });
  flash(opcConfirmTimeoutMsg());
  setOpcStatus(opcConfirmTimeoutMsg(), true);
  render();
}

/**
 * Poll transactionQuery ≥15s. Never treat page return as paid.
 * Hard stop after OPC_CONFIRM_TTL_MS (30m) from purchase createdAt.
 * @param {{ idempotencyKey: string, deep?: number, expectedUsd?: number, createdAt?: string }} job
 */
function startOpcPoll(job) {
  const key = job?.idempotencyKey;
  if (!key) return;
  if (opcPollTimer && opcPollKey === key) return;
  const createdAtMs = (() => {
    const parsed = Date.parse(job?.createdAt || "");
    return Number.isFinite(parsed) ? parsed : Date.now();
  })();
  if (Date.now() - createdAtMs >= OPC_CONFIRM_TTL_MS) {
    expireOpcConfirmPoll(key, job);
    return;
  }
  stopOpcPoll();
  opcPollKey = key;
  writePendingPollJob({
    idempotencyKey: key,
    deep: job.deep,
    expectedUsd: job.expectedUsd,
    createdAt: new Date(createdAtMs).toISOString(),
  });
  setOpcStatus(t("rt.pay.confirming"), true);

  const tick = async () => {
    if (Date.now() - createdAtMs >= OPC_CONFIRM_TTL_MS) {
      expireOpcConfirmPoll(key, job);
      return;
    }
    try {
      const tx = await queryOpcPayTransaction({ idempotencyKey: key });
      if (opcPollKey !== key) return;
      const status = tx.status;
      setOpcStatus(t("rt.pay.status", { status: opcStatusLabel(status) }), true);
      if (status === "PAID") {
        const pendingSettle = tx.cachedeep?.settlement;
        if (pendingSettle && !pendingSettle.ok && pendingSettle.retryable) {
          setOpcStatus(t("rt.pay.settling", { err: t("rt.pay.waitRefresh") }), true);
          return;
        }
        stopOpcPoll();
        clearPendingPollJob(key);
        closePayModal();
        const settlement = tx.cachedeep?.settlement;
        const deep = settlement?.deep ?? job.deep ?? 0;
        const usd = deepToUsd(deep);
        withUser((user, state) => {
          if (settlement?.ok) {
            const existing = (user.orders || []).find(
              (o) => o.idempotencyKey === key && o.method === "opcpay"
            );
            if (existing?.status === "paid") {
              flash(t("rt.pay.already"));
              setOpcStatus(t("rt.pay.done"), true);
              return;
            }
            user.orders = user.orders || [];
            if (existing) {
              existing.status = "paid";
              existing.note = `opc:${key}`;
              existing.amountUsd = usd;
              existing.deep = deep;
            } else {
              user.orders.unshift({
                id: settlement.order?.id || `ord_opc_${key}`,
                method: "opcpay",
                amountUsd: usd,
                deep,
                status: "paid",
                createdAt: new Date().toISOString(),
                note: `opc:${key}`,
                idempotencyKey: key,
                skuId: settlement.order?.skuId,
              });
            }
            user.firstTopupUsd = Math.max(user.firstTopupUsd || 0, usd);
            void maybeGrantInviteReward(user, state);
            const ladder = settlement?.inviteLadder;
            if ((ladder?.inviterGrant?.ok && !ladder.already && !ladder.inviterGrant.already) || (settlement?.inviteGrant?.ok && !settlement.inviteGrant.already)) {
              flash(t("rt.pay.confirmed.invite", { deep: formatDeep(usd) }));
            } else {
              flash(t("rt.pay.confirmed", { deep: formatDeep(usd) }));
            }
            setOpcStatus(t("rt.pay.credited", { deep: formatDeep(usd) }), true);
          } else {
            flash(t("rt.pay.settling", { err: settlement?.error || t("rt.pay.waitRefresh") }));
          }
        });
        // Sync wallet from New API (source of truth) after settle.
        try {
          await refreshFromApi();
        } catch {
          /* keep local paint */
        }
        render();
        return;
      }
      if (status === "REFUNDED") {
        stopOpcPoll();
        clearPendingPollJob(key);
        withUser((user) => {
          const existing = (user.orders || []).find(
            (o) => o.idempotencyKey === key && o.method === "opcpay"
          );
          if (existing) existing.status = "refunded";
        });
        flash(t("rt.pay.refunded"));
        setOpcStatus(t("rt.pay.refunded"), true);
        render();
      }
      // PENDING / UNKNOWN → keep polling until TTL (UNKNOWN ≠ unpaid)
    } catch (e) {
      if (opcPollKey !== key) return;
      if (e?.status === 404 || e?.status === 409) {
        stopOpcPoll();
        clearPendingPollJob(key);
        closePayModal();
        withUser((user) => {
          user.orders = (user.orders || []).filter((o) => !(o.idempotencyKey === key && o.method === "opcpay" && o.status === "pending"));
        });
        setOpcStatus("", false);
        render();
        return;
      }
      if (Date.now() - createdAtMs >= OPC_CONFIRM_TTL_MS) {
        expireOpcConfirmPoll(key, job);
        return;
      }
      setOpcStatus(t("rt.pay.retry"), true);
    }
  };

  tick();
  opcPollTimer = setInterval(tick, POLL_MIN_MS);
}

/** @type {number} */
let lastPendingSyncAt = 0;
/** @type {Promise<void> | null} */
let pendingSyncInflight = null;

/**
 * Hydrate pending OPCPay rows from sidecar + sessionStorage, then resume poll.
 * @param {object} user
 * @param {{ force?: boolean }} [opts]
 */
async function syncPendingOpcOrders(user, opts = {}) {
  if (!user) return;
  const force = Boolean(opts.force);
  const now = Date.now();
  if (!force && now - lastPendingSyncAt < 10_000 && opcPollTimer) return;
  if (pendingSyncInflight) return pendingSyncInflight;
  lastPendingSyncAt = now;
  pendingSyncInflight = (async () => {
  const now = Date.now();
  let serverPending = [];
  try {
    const data = await fetchPendingPurchases();
    serverPending = Array.isArray(data?.pending) ? data.pending : [];
  } catch {
    serverPending = [];
  }
  const extras = [];
  for (const p of serverPending) {
    const key = p.idempotency_key || p.idempotencyKey;
    if (!key) continue;
    const rail = p.rail === "stripe" ? "stripe" : "opcpay";
    const createdAt = p.created_at || null;
    const createdMs = Date.parse(createdAt || "");
    // OPCPay Alipay confirm TTL only — Stripe waits on webhook (no Alipay poll TTL expire here).
    if (
      rail === "opcpay" &&
      Number.isFinite(createdMs) &&
      now - createdMs >= OPC_CONFIRM_TTL_MS
    ) {
      continue; // server should already hide these; never resurrect 確認中
    }
    const deep = Number(p.deep) || 0;
    // amountUsd = ledger face for Deep display; chargeHkd = Stripe Checkout presentment.
    const amountUsd = deepToUsd(deep);
    const idPrefix = rail === "stripe" ? "ord_stripe_" : "ord_opc_";
    extras.push({
      id: `${idPrefix}${key}`.slice(0, 48),
      method: rail,
      amountUsd,
      deep,
      chargeHkd:
        rail === "stripe"
          ? Number(p.gross_hkd) > 0
            ? Number(p.gross_hkd)
            : stripeChargeHkd(deep)
          : undefined,
      status: "pending",
      createdAt: createdAt || new Date().toISOString(),
      note: rail === "stripe" ? "awaiting_stripe" : "awaiting_alipay",
      idempotencyKey: key,
      skuId: p.sku_id || null,
    });
  }
  // sessionStorage poll job is OPCPay-only (Alipay confirm loop).
  const stored = readPendingPollJob();
  if (stored?.idempotencyKey) {
    const storedCreatedMs = Date.parse(stored.createdAt || "");
    if (
      Number.isFinite(storedCreatedMs) &&
      now - storedCreatedMs >= OPC_CONFIRM_TTL_MS
    ) {
      clearPendingPollJob(stored.idempotencyKey);
      extras.push({
        id: `ord_opc_${stored.idempotencyKey}`.slice(0, 48),
        method: "opcpay",
        amountUsd: stored.expectedUsd ?? deepToUsd(stored.deep || 0),
        deep: stored.deep || 0,
        status: "expired",
        createdAt: stored.createdAt,
        note: "confirm_timeout",
        idempotencyKey: stored.idempotencyKey,
      });
    } else {
      extras.push({
        id: `ord_opc_${stored.idempotencyKey}`.slice(0, 48),
        method: "opcpay",
        amountUsd: stored.expectedUsd ?? deepToUsd(stored.deep || 0),
        deep: stored.deep || 0,
        status: "pending",
        createdAt: stored.createdAt || new Date().toISOString(),
        note: "awaiting_alipay",
        idempotencyKey: stored.idempotencyKey,
      });
    }
  }
  // Local pending OPCPay rows older than TTL → 已逾時 (do not keep 確認中 forever).
  // Stripe Checkout sessions last 24 hours; a later webhook still marks the row paid.
  // Quiet: avoid full render() — caller / live paint owns the DOM update.
  withUser((u) => {
    let changed = false;
    for (const o of u.orders || []) {
      if ((o?.method !== "opcpay" && o?.method !== "stripe") || o.status !== "pending") continue;
      const t = Date.parse(o.createdAt || "");
      if (Number.isFinite(t) && now - t >= (o.method === "stripe" ? STRIPE_CHECKOUT_TTL_MS : OPC_CONFIRM_TTL_MS)) {
        o.status = "expired";
        o.note = "confirm_timeout";
        changed = true;
        if (o.idempotencyKey) clearPendingPollJob(o.idempotencyKey);
      }
    }
    if (extras.length) {
      const before = ordersTableSignature(u.orders);
      u.orders = mergeOrders(u.orders || [], extras);
      if (ordersTableSignature(u.orders) !== before) changed = true;
    }
    return changed;
  }, { quiet: true });
  const state = ensureSeed(load());
  const fresh = userRecord(state);
  if (fresh) {
    user.orders = fresh.orders;
    paintOrdersBody(fresh.orders);
  }

  // Never start Alipay poll for Stripe rows (webhook settles; page return ≠ paid).
  const pending = (user.orders || []).find(
    (o) => o.method === "opcpay" && o.status === "pending" && o.idempotencyKey
  );
  if (pending) {
    startOpcPoll({
      idempotencyKey: pending.idempotencyKey,
      deep: pending.deep,
      expectedUsd: pending.amountUsd,
      createdAt: pending.createdAt,
    });
  }
  })().finally(() => {
    pendingSyncInflight = null;
  });
  return pendingSyncInflight;
}

/** Build console order row from a successful 兌換碼. */
function redeemOrderFromResult(code, res, userId) {
  const trimmed = String(code || "").trim();
  const creditUsd = Number(res?.credit ?? res?.deepUsd) || 0;
  const deep =
    res?.deep != null
      ? Number(res.deep)
      : Math.round((usdToDeep(creditUsd) + Number.EPSILON) * 100) / 100;
  return {
    id: trimmed || `ord_redeem_${Date.now().toString(36)}`,
    method: "redeem",
    amountUsd: creditUsd,
    deep,
    status: "paid",
    createdAt: new Date().toISOString(),
    note: trimmed ? t("rt.order.redeem", { code: trimmed }) : t("rt.order.redeemShort"),
    redeemCode: trimmed,
    idempotencyKey: `redeem:${userId ? `cd_uid_${String(userId).replace(/^cd_uid_/, "")}` : "user"}:${trimmed.toUpperCase()}`,
  };
}

/** Fold legacy redeemHistory + sidecar orders into liveUser.orders. */
async function mergeOrdersFromSidecar(user) {
  if (!user) return user;
  const fromHistory = (user.redeemHistory || []).map((h) => {
    const row = redeemOrderFromResult(h.code, { credit: h.credit }, user.id);
    const known = (user.orders || []).find((o) => o.method === "redeem" && String(o.redeemCode || "").toUpperCase() === row.redeemCode.toUpperCase());
    return { ...row, createdAt: h.at || known?.createdAt || row.createdAt };
  });
  let fromServer = [];
  try {
    await ensurePaySession({
      userId: user.id,
      username: user.username || user.email,
    });
    const data = await fetchPayOrders();
    fromServer = Array.isArray(data?.orders) ? data.orders : [];
  } catch {
    // Keep local rows if sidecar unreachable.
  }
  user.orders = mergeOrders(user.orders || [], [...fromHistory, ...fromServer]);
  return user;
}

function ordersTableSignature(orders) {
  return (orders || [])
    .map((o) =>
      [o.id, o.method, o.status, o.amountUsd, o.gross ?? "", o.currency ?? "", o.invoicePdfUrl ?? o.invoice_pdf ?? "", o.receiptUrl ?? o.receipt_url ?? "", o.createdAt, o.redeemCode || "", o.note || ""].join(":")
    )
    .join("|");
}

function paintOrdersBody(orders) {
  const tbody = document.getElementById("ordersBody");
  if (!tbody) return;
  const list = orders || [];
  const sig = `${getLang()}|${ordersTableSignature(list)}`;
  if (tbody.dataset.ordersSig === sig) return;
  tbody.dataset.ordersSig = sig;
  tbody.innerHTML = "";
  list.forEach((o) => {
    const tr = document.createElement("tr");
    const st = o.status || "pending";
    const orderId =
      o.method === "redeem"
        ? o.redeemCode || o.id || o.note || "—"
        : o.id || "";
    const grossText =
      o.gross != null && Number(o.gross) > 0 && o.currency === "CNY"
        ? ` · ¥${escapeHtml(Number(o.gross).toFixed(2))}`
        : "";
    const invUrl = safeHttpsUrl(o.invoicePdfUrl || o.invoice_pdf || o.hostedInvoiceUrl || o.hosted_invoice_url);
    const recUrl = safeHttpsUrl(o.receiptUrl || o.receipt_url);
    const voucherHtml = [
      invUrl ? `<a class="cd-badge" href="${escapeHtml(invUrl)}" target="_blank" rel="noopener noreferrer">Invoice PDF</a>` : "",
      recUrl ? `<a class="cd-badge" href="${escapeHtml(recUrl)}" target="_blank" rel="noopener noreferrer">Receipt</a>` : "",
    ].filter(Boolean).join(" ") || "—";
    const isBonus = ["checkin_bonus", "first_call_bonus", "comeback_30d", "winback_30d", "community_points"].includes(o.method);
    const statusCls = isBonus ? "cd-badge cd-badge--accent" : `cd-status cd-status--${escapeHtml(st)}`;
    const noteSub = isBonus && o.note
      ? `<div class="cd-subtle" style="font-size:12px;margin-top:2px">${escapeHtml(String(o.note))}</div>`
      : "";
    tr.innerHTML = `
      <td><code class="cd-mono-num">${escapeHtml(String(orderId))}</code>${noteSub}</td>
      <td>${escapeHtml(methodLabel(o.method))}</td>
      <td class="cd-mono-num">${fmtMoney(o.amountUsd)}${grossText}</td>
      <td><span class="${statusCls}">${escapeHtml(orderStatusLabel(st, o.method))}</span></td>
      <td>${voucherHtml}</td>
      <td class="cd-mono-num">${fmtWhen(o.createdAt)}</td>`;
    tbody.appendChild(tr);
  });
}

let welcomeDeep = 3;
function paintWelcomeNote() {
  const note = document.getElementById("welcomeDeepNote");
  if (!note) return;
  if (welcomeOnboarding?.enrolled) {
    const imm = welcomeOnboarding.immediate_deep ?? 1;
    const bonus = welcomeOnboarding.bonus_deep ?? 2;
    const total = welcomeOnboarding.total_deep ?? Math.round((imm + bonus) * 100) / 100;
    note.textContent = fcText("creditsNote", { imm, bonus, total });
    return;
  }
  note.textContent = t("console.credits.welcomeNote", { welcome: welcomeDeep });
}
document.addEventListener("cd:site-config", (ev) => {
  const n = Number(ev.detail?.welcome_deep);
  if (n > 0) welcomeDeep = n;
  const sp = ev.detail?.welcome_split;
  if (sp && typeof sp === "object") {
    welcomeSplitCfg = {
      enabled: Boolean(sp.enabled),
      immediate_deep: Number(sp.immediate_deep) > 0 ? Number(sp.immediate_deep) : 1,
      first_call_deep: Number(sp.first_call_deep) > 0 ? Number(sp.first_call_deep) : 2,
    };
  }
  paintWelcomeNote();
  const user = userRecord(ensureSeed(load()));
  if (user && !document.getElementById("appView")?.hidden) {
    renderFirstUse(user);
  }
});

function renderCredits(user, { hydrate = true } = {}) {
  paintWelcomeNote();
  document.getElementById("creditsBalance").textContent = fmtMoney(user.balance);
  document.getElementById("creditsSpent").textContent = fmtMoney(user.usedLifetime);
  paintOrdersBody(user.orders);
  syncCreditsOffer();
  syncInviteBindCard();
  if (!hydrate) return;
  void refreshOpcPacks(user);
  void refreshPassPanel(user);
  void syncPendingOpcOrders(user);
  // Quiet sidecar fold — never withUser→render (that re-entered every paint and flashed the page).
  void mergeOrdersFromSidecar(user).then((u) => {
    if (!u) return;
    const before = ordersTableSignature(userRecord(ensureSeed(load()))?.orders);
    withUser((cur) => {
      const merged = mergeOrders(cur.orders || [], u.orders || []);
      const nextSig = ordersTableSignature(merged);
      if (nextSig === ordersTableSignature(cur.orders)) return false;
      cur.orders = merged;
      return true;
    }, { quiet: true });
    const fresh = userRecord(ensureSeed(load()));
    if (!fresh || document.getElementById("appView")?.hidden) return;
    syncInviteBindCard();
    if (ordersTableSignature(fresh.orders) === before) return;
    paintOrdersBody(fresh.orders);
  });
}

function methodLabel(m) {
  const map = {
    redeem: t("rt.order.redeemShort"),
    admin_credit: t("rt.order.admin"),
    stripe: "Stripe",
    opcpay: "OPCPay",
    first_topup_bonus: t("rt.order.firstBonus"),
    invitee_first_topup: t("rt.order.inviteeBonus"),
    invite_reward: t("rt.order.inviteReward"),
    checkin_bonus: "簽到獎勵",
    first_call_bonus: "首呼獎勵",
    comeback_30d: "回歸禮遇",
    winback_30d: "回歸禮遇",
    community_points: "社群積分",
  };
  return map[m] || m;
}

function inviteConsoleUrl(code) {
  const origin = location.origin;
  const trimmed = String(code || "").trim();
  if (!trimmed) return `${origin}/console/`;
  return `${origin}/console/?invite=${encodeURIComponent(trimmed)}`;
}

function paintInviteLadder() {
  const ladder = document.getElementById("inviteLadder");
  if (!ladder) return;
  const syncing = INVITE_SUMMARY.sync_state === "syncing" || INVITE_SUMMARY.loading;
  const count = Number(INVITE_SUMMARY.success_count) || 0;
  const nextNeed = [3, 5, 10].find((need) => count < need) || 0;
  ladder.querySelectorAll("[data-invite-tier]").forEach((el) => {
    const need = Number(el.getAttribute("data-invite-tier"));
    const reached = !syncing && count >= need;
    el.classList.toggle("is-reached", reached);
    el.classList.toggle("is-next", !syncing && !reached && need === nextNeed);
  });
}

/** Paint #overview compact Invite Rewards card & #invite full flat page. */
function renderInvitePanel() {
  const isDisabled = INVITE_PROGRAM.inviteLadderUiEnabled === false;
  const ovMount = document.getElementById("overviewInviteMount");
  if (ovMount) {
    if (isDisabled) {
      ovMount.hidden = true;
    } else {
      ovMount.hidden = false;
      renderOverviewInviteCard(ovMount, INVITE_SUMMARY, {
        onOpenInvite: () => {
          setTab("invite");
          location.hash = "invite";
        },
        onClaimed: () => {
          void refreshInviteSummary();
          void refreshFromApi().then(() => render()).catch(() => {});
        },
        onFlash: (msg) => flash(msg),
      });
    }
  }
  const ctrl = ensureInvitePageCtrl();
  if (ctrl) {
    ctrl.update(INVITE_SUMMARY, { isDisabled });
  }
}

/** @deprecated Use renderInvitePanel — kept name for paint() call sites. */
function renderInvite(_user) {
  renderInvitePanel();
}

function renderSettings(user) {
  const emailEl = document.getElementById("setEmail");
  const userEl = document.getElementById("setUsername");
  if (emailEl) emailEl.value = user.email || "";
  if (userEl) userEl.value = user.username || "";
  const uid = String(user?.id || "");
  if (uid && emailPrefsLoadedFor !== uid) {
    emailPrefsLoadedFor = uid;
    void (async () => {
      const sec = document.getElementById("emailPrefsSection");
      if (!sec) return;
      const res = await fetchEmailPreferences();
      if (!res || res.unavailable) {
        sec.hidden = true;
        return;
      }
      sec.hidden = false;
      const p = res.preferences || res;
      const setCheck = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.checked = Boolean(v);
      };
      setCheck("prefMarketing", p.marketing_opt_in ?? p.marketing ?? true);
      setCheck("prefChangelog", p.changelog_opt_in ?? p.changelog ?? true);
      setCheck("prefLowBalance", p.low_balance_opt_in ?? p.low_balance ?? true);
      setCheck("prefTicketReply", p.ticket_reply_opt_in ?? p.ticket_reply ?? true);
    })();
  }
}

/** @type {{ email: string } | null} */
let pendingEmailChange = null;

function openEmailChangeModal() {
  const modal = document.getElementById("emailChangeModal");
  if (!modal) return;
  pendingEmailChange = null;
  const req = document.getElementById("emailChangeRequestForm");
  const conf = document.getElementById("emailChangeConfirmForm");
  if (req) req.hidden = false;
  if (conf) conf.hidden = true;
  const neu = document.getElementById("emailChangeNew");
  const code = document.getElementById("emailChangeCode");
  if (neu) neu.value = "";
  if (code) code.value = "";
  const hint = document.getElementById("emailChangeMockHint");
  if (hint) {
    hint.hidden = true;
    hint.textContent = "";
  }
  const sent = document.getElementById("emailChangeSentTo");
  if (sent) {
    sent.hidden = true;
    sent.textContent = "";
  }
  revealConsoleModal(modal);
  neu?.focus?.();
}

function closeEmailChangeModal() {
  const modal = document.getElementById("emailChangeModal");
  concealConsoleModal(modal);
  pendingEmailChange = null;
}

function showEmailChangeConfirmStep(email, mockCode) {
  pendingEmailChange = { email };
  const req = document.getElementById("emailChangeRequestForm");
  const conf = document.getElementById("emailChangeConfirmForm");
  if (req) req.hidden = true;
  if (conf) conf.hidden = false;
  const sent = document.getElementById("emailChangeSentTo");
  if (sent) {
    sent.hidden = false;
    sent.textContent = t("rt.verify.sentTo", { email });
  }
  const hint = document.getElementById("emailChangeMockHint");
  if (hint) {
    if (mockCode) {
      hint.hidden = false;
      hint.textContent = t("rt.verify.mock", { code: mockCode });
    } else {
      hint.hidden = true;
      hint.textContent = "";
    }
  }
  document.getElementById("emailChangeCode")?.focus();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clearSessionChipTimers() {
  if (sessionChipHideTimer) {
    clearTimeout(sessionChipHideTimer);
    sessionChipHideTimer = null;
  }
}

function hideSessionStatusChip() {
  clearSessionChipTimers();
  const banner = document.getElementById("welcomeBanner");
  const sessionChip = document.getElementById("sessionChip");
  if (banner && !banner.hidden) {
    banner.classList.add("is-hiding");
    window.setTimeout(() => {
      banner.hidden = true;
      banner.classList.remove("is-hiding");
    }, 340);
  }
  if (sessionChip && !sessionChip.hidden) {
    sessionChip.classList.add("is-hiding");
    window.setTimeout(() => {
      sessionChip.hidden = true;
      sessionChip.classList.remove("is-hiding");
    }, 300);
  }
}

function scheduleSessionStatusChip(userKey) {
  const banner = document.getElementById("welcomeBanner");
  const sessionChip = document.getElementById("sessionChip");
  if (!banner || !sessionChip) return;

  if (sessionChipShownForUser !== userKey) {
    sessionChipShownForUser = userKey;
    clearSessionChipTimers();
    banner.hidden = false;
    banner.classList.remove("is-hiding");
    sessionChip.hidden = false;
    sessionChip.classList.remove("is-hiding");
    sessionChipHideTimer = setTimeout(() => {
      hideSessionStatusChip();
    }, 4000);
  }
}

function render() {
  const state = ensureSeed(load());
  const user = userRecord(state);
  const authView = document.getElementById("authView");
  const appView = document.getElementById("appView");
  const sessionChip = document.getElementById("sessionChip");
  const logoutBtn = document.getElementById("logoutBtn");

  const userBar = document.getElementById("consoleUserBar");
  const userNameEl = document.getElementById("consoleUserName");

  if (!user) {
    document.body.classList.remove("is-authed");
    document.body.classList.add("is-guest");
    const guestCommunity = isCommunityHash() && !guestCommunityForceAuth;
    document.body.classList.toggle("is-guest-community", guestCommunity);
    const guestView = document.getElementById("communityGuestView");
    authView.hidden = guestCommunity;
    appView.hidden = true;
    appView.classList.remove("is-entering");
    if (guestView) guestView.hidden = !guestCommunity;
    const hero = document.getElementById("consoleHero");
    if (hero) hero.hidden = guestCommunity;
    if (guestCommunity) mountGuestCommunity();
    else teardownGuestCommunity();
    sessionChip.hidden = true;
    sessionChip.classList.remove("is-hiding");
    logoutBtn.hidden = true;
    if (userBar) userBar.hidden = true;
    if (userNameEl) userNameEl.textContent = "";
    clearSessionChipTimers();
    sessionChipShownForUser = null;
    const banner = document.getElementById("welcomeBanner");
    if (banner) {
      banner.hidden = true;
      banner.classList.remove("is-hiding");
      banner.textContent = "";
    }
    document.getElementById("consoleHero")?.classList.remove("is-app");
    teardownV6Modules();
    return;
  }

  guestCommunityForceAuth = false;
  document.body.classList.add("is-authed");
  document.body.classList.remove("is-guest");
  document.body.classList.remove("is-guest-community");
  const guestViewAuthed = document.getElementById("communityGuestView");
  if (guestViewAuthed) guestViewAuthed.hidden = true;
  teardownGuestCommunity();
  const heroAuthed = document.getElementById("consoleHero");
  if (heroAuthed) heroAuthed.hidden = false;
  wireV7Chrome();
  authView.hidden = true;
  const enteringApp = Boolean(appView?.hidden);
  appView.hidden = false;
  if (enteringApp && appView) {
    appView.classList.remove("is-entering");
    void appView.offsetWidth;
    appView.classList.add("is-entering");
  }
  logoutBtn.hidden = false;
  const displayName = String(user.username || user.email || "").trim();
  if (userBar && userNameEl) {
    userNameEl.textContent = displayName || "—";
    userBar.hidden = !displayName;
    userBar.title = displayName ? t("rt.account.current", { name: displayName }) : "";
  }
  document.getElementById("consoleHero")?.classList.add("is-app");
  document.getElementById("sessionEmail").textContent = displayName;
  const verifiedNote = user.emailVerified ? "" : t("rt.account.unverified");
  const welcomeBanner = document.getElementById("welcomeBanner");
  welcomeBanner.textContent =
    t("rt.lead.signedIn", { name: displayName || "—", model: PUBLIC_MODELS.join(" / "), verified: verifiedNote, api: BASE_URL });
  scheduleSessionStatusChip(String(user.id || user.email || user.username || "user"));

  const verifyBanner = document.getElementById("verifyGateBanner");
  if (verifyBanner) verifyBanner.hidden = true;

  ensureV6ModulesMounted(user);
  renderFirstCallOnboarding(user);
  renderDash(user);
  renderQuick(user);
  keysCtrl?.update?.();
  renderUsage(user);
  renderCredits(user, { hydrate: true });
  renderInvite(user);
  renderSettings(user);
  if (loadApiSession()) void refreshWelcomeOnboarding();

  const hash = normalizeTab((location.hash || "").replace("#", ""));
  // Never re-trigger panel enter animation on routine paints.
  if (location.hash) setTab(hash, { animate: false });
}

function teardownGuestCommunity() {
  try { communityGuestCtrl?.destroy?.(); } catch { /* ignore */ }
  communityGuestCtrl = null;
}

function mountGuestCommunity() {
  const mount = document.getElementById("communityGuestMount");
  if (!mount) return;
  if (communityGuestCtrl) {
    void communityGuestCtrl.openFromHash?.();
    return;
  }
  communityGuestCtrl = mountCommunityPanel(mount, {
    signedIn: false,
    onNeedLogin: () => {
      guestCommunityForceAuth = true;
      render();
      try {
        history.replaceState(null, "", "/console/?auth=login#community");
      } catch {
        /* ignore */
      }
    },
  });
}

/**
 * Live poll paint — update balance/usage/credits only.
 * Skips keys/invite/check-in/support rebuilds and delegates #usage safely to usageWorkbenchCtrl.
 */
function paintLive() {
  const state = ensureSeed(load());
  const user = userRecord(state);
  if (!user) return;
  const authView = document.getElementById("authView");
  const appView = document.getElementById("appView");
  if (!appView || appView.hidden) return;
  if (authView) authView.hidden = true;
  renderDash(user);
  renderUsage(user);
  void usageWorkbenchCtrl?.refresh?.();
  void savingsProofCtrl?.refresh?.();
  renderCredits(user, { hydrate: false });
  // Soft-update keys workbench without disrupting open menus/dialogs.
  keysCtrl?.update?.();
}

function withUser(mutator, { quiet = false } = {}) {
  const state = ensureSeed(load());
  const user = userRecord(state);
  if (!user) return;
  const result = mutator(user, state);
  save(state);
  if (quiet) return result;
  if (result === false) return result;
  render();
  return result;
}

/**
 * Invite ladder rewards settle server-side; refresh three-slot summary after PAID.
 */
async function maybeGrantInviteReward(_invitee, _state) {
  await refreshInviteSummary();
}

function bind() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.body.classList.add("cd-shell-motion-ready");
    });
  });
  document.querySelectorAll("[data-console-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.getAttribute("data-console-tab")));
  });
  window.addEventListener("hashchange", () => {
    if (document.body.classList.contains("is-authed")) {
      setTab((location.hash || "").replace("#", ""), { animate: false });
      return;
    }
    render();
  });
  document.querySelectorAll("[data-cd-invite-poster], #cdInvitePosterZoom").forEach((el) => el.remove());

  document.getElementById("signupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("signupError", "");
    showAuthPanel("signup", { pin: true });
    const panel = document.getElementById("signupForm");
    const submitBtn = panel?.querySelector('button[type="submit"]');
    if (submitBtn?.disabled || signupInFlight) return;
    const turnstileToken = readCaptchaToken(panel);
    if (!captchaRequiredOk(panel)) {
      showAuthError("signupError", t("rt.flash.captcha"));
      return;
    }
    const rate = checkClientRateLimit("signup");
    if (!rate.ok) {
      showAuthError("signupError", t("rt.flash.rate", { n: Math.ceil(rate.retryAfterMs / 1000) }));
      return;
    }
    const email = document.getElementById("signupEmail").value.trim().toLowerCase();
    const username = document.getElementById("signupUser").value.trim().toLowerCase();
    const pass = document.getElementById("signupPass").value;
    const pass2 = document.getElementById("signupPass2").value;
    if (!/^[a-z0-9_\-.]{3,20}$/i.test(username)) {
      showAuthError("signupError", t("rt.flash.username"));
      return;
    }
    const unameState = getUsernameCheckState();
    if (
      unameState.available === false &&
      unameState.username === username &&
      unameState.reason === "taken"
    ) {
      showAuthError("signupError", t("auth.username.taken"));
      return;
    }
    if (passwordStrength(pass) === "weak") {
      showAuthError("signupError", t("rt.flash.pw.weak"));
      return;
    }
    if (pass !== pass2) {
      showAuthError("signupError", t("rt.flash.pw.mismatch"));
      return;
    }
    const aff = (document.getElementById("signupReferral")?.value || "").trim();
    const cap = captchaPayload(panel);
    signupInFlight = true;
    if (submitBtn) submitBtn.disabled = true;
    // Persist BEFORE mail await — mobile users often background the tab for OTP;
    // sessionStorage-only was wiped → false「找不到待驗證註冊資料」on confirm.
    savePendingRegister({
      username,
      password: pass,
      email,
      aff_code: aff || undefined,
      turnstile: turnstileForNewApi(panel),
    });
    const stateEarly = ensureSeed(load());
    stateEarly.pendingVerify = username;
    stateEarly.session = null;
    stateEarly.liveUser = null;
    save(stateEarly);
    document.getElementById("verifyEmailOut").textContent = email;
    try {
      const mailed = await sendAuthMail({
        kind: "verify_email",
        to: email,
        captcha_kind: cap.captcha_kind,
        turnstileToken: cap.turnstileToken || turnstileToken,
        slideTicket: cap.slideTicket,
      });
      if (!mailed.ok) {
        if (mailed.error === "otp_cooldown" || mailed.error === "rate_limited") {
          // Still open verify — a prior code may be valid; pending is already saved.
          showAuthPanel("verify", { pin: true });
          const n = mailed.retryAfterSec || otpCooldownSec();
          flash(
            mailed.error === "rate_limited"
              ? t("rt.flash.rate", { n })
              : t("rt.flash.wait.send", { n })
          );
          applyCooldownToButton(
            document.getElementById("resendVerifyBtn"),
            n,
            t("auth.resend")
          );
          return;
        }
        // API-164: do not fall back to captcha-free /api/verification.
        throw new Error(mailed.error || "send_failed");
      } else {
        applyCooldownToButton(
          document.getElementById("resendVerifyBtn"),
          mailed.retryAfterSec || otpCooldownSec(),
          t("auth.resend")
        );
      }
      // Re-save after mail (turnstile may have rotated) without dropping password.
      savePendingRegister({
        username,
        password: pass,
        email,
        aff_code: aff || undefined,
        turnstile: turnstileForNewApi(panel),
      });
      setVerifyHint({ mock: false, code: null });
      resetCaptcha(panel);
      showAuthPanel("verify", { pin: true });
      flash(t("rt.flash.verify.sent"));
    } catch (err) {
      // Keep pending so user can still open verify / retry without retyping.
      showAuthError("signupError", t("rt.flash.verify.sendFail", { err: err.message || "unknown" }));
      resetCaptcha(panel);
      hydrateSignupFormFromPending();
      showAuthPanel("signup", { pin: true });
    } finally {
      signupInFlight = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("authError", "");
    // Pin login so a stale ?auth=signup never flips the panel mid-submit.
    showAuthPanel("login", { pin: true });
    const panel = document.getElementById("loginForm");
    const submitBtn = panel?.querySelector('button[type="submit"]');
    if (submitBtn?.disabled || loginInFlight) return;
    if (!captchaRequiredOk(panel)) {
      showAuthError("authError", t("rt.flash.captcha"));
      return;
    }
    const rate = checkClientRateLimit("login");
    if (!rate.ok) {
      showAuthError("authError", t("rt.flash.login.rate", { n: Math.ceil(rate.retryAfterMs / 1000) }));
      return;
    }
    const username = document.getElementById("loginUser").value.trim().toLowerCase();
    const pass = document.getElementById("loginPass").value;
    loginInFlight = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      await loginUser({ username, password: pass, turnstile: turnstileForNewApi(panel) });
      clearClientRateLimit("login");
      const user = await refreshFromApi();
      resetCaptcha(panel);
      try {
        await bindPaySession(user);
      } catch {
        /* pay session optional at login */
      }
      render();
      setTab("dash");
      flash(t("rt.flash.login.ok"));
    } catch (err) {
      showAuthPanel("login", { pin: true });
      showAuthError("authError", err.message || t("rt.flash.login.bad"));
      resetCaptcha(panel);
    } finally {
      loginInFlight = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("forgotForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("forgotError", "");
    document.getElementById("forgotOk").hidden = true;
    const panel = document.getElementById("forgotForm");
    const turnstileToken = readCaptchaToken(panel);
    if (!captchaRequiredOk(panel)) {
      showAuthError("forgotError", t("rt.flash.captcha"));
      return;
    }
    const rate = checkClientRateLimit("forgot");
    if (!rate.ok) {
      showAuthError("forgotError", t("rt.flash.req.rate", { n: Math.ceil(rate.retryAfterMs / 1000) }));
      return;
    }
    const email = document.getElementById("forgotEmail").value.trim().toLowerCase();
    const cap = captchaPayload(panel);
    const submitBtn = panel.querySelector('button[type="submit"]');
    try {
      const mailed = await sendAuthMail({
        kind: "password_reset",
        to: email,
        captcha_kind: cap.captcha_kind,
        turnstileToken: cap.turnstileToken || turnstileToken,
        slideTicket: cap.slideTicket,
      });
      if (!mailed.ok) {
        if (mailed.error === "otp_cooldown" || mailed.error === "rate_limited") {
          const n = mailed.retryAfterSec || otpCooldownSec();
          showAuthError(
            "forgotError",
            mailed.error === "rate_limited"
              ? t("rt.flash.rate", { n })
              : t("rt.flash.wait.reset", { n })
          );
          applyCooldownToButton(submitBtn, n, t("rt.flash.reset.send"));
          return;
        }
        // API-164: stay on /api/auth/send-reset — no captcha-free fallback.
        throw new Error(mailed.error || "send_failed");
      } else {
        applyCooldownToButton(
          submitBtn,
          mailed.retryAfterSec || otpCooldownSec(),
          t("rt.flash.reset.send")
        );
      }
    } catch (err) {
      showAuthError("forgotError", t("rt.flash.reset.fail", { err: err.message || "unknown" }));
      resetCaptcha(panel);
      return;
    }
    const ok = document.getElementById("forgotOk");
    ok.hidden = false;
    ok.textContent =
      t("rt.flash.reset.ok");
    resetCaptcha(panel);
  });

  document.getElementById("verifyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("verifyError", "");
    showAuthPanel("verify", { pin: true });
    const verifyPanel = document.getElementById("verifyForm");
    const verifyBtn = verifyPanel?.querySelector('button[type="submit"]');
    if (verifyBtn?.disabled || verifyInFlight) return;
    // New API emails 6-char alphanumeric OTPs (e.g. 4f9cde); normalize case.
    const codeEl = document.getElementById("verifyCode");
    const code = String(codeEl?.value || "")
      .trim()
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 6)
      .toLowerCase();
    if (codeEl) codeEl.value = code;
    if (!/^[a-z0-9]{6}$/.test(code)) {
      showAuthError("verifyError", t("rt.flash.verify.needCode"));
      return;
    }
    const pending = resolvePendingRegister();
    if (!pending?.username || !pending?.password || !pending?.email) {
      hydrateSignupFormFromPending();
      showAuthPanel("signup", { pin: true });
      showAuthError("signupError", t("rt.flash.verify.noPending"));
      showAuthError("verifyError", t("rt.flash.verify.noPending"));
      return;
    }
    // Ensure storage layers are warm before the (slow) register round-trip.
    savePendingRegister(pending);
    verifyInFlight = true;
    if (verifyBtn) verifyBtn.disabled = true;
    try {
      await registerUser({
        username: pending.username,
        password: pending.password,
        email: pending.email,
        verification_code: code,
        aff_code: pending.aff_code,
        turnstile: pending.turnstile,
      });
      await loginUser({
        username: pending.username,
        password: pending.password,
      });
      // Soft edge (API-166): new account should only keep this session.
      await revokeOtherSessions();
      savePendingRegister(null);
      const state = ensureSeed(load());
      state.pendingVerify = null;
      save(state);
      const user = await refreshFromApi();
  let splitAfterReg = null;
      try {
        await bindPaySession(user);
        const wc = await claimWelcomeCredit();
        if (wc?.welcome_split?.enabled || wc?.welcome_split?.enrolled) {
          splitAfterReg = wc.welcome_split;
        }
      } catch {
        /* optional — register path already grants; this is idempotent retry */
      }
      // Re-read balance after welcome credit settles.
      try {
        await refreshFromApi();
      } catch {
        /* ignore */
      }
      await refreshWelcomeOnboarding({ force: true });
      render();
      setTab("quick");
      if (splitAfterReg || welcomeOnboarding?.enrolled) {
        const sp = welcomeOnboarding?.enrolled ? welcomeOnboarding : splitAfterReg;
        const imm = sp.immediate_deep ?? 1;
        const bonus = sp.bonus_deep ?? 2;
        const total = sp.total_deep ?? Math.round((imm + bonus) * 100) / 100;
        flash(fcText("registerToast", { imm, bonus, total }), 9000);
      } else {
        flash(t("rt.flash.register.ok", { welcome: welcomeDeep }));
      }
    } catch (err) {
      // Keep pending for retries — never clear on wrong OTP / network.
      savePendingRegister(pending);
      showAuthPanel("verify", { pin: true });
      showAuthError("verifyError", err.message || t("rt.flash.verify.bad"));
    } finally {
      verifyInFlight = false;
      if (verifyBtn) verifyBtn.disabled = false;
    }
  });

  document.getElementById("resendVerifyBtn").addEventListener("click", async () => {
    const pending = resolvePendingRegister();
    const btn = document.getElementById("resendVerifyBtn");
    if (!pending?.email) {
      hydrateSignupFormFromPending();
      showAuthPanel("signup", { pin: true });
      flash(t("rt.flash.verify.noEmail"));
      return;
    }
    try {
      // API-164: stay on /api/auth/* — never fall back to captcha-free /api/verification.
      const mailed = await sendAuthMail({
        kind: "verify_email",
        to: pending.email,
        purpose: "resend_verify",
      });
      if (!mailed.ok) {
        if (mailed.error === "otp_cooldown" || mailed.error === "rate_limited") {
          const n = mailed.retryAfterSec || otpCooldownSec();
          applyCooldownToButton(btn, n, t("auth.resend"));
          flash(
            mailed.error === "rate_limited"
              ? t("rt.flash.rate", { n })
              : t("rt.flash.wait.resend", { n })
          );
          return;
        }
        if (
          mailed.error === "captcha_failed" ||
          mailed.error === "missing_captcha" ||
          mailed.error === "missing_slide_ticket"
        ) {
          // Grant expired (e.g. sidecar restart) — return to signup for a fresh captcha send.
          hydrateSignupFormFromPending();
          showAuthPanel("signup", { pin: true });
          flash(t("rt.flash.captcha"));
          return;
        }
        flash(t("rt.flash.resend.fail", { err: mailed.error || "send_failed" }));
        return;
      }
      setVerifyHint({ mock: false, code: null });
      applyCooldownToButton(btn, mailed?.retryAfterSec || otpCooldownSec(), t("auth.resend"));
      flash(t("rt.flash.resend.ok"));
    } catch (err) {
      flash(t("rt.flash.resend.fail", { err: err.message || "unknown" }));
    }
  });

  document.getElementById("logoutBtn").addEventListener("click", async () => {
    stopOpcPoll();
    clearPendingPollJob();
    closePayModal();
    setOpcStatus("", false);
    lastPendingSyncAt = 0;
    try {
      await logoutUser();
    } catch {
      clearApiSession();
    }
    await clearPaySession();
    const state = ensureSeed(load());
    state.session = null;
    state.liveUser = null;
    save(state);
    chartsDidAnimate = false;
    hideChartTooltip();
    render();
  });

  // Legacy keyForm / keyList replaced by mountKeysWorkbench (keys-v2-01).

  async function createQuickstartKey() {
    if (quickKeyInFlight) return;
    const state = ensureSeed(load());
    const user = userRecord(state);
    if (!user) return;
    if (!requireVerified(user)) {
      flash(t("rt.flash.email.verifyKeys"));
      return;
    }
    const quickBtns = [
      document.getElementById("quickCreateKey"),
      document.getElementById("quickCreateKeyDsh"),
      document.getElementById("quickCreateKeyOpencode"),
      document.getElementById("quickCreateKeyWorkbuddy"),
      document.getElementById("quickCreateKeyMain"),
      document.getElementById("firstUseCreateKey"),
    ].filter(Boolean);
    quickKeyInFlight = true;
    quickBtns.forEach((b) => {
      b.disabled = true;
    });
    try {
      const created = await createTokenWithKey({
        name: "quickstart",
        remain_quota: usdToQuota(20),
        unlimited_quota: false,
        idempotent: true,
      });
      await refreshFromApi();
      if (created.key) {
        lastRevealedQuickKey = created.key;
        navigator.clipboard?.writeText(created.key).catch(() => {});
      }
      flash(t("rt.flash.quick.ok"));
      render();
      if (quickView === "chooser") setTab("quick");
    } catch (err) {
      flash(t("rt.flash.quick.fail", { err: err.message || "error" }));
      try {
        await refreshFromApi();
        render();
      } catch {
        /* ignore */
      }
    } finally {
      quickKeyInFlight = false;
      quickBtns.forEach((b) => {
        b.disabled = false;
      });
    }
  }

  document.getElementById("quickCreateKey")?.addEventListener("click", () => {
    createQuickstartKey();
  });
  document.getElementById("quickCreateKeyDsh")?.addEventListener("click", () => {
    createQuickstartKey();
  });
  document.getElementById("quickCreateKeyOpencode")?.addEventListener("click", () => {
    createQuickstartKey();
  });
  document.getElementById("quickCreateKeyWorkbuddy")?.addEventListener("click", () => {
    createQuickstartKey();
  });

  document.getElementById("quickPickNormal")?.addEventListener("click", () => {
    setQuickView("normal");
  });
  document.getElementById("quickCreateKeyMain")?.addEventListener("click", () => {
    createQuickstartKey();
  });
  document.getElementById("firstUseCreateKey")?.addEventListener("click", () => {
    createQuickstartKey();
  });
  document.getElementById("firstUseOpenDash")?.addEventListener("click", () => {
    setTab("dash");
  });
  document.querySelectorAll("[data-quick-model-opt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      quickModel = btn.getAttribute("data-quick-model-opt") || "deepseek-v4.1-flash";
      document.querySelectorAll("[data-quick-model-opt]").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      renderQuick(userRecord(ensureSeed(load())) || {});
    });
  });
  document.querySelectorAll("[data-quick-snippet-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-quick-snippet-tab");
      document.querySelectorAll("[data-quick-snippet-tab]").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      document.querySelectorAll("[data-quick-snippet-panel]").forEach((p) => {
        p.hidden = p.getAttribute("data-quick-snippet-panel") !== target;
      });
    });
  });
  document.getElementById("billingInviteBindForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("billingInviteBindCode");
    const statusEl = document.getElementById("billingInviteBindStatus");
    const btn = document.getElementById("billingInviteBindBtn");
    const code = String(input?.value || "").trim();
    if (!code) return;
    if (btn) btn.disabled = true;
    try {
      const dev = (() => { try { return localStorage.getItem("cachedeep-device-id-v1") || ""; } catch { return ""; } })();
      await bindInviteCode({ code, deviceId: dev });
      inviteBoundDismissed = true;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = "cd-ck-status is-ok";
        statusEl.textContent = "已成功綁定邀請碼。";
      }
      setTimeout(() => {
        const card = document.getElementById("billingInviteBindCard");
        if (card) card.hidden = true;
      }, 1500);
    } catch (err) {
      const msg = err?.body?.error?.message || err?.body?.message || err?.message || "綁定失敗";
      if (err?.status === 409) inviteBoundDismissed = true;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = "cd-ck-status is-err";
        statusEl.textContent = msg;
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById("emailPrefsForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const statusEl = document.getElementById("emailPrefsStatus");
    const btn = document.getElementById("emailPrefsSaveBtn");
    if (btn) btn.disabled = true;
    try {
      await saveEmailPreferences({
        marketing_opt_in: Boolean(document.getElementById("prefMarketing")?.checked),
        changelog_opt_in: Boolean(document.getElementById("prefChangelog")?.checked),
        low_balance_opt_in: Boolean(document.getElementById("prefLowBalance")?.checked),
        ticket_reply_opt_in: Boolean(document.getElementById("prefTicketReply")?.checked),
      });
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = "cd-ck-status is-ok";
        statusEl.textContent = "通知偏好已儲存。";
      }
    } catch {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = "cd-ck-status is-err";
        statusEl.textContent = "儲存失敗，請稍後再試。";
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  // v6 Dual-Theme Rocker (Obsidian Dark <-> Warm Paper Light)
  {
    const syncRockers = (theme) => {
      document.querySelectorAll("[data-cd-theme-toggle]").forEach((btn) => {
        btn.setAttribute("aria-checked", theme === "light" ? "true" : "false");
      });
    };
    const cur = document.documentElement.getAttribute("data-cd-theme") || "dark";
    syncRockers(cur);
    document.querySelectorAll("[data-cd-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const now = document.documentElement.getAttribute("data-cd-theme") === "light" ? "dark" : "light";
        document.documentElement.classList.add("cd-theme-switching");
        document.documentElement.setAttribute("data-cd-theme", now);
        try { localStorage.setItem("cachedeep-next-theme", now); } catch { /* ignore */ }
        syncRockers(now);
        void document.documentElement.offsetHeight;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => document.documentElement.classList.remove("cd-theme-switching"));
        });
      });
    });
  }
  document.getElementById("quickPickDsh")?.addEventListener("click", () => {
    setQuickView("dsh");
  });
  document.getElementById("quickPickOpencode")?.addEventListener("click", () => {
    setQuickView("opencode");
  });
  document.getElementById("quickPickWorkbuddy")?.addEventListener("click", () => {
    setQuickView("workbuddy");
  });
  document.querySelectorAll("[data-quick-back]").forEach((btn) => {
    btn.addEventListener("click", () => setQuickView("chooser"));
  });

  // Legacy #keyList click handler replaced by mountKeysWorkbench (keys-v2-01).

  document.getElementById("redeemForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = document.getElementById("redeemCode").value;
    const submitBtn = document.getElementById("redeemSubmitBtn");
    const state = ensureSeed(load());
    const user = userRecord(state);
    if (!user || !loadApiSession()) {
      flashRedeem(t("rt.flash.login.required"), "err");
      return;
    }
    if (!requireVerified(user)) {
      flashRedeem(t("rt.flash.email.verifyRedeem"), "err");
      return;
    }
    const trimmedCode = String(code || "").trim();
    if (!trimmedCode) {
      flashRedeem(t("rt.flash.redeem.empty"), "err");
      return;
    }
    // Shared promo first (sidecar); unknown → New API one-shot hex topup.
    // Never silent-catch pay-session failures into New API (false「請先登入」/ empty result).
    const payUser = {
      userId: user.id,
      username: user.username || user.email,
    };
    if (submitBtn) submitBtn.disabled = true;
    flashRedeem(t("rt.flash.redeem.busy"), "pending");
    let res;
    try {
      await ensurePaySession(payUser);
      let promoRes = await redeemSharedPromo(trimmedCode);
      // Pay cookie race / stale cookie: re-bind session once, then retry redeem.
      if (
        !promoRes.ok &&
        (promoRes.code === "login_required" ||
          promoRes.code === "no_session" ||
          promoRes.status === 401)
      ) {
        await ensurePaySession(payUser);
        promoRes = await redeemSharedPromo(trimmedCode);
      }
      if (promoRes.ok) {
        res = promoRes;
      } else if (promoRes.code === "not_promo" || promoRes.status === 404) {
        res = await redeemTopupCode(trimmedCode);
      } else {
        flashRedeem(
          promoRes.error ||
            promoRedeemErrorMessage(promoRes.code, t("rt.flash.redeem.fail")),
          "err"
        );
        return;
      }
    } catch (err) {
      const errCode = err?.body?.error || err?.message || "";
      // Session bind failed — do not pretend this is a New API hex code.
      flashRedeem(
        promoRedeemErrorMessage(
          errCode,
          err?.message || t("rt.flash.pay.session")
        ),
        "err"
      );
      return;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
    if (!res.ok) {
      flashRedeem(res.error || t("rt.flash.redeem.fail"), "err");
      return;
    }
    document.getElementById("redeemCode").value = "";
    const localOrder = redeemOrderFromResult(trimmedCode, res, user.id);
    try {
      if (res.source !== "promo") {
        await ensurePaySession({
          userId: user.id,
          username: user.username || user.email,
        });
        await recordRedeemOrder({
          code: trimmedCode,
          creditUsd: Number(res.credit) || 0,
          deep: localOrder.deep,
          quota: res.quota,
        });
      }
    } catch {
      // Local order still persists in liveUser.orders.
    }
    try {
      const next = await refreshFromApi();
      if (next) {
        next.redeemHistory = next.redeemHistory || [];
        next.redeemHistory.unshift({
          code: trimmedCode,
          at: localOrder.createdAt,
          credit: res.credit,
        });
        next.orders = mergeOrders(next.orders || [], [localOrder]);
        next.firstTopupUsd = Math.max(next.firstTopupUsd || 0, res.credit);
        const st = ensureSeed(load());
        st.liveUser = next;
        save(st);
        await maybeGrantInviteReward(next, st);
        await mergeOrdersFromSidecar(next);
        st.liveUser = next;
        save(st);
      } else {
        withUser((u) => {
          u.orders = mergeOrders(u.orders || [], [localOrder]);
          u.redeemHistory = u.redeemHistory || [];
          u.redeemHistory.unshift({
            code: trimmedCode,
            at: localOrder.createdAt,
            credit: res.credit,
          });
          return true;
        });
      }
      render();
      // Re-apply after render — status node is outside re-rendered tables but keep sticky.
      flashRedeem(t("rt.flash.redeem.ok", { deep: formatDeep(res.credit) }), "ok");
    } catch (err) {
      withUser((u) => {
        u.orders = mergeOrders(u.orders || [], [localOrder]);
        return true;
      });
      render();
      flashRedeem(
        t("rt.flash.redeem.balanceFail", { err: err.message || err }),
        "err"
      );
    }
  });

  document.getElementById("welcomeBanner")?.addEventListener("click", () => {
    hideSessionStatusChip();
  });

  document.querySelectorAll("[data-offer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectOffer(btn.getAttribute("data-offer"));
    });
  });
  document.querySelectorAll("[data-offer-reset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      resetOfferChoice();
    });
  });

  document.getElementById("passPackages")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pass-sku]");
    if (!btn) return;
    selectedPassSku = btn.getAttribute("data-pass-sku");
    paintPassPacks();
    syncPassBuyBtn();
  });

  document.getElementById("passBuyBtn")?.addEventListener("click", async () => {
    const pack = passLivePacks.find((p) => p.skuId === selectedPassSku);
    const btn = document.getElementById("passBuyBtn");
    if (!pack || !btn) {
      flash(t("console.pass.pick"));
      return;
    }
    if (btn.disabled || btn.classList.contains("is-busy")) return;
    setPayBuyBusy(btn, true);
    let checkoutSeq = 0;
    try {
      const state = ensureSeed(load());
      const user = userRecord(state);
      if (!user) return;
      if (!requireVerified(user)) {
        flash(t("rt.flash.email.verifyTopup"));
        return;
      }
      const summary = `${passSellName(pack)} · ¥${formatPassCny(pack.cny)}`;
      checkoutSeq = beginPayCheckout(summary);
      setPassStatus(t("rt.pay.modal.creating"), true);
      await bindPaySession(user);
      const purchase = await startPassPurchase({ skuId: pack.skuId });
      try {
        sessionStorage.setItem("cd_pass_pending", purchase.idempotencyKey);
      } catch {
        /* ignore */
      }
      if (!payCheckoutStillOpen(checkoutSeq)) {
        clearClosedPayCheckoutStatus("pass");
        return;
      }
      setPassStatus(t("rt.flash.alipay.waiting"), true);
      openPayModal({
        purchaseUrl: purchase.purchaseUrl,
        purchaseQrCode: purchase.purchaseQrCode,
        cny: purchase.grossCny ?? pack.cny,
        summary: `${pack.name} · ¥${purchase.grossCny ?? pack.cny}`,
      });
      startPassPoll(purchase.idempotencyKey);
    } catch (err) {
      const message = t("rt.pay.modal.createFail", { err: err.message || "error" });
      // A closed or superseded checkout can still fail later. Do not touch a newer modal.
      if (checkoutSeq && !payCheckoutStillOpen(checkoutSeq)) {
        clearClosedPayCheckoutStatus("pass");
        return;
      }
      flash(message);
      setPassStatus(message, true);
      if (checkoutSeq) showPayModalError(message, err.message || "error");
    } finally {
      setPayBuyBusy(btn, false);
      syncPassBuyBtn();
    }
  });

  document.getElementById("passBillingSave")?.addEventListener("click", async () => {
    const key = document.getElementById("passBillingKey")?.value || "";
    const mode = document.getElementById("passBillingMode")?.value || "auto";
    try {
      await savePassBillingMode({ tokenKey: key, mode });
      setPassStatus(t("console.pass.billingSaved"), true);
    } catch (err) {
      setPassStatus(err.body?.message || err.message || "error", true);
    }
  });

  document.getElementById("passCards")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pass-activate]");
    if (!btn || btn.disabled) return;
    void activatePocketCard(btn.getAttribute("data-pass-activate"));
  });

  document.getElementById("opcPackages").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-opc-sku]");
    if (!btn) return;
    const skuId = btn.getAttribute("data-opc-sku");
    const pack = opcLivePacks.find((p) => p.skuId === skuId);
    if (!pack) {
      flash(t("rt.flash.pack.stale"));
      return;
    }
    selectPack(skuId);
  });

  document.querySelector(".cd-pay-rails")?.addEventListener("click", (e) => {
    const railBtn = e.target.closest("[data-rail]");
    if (!railBtn || railBtn.disabled) return;
    selectPayRail(railBtn.getAttribute("data-rail"));
  });

  document.getElementById("payContinueBtn")?.addEventListener("click", async () => {
    const skuId = selectedPackSku;
    const pack = opcLivePacks.find((p) => p.skuId === skuId);
    const btn = document.getElementById("payContinueBtn");
    if (!pack || !btn) {
      flash(t("rt.flash.pack.pick"));
      return;
    }
    if (btn.disabled || btn.classList.contains("is-busy")) return;
    setPayBuyBusy(btn, true);
    let checkoutSeq = 0;
    try {
      const state = ensureSeed(load());
      const user = userRecord(state);
      if (!user) return;
      if (!requireVerified(user)) {
        flash(t("rt.flash.email.verifyTopup"));
        return;
      }
      if (selectedPayRail !== "stripe") {
        checkoutSeq = beginPayCheckout(
          t("rt.pay.selected.cny", {
            deep: formatDeep(Number(pack.usdLedger), { digits: 0 }),
            cny: pack.cny,
          })
        );
        setOpcStatus(t("rt.pay.modal.creating"), true);
      }
      await bindPaySession(user);

      if (selectedPayRail === "stripe") {
        if (!stripeConfigured) {
          flash(t("rt.flash.stripe.soon"));
          return;
        }
        const checkout = await startStripeCheckout({
          deep: pack.deep,
          packId: `pack_${pack.deep}`,
          email: user.email || undefined,
        });
        const deep = checkout.deep ?? pack.deep;
        const usd = checkout.usd ?? deepToUsd(deep);
        withUser((u) => {
          u.orders = u.orders || [];
          u.orders.unshift({
            id: `ord_stripe_${checkout.idempotencyKey}`.slice(0, 48),
            method: "stripe",
            amountUsd: usd,
            deep,
            status: "pending",
            createdAt: new Date().toISOString(),
            note: "awaiting_stripe",
            idempotencyKey: checkout.idempotencyKey,
            sessionId: checkout.sessionId,
            packId: checkout.packId,
          });
        });
        flash(t("rt.flash.stripe.going"));
        setOpcStatus(t("rt.flash.stripe.redirect"), true);
        window.location.assign(checkout.url);
        return;
      }

      const purchase = await startOpcPayPurchase({ skuId });
      const deep = purchase.deep ?? pack.deep;
      const usd = deepToUsd(deep);
      withUser((u) => {
        u.orders = u.orders || [];
        u.orders.unshift({
          id: `ord_opc_${purchase.idempotencyKey}`.slice(0, 48),
          method: "opcpay",
          amountUsd: usd,
          deep,
          status: "pending",
          createdAt: new Date().toISOString(),
          note: "awaiting_alipay",
          idempotencyKey: purchase.idempotencyKey,
          skuId,
        });
      });
      if (checkoutSeq && !payCheckoutStillOpen(checkoutSeq)) {
        clearClosedPayCheckoutStatus("deep");
        return;
      }
      flash(t("rt.flash.alipay.wait"));
      setOpcStatus(t("rt.flash.alipay.waiting"), true);
      openPayModal({
        purchaseUrl: purchase.purchaseUrl,
        purchaseQrCode: purchase.purchaseQrCode,
        deep,
        cny: purchase.grossCny ?? pack.cny,
      });
      startOpcPoll({
        idempotencyKey: purchase.idempotencyKey,
        deep,
        expectedUsd: usd,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      const message = t("rt.pay.modal.createFail", { err: err.message || "error" });
      // A closed or superseded checkout can still fail later. Do not touch a newer modal.
      if (checkoutSeq && !payCheckoutStillOpen(checkoutSeq)) {
        clearClosedPayCheckoutStatus("deep");
        return;
      }
      flash(t("rt.flash.topup.fail", { err: err.message || "error" }));
      setOpcStatus(message, true);
      if (checkoutSeq) showPayModalError(message, err.message || "error");
    } finally {
      setPayBuyBusy(btn, false);
      syncPayMethodStep();
    }
  });

  document.getElementById("payModalClose")?.addEventListener("click", () => {
    closePayModal();
  });
  document.getElementById("payModal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closePayModal();
  });
  document.getElementById("payModalOpenHttps")?.addEventListener("click", () => {
    const url = activePayEntry?.httpsUrl;
    if (!url) {
      flash(t("rt.flash.pay.noPage"));
      return;
    }
    // HTTPS Alipay page only — never open alipays:// as a bare browser tab.
    window.open(url, "_blank", "noopener");
  });
  document.getElementById("payModalCopy")?.addEventListener("click", async () => {
    const url = activePayEntry?.httpsUrl || activePayEntry?.deepLink;
    if (!url) {
      flash(t("rt.flash.pay.noLink"));
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      flash(t("rt.flash.pay.linkCopied"));
    } catch {
      flash(url);
    }
  });
  // keyEmptyCta handled inside mountKeysWorkbench.

  document.getElementById("copyInviteBtn")?.addEventListener("click", async () => {
    const btn = document.getElementById("copyInviteBtn");
    if (btn?.disabled) {
      flash(t("rt.flash.invite.noCode"));
      return;
    }
    const link = String(INVITE_SUMMARY.invite_link || "").trim();
    if (!link || !/[?&]invite=/.test(link)) {
      flash(t("rt.flash.invite.noCode"));
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      flash(t("rt.flash.invite.copied"));
      if (btn) {
        btn.classList.add("is-copied");
        window.setTimeout(() => btn.classList.remove("is-copied"), prefersReducedMotion() ? 0 : 900);
      }
    } catch {
      flash(t("rt.flash.invite.copyFail"));
      // Leave link visible in the mono-out for manual select.
      document.getElementById("inviteLinkOut")?.focus?.();
    }
  });

  document.getElementById("inviteRetryBtn")?.addEventListener("click", () => {
    void refreshInviteSummary({ retry: true });
  });

  document.getElementById("freeCardMount")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-activate-card]");
    if (!btn) return;
    const id = btn.getAttribute("data-activate-card");
    btn.disabled = true;
    try {
      await ensurePaySession({
        userId: userRecord(ensureSeed(load()))?.id,
        username: userRecord(ensureSeed(load()))?.username,
      });
      const result = await activateFreeCard(id);
      const card = result?.card;
      withUser((user) => {
        if (!card) return;
        const list = user.freeCards || [];
        const idx = list.findIndex((c) => c.id === card.id);
        if (idx >= 0) list[idx] = card;
        else list.unshift(card);
        user.freeCards = list;
        user.activeFreeCard =
          card.status === "active" ||
          list.some((c) => c.status === "active");
        flash(
          result.already
            ? t("rt.flash.card.active")
            : t("rt.flash.card.activated")
        );
      });
    } catch (err) {
      const code = err?.body?.error || err.message;
      if (code === "expired") flash(t("rt.flash.card.expired"));
      else flash(t("rt.flash.card.fail", { err: code || "error" }));
      // Refresh from server so status stays truthful
      try {
        const state = ensureSeed(load());
        const user = userRecord(state);
        if (user) {
          await mergeFreeCardsFromSidecar(user);
          state.liveUser = user;
          save(state);
          render();
        }
      } catch {
        /* ignore */
      }
    } finally {
      btn.disabled = false;
    }
  });

  bindSettingsPasswordMeter();
  bootAccountMotion();

  document.getElementById("changeEmailBtn")?.addEventListener("click", () => {
    if (!loadApiSession()) {
      flash(t("rt.flash.login.required"));
      return;
    }
    openEmailChangeModal();
  });
  document.getElementById("emailChangeCancelBtn")?.addEventListener("click", closeEmailChangeModal);
  document.getElementById("emailChangeBackBtn")?.addEventListener("click", () => {
    const req = document.getElementById("emailChangeRequestForm");
    const conf = document.getElementById("emailChangeConfirmForm");
    if (conf) conf.hidden = true;
    if (req) req.hidden = false;
    pendingEmailChange = null;
  });
  document.getElementById("emailChangeModal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeEmailChangeModal();
  });

  async function sendEmailChangeCode(email) {
    const data = await requestEmailChange({ email });
    showEmailChangeConfirmStep(email, data?.mock && data?.code ? data.code : null);
    const resendBtn = document.getElementById("emailChangeResendBtn");
    if (resendBtn) {
      startResendCountdown(
        resendBtn,
        Number(data?.cooldownSec || otpCooldownSec()),
        t("rt.flash.email.resend")
      );
    }
    flash(data?.mock ? t("rt.flash.email.mock") : t("rt.flash.email.sentNew"));
    return data;
  }

  document.getElementById("emailChangeRequestForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("emailChangeNew")?.value.trim().toLowerCase() || "";
    if (!email || !email.includes("@")) {
      flash(t("rt.flash.email.invalid"));
      return;
    }
    const cur = document.getElementById("setEmail")?.value.trim().toLowerCase() || "";
    if (cur && email === cur) {
      flash(t("rt.flash.email.same"));
      return;
    }
    const btn = document.getElementById("emailChangeSendBtn");
    if (btn) btn.disabled = true;
    try {
      await sendEmailChangeCode(email);
    } catch (err) {
      const code = err?.body?.error || err?.message || "";
      if (code === "otp_cooldown") {
        flash(t("rt.flash.email.wait", { n: err?.body?.retryAfterSec || "…" }));
      } else if (code === "email_in_use") {
        flash(t("rt.flash.email.inUse"));
      } else if (code === "same_email") {
        flash(t("rt.flash.email.same"));
      } else {
        flash(t("rt.flash.email.sendFail", { err: err.message || code || "error" }));
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("emailChangeResendBtn")?.addEventListener("click", async () => {
    const email =
      pendingEmailChange?.email ||
      document.getElementById("emailChangeNew")?.value.trim().toLowerCase() ||
      "";
    if (!email) {
      flash(t("rt.flash.email.needNew"));
      return;
    }
    const btn = document.getElementById("emailChangeResendBtn");
    if (btn) btn.disabled = true;
    try {
      await sendEmailChangeCode(email);
    } catch (err) {
      const code = err?.body?.error || err?.message || "";
      if (code === "otp_cooldown") {
        flash(t("rt.flash.email.wait", { n: err?.body?.retryAfterSec || "…" }));
      } else {
        flash(t("rt.flash.email.resendFail", { err: err.message || code || "error" }));
      }
    } finally {
      if (btn && !btn.dataset.cdCountdown) btn.disabled = false;
    }
  });

  document.getElementById("emailChangeConfirmForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email =
      pendingEmailChange?.email ||
      document.getElementById("emailChangeNew")?.value.trim().toLowerCase() ||
      "";
    const code = document.getElementById("emailChangeCode")?.value.trim() || "";
    if (!email || !/^[A-Za-z0-9]{6}$/.test(code)) {
      flash(t("rt.flash.email.needCode"));
      return;
    }
    const btn = document.getElementById("emailChangeConfirmBtn");
    if (btn) btn.disabled = true;
    try {
      const data = await confirmEmailChange({ email, code });
      const nextEmail = data?.email || email;
      withUser((user) => {
        user.email = nextEmail;
      });
      closeEmailChangeModal();
      flash(t("rt.flash.email.updated"));
    } catch (err) {
      const codeErr = err?.body?.error || err?.message || "";
      if (codeErr === "invalid_code" || codeErr === "otp_expired") {
        flash(t("rt.flash.email.badCode"));
      } else {
        flash(t("rt.flash.email.changeFail", { err: err.message || codeErr || "error" }));
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("passwordForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!loadApiSession()) {
      flash(t("rt.flash.login.required"));
      return;
    }
    const current = document.getElementById("setCurrentPassword")?.value || "";
    const next = document.getElementById("setNewPassword")?.value || "";
    const confirm = document.getElementById("setConfirmPassword")?.value || "";
    if (!current) {
      flash(t("rt.flash.pw.needCurrent"));
      return;
    }
    if (passwordStrength(next, { minLen: 8 }) === "weak") {
      flash(t("rt.flash.pw.weakNew"));
      return;
    }
    if (next !== confirm) {
      flash(t("rt.flash.pw.mismatchNew"));
      return;
    }
    if (next === current) {
      flash(t("rt.flash.pw.same"));
      return;
    }
    const btn = document.getElementById("passwordSubmitBtn");
    if (btn) btn.disabled = true;
    try {
      await updateSelfPassword({
        original_password: current,
        password: next,
      });
      document.getElementById("passwordForm")?.reset();
      bindSettingsPasswordMeter();
      flash(t("rt.flash.pw.updated"));
    } catch (err) {
      const code = String(err?.code || err?.body?.code || "");
      const msg = String(err?.message || err?.body?.message || "");
      const low = msg.toLowerCase();
      if (
        code === "CURRENT_PASSWORD_INVALID" ||
        code === "SECURITY_VERIFICATION_FAILED" ||
        low.includes("original") ||
        msg.includes("原密码") ||
        msg.includes("原密碼") ||
        msg.includes("incorrect") ||
        msg.includes("Current password")
      ) {
        flash(t("rt.flash.pw.wrong"));
      } else if (code === "SECURITY_PROOF_REQUIRED" || code === "SECURITY_PROOF_INVALID") {
        flash(t("rt.flash.pw.secure"));
      } else if (code === "PASSWORD_POLICY_REJECTED") {
        flash(msg || t("rt.flash.pw.policy"));
      } else {
        flash(t("rt.flash.pw.fail", { err: msg || code || "error" }));
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("deleteAccountBtn")?.addEventListener("click", async () => {
    if (!confirm(t("rt.flash.logout.confirm"))) return;
    stopOpcPoll();
    clearPendingPollJob();
    closePayModal();
    setOpcStatus("", false);
    lastPendingSyncAt = 0;
    try {
      await logoutUser();
    } catch {
      clearApiSession();
    }
    await clearPaySession();
    const state = ensureSeed(load());
    state.session = null;
    state.liveUser = null;
    save(state);
    render();
    flash(t("rt.flash.logout.ok"));
  });

  const params = new URLSearchParams(location.search);

  // Prefill referral from ?invite=
  const invitePrefill = params.get("invite");
  const referralInput = document.getElementById("signupReferral");
  if (invitePrefill && referralInput && !referralInput.value) {
    referralInput.value = invitePrefill;
  }

  // Alipay / Stripe return: open credits (return ≠ paid; webhook settles Stripe)
  const payReturn = params.get("pay");
  if (
    payReturn === "return" ||
    payReturn === "stripe_return" ||
    payReturn === "stripe_cancel" ||
    params.get("tab") === "credits" ||
    params.get("tab") === "billing" ||
    params.get("pass") === "return"
  ) {
    if (loadApiSession()) {
      location.hash = "credits";
      if (params.get("pass") === "return") {
        setPassStatus(t("console.pass.return"), true);
        let pendingPass = "";
        try {
          pendingPass = sessionStorage.getItem("cd_pass_pending") || "";
        } catch {
          pendingPass = "";
        }
        if (pendingPass) startPassPoll(pendingPass);
      }
      if (payReturn === "stripe_return") {
        setOpcStatus(t("rt.flash.stripe.return"), true);
        withUser((user) => {
          const sid = params.get("session_id");
          const pending = (user.orders || []).find(
            (o) =>
              o.method === "stripe" &&
              o.status === "pending" &&
              (!sid || o.sessionId === sid)
          );
          if (pending) pending.note = "stripe_return_awaiting_webhook";
        });
      } else if (payReturn === "stripe_cancel") {
        setOpcStatus(t("rt.flash.stripe.cancel"), true);
        withUser((user) => {
          const pending = (user.orders || []).find((o) => o.method === "stripe" && o.status === "pending" && o.note === "awaiting_stripe");
          if (!pending) return false;
          pending.status = "expired";
          pending.note = "stripe_cancel";
          return true;
        }, { quiet: true });
      } else if (payReturn === "return") {
        setOpcStatus(t("rt.flash.pay.returnConfirm"), true);
        // Force pending hydrate + poll resume after Alipay callback.
        lastPendingSyncAt = 0;
      }
    }
  }

  // ?auth= only seeds the visible panel when logged out — never wipe session
  // (homepage CTAs use /console/?auth=signup; clearing here caused 1–2 min / nav logout).
  const authMode = params.get("auth");
  const authModeValid =
    authMode && ["login", "signup", "forgot", "verify"].includes(authMode) ? authMode : null;

  void (async () => {
    await refreshTurnstilePolicy();
    await refreshInviteProgram();
    await bootAuthChrome();
    // Rehydrate signup fields when switching back from verify/login.
    document.querySelectorAll("[data-auth-goto]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-auth-goto");
        if (target === "signup" || target === "verify") {
          hydrateSignupFormFromPending();
        }
      });
    });
    if (loadApiSession()) {
      try {
        await bootSessionRefresh();
        scheduleProactiveRefresh();
        const user = await refreshFromApi();
        try {
          await bindPaySession(user);
        } catch {
          /* optional */
        }
        render();
        void refreshInviteSummary();
    void ensureInvitePageCtrl()?.loadRecords?.();
      } catch {
        render();
      }
      return;
    }
    const pending = loadPendingRegister();
    if (pending) {
      hydrateSignupFormFromPending(pending);
      const wantVerify =
        authModeValid === "verify" || Boolean(ensureSeed(load()).pendingVerify);
      if (wantVerify) {
        showAuthPanel("verify", { pin: true, syncUrl: true });
        return;
      }
    }
    if (authModeValid) {
      showAuthPanel(/** @type {'login'|'signup'|'forgot'|'verify'} */ (authModeValid), {
        pin: false,
        syncUrl: authModeValid !== "login",
      });
    }
  })();
}

bind();
render();
onLangChange(() => {
  keysCtrl?.update?.(true);
  const resend = document.getElementById("emailChangeResendBtn");
  if (resend && !resend.dataset.cdCountdown) resend.textContent = t("rt.flash.email.resend");
  const payModal = document.getElementById("payModal");
  const payErrorText = document.getElementById("payModalLoadingText");
  if (payModal?.classList.contains("is-error") && payErrorText && payModalCreateError) {
    payErrorText.removeAttribute("data-i18n");
    payErrorText.textContent = t("rt.pay.modal.createFail", { err: payModalCreateError });
  }
  try {
    syncPayMethodStep();
    render();
    if (passLivePacks.length) paintPassPacks();
    paintPassPocket();
  if (lastPassDash) {
    paintOverviewPassStrip(lastPassDash);
    paintPassSavingsPanel(lastPassDash);
  }
  } catch {
    /* ignore */
  }
});
