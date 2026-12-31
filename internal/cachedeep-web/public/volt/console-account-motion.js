/**
 * Account-surface motion for credits, invite, support, settings, and check-in.
 * Dialogs keep the native `hidden` contract; open/close add is-open / is-leaving.
 */

const REDUCE_MQ = "(prefers-reduced-motion: reduce)";
const closeTimers = new WeakMap();
const layerGen = new WeakMap();

function bumpLayer(el) {
  const next = (layerGen.get(el) || 0) + 1;
  layerGen.set(el, next);
  return next;
}
const ACCOUNT_PANELS = new Set(["credits", "invite", "support", "settings"]);
const FEEDBACK_IDS = [
  "redeemStatus",
  "opcPayStatus",
  "passPayStatus",
  "payModalStatus",
  "inviteStatusBar",
  "inviteErrorBar",
  "billingInviteBindStatus",
  "emailPrefsStatus",
  "settingsPassMatch",
];

export function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia && window.matchMedia(REDUCE_MQ).matches);
  } catch {
    return false;
  }
}

export function openMotionLayer(el) {
  if (!el) return;
  const pending = closeTimers.get(el);
  if (pending) {
    clearTimeout(pending);
    closeTimers.delete(el);
  }
  bumpLayer(el);
  el.hidden = false;
  el.classList.remove("is-leaving");
  if (prefersReducedMotion()) {
    el.classList.add("is-open");
    return;
  }
  el.classList.remove("is-open");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (!el.hidden) el.classList.add("is-open");
    });
  });
}

export function closeMotionLayer(el) {
  if (!el || el.hidden) return Promise.resolve();
  const finish = () => {
    el.hidden = true;
    el.classList.remove("is-open", "is-leaving");
    closeTimers.delete(el);
  };
  if (prefersReducedMotion()) {
    finish();
    return Promise.resolve();
  }
  const gen = bumpLayer(el);
  el.classList.remove("is-open");
  el.classList.add("is-leaving");
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (layerGen.get(el) !== gen) {
        resolve();
        return;
      }
      finish();
      resolve();
    }, 200);
    closeTimers.set(el, timer);
  });
}

export function pulseFeedback(el) {
  if (!el || el.hidden) return;
  el.classList.remove("is-fresh");
  if (prefersReducedMotion()) return;
  void el.offsetWidth;
  el.classList.add("is-fresh");
}

function enterPanel(panel) {
  if (!panel || panel.hidden) return;
  panel.classList.remove("is-account-enter");
  if (prefersReducedMotion()) return;
  void panel.offsetWidth;
  panel.classList.add("is-account-enter");
  window.setTimeout(() => panel.classList.remove("is-account-enter"), 900);
}

function watchFeedback(el) {
  if (!el || el.dataset.cdMotionWatch === "1") return;
  el.dataset.cdMotionWatch = "1";
  const mo = new MutationObserver((records) => {
    // pulseFeedback toggles is-fresh. Watching class would call it again forever
    // and freeze the page as soon as a status line is shown.
    const onlyPulseClass = records.every((record) => record.type === "attributes" && record.attributeName === "class");
    if (onlyPulseClass) return;
    if (!el.hidden && (el.textContent || "").trim()) pulseFeedback(el);
  });
  mo.observe(el, { attributes: true, attributeFilter: ["hidden", "class"], childList: true, characterData: true, subtree: true });
}

function watchCheckin(mount) {
  if (!mount || mount.dataset.cdMotionWatch === "1") return;
  mount.dataset.cdMotionWatch = "1";
  const mo = new MutationObserver(() => {
    const strip = mount.querySelector(".cd-ck-strip");
    if (!strip) return;
    if (prefersReducedMotion()) return;
    strip.classList.add("is-fresh");
    const status = strip.querySelector(".cd-ck-status");
    if (status) pulseFeedback(status);
    const cap = strip.querySelector(".cd-ck-captcha");
    if (cap) cap.classList.add("is-fresh");
    const hist = strip.querySelector(".cd-ck-history");
    if (hist) hist.classList.add("is-fresh");
    if (strip.classList.contains("is-claimed")) {
      const today = strip.querySelector(".cd-ck-day.is-today, .cd-ck-day.is-claimed");
      today?.classList.add("is-just-claimed");
    }
  });
  mo.observe(mount, { childList: true, subtree: true });
}

function onEscape(e) {
  if (e.key !== "Escape") return;
  const open = document.querySelector(".cd-entry-modal:not([hidden]), .cd-pay-modal:not([hidden]), .cd-sup-confirm:not([hidden])");
  if (!open) return;
  if (open.id === "emailChangeModal") {
    document.getElementById("emailChangeCancelBtn")?.click();
    return;
  }
  if (open.id === "payModal") {
    document.getElementById("payModalClose")?.click();
    return;
  }
  open.querySelector("[data-cd-confirm-cancel]")?.click();
}

export function bootAccountMotion() {
  if (document.documentElement.dataset.cdAccountMotion === "1") return;
  document.documentElement.dataset.cdAccountMotion = "1";

  document.querySelectorAll("[data-console-panel]").forEach((panel) => {
    const name = panel.getAttribute("data-console-panel") || "";
    if (!ACCOUNT_PANELS.has(name)) return;
    const mo = new MutationObserver(() => {
      if (!panel.hidden) enterPanel(panel);
    });
    mo.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    if (!panel.hidden) enterPanel(panel);
  });

  FEEDBACK_IDS.forEach((id) => watchFeedback(document.getElementById(id)));
  watchCheckin(document.getElementById("checkinStripMount"));
  document.addEventListener("keydown", onEscape);
}
