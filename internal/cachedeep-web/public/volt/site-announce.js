/**
 * CacheDeep live announcement bar + loud cache-hit free promo band.
 * Reads GET /api/site-config (no reboot). Optional session dismiss.
 */
import { t, getLang } from "./i18n.js?v=live-20261231";

const CONFIG_URL = "/api/site-config";
const DISMISS_PREFIX = "cd_announce_dismiss_v1:";

let cachedConfig = null;

function lang() {
  return getLang();
}

const HANS_ANNOUNCE = {
  "開幕優惠：快取命中輸入期間完全不計費；未命中與輸出照常。":
    "开幕优惠：缓存命中输入期间完全不计费；未命中与输出照常。",
  "命中完全不計費": "命中完全不计费",
  "DeepSeek 模型已於 12 月 14 日更新，CacheDeep 已同步升級至 1214 版本。模型名稱 deepseek-v4.1-flash 不變，無需修改任何設定；價格與快取計費維持不變。如遇異常請聯絡客服。":
    "DeepSeek 模型已于 12 月 14 日更新，CacheDeep 已同步升级至 1214 版本。模型名称 deepseek-v4.1-flash 不变，无需修改任何设定；价格与缓存计费维持不变。如遇异常请联络客服。",
};

function toHans(s) {
  if (!s) return s;
  return HANS_ANNOUNCE[s] || s;
}

function announceText(cfg) {
  const a = cfg?.announcement || {};
  const loc = lang();
  if (loc === "en") return a.text_en || a.text_zh || "";
  if (loc === "zh-Hans") return a.text_zh_hans || toHans(a.text_zh) || a.text_en || "";
  return a.text_zh || a.text_en || "";
}

function promoLabel(cfg) {
  const p = cfg?.promo || {};
  const loc = lang();
  if (loc === "en") return p.label_en || p.label || t("announce.promo.badge");
  if (loc === "zh-Hans") return p.label_hans || toHans(p.label) || p.label_en || t("announce.promo.badge");
  return p.label || p.label_en || t("announce.promo.badge");
}

function promoLine(cfg) {
  const label = promoLabel(cfg);
  return t("announce.promo.line", { label });
}

function dismissKey(cfg) {
  const a = cfg?.announcement || {};
  return DISMISS_PREFIX + [a.text_zh, a.text_en, a.link, cfg?.updated_at].join("|");
}

function isDismissed(cfg) {
  try {
    return sessionStorage.getItem(dismissKey(cfg)) === "1";
  } catch {
    return false;
  }
}

function setDismissed(cfg) {
  try {
    sessionStorage.setItem(dismissKey(cfg), "1");
  } catch {
    /* ignore */
  }
}

export async function fetchSiteConfig({ signal } = {}) {
  const res = await fetch(CONFIG_URL, {
    signal,
    headers: { Accept: "application/json" },
    cache: "no-cache",
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error(`site-config ${res.status}`);
  cachedConfig = await res.json();
  return cachedConfig;
}

export function getCachedSiteConfig() {
  return cachedConfig;
}

function ensureBar() {
  let el = document.getElementById("cdAnnounce");
  if (el) return el;
  el = document.createElement("aside");
  el.id = "cdAnnounce";
  el.className = "cd-announce";
  el.hidden = true;
  el.setAttribute("aria-live", "polite");
  el.innerHTML = `
    <div class="cd-announce_inner">
      <p class="cd-announce_text">
        <span class="cd-announce_promo" data-cd-announce-promo hidden></span>
        <span data-cd-announce-copy></span>
      </p>
      <button type="button" class="cd-announce_dismiss" data-cd-announce-dismiss aria-label="Dismiss">×</button>
    </div>
  `;

  const shell = document.querySelector(".volt-page_shell");
  const topbar = document.querySelector(".volt-topbar, nav.nav, header.nav, .nav");
  if (shell && topbar && shell.contains(topbar)) {
    topbar.insertAdjacentElement("afterend", el);
  } else if (shell) {
    shell.insertAdjacentElement("afterbegin", el);
  } else if (topbar) {
    topbar.insertAdjacentElement("afterend", el);
  } else {
    document.body.insertAdjacentElement("afterbegin", el);
  }

  el.querySelector("[data-cd-announce-dismiss]")?.addEventListener("click", () => {
    if (cachedConfig) setDismissed(cachedConfig);
    el.hidden = true;
    el.classList.remove("is-on", "is-loud");
  });
  return el;
}

export function renderAnnouncement(cfg) {
  const el = ensureBar();
  const a = cfg?.announcement;
  const hitFree = Boolean(cfg?.promo?.cacheHitFree);
  const show =
    a?.enabled &&
    (a.text_zh || a.text_en) &&
    !isDismissed(cfg);

  el.classList.toggle("is-loud", hitFree);

  if (!show) {
    el.hidden = true;
    el.classList.remove("is-on");
    return;
  }

  const copy = el.querySelector("[data-cd-announce-copy]");
  const promo = el.querySelector("[data-cd-announce-promo]");
  const text = announceText(cfg);
  const rawLink = String(a.link || "").trim();
  const link = /^(https:\/\/[^/\\]|\/(?![/\\]))/.test(rawLink) && !/[\s\\]/.test(rawLink) ? rawLink : "";

  if (copy) {
    if (link) {
      copy.innerHTML = "";
      const anchor = document.createElement("a");
      anchor.href = link;
      anchor.textContent = text;
      copy.appendChild(anchor);
    } else {
      copy.textContent = text;
    }
  }

  if (promo) {
    if (hitFree) {
      promo.hidden = false;
      promo.textContent = promoLabel(cfg);
    } else {
      promo.hidden = true;
    }
  }

  el.hidden = false;
  // Don't restart slide-in when MutationObserver / lang reapply remounts copy.
  if (!el.classList.contains("is-on")) {
    requestAnimationFrame(() => el.classList.add("is-on"));
  }
}

/** Zero cache-hit list price in pricing DOM when promo is on. */
export function applyPromoPricing(cfg, pricing) {
  if (!cfg?.promo?.cacheHitFree || !pricing?.standard) return pricing;
  const free = (tier) => (tier ? { ...tier, input_cache_hit: 0 } : tier);
  const builtIn = ["deepseek-v4.1-flash", "kimi-k3.2-flash"];
  return {
    ...pricing,
    standard: {
      ...pricing.standard,
      input_cache_hit: 0,
      peak: free(pricing.standard.peak),
      off_peak: free(pricing.standard.off_peak),
    },
    models: Array.isArray(pricing.models)
      ? pricing.models.map((m) => (builtIn.includes(m?.model) ? free(m) : m))
      : pricing.models,
    promo: pricing.promo
      ? { ...pricing.promo, input_cache_hit: 0 }
      : pricing.promo,
    active_campaign: {
      ...(pricing.active_campaign || {}),
      badge_label: promoLabel(cfg),
      name: promoLabel(cfg),
    },
    cache_hit_free: true,
  };
}

/** Large lime promo band on auth/console (and any [data-cd-promo-band]). */
export function renderPromoBand(cfg, root = document) {
  const on = Boolean(cfg?.promo?.cacheHitFree);
  const label = promoLabel(cfg);
  const line = promoLine(cfg);
  root.querySelectorAll("[data-cd-promo-band]").forEach((el) => {
    el.hidden = !on;
    el.classList.toggle("is-on", on);
    const badge = el.querySelector("[data-cd-promo-band-badge]");
    const copy = el.querySelector("[data-cd-promo-band-line]");
    if (badge) badge.textContent = label;
    if (copy) copy.textContent = line;
  });
}

export function renderPromoCopy(cfg, root = document) {
  const on = Boolean(cfg?.promo?.cacheHitFree);
  const label = promoLabel(cfg);
  root.querySelectorAll("[data-cd-promo-hitfree]").forEach((el) => {
    el.classList.toggle("is-on", on);
    el.hidden = !on;
    if (on) {
      const custom = el.getAttribute("data-cd-promo-copy");
      el.innerHTML = custom || t("announce.promo.lineHtml", { label });
    }
  });

  root.querySelectorAll("[data-cd-price='standard.hit'], [data-cd-price='ours.peak.hit'], [data-cd-price='ours.offpeak.hit'], [data-cd-price='kimi.hit']").forEach((el) => {
    if (on) el.textContent = "$0";
  });

  const welcome = Number(cfg?.welcome_deep);
  if (welcome > 0) root.querySelectorAll("[data-cd-welcome-deep]").forEach((el) => { el.textContent = String(welcome); });

  renderPromoBand(cfg, root);
}

export async function bootSiteAnnounce(opts = {}) {
  try {
    const cfg = await fetchSiteConfig(opts);
    renderAnnouncement(cfg);
    renderPromoCopy(cfg);
    document.dispatchEvent(new CustomEvent("cd:site-config", { detail: cfg, bubbles: true }));
    return cfg;
  } catch (e) {
    console.warn("[cd] site-config", e.message);
    return null;
  }
}

function reapplyCachedPromo() {
  if (!cachedConfig) return;
  renderAnnouncement(cachedConfig);
  renderPromoCopy(cachedConfig);
}

function wireLangRerender() {
  if (window.__cdAnnounceLangWired) return;
  window.__cdAnnounceLangWired = true;
  document.addEventListener("click", (e) => {
    if (!e.target?.closest?.("[data-cd-lang]")) return;
    // overlay.js writes cachedeep-lang then applyDict — paint after that.
    [50, 200, 500].forEach((ms) => setTimeout(reapplyCachedPromo, ms));
  });
  try {
    const obs = new MutationObserver(() => reapplyCachedPromo());
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang", "data-lang"],
    });
  } catch {
    /* ignore */
  }
  window.addEventListener("cd:site-config", (ev) => {
    if (ev?.detail) {
      cachedConfig = ev.detail;
      reapplyCachedPromo();
    }
  });
  document.addEventListener("cd:lang", () => {
    [30, 150, 400].forEach((ms) => setTimeout(reapplyCachedPromo, ms));
  });
}

if (typeof window !== "undefined" && !window.__cdAnnounceBooted) {
  window.__cdAnnounceBooted = true;
  if (!document.querySelector('link[href*="site-announce.css"]')) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/volt/site-announce.css?v=api83-sq-01";
    document.head.appendChild(link);
  }

  wireLangRerender();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => bootSiteAnnounce());
  } else {
    bootSiteAnnounce();
  }
}
