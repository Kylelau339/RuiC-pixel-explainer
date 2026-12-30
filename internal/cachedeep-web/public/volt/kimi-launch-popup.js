/**
 * CacheDeep — Kimi K3.2 Flash Launch Announcement Popup
 * Self-contained, pure DOM (zero innerHTML), 3-locale, dual-theme, 7-day dismiss memory.
 */
const DISMISS_KEY = "cd_kimi_k32_popup_dismiss_v1";
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const COPY = {
  "zh-Hant": {
    tag: "NEW MODEL",
    kicker: "新模型上線",
    title: "kimi-k3.2-flash 正式推出",
    lead: "232K 超長上下文、32K 輸出，全日固定單價免計算尖離峰；快取命中輸入永久 $0 不計費，與現有 API 金鑰共用餘額。",
    s1l: "未命中輸入 / 1M",
    s2l: "快取命中輸入",
    s2v: "$0 永久",
    s3l: "輸出 / 1M",
    meta: "232K ctx · 32K out · 僅支援 /v1/chat/completions（拒絕 json_schema）",
    ctaPrimary: "立即領 3 Deep 體驗 →",
    ctaSecondary: "查看規格與價目",
    closeLabel: "關閉公告",
    dontShow: "7 天內不再顯示",
    footnote: "註冊免綁卡 · 餘額永久不過期",
  },
  "zh-Hans": {
    tag: "NEW MODEL",
    kicker: "新模型上线",
    title: "kimi-k3.2-flash 正式推出",
    lead: "232K 超长上下文、32K 输出，全日固定单价免计算峰谷时段；缓存命中输入永久 $0 不计费，与现有 API 密钥共用余额。",
    s1l: "未命中输入 / 1M",
    s2l: "缓存命中输入",
    s2v: "$0 永久",
    s3l: "输出 / 1M",
    meta: "232K ctx · 32K out · 仅支持 /v1/chat/completions（拒绝 json_schema）",
    ctaPrimary: "立即领 3 Deep 体验 →",
    ctaSecondary: "查看规格与价目",
    closeLabel: "关闭公告",
    dontShow: "7 天内不再显示",
    footnote: "注册免绑卡 · 余额永久不过期",
  },
  en: {
    tag: "NEW MODEL",
    kicker: "Now Available",
    title: "kimi-k3.2-flash is live",
    lead: "232K context and 32K max output with flat all-day pricing — no peak/off-peak math. Cache-hit input is permanently $0, sharing your existing balance.",
    s1l: "Miss Input / 1M",
    s2l: "Cache Hit Input",
    s2v: "$0 Forever",
    s3l: "Output / 1M",
    meta: "232K ctx · 32K out · /v1/chat/completions only (no json_schema)",
    ctaPrimary: "Try with 3 Free Deep →",
    ctaSecondary: "Specs & Pricing",
    closeLabel: "Close announcement",
    dontShow: "Don't show for 7 days",
    footnote: "No card required · Credits never expire",
  },
};

function getLang() {
  try {
    const a = localStorage.getItem("cachedeep-next-lang") || localStorage.getItem("cachedeep-lang") || "";
    if (COPY[a]) return a;
  } catch { /* ignore */ }
  const doc = document.documentElement.lang || "";
  if (COPY[doc]) return doc;
  return "zh-Hant";
}

function isDismissed() {
  if (new URLSearchParams(location.search).get("kimi-popup") === "1") return false;
  try {
    const raw = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return raw > 0 && Date.now() - raw < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

function setDismissed() {
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignore */ }
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "on") {
      for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    } else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of Array.isArray(children) ? children : [children]) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

function mountPopup() {
  if (isDismissed()) return;
  if (document.getElementById("cdKimiLaunchPopup")) return;
  const copy = COPY[getLang()] || COPY["zh-Hant"];

  const close = () => {
    setDismissed();
    backdrop.classList.remove("is-open");
    document.removeEventListener("keydown", onKey);
    setTimeout(() => backdrop.remove(), 260);
  };

  const onKey = (e) => {
    if (e.key === "Escape") close();
  };

  const backdrop = el("div", {
    id: "cdKimiLaunchPopup",
    class: "cd-kimi-pop-backdrop",
    role: "presentation",
    on: {
      click: (e) => {
        if (e.target === backdrop) close();
      },
    },
  });

  const dialog = el("div", {
    class: "cd-kimi-pop",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "cdKimiPopTitle",
  }, [
    el("button", {
      type: "button",
      class: "cd-kimi-pop__close",
      "aria-label": copy.closeLabel,
      text: "×",
      on: { click: close },
    }),
    el("div", { class: "cd-kimi-pop__eyebrow" }, [
      el("span", { class: "cd-kimi-pop__tag", text: copy.tag }),
      el("span", { class: "cd-kimi-pop__kicker", text: copy.kicker }),
    ]),
    el("div", { class: "cd-kimi-pop__head" }, [
      el("img", {
        class: "cd-kimi-pop__logo",
        src: "/media/frontend/logo-kimi.svg",
        alt: "Kimi",
        width: "34",
        height: "34",
      }),
      el("h2", { id: "cdKimiPopTitle", class: "cd-kimi-pop__title", text: copy.title }),
    ]),
    el("p", { class: "cd-kimi-pop__lead", text: copy.lead }),
    el("div", { class: "cd-kimi-pop__grid" }, [
      el("div", { class: "cd-kimi-pop__stat" }, [
        el("span", { text: copy.s1l }),
        el("strong", { text: "$0.15" }),
      ]),
      el("div", { class: "cd-kimi-pop__stat cd-kimi-pop__stat--free" }, [
        el("span", { text: copy.s2l }),
        el("strong", { text: copy.s2v }),
      ]),
      el("div", { class: "cd-kimi-pop__stat" }, [
        el("span", { text: copy.s3l }),
        el("strong", { text: "$0.60" }),
      ]),
    ]),
    el("p", { class: "cd-kimi-pop__meta", text: copy.meta }),
    el("div", { class: "cd-kimi-pop__actions" }, [
      el("a", {
        class: "cd-kimi-pop__btn cd-kimi-pop__btn--primary",
        href: "/console/?auth=signup",
        text: copy.ctaPrimary,
        on: { click: () => setDismissed() },
      }),
      el("a", {
        class: "cd-kimi-pop__btn",
        href: "/docs/#kimi-pricing",
        text: copy.ctaSecondary,
        on: { click: () => setDismissed() },
      }),
    ]),
    el("div", { class: "cd-kimi-pop__foot" }, [
      el("span", { text: copy.footnote }),
      el("button", { type: "button", class: "cd-kimi-pop__dismiss", text: copy.dontShow, on: { click: close } }),
    ]),
  ]);

  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
  document.addEventListener("keydown", onKey);
  requestAnimationFrame(() => requestAnimationFrame(() => backdrop.classList.add("is-open")));
}

function schedulePopup() {
  if (isDismissed()) return;
  const delay = document.querySelector(".cd-preloader") ? 1900 : 900;
  setTimeout(() => {
    // Wait a touch longer if preloader still active
    if (document.documentElement.classList.contains("is-loading")) {
      setTimeout(mountPopup, 1200);
    } else {
      mountPopup();
    }
  }, delay);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", schedulePopup);
} else {
  schedulePopup();
}
