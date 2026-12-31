/**
 * Shared Shell Controller for CacheDeep /, /pricing/, and /status/.
 * Handles:
 *  - Dark/Light rocker switch with transition suppression
 *  - Scrolled frosted header + Fullscreen mobile menu
 *  - Ambient pointer glow (pointer: fine only; native cursor stays visible)
 *  - CTRL+K Quick Developer Command Palette
 *  - Live HKT clock + active pricing window indicator
 *  - Language sync (cooperates with overlay.js on /status/)
 */
import { initMesh } from "./cd-next-mesh.js?v=v7-02";
import { nextDict, nextLocales, nextDefaultLocale } from "./cd-next-dict.js?v=cm-pub-01";

const THEME_KEY = "cachedeep-next-theme";
const LANG_KEY = "cachedeep-lang";
const BASE_URL = "https://api.cachedeep.com/v1";

function safeGet(key) {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function safeSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    /* ignore */
  }
}

export function getLang() {
  const stored = safeGet(LANG_KEY);
  if (nextLocales.includes(stored)) return stored;
  const nav = (navigator.language || "").toLowerCase();
  if (nav.startsWith("zh")) return /tw|hk|mo|hant/.test(nav) ? "zh-Hant" : "zh-Hans";
  if (nav.startsWith("en")) return "en";
  return nextDefaultLocale;
}

export function dictFor(lang = getLang()) {
  return nextDict[lang] || nextDict[nextDefaultLocale];
}

export function showToast(text) {
  let el = document.getElementById("cdToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "cdToast";
    el.className = "cd-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("is-on");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove("is-on"), 1800);
}

export async function copyToClipboard(text, btn) {
  const d = dictFor();
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(d["cmd.copied"] || "已複製");
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = d["common.copied"] || "已複製";
      btn.classList.add("is-done");
      setTimeout(() => {
        btn.textContent = prev;
        btn.classList.remove("is-done");
      }, 1500);
    }
  } catch {
    showToast(text);
  }
}

function initTheme() {
  const saved = safeGet(THEME_KEY);
  const initial = saved === "light" || saved === "dark" ? saved : "dark";
  document.documentElement.setAttribute("data-cd-theme", initial);

  const syncButtons = (theme) => {
    document.querySelectorAll("[data-cd-theme-toggle]").forEach((btn) => {
      btn.setAttribute("aria-checked", theme === "light" ? "true" : "false");
      btn.setAttribute("aria-label", theme === "light" ? "Switch to dark theme" : "Switch to light theme");
    });
  };
  syncButtons(initial);

  const toggle = () => {
    const cur = document.documentElement.getAttribute("data-cd-theme") === "light" ? "light" : "dark";
    const next = cur === "light" ? "dark" : "light";
    document.documentElement.classList.add("cd-theme-switching");
    document.documentElement.setAttribute("data-cd-theme", next);
    safeSet(THEME_KEY, next);
    syncButtons(next);
    void document.documentElement.offsetHeight;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.documentElement.classList.remove("cd-theme-switching");
      });
    });
  };

  document.querySelectorAll("[data-cd-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggle);
  });
}

function initPointerGlow() {
  const glow = document.querySelector(".cd-pointer-glow");
  if (!glow) return;
  const fine = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!fine || reduce) return;
  let shown = false;
  window.addEventListener(
    "pointermove",
    (e) => {
      glow.style.transform = `translate3d(${e.clientX - 120}px, ${e.clientY - 120}px, 0)`;
      if (!shown) {
        shown = true;
        glow.style.opacity = "0.75";
      }
    },
    { passive: true }
  );
  document.addEventListener("pointerleave", () => {
    shown = false;
    glow.style.opacity = "0";
  });
}

function initScrolledNav() {
  const nav = document.querySelector(".cd-nav");
  if (!nav) return;
  const sync = () => nav.classList.toggle("is-scrolled", window.scrollY > 18);
  sync();
  window.addEventListener("scroll", sync, { passive: true });
}

function initMobileMenu() {
  const openBtn = document.querySelector("[data-cd-menu-open]");
  const overlay = document.getElementById("cdMenuOverlay");
  const closeBtn = document.querySelector("[data-cd-menu-close]");
  if (!openBtn || !overlay) return;

  const setOpen = (on) => {
    overlay.classList.toggle("is-open", on);
    overlay.setAttribute("aria-hidden", on ? "false" : "true");
    openBtn.setAttribute("aria-expanded", on ? "true" : "false");
    document.body.style.overflow = on ? "hidden" : "";
    document.documentElement.style.overflow = on ? "hidden" : "";
    if (on && closeBtn) closeBtn.focus();
    else if (!on) openBtn.focus();
  };

  openBtn.addEventListener("click", () => setOpen(true));
  closeBtn?.addEventListener("click", () => setOpen(false));
  overlay.querySelectorAll("a").forEach((a) => {
    a.addEventListener("click", () => setOpen(false));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlay.classList.contains("is-open")) {
      setOpen(false);
    }
  });
}

let activeWindow = "off_peak";
function isPeakByClock(now) {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (mins >= 60 && mins < 240) || (mins >= 360 && mins < 600);
}

function initClock() {
  const timeEl = document.getElementById("cdClockTime");
  const modeEl = document.getElementById("cdClockMode");
  const dotEl = document.getElementById("cdClockDot");
  if (!timeEl) return;

  const paint = () => {
    const now = new Date();
    const hkt = now.toLocaleTimeString("en-GB", {
      timeZone: "Asia/Hong_Kong",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    });
    timeEl.textContent = `UTC+8 ${hkt}`;
    const d = dictFor();
    const peak = activeWindow ? activeWindow === "peak" : isPeakByClock(now);
    if (modeEl) modeEl.textContent = peak ? d["clock.peak"] : d["clock.offpeak"];
    if (dotEl) dotEl.classList.toggle("is-offpeak", !peak);
  };

  paint();
  setInterval(paint, 15000);
  document.addEventListener("cd:pricing", (ev) => {
    const w = ev?.detail?.pricing?.active_window;
    if (w === "peak" || w === "off_peak") {
      activeWindow = w;
      paint();
    }
  });
  document.addEventListener("cd:next-lang", paint);
}

function buildCommands(d) {
  return [
    { id: "copy-base", num: "01", label: d["cmd.copyBase"], meta: "api.cachedeep.com/v1", action: () => copyToClipboard(BASE_URL) },
    {
      id: "copy-curl",
      num: "02",
      label: d["cmd.copyCurl"],
      meta: "deepseek-v4.1-flash",
      action: () =>
        copyToClipboard(
          `curl ${BASE_URL}/chat/completions -H "Authorization: Bearer $CACHEDEEP_API_KEY" -H "Content-Type: application/json" -d '{"model":"deepseek-v4.1-flash","messages":[{"role":"user","content":"ping"}]}'`
        ),
    },
    {
      id: "copy-kimi",
      num: "03",
      label: d["cmd.copyKimi"],
      meta: "kimi-k3.2-flash",
      action: () =>
        copyToClipboard(
          `curl ${BASE_URL}/chat/completions -H "Authorization: Bearer $CACHEDEEP_API_KEY" -H "Content-Type: application/json" -d '{"model":"kimi-k3.2-flash","messages":[{"role":"user","content":"ping"}]}'`
        ),
    },
    { id: "go-models", num: "04", label: d["cmd.goModels"], meta: "/docs/#models", href: "/docs/#models" },
    { id: "go-pricing", num: "05", label: d["cmd.goPricing"], meta: "/pricing/", href: "/pricing/" },
    { id: "go-status", num: "06", label: d["cmd.goStatus"], meta: "/status/", href: "/status/" },
    { id: "go-changelog", num: "07", label: d["cmd.goChangelog"], meta: "/changelog/", href: "/changelog/" },
    { id: "go-community", num: "08", label: d["cmd.goCommunity"], meta: "/community/", href: "/community/" },
    { id: "go-console", num: "09", label: d["cmd.goConsole"], meta: "/console/", href: "/console/?auth=signup" },
  ];
}

function initCommandPalette() {
  const trigger = document.getElementById("cdCmdTrigger");
  const dialog = document.getElementById("cdCmdDialog");
  const input = document.getElementById("cdCmdInput");
  const list = document.getElementById("cdCmdList");
  const closeBtn = document.getElementById("cdCmdClose");
  if (!dialog || !list) return;

  const render = (q = "") => {
    const d = dictFor();
    const term = q.trim().toLowerCase();
    const items = buildCommands(d).filter(
      (it) => !term || `${it.label} ${it.meta}`.toLowerCase().includes(term)
    );
    list.innerHTML = "";
    items.forEach((it) => {
      const li = document.createElement("li");
      li.className = "cd-cmd-item";
      if (it.href) {
        const a = document.createElement("a");
        a.href = it.href;
        a.innerHTML = `<span class="cd-cmd-item__left"><span class="cd-cmd-item__num">${it.num}</span><span class="cd-cmd-item__label">${it.label}</span></span><span class="cd-cmd-item__meta">${it.meta}</span>`;
        a.addEventListener("click", () => dialog.close());
        li.appendChild(a);
      } else {
        const b = document.createElement("button");
        b.type = "button";
        b.innerHTML = `<span class="cd-cmd-item__left"><span class="cd-cmd-item__num">${it.num}</span><span class="cd-cmd-item__label">${it.label}</span></span><span class="cd-cmd-item__meta">${it.meta}</span>`;
        b.addEventListener("click", () => {
          it.action();
          dialog.close();
        });
        li.appendChild(b);
      }
      list.appendChild(li);
    });
  };

  const open = () => {
    render(input ? input.value : "");
    if (!dialog.open) dialog.showModal();
    setTimeout(() => input?.focus(), 20);
  };

  trigger?.addEventListener("click", open);
  closeBtn?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  input?.addEventListener("input", () => render(input.value));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (dialog.open) dialog.close();
      else open();
    }
  });
  document.addEventListener("cd:next-lang", () => {
    if (dialog.open) render(input ? input.value : "");
  });
}

function applyShellI18n(lang) {
  const d = dictFor(lang);
  document.querySelectorAll("[data-next-i18n]").forEach((el) => {
    const key = el.getAttribute("data-next-i18n");
    if (!key || d[key] == null) return;
    const mode = el.getAttribute("data-next-mode") || "text";
    if (mode === "html") el.innerHTML = String(d[key]);
    else if (mode === "placeholder") el.setAttribute("placeholder", String(d[key]));
    else if (mode === "attr") {
      el.setAttribute(el.getAttribute("data-next-attr") || "aria-label", String(d[key]));
    } else {
      el.textContent = String(d[key]);
    }
  });

  document.querySelectorAll("[data-cd-lang]").forEach((btn) => {
    const on = btn.getAttribute("data-cd-lang") === lang;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function initLanguage() {
  const owner = document.documentElement.getAttribute("data-cd-lang-owner") || "next";
  const apply = (lang) => {
    const clean = nextLocales.includes(lang) ? lang : nextDefaultLocale;
    if (owner === "next") {
      document.documentElement.lang = clean;
      document.documentElement.dataset.lang = clean;
      const d = dictFor(clean);
      const pageKey = document.documentElement.getAttribute("data-cd-page") || "home";
      const tKey = `${pageKey}.meta.title`;
      const descKey = `${pageKey}.meta.desc`;
      if (d[tKey]) document.title = d[tKey];
      const meta = document.querySelector('meta[name="description"]');
      if (meta && d[descKey]) meta.setAttribute("content", d[descKey]);
    }
    applyShellI18n(clean);
    document.dispatchEvent(new CustomEvent("cd:next-lang", { detail: { lang: clean, dict: dictFor(clean) } }));
  };

  if (owner === "next") {
    document.querySelectorAll("[data-cd-lang]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const next = btn.getAttribute("data-cd-lang");
        if (!nextLocales.includes(next)) return;
        safeSet(LANG_KEY, next);
        apply(next);
        document.dispatchEvent(new CustomEvent("cd:lang", { detail: { lang: next } }));
      });
    });
  } else {
    // overlay.js owns data-i18n and fires cd:lang on /status/
    document.addEventListener("cd:lang", (ev) => {
      const next = ev?.detail?.lang || getLang();
      apply(next);
    });
  }

  apply(getLang());
}

// Boot shared shell
initTheme();
initMesh("cd-mesh");
initPointerGlow();
initScrolledNav();
initMobileMenu();
initClock();
initCommandPalette();
initLanguage();
