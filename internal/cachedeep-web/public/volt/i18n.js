/**
 * Shared locale helper for CacheDeep public FE (landing / docs / console / status).
 * Persists in localStorage; overlay.js owns the switcher UI + cd:lang event.
 */
import { dictionaries, defaultLocale, locales } from "./dictionaries.js?v=od-status-01";

export const LANG_KEY = "cachedeep-lang";

/** @typedef {'en' | 'zh-Hant' | 'zh-Hans'} Locale */

/**
 * @returns {Locale}
 */
export function getLang() {
  let stored = "";
  try {
    stored = localStorage.getItem(LANG_KEY) || "";
  } catch {
    /* ignore */
  }
  if (locales.includes(stored)) return /** @type {Locale} */ (stored);
  const nav = (typeof navigator !== "undefined" && navigator.language) || "";
  if (nav.startsWith("zh")) {
    if (/tw|hk|mo|hant/i.test(nav)) return "zh-Hant";
    return "zh-Hans";
  }
  if (nav.startsWith("en")) return "en";
  return defaultLocale;
}

/**
 * @param {Locale|string} lang
 * @returns {Record<string, string>}
 */
export function dictFor(lang) {
  const key = locales.includes(lang) ? lang : defaultLocale;
  return dictionaries[key] || dictionaries[defaultLocale] || {};
}

/**
 * Interpolate `{name}` placeholders.
 * @param {string} template
 * @param {Record<string, string|number|undefined|null>} [vars]
 */
export function format(template, vars) {
  if (!vars || !template) return template || "";
  return String(template).replace(/\{(\w+)\}/g, (_, k) =>
    vars[k] != null ? String(vars[k]) : ""
  );
}

/**
 * Translate a dictionary key for the active (or forced) locale.
 * @param {string} key
 * @param {Record<string, string|number|undefined|null>} [vars]
 * @param {Locale|string} [lang]
 */
export function t(key, vars, lang) {
  const loc = lang || getLang();
  const dict = dictFor(loc);
  const fallback = dictionaries[defaultLocale] || {};
  const en = dictionaries.en || {};
  const raw = dict[key] ?? fallback[key] ?? en[key] ?? key;
  return format(raw, vars);
}

/**
 * @param {(lang: Locale) => void} fn
 * @returns {() => void}
 */
export function onLangChange(fn) {
  const handler = (e) => {
    const lang = e?.detail?.lang || getLang();
    fn(/** @type {Locale} */ (lang));
  };
  document.addEventListener("cd:lang", handler);
  return () => document.removeEventListener("cd:lang", handler);
}

/**
 * Persist lang + update <html lang>. Does not paint — overlay setLang does full apply.
 * @param {Locale|string} next
 */
export function persistLang(next) {
  if (!locales.includes(next)) return getLang();
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    /* ignore */
  }
  document.documentElement.lang = next;
  document.documentElement.dataset.lang = next;
  return /** @type {Locale} */ (next);
}
