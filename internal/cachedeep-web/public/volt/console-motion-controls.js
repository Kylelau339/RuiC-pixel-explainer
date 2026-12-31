/**
 * CacheDeep console control motion helpers.
 * Copy-button success flash + reduced-motion flag. No shell/page motion.
 */

const COPIED_MS = 1200;
const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");

function syncReduceFlag() {
  document.documentElement.toggleAttribute("data-cd-reduce-motion", reduceMq.matches);
}

syncReduceFlag();
if (typeof reduceMq.addEventListener === "function") {
  reduceMq.addEventListener("change", syncReduceFlag);
} else if (typeof reduceMq.addListener === "function") {
  reduceMq.addListener(syncReduceFlag);
}

function copySourceText(btn) {
  const targetId = btn.getAttribute("data-copy-target");
  if (targetId) {
    const el = document.getElementById(targetId);
    if (!el) return "";
    if ("value" in el && typeof el.value === "string" && el.value) return el.value.trim();
    return (el.textContent || "").trim();
  }
  const wrap = btn.closest(".cd-copy-line, .cd-copy-row, .cd-copy-block");
  const src = wrap?.querySelector("code, pre, .cd-copy-row_val, textarea, input");
  if (!src) return "";
  if ("value" in src && typeof src.value === "string" && src.value) return src.value.trim();
  return (src.textContent || "").trim();
}

function flashCopied(btn) {
  if (!btn) return;
  const prev = btn.getAttribute("data-cd-copy-label") || btn.textContent;
  btn.setAttribute("data-cd-copy-label", prev);
  btn.classList.add("is-copied");
  const copiedLabel = document.documentElement.lang === "en" ? "Copied" : "已複製";
  if (btn.childElementCount === 0) btn.textContent = copiedLabel;
  window.clearTimeout(btn._cdCopyTimer);
  btn._cdCopyTimer = window.setTimeout(() => {
    btn.classList.remove("is-copied");
    if (btn.childElementCount === 0) {
      btn.textContent = btn.getAttribute("data-cd-copy-label") || prev;
    }
  }, COPIED_MS);
}

async function writeClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

document.addEventListener(
  "click",
  async (event) => {
    const copyBtn = event.target.closest?.("[data-copy-btn]");
    if (copyBtn && document.body.classList.contains("cd-console-v7")) {
      const text = copySourceText(copyBtn);
      if (text) {
        const ok = await writeClipboard(text);
        if (ok) flashCopied(copyBtn);
      }
      return;
    }

    const keyed = event.target.closest?.("[data-copy-key], #copyInviteBtn, #payModalCopy");
    if (keyed && !keyed.disabled) flashCopied(keyed);
  },
  true,
);
