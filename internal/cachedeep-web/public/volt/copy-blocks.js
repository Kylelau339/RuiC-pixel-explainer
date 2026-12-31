/**
 * One-click copy for quickstart / docs code blocks.
 * Toast defaults via i18n「已複製」; pass data-copy-toast to override.
 */

import { t } from "./i18n.js?v=api133-01";

const TOAST_ID = "cdCopyToast";

function ensureToast() {
  let el = document.getElementById(TOAST_ID);
  if (el) return el;
  el = document.createElement("div");
  el.id = TOAST_ID;
  el.className = "cd-copy-toast";
  el.hidden = true;
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  document.body.appendChild(el);
  return el;
}

export function showCopyToast(msg) {
  const el = ensureToast();
  el.textContent = msg != null ? msg : t("common.copied");
  el.hidden = false;
  el.classList.add("is-on");
  clearTimeout(showCopyToast._t);
  showCopyToast._t = setTimeout(() => {
    el.classList.remove("is-on");
    el.hidden = true;
  }, 1600);
}

async function writeClipboard(text) {
  const value = String(text ?? "").replace(/\u00a0/g, " ");
  if (!value) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function resolveCopyText(btn) {
  const explicit = btn.getAttribute("data-copy-text");
  if (explicit != null && explicit !== "") return explicit;

  const targetId = btn.getAttribute("data-copy-target");
  if (targetId) {
    const el = document.getElementById(targetId);
    if (!el) return "";
    return el.getAttribute("data-copy-text") || el.textContent || "";
  }

  const block = btn.closest(".cd-copy-block, .cd-copy-row");
  if (block) {
    const pre = block.querySelector("pre, code.cd-copy-row_val, [data-copy-source]");
    if (pre) return pre.getAttribute("data-copy-text") || pre.textContent || "";
  }
  return "";
}

export function initCopyBlocks(root = document) {
  if (root.__cdCopyBound) return;
  root.__cdCopyBound = true;
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-copy-btn]");
    if (!btn || !root.contains(btn)) return;
    e.preventDefault();
    const text = resolveCopyText(btn);
    const ok = await writeClipboard(text);
    const toast = btn.getAttribute("data-copy-toast") || t("common.copied");
    if (ok) {
      showCopyToast(toast);
      btn.classList.add("is-copied");
      clearTimeout(btn._cdCopyT);
      btn._cdCopyT = setTimeout(() => btn.classList.remove("is-copied"), 1200);
    } else {
      showCopyToast(t("common.copyFail"));
    }
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initCopyBlocks(document), { once: true });
  } else {
    initCopyBlocks(document);
  }
}
