/**
 * OD homepage i18n — 繁 / 简 / EN.
 * Shares cachedeep-lang with free-days poster / rest of site.
 */
import { LANG_KEY, persistLang } from "./i18n.js?v=live-20261231";
import { odDict, odLocales, odDefaultLocale } from "./od-landing-dict.js?v=price-025-01";

function getLang() {
  let stored = "";
  try {
    stored = localStorage.getItem(LANG_KEY) || "";
  } catch {
    /* ignore */
  }
  if (odLocales.includes(stored)) return stored;
  const nav = (typeof navigator !== "undefined" && navigator.language) || "";
  if (nav.startsWith("zh")) {
    if (/tw|hk|mo|hant/i.test(nav)) return "zh-Hant";
    return "zh-Hans";
  }
  if (nav.startsWith("en")) return "en";
  return odDefaultLocale;
}

function dictFor(lang) {
  return odDict[odLocales.includes(lang) ? lang : odDefaultLocale] || odDict[odDefaultLocale];
}

function applyOne(el, value) {
  if (value == null) return;
  const mode = el.getAttribute("data-i18n-mode") || "text";
  if (mode === "html") {
    el.innerHTML = String(value);
  } else if (mode === "attr") {
    const attr = el.getAttribute("data-i18n-attr") || "aria-label";
    el.setAttribute(attr, String(value));
  } else {
    el.textContent = String(value);
  }
}

function applyDict(lang) {
  const dict = dictFor(lang);
  document.documentElement.lang = lang === "en" ? "en" : lang;
  document.documentElement.dataset.lang = lang;
  if (dict["od.meta.title"]) document.title = dict["od.meta.title"];
  const meta = document.querySelector('meta[name="description"]');
  if (meta && dict["od.meta.desc"]) meta.setAttribute("content", dict["od.meta.desc"]);

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (!key || dict[key] == null) return;
    applyOne(el, dict[key]);
  });

  syncLangButtons(lang);
  document.dispatchEvent(new CustomEvent("cd:od-calc-i18n", { detail: { lang, dict } }));
  document.dispatchEvent(new CustomEvent("cd:lang-pricing", { detail: { lang } }));
}

function syncLangButtons(lang) {
  document.querySelectorAll("[data-cd-lang]").forEach((btn) => {
    const on = btn.getAttribute("data-cd-lang") === lang;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function setLang(next) {
  if (!odLocales.includes(next)) return;
  persistLang(next);
  applyDict(next);
  document.dispatchEvent(new CustomEvent("cd:lang", { detail: { lang: next } }));
}

function wireSwitcher() {
  document.querySelectorAll("[data-cd-lang]").forEach((btn) => {
    if (btn.dataset.odLangWired === "1") return;
    btn.dataset.odLangWired = "1";
    btn.addEventListener(
      "click",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        setLang(btn.getAttribute("data-cd-lang"));
      },
      true
    );
  });
}

wireSwitcher();
applyDict(getLang());

export { setLang, applyDict, getLang, dictFor };
