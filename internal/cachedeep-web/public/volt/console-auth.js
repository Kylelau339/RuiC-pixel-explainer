/* api163 */
/**
 * CacheDeep console auth UI — Login ↔ Sign up ↔ Forgot ↔ Verify.
 * Real Turnstile api.js when sitekey live; checkbox stub when unset.
 * Email codes via /api/auth/send-code (Resend) with local mock fallback.
 * Auth panel mode is sticky: ?auth= only seeds once; goto/login never flips back.
 */

import { t, onLangChange } from "./i18n.js?v=v7-19";

/** Legacy placeholder — treated as non-live. */
export const PLACEHOLDER_SITEKEY = "0x4AAAAAAA_CACHEDEEP_TURNSTILE_SITEKEY";
/**
 * CacheDeep console widget sitekey (public). Override via CD_TURNSTILE_SITEKEY / /api/auth/config.
 * Secret stays server-only (TURNSTILE_SECRET_KEY).
 */
export const TURNSTILE_SITEKEY = "0x4AAAAAAGBxLHsjdGZxpRTP";
export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let hitFreePromo = false;
if (typeof document !== "undefined") {
  document.addEventListener("cd:site-config", (ev) => {
    hitFreePromo = Boolean(ev.detail?.promo?.cacheHitFree);
  });
}

/** Promo slides for the auth panel (locale via i18n). */
function promoSlides() {
  return [
    {
      kicker: t("auth.promo.model.kicker"),
      title: t("auth.promo.model.title"),
      body: t("auth.promo.model.body"),
    },
    {
      kicker: t("auth.promo.price.kicker"),
      title: t("auth.promo.price.title"),
      body: t("auth.promo.price.body"),
    },
    ...(hitFreePromo
      ? [
          {
            kicker: t("auth.promo.hit.kicker"),
            title: t("auth.promo.hit.title"),
            body: t("auth.promo.hit.body"),
          },
        ]
      : []),
    {
      kicker: t("auth.promo.invite.kicker"),
      title: t("auth.promo.invite.title"),
      body: t("auth.promo.invite.body"),
    },
  ];
}

/**
 * @param {string} pw
 * @param {{ minLen?: number }} [opts]
 * @returns {'weak'|'ok'|'strong'}
 */
export function passwordStrength(pw, opts = {}) {
  const s = String(pw || "");
  const minLen = Number(opts.minLen) > 0 ? Number(opts.minLen) : 8;
  const hasLetter = /[A-Za-z]/.test(s);
  const hasDigit = /\d/.test(s);
  const hasUpper = /[A-Z]/.test(s);
  const hasSymbol = /[^A-Za-z0-9]/.test(s);
  if (!(hasLetter && hasDigit) || s.length < minLen) return "weak";
  if (hasUpper && hasSymbol && s.length >= Math.max(minLen, 8)) return "strong";
  return "ok";
}

/** Live hint flags for settings password meter (≥8 + classes). */
export function passwordHints(pw) {
  const s = String(pw || "");
  return {
    len: s.length >= 8,
    lower: /[a-z]/.test(s),
    upper: /[A-Z]/.test(s),
    digit: /\d/.test(s),
    symbol: /[^A-Za-z0-9]/.test(s),
  };
}

export function strengthLabel(level) {
  if (level === "strong") return { text: t("auth.strength.strong"), cls: "is-strong" };
  if (level === "ok") return { text: t("auth.strength.ok"), cls: "is-ok" };
  return { text: t("auth.strength.weak"), cls: "is-weak" };
}

export function resolveSitekey() {
  const fromWindow =
    (typeof window !== "undefined" &&
      (window.CD_TURNSTILE_SITEKEY || window.CD_AUTH?.turnstileSitekey)) ||
    "";
  return String(fromWindow || TURNSTILE_SITEKEY).trim();
}

export function isTurnstileLive(sitekey = resolveSitekey()) {
  const k = String(sitekey || "").trim();
  return Boolean(k) && k !== PLACEHOLDER_SITEKEY && !k.includes("CACHEDEEP");
}

let authConfigPromise = null;

/** Fetch public auth config once (sitekey + geo captcha mode + cooldown). */
export function loadAuthConfig() {
  if (authConfigPromise) return authConfigPromise;
  authConfigPromise = fetch("/api/auth/config", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((cfg) => {
      if (!cfg || typeof window === "undefined") return cfg;
      window.CD_AUTH = { ...(window.CD_AUTH || {}), ...cfg };
      if (cfg.turnstileSitekey) window.CD_TURNSTILE_SITEKEY = cfg.turnstileSitekey;
      return cfg;
    })
    .catch(() => null);
  return authConfigPromise;
}

export function otpCooldownSec() {
  const n = Number(window.CD_AUTH?.otpCooldownSec);
  return Number.isFinite(n) && n > 0 ? n : 60;
}

const CAPTCHA_PREF_KEY = "cachedeep-captcha-kind-v1";

/** @returns {'turnstile'|'puzzle'|''} */
export function normalizeCaptchaKind(raw) {
  const v = String(raw || "")
    .trim()
    .toLowerCase();
  if (v === "puzzle" || v === "slide") return "puzzle";
  if (v === "turnstile") return "turnstile";
  return "";
}

export function readCaptchaKindPref() {
  try {
    return normalizeCaptchaKind(localStorage.getItem(CAPTCHA_PREF_KEY));
  } catch {
    return "";
  }
}

export function writeCaptchaKindPref(kind) {
  const k = normalizeCaptchaKind(kind);
  if (!k) return;
  try {
    localStorage.setItem(CAPTCHA_PREF_KEY, k);
  } catch {
    /* ignore */
  }
}

function captchaKinds(cfg) {
  const kinds = Array.isArray(cfg?.captchaKinds) ? cfg.captchaKinds.map(normalizeCaptchaKind).filter(Boolean) : [];
  if (kinds.length) return kinds;
  const fromCfg = normalizeCaptchaKind(cfg?.defaultCaptchaKind || cfg?.captchaMode);
  if (fromCfg) return fromCfg === "puzzle" ? ["puzzle", "turnstile"] : [fromCfg, "puzzle"];
  // Default to self-hosted puzzle + optional Turnstile so auth never stalls if config fails.
  return ["puzzle", "turnstile"];
}

/** The server lists the allowed kinds; a saved choice applies only when it is one of them. */
export function resolveCaptchaKind(cfg) {
  const kinds = captchaKinds(cfg);
  const pref = readCaptchaKindPref();
  if (pref && kinds.includes(pref)) return pref;
  const fromCfg = normalizeCaptchaKind(cfg?.defaultCaptchaKind || cfg?.captchaMode);
  return kinds.includes(fromCfg) ? fromCfg : kinds[0];
}

/** Captcha payload for /api/auth/* — Turnstile token or slide ticket + kind. */
export function captchaPayload(root) {
  const el = root?.querySelector?.("[data-captcha]");
  const mode = el?.dataset?.captchaMode || "";
  const kind =
    normalizeCaptchaKind(el?.dataset?.captchaKind || mode) ||
    (mode === "slide" || el?.dataset?.slideTicket ? "puzzle" : "turnstile");
  const token = readCaptchaToken(root);
  if (kind === "puzzle" || mode === "slide" || el?.dataset?.slideTicket) {
    return {
      captcha_kind: "puzzle",
      slideTicket: el?.dataset?.slideTicket || token,
      turnstileToken: "",
    };
  }
  return { captcha_kind: "turnstile", turnstileToken: token, slideTicket: "" };
}

/**
 * UI countdown helper for resend buttons.
 * @param {HTMLButtonElement} btn
 * @param {number} sec
 * @param {string} [idleLabel]
 */
export function startResendCountdown(btn, sec, idleLabel) {
  if (!btn) return;
  const idle = idleLabel != null ? idleLabel : t("auth.resend");
  const total = Math.max(0, Math.ceil(Number(sec) || 0));
  if (total <= 0) {
    btn.disabled = false;
    btn.textContent = idle;
    return;
  }
  let left = total;
  btn.disabled = true;
  btn.dataset.cdCountdown = "1";
  const tick = () => {
    btn.textContent = t("auth.resend.wait", { n: left });
    if (left <= 0) {
      delete btn.dataset.cdCountdown;
      btn.disabled = false;
      btn.textContent = idle;
      return;
    }
    left -= 1;
    setTimeout(tick, 1000);
  };
  tick();
}

let turnstileScriptPromise = null;

function loadTurnstileScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("no_window"));
  if (window.turnstile?.render) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    document.querySelector("script[data-cd-turnstile]")?.remove();
    const s = document.createElement("script");
    s.src = TURNSTILE_SCRIPT;
    s.async = true;
    s.defer = true;
    s.dataset.cdTurnstile = "1";
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      turnstileScriptPromise = null;
      reject(new Error("turnstile_script"));
    };
    document.head.appendChild(s);
  });
  return turnstileScriptPromise;
}

function switchBlockToPuzzle(el) {
  const block = el?.closest?.("[data-captcha-block]");
  writeCaptchaKindPref("puzzle");
  if (block) paintCaptchaKindToggle(block, "puzzle");
  void mountCaptchaKind(el, "puzzle");
}

function showTurnstileFallbackHint(el, msgKey = "auth.captcha.timeoutHint") {
  if (!el || el.dataset.captchaKind !== "turnstile" || el.dataset.token) return;
  let note = el.querySelector(".cd-turnstile-timeout");
  if (!note) {
    note = document.createElement("div");
    note.className = "cd-turnstile-timeout";
    note.setAttribute("role", "status");
    const span = document.createElement("span");
    span.textContent = t(msgKey) + " ";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cd-link";
    btn.textContent = t("auth.captcha.timeoutBtn");
    btn.addEventListener("click", () => switchBlockToPuzzle(el));
    note.append(span, btn);
    el.appendChild(note);
  }
}

function mountLoadError(el) {
  el.innerHTML = "";
  el.dataset.captchaMode = "error";
  el.dataset.token = "";
  delete el.dataset.widgetId;
  const box = document.createElement("div");
  box.className = "cd-turnstile-stub";
  box.setAttribute("role", "alert");
  const msg = document.createElement("span");
  msg.textContent = t("auth.captcha.loadFail") + " ";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "cd-link";
  retry.textContent = t("auth.captcha.retry");
  retry.addEventListener("click", () => {
    retry.disabled = true;
    mountTurnstileWidget(el).catch(() => mountLoadError(el));
  });
  const sep = document.createTextNode(" · ");
  const alt = document.createElement("button");
  alt.type = "button";
  alt.className = "cd-link";
  alt.textContent = t("auth.captcha.timeoutBtn");
  alt.addEventListener("click", () => switchBlockToPuzzle(el));
  box.append(msg, retry, sep, alt);
  el.appendChild(box);
}

function mountStub(el, sitekey) {
  el.innerHTML = "";
  el.dataset.sitekey = sitekey;
  el.dataset.captchaMode = "stub";
  el.dataset.captchaKind = "turnstile";
  const box = document.createElement("div");
  box.className = "cd-turnstile-stub";
  box.innerHTML = `
    <label class="cd-turnstile-stub_row">
      <input type="checkbox" data-captcha-check required />
      <span>${t("auth.captcha.mock")}</span>
    </label>`;
  el.appendChild(box);
}

function ensureCaptchaBlock(el) {
  let block = el.closest?.("[data-captcha-block]");
  if (block) return block;
  block = document.createElement("div");
  block.className = "cd-captcha-block";
  block.dataset.captchaBlock = "";
  el.parentNode?.insertBefore(block, el);
  block.appendChild(el);
  return block;
}

function ensureCaptchaKindToggle(block) {
  let kindRow = block.querySelector("[data-captcha-kind]");
  if (kindRow) return kindRow;
  kindRow = document.createElement("div");
  kindRow.className = "cd-captcha-kind";
  kindRow.dataset.captchaKind = "";
  kindRow.setAttribute("role", "group");
  kindRow.setAttribute("aria-label", t("auth.captcha.kind"));
  kindRow.innerHTML = `
    <button type="button" class="cd-captcha-kind_btn" data-captcha-kind-opt="puzzle" aria-pressed="false">${t("auth.captcha.puzzle")}</button>
    <button type="button" class="cd-captcha-kind_btn" data-captcha-kind-opt="turnstile" aria-pressed="false">${t("auth.captcha.turnstile")}</button>`;
  const host = block.querySelector("[data-captcha]");
  block.insertBefore(kindRow, host || null);
  return kindRow;
}

function paintCaptchaKindToggle(block, kind) {
  const k = normalizeCaptchaKind(kind) || "turnstile";
  block.querySelectorAll("[data-captcha-kind-opt]").forEach((btn) => {
    const on = btn.getAttribute("data-captcha-kind-opt") === k;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

async function mountTurnstileWidget(el) {
  const sitekey = resolveSitekey();
  const gen = String((Number(el.dataset.turnstileGen) || 0) + 1);
  el.dataset.turnstileGen = gen;
  el.dataset.sitekey = sitekey;
  el.dataset.captchaKind = "turnstile";
  el.dataset.slideTicket = "";

  if (!isTurnstileLive(sitekey)) {
    mountStub(el, sitekey);
    return;
  }

  let settled = false;
  const timer = window.setTimeout(() => {
    if (!settled && el.dataset.turnstileGen === gen && el.dataset.captchaKind === "turnstile" && !el.dataset.token) {
      showTurnstileFallbackHint(el, "auth.captcha.timeoutHint");
    }
  }, 6000);

  try {
    await loadTurnstileScript();
  } catch {
    settled = true;
    window.clearTimeout(timer);
    if (el.dataset.captchaKind === "turnstile" && el.dataset.turnstileGen === gen) mountLoadError(el);
    return;
  }
  if (el.dataset.captchaKind !== "turnstile" || el.dataset.turnstileGen !== gen) {
    window.clearTimeout(timer);
    return;
  }

  el.innerHTML = "";
  el.dataset.captchaMode = "turnstile";
  el.dataset.token = "";
  const host = document.createElement("div");
  host.className = "cd-turnstile-host";
  el.appendChild(host);

  const widgetId = window.turnstile.render(host, {
    sitekey,
    theme: "light",
    appearance: "always",
    callback: (token) => {
      settled = true;
      window.clearTimeout(timer);
      el.dataset.token = token || "";
      el.querySelector(".cd-turnstile-timeout")?.remove();
    },
    "expired-callback": () => {
      el.dataset.token = "";
    },
    "error-callback": () => {
      settled = true;
      window.clearTimeout(timer);
      el.dataset.token = "";
      showTurnstileFallbackHint(el, "auth.captcha.loadFail");
    },
  });
  el.dataset.widgetId = String(widgetId);
}

async function mountPuzzleWidget(el) {
  el.dataset.turnstileGen = String((Number(el.dataset.turnstileGen) || 0) + 1);
  el.dataset.captchaKind = "puzzle";
  el.dataset.token = "";
  el.dataset.widgetId = "";
  try {
    const { mountSlideCaptcha } = await import("./slide-captcha.js?v=v7-19");
    await mountSlideCaptcha(el);
    el.dataset.captchaKind = "puzzle";
  } catch {
    // fall through to Turnstile/stub if slide API unavailable
    await mountTurnstileWidget(el);
  }
}

/**
 * Mount captcha widget for a chosen kind (turnstile | puzzle).
 * @param {HTMLElement} el
 * @param {'turnstile'|'puzzle'} kind
 */
export async function mountCaptchaKind(el, kind) {
  if (!el) return;
  const k = normalizeCaptchaKind(kind) || "turnstile";
  el.dataset.captchaKind = k;
  if (k === "puzzle") {
    await mountPuzzleWidget(el);
    return;
  }
  await mountTurnstileWidget(el);
}

/**
 * Mount captcha +「Cloudflare 驗證｜拼圖」toggle.
 * Default: localStorage → geo (CN→puzzle, else Turnstile).
 * @returns {Promise<void>}
 */
export async function mountTurnstile(el) {
  if (!el) return;
  const cfg = await loadAuthConfig();
  const block = ensureCaptchaBlock(el);
  const kind = resolveCaptchaKind(cfg);
  if (captchaKinds(cfg).length < 2) {
    block.querySelector(".cd-captcha-kind")?.remove();
    await mountCaptchaKind(el, kind);
    return;
  }
  ensureCaptchaKindToggle(block);
  paintCaptchaKindToggle(block, kind);

  if (!block.dataset.captchaKindBound) {
    block.dataset.captchaKindBound = "1";
    block.querySelectorAll("[data-captcha-kind-opt]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const next = normalizeCaptchaKind(btn.getAttribute("data-captcha-kind-opt"));
        if (!next) return;
        writeCaptchaKindPref(next);
        paintCaptchaKindToggle(block, next);
        const host = block.querySelector("[data-captcha]");
        await mountCaptchaKind(host, next);
      });
    });
  }

  await mountCaptchaKind(el, kind);
}

/** Read cf-turnstile-response token or stub checkbox. */
export function readCaptchaToken(root) {
  if (!root) return "";
  const live = root.querySelector("[data-captcha]");
  if (live?.dataset?.token) return live.dataset.token;
  const named = root.querySelector('[name="cf-turnstile-response"]');
  if (named?.value) return String(named.value).trim();
  const stub = root.querySelector("[data-captcha-check]");
  if (stub?.checked) return "mock_checkbox_ok";
  return "";
}

export function readCaptchaOk(root) {
  return Boolean(readCaptchaToken(root));
}

export function resetCaptcha(root) {
  const hosts = root?.querySelectorAll?.("[data-captcha]") || [];
  hosts.forEach((el) => {
    el.dataset.token = "";
    el.dataset.slideTicket = "";
    const kind = normalizeCaptchaKind(el.dataset.captchaKind || el.dataset.captchaMode);
    if (kind === "puzzle" || el.dataset.captchaMode === "slide") {
      // Slide tickets are one-shot — remount a fresh challenge.
      mountCaptchaKind(el, "puzzle").catch(() => {});
      return;
    }
    const id = el.dataset.widgetId;
    if (id != null && window.turnstile?.reset) {
      try {
        window.turnstile.reset(id);
      } catch {
        /* ignore */
      }
    }
    const stub = el.querySelector("[data-captcha-check]");
    if (stub) stub.checked = false;
  });
}

/**
 * Send verify/forgot code through the auth API.
 * @param {{ kind: 'verify_email'|'password_reset', to: string, code: string, turnstileToken?: string, purpose?: string }} opts
 */
export async function sendAuthMail(opts) {
  const {
    kind,
    to,
    code,
    turnstileToken = "",
    slideTicket = "",
    captcha_kind = "",
    purpose,
  } = opts;
  const path =
    kind === "password_reset" ? "/api/auth/send-reset" : "/api/auth/send-verification";
  const captchaKind =
    normalizeCaptchaKind(captcha_kind) ||
    (slideTicket && !turnstileToken ? "puzzle" : turnstileToken ? "turnstile" : "");
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        kind,
        to,
        email: to,
        code,
        captcha_kind: captchaKind || undefined,
        turnstileToken,
        slideTicket,
        purpose,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.mock && !data.code) data.code = code;
      if (!data.mock) data.code = undefined;
      return data;
    }
    if (res.status === 429) {
      const err = await res.json().catch(() => ({}));
      return {
        ok: false,
        error: err.error === "rate_limited" ? "rate_limited" : "otp_cooldown",
        retryAfterSec: err.retryAfterSec || otpCooldownSec(),
        mock: false,
      };
    }
    const err = await res.json().catch(() => ({}));
    return { ok: false, error: err.error || `http_${res.status}`, mock: false };
  } catch {
    return { ok: false, error: "network_error", mock: false };
  }
}

/**
 * Server-side Turnstile check when secret is bound. Soft-ok on missing API (local static).
 */
export async function verifyCaptchaServer(token) {
  try {
    const res = await fetch("/api/auth/verify-turnstile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ token }),
    });
    if (res.status === 404 || res.status === 405) {
      return { ok: Boolean(token), mock: true };
    }
    const data = await res.json().catch(() => ({}));
    return data;
  } catch {
    return { ok: Boolean(token), mock: true };
  }
}

const RATE_STORE = "cachedeep-auth-rate-v1";

export function checkClientRateLimit(action, { max = 8, windowMs = 15 * 60e3 } = {}) {
  let data;
  try {
    data = JSON.parse(localStorage.getItem(RATE_STORE) || "{}");
  } catch {
    data = {};
  }
  const now = Date.now();
  const row = data[action] || { count: 0, start: now, lockedUntil: 0 };
  if (row.lockedUntil && now < row.lockedUntil) {
    return { ok: false, retryAfterMs: row.lockedUntil - now };
  }
  if (now - row.start > windowMs) {
    row.count = 0;
    row.start = now;
    row.lockedUntil = 0;
  }
  row.count += 1;
  if (row.count > max) {
    row.lockedUntil = now + Math.min(3600e3, windowMs);
    data[action] = row;
    localStorage.setItem(RATE_STORE, JSON.stringify(data));
    return { ok: false, retryAfterMs: row.lockedUntil - now };
  }
  data[action] = row;
  localStorage.setItem(RATE_STORE, JSON.stringify(data));
  return { ok: true };
}

export function clearClientRateLimit(action) {
  try {
    const data = JSON.parse(localStorage.getItem(RATE_STORE) || "{}");
    delete data[action];
    localStorage.setItem(RATE_STORE, JSON.stringify(data));
  } catch {
    /* ignore */
  }
}

export function createVerifyCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

let promoTimer = null;
let promoIndex = 0;
let promoPaused = false;

export function startPromoRotation() {
  const root = document.getElementById("authPromo");
  if (!root || root.hasAttribute("data-ed-static")) return;
  const paint = () => {
    const slides = promoSlides();
    const slide = slides[promoIndex % slides.length];
    root.querySelector("[data-promo-kicker]").textContent = slide.kicker;
    root.querySelector("[data-promo-title]").textContent = slide.title;
    root.querySelector("[data-promo-body]").textContent = slide.body;
    root.querySelectorAll("[data-promo-dot]").forEach((d, i) => {
      d.style.display = i >= slides.length ? "none" : "";
      d.classList.toggle("is-active", i === promoIndex % slides.length);
    });
  };
  paint();
  onLangChange(() => paint());
  document.addEventListener("cd:site-config", () => paint());
  clearInterval(promoTimer);
  promoTimer = setInterval(() => {
    if (promoPaused) return;
    const slides = promoSlides();
    promoIndex = (promoIndex + 1) % slides.length;
    root.classList.add("is-fading");
    setTimeout(() => {
      paint();
      root.classList.remove("is-fading");
    }, 220);
  }, 5000);
  root.addEventListener("mouseenter", () => {
    promoPaused = true;
  });
  root.addEventListener("mouseleave", () => {
    promoPaused = false;
  });
}

/** @type {'login'|'signup'|'forgot'|'verify'|null} */
let currentAuthPanel = null;
/** After user picks a panel (or submit pins one), ignore URL ?auth= re-seed. */
let authModePinned = false;

export function getCurrentAuthPanel() {
  return currentAuthPanel;
}

/**
 * Keep `?auth=` in sync with the visible panel so refresh/share matches UI
 * and a stale `?auth=signup` cannot flip login back to register.
 * @param {'login'|'signup'|'forgot'|'verify'} name
 */
export function syncAuthQuery(name) {
  try {
    const url = new URL(location.href);
    if (name === "login") url.searchParams.delete("auth");
    else url.searchParams.set("auth", name);
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* ignore */
  }
}

/**
 * Switch auth panel with slide/fade. Sticky: updates module state + URL.
 * @param {'login'|'signup'|'forgot'|'verify'} name
 * @param {{ pin?: boolean, syncUrl?: boolean }} [opts]
 */
export function showAuthPanel(name, opts = {}) {
  const stage = document.querySelector(".cd-auth_panels");
  if (!stage) return;
  const panels = [...stage.querySelectorAll("[data-auth-panel]")];
  const next = panels.find((p) => p.getAttribute("data-auth-panel") === name);
  if (!next) return;
  const current = panels.find((p) => p.classList.contains("is-active"));
  const pin = opts.pin !== false;
  const syncUrl = opts.syncUrl !== false;
  if (pin) authModePinned = true;
  currentAuthPanel = name;

  if (syncUrl) syncAuthQuery(name);

  document.querySelectorAll("[data-auth-goto]").forEach((a) => {
    a.classList.toggle("is-current", a.getAttribute("data-auth-goto") === name);
  });

  if (current === next) {
    // Ensure active class even if already current (e.g. after failed login).
    next.classList.add("is-active");
    next.classList.remove("is-leaving", "is-entering");
    return;
  }

  if (current) {
    current.classList.add("is-leaving");
    current.classList.remove("is-active");
    setTimeout(() => current.classList.remove("is-leaving"), 320);
  }
  next.classList.add("is-active", "is-entering");
  setTimeout(() => next.classList.remove("is-entering"), 320);
}

export function bindPasswordEyes(root = document) {
  root.querySelectorAll("[data-toggle-pass]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-pass");
      const input = document.getElementById(id);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", show ? "true" : "false");
      btn.textContent = show ? t("auth.hide") : t("auth.show");
    });
  });
  const paint = () => root.querySelectorAll("[data-toggle-pass]").forEach((btn) => {
    btn.textContent = btn.getAttribute("aria-pressed") === "true" ? t("auth.hide") : t("auth.show");
  });
  onLangChange(paint);
  paint();
}

export function bindStrengthMeter() {
  const input = document.getElementById("signupPass");
  const meter = document.getElementById("passStrength");
  if (!input || !meter) return;
  const update = () => {
    const level = passwordStrength(input.value);
    const { text, cls } = strengthLabel(level);
    meter.className = `cd-pass-strength ${cls}`;
    meter.querySelector("[data-strength-label]").textContent = text;
    meter.querySelectorAll("[data-strength-bar]").forEach((bar, i) => {
      const on = level === "weak" ? i === 0 : level === "ok" ? i <= 1 : true;
      bar.classList.toggle("is-on", on);
    });
  };
  input.addEventListener("input", update);
  onLangChange(update);
  update();
}

const USERNAME_RE = /^[a-z0-9_\-.]{3,20}$/i;
const USERNAME_CHECK_DEBOUNCE_MS = 450;

/** Latest availability result for signup submit gate. */
let usernameCheckState = {
  username: "",
  available: null,
  reason: "",
  checking: false,
};

export function getUsernameCheckState() {
  return { ...usernameCheckState };
}

/**
 * Live unique-username check via sidecar (debounce + GET /api/auth/check-username).
 * Feedback only — never leaks other accounts.
 */
export function bindUsernameAvailability() {
  const input = document.getElementById("signupUser");
  const status = document.getElementById("signupUserStatus");
  if (!input || !status) return;

  let timer = 0;
  let seq = 0;

  const setStatus = (cls, text, opts = {}) => {
    status.hidden = !text;
    status.className = `volt-muted cd-username-status${cls ? ` ${cls}` : ""}`;
    status.textContent = text || "";
    usernameCheckState = {
      username: opts.username || "",
      available: opts.available ?? null,
      reason: opts.reason || "",
      checking: Boolean(opts.checking),
    };
  };

  const runCheck = async () => {
    const raw = String(input.value || "").trim().toLowerCase();
    if (!raw) {
      setStatus("", "", { username: "", available: null, reason: "empty" });
      return;
    }
    if (!USERNAME_RE.test(raw)) {
      setStatus("is-bad", t("rt.flash.username"), {
        username: raw,
        available: false,
        reason: "invalid",
      });
      return;
    }
    const my = ++seq;
    setStatus("is-checking", t("auth.username.checking"), {
      username: raw,
      available: null,
      reason: "checking",
      checking: true,
    });
    try {
      const res = await fetch(
        `/api/auth/check-username?username=${encodeURIComponent(raw)}`,
        { credentials: "same-origin", headers: { Accept: "application/json" } }
      );
      const data = await res.json().catch(() => ({}));
      if (my !== seq) return;
      if (!res.ok || data.ok === false) {
        setStatus("is-warn", t("auth.username.checkFail"), {
          username: raw,
          available: null,
          reason: data.reason || "check_failed",
        });
        return;
      }
      if (data.available) {
        setStatus("is-ok", t("auth.username.available"), {
          username: raw,
          available: true,
          reason: "available",
        });
      } else if (data.reason === "invalid") {
        setStatus("is-bad", t("rt.flash.username"), {
          username: raw,
          available: false,
          reason: "invalid",
        });
      } else {
        setStatus("is-bad", t("auth.username.taken"), {
          username: raw,
          available: false,
          reason: "taken",
        });
      }
    } catch {
      if (my !== seq) return;
      setStatus("is-warn", t("auth.username.checkFail"), {
        username: raw,
        available: null,
        reason: "check_failed",
      });
    }
  };

  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(runCheck, USERNAME_CHECK_DEBOUNCE_MS);
  };

  input.addEventListener("input", schedule);
  input.addEventListener("blur", () => {
    window.clearTimeout(timer);
    void runCheck();
  });
  onLangChange(() => {
    if (usernameCheckState.reason === "available") {
      setStatus("is-ok", t("auth.username.available"), usernameCheckState);
    } else if (usernameCheckState.reason === "taken") {
      setStatus("is-bad", t("auth.username.taken"), usernameCheckState);
    } else if (usernameCheckState.reason === "invalid") {
      setStatus("is-bad", t("rt.flash.username"), usernameCheckState);
    } else if (usernameCheckState.reason === "checking") {
      setStatus("is-checking", t("auth.username.checking"), {
        ...usernameCheckState,
        checking: true,
      });
    } else if (
      usernameCheckState.reason === "check_failed" ||
      usernameCheckState.reason === "check_unavailable"
    ) {
      setStatus("is-warn", t("auth.username.checkFail"), usernameCheckState);
    }
  });
}

/** Settings password form: strength ≥8 + checklist hints + confirm match. */
export function bindSettingsPasswordMeter() {
  const input = document.getElementById("setNewPassword");
  const confirm = document.getElementById("setConfirmPassword");
  const meter = document.getElementById("settingsPassStrength");
  const hints = document.getElementById("settingsPassHints");
  const matchEl = document.getElementById("settingsPassMatch");
  if (!input || !meter) return;

  const update = () => {
    const level = passwordStrength(input.value, { minLen: 8 });
    const { text, cls } = strengthLabel(level);
    meter.className = `cd-pass-strength ${cls}`;
    const label = meter.querySelector("[data-strength-label]");
    if (label) label.textContent = text;
    meter.querySelectorAll("[data-strength-bar]").forEach((bar, i) => {
      const on = level === "weak" ? i === 0 : level === "ok" ? i <= 1 : true;
      bar.classList.toggle("is-on", on);
    });
    if (hints) {
      const h = passwordHints(input.value);
      hints.querySelectorAll("[data-hint]").forEach((li) => {
        const key = li.getAttribute("data-hint");
        const met = Boolean(h[key]);
        li.classList.toggle("is-met", met);
        li.classList.toggle("is-soft", key === "symbol" && !met);
      });
    }
    if (matchEl && confirm) {
      const a = input.value;
      const b = confirm.value;
      if (!b) {
        matchEl.hidden = true;
        matchEl.textContent = "";
      } else if (a === b) {
        matchEl.hidden = false;
        matchEl.textContent = t("auth.pw.match");
      } else {
        matchEl.hidden = false;
        matchEl.textContent = t("auth.pw.mismatch");
      }
    }
  };

  input.addEventListener("input", update);
  confirm?.addEventListener("input", update);
  onLangChange(update);
  update();
}

/**
 * Show mock OTP hint only when mail was mock. Hide when live Resend succeeded.
 */
export function setVerifyHint({ mock, code, message }) {
  const hint = document.getElementById("verifyMockHint");
  if (!hint) return;
  if (mock && code) {
    hint.hidden = false;
    hint.textContent =
      t("auth.mock.code", { code }) + (message ? `（${message}）` : "");
  } else {
    hint.hidden = true;
    hint.textContent = "";
  }
}

export async function bootAuthChrome() {
  startPromoRotation();
  bindPasswordEyes();
  bindStrengthMeter();
  bindUsernameAvailability();
  await loadAuthConfig();
  const hosts = [...document.querySelectorAll("[data-captcha]")];
  await Promise.all(hosts.map((el) => mountTurnstile(el)));
  document.querySelectorAll("[data-auth-goto]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const target = btn.getAttribute("data-auth-goto");
      if (target) showAuthPanel(/** @type {'login'|'signup'|'forgot'|'verify'} */ (target), { pin: true });
    });
  });
  // Seed once from ?auth= (deep link). Do not re-apply after user pins a panel.
  if (authModePinned && currentAuthPanel) {
    showAuthPanel(currentAuthPanel, { pin: true, syncUrl: true });
    return;
  }
  let initial = "login";
  try {
    const mode = new URLSearchParams(location.search).get("auth");
    if (mode && ["login", "signup", "forgot", "verify"].includes(mode)) initial = mode;
  } catch {
    /* ignore */
  }
  // Seed without pinning yet — first goto/submit pins and rewrites URL.
  showAuthPanel(/** @type {'login'|'signup'|'forgot'|'verify'} */ (initial), {
    pin: false,
    syncUrl: initial !== "login",
  });
}
