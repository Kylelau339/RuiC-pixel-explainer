import { BRAND, PRICING } from "./brand.js?v=api103-01";
import { dictionaries, defaultLocale, locales } from "./dictionaries.js?v=live-20261231";
import { getLang, LANG_KEY, persistLang } from "./i18n.js?v=live-20261231";
import {
  deepStackWordmarkHtml,
  deepStackLoaderHtml,
  deepStackMarkSvg,
  playLoaderIntro,
  playLoaderOutro,
  setStackPhase,
} from "./deep-stack-logo.js";

const THEME_KEY = "cachedeep-theme";

/** API-133: honor prefers-reduced-motion */
function prefersReducedMotion() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}


const $ = (sel, root = document) => root.querySelector(sel);
const $all = (sel, root = document) => [...root.querySelectorAll(sel)];

let _cancelLoaderIntro = null;
let _releasing = false;

function getTheme() {
  // Site is light-only — ignore OS / persisted dark.
  return "light";
}

let _lockingHero = false;
/** Collapse stacked hero chips to one node — prevents loader→main ghost overlaps. */
function lockHeroTitle(preferredText) {
  if (_lockingHero) return;
  const root = $(".hero_titles");
  if (!root) return;
  const titles = $all(".hero_titles > .hero_title");
  if (!titles.length) return;
  const text =
    preferredText ||
    titles[0].getAttribute("data-chip-text") ||
    titles[0].textContent.trim() ||
    "API keys";
  // Already clean — avoid MutationObserver feedback loops
  if (
    titles.length === 1 &&
    !titles[0].querySelector(".hero_title-char") &&
    titles[0].textContent.trim() === text &&
    !titles[0].getAttribute("style")
  ) {
    return;
  }
  _lockingHero = true;
  try {
    const keep = titles[0];
    keep.removeAttribute("style");
    keep.setAttribute("data-hero-chip", "0");
    keep.setAttribute("data-chip-text", text);
    keep.textContent = text;
    titles.slice(1).forEach((el) => el.remove());
  } finally {
    _lockingHero = false;
  }
}

function flattenTextEl(el, value) {
  if (!el) return;
  const text = value != null ? value : el.textContent;
  el.textContent = text;
  el.style?.removeProperty?.("width");
  el.style?.removeProperty?.("height");
  el.style?.removeProperty?.("transform");
}

/** Plain text from allowlisted hero.lead HTML (for aria-label). */
function plainFromHtml(html) {
  const box = document.createElement("div");
  box.innerHTML = String(html ?? "");
  return (box.textContent || "").trim();
}

/**
 * Apply hero.lead with allowlisted emphasis only:
 * text nodes + <span class="cd-em"> / <span class="cd-em-xl">.
 */
function setSafeEmHtml(el, html) {
  if (!el) return;
  const src = String(html ?? "");
  if (!/<[a-z]/i.test(src)) {
    flattenTextEl(el, src);
    return;
  }
  const wrap = document.createElement("div");
  wrap.innerHTML = src;
  const frag = document.createDocumentFragment();
  wrap.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      frag.appendChild(document.createTextNode(child.textContent || ""));
      return;
    }
    if (child.nodeType === Node.ELEMENT_NODE && child.tagName === "SPAN") {
      const cls = (child.getAttribute("class") || "").trim();
      if (cls === "cd-em" || cls === "cd-em-xl") {
        const span = document.createElement("span");
        span.className = cls;
        span.textContent = child.textContent || "";
        frag.appendChild(span);
        return;
      }
    }
    frag.appendChild(document.createTextNode(child.textContent || ""));
  });
  el.replaceChildren(frag);
  el.style?.removeProperty?.("width");
  el.style?.removeProperty?.("height");
  el.style?.removeProperty?.("transform");
}

function applyLead(el, value) {
  setSafeEmHtml(el, value);
}

/**
 * Toggle source of truth:
 * - Loopsii `is-yearly` / right option active → CacheDeep (我們的價)
 * - else → official peak (官方高峰), the default
 * Always stamp amount + title + note + list + chip from the SAME mode so
 * Pricing.js cached plans cannot leave left/right mismatched.
 */
function isOurPricingMode() {
  const pricing = $(".pricing");
  if (!pricing) return false;
  if (pricing.classList.contains("is-yearly")) return true;
  const yearlyOpt = pricing.querySelector('.pricing_option[data-plan="yearly"]');
  if (yearlyOpt?.classList.contains("is-active")) return true;
  const activePrice = pricing.querySelector(".pricing_price.is-active");
  if (activePrice?.getAttribute("data-plan-price") === "yearly") return true;
  return false;
}

function money(n, digits) {
  const d = digits == null ? (Number(n) < 0.01 ? 3 : 2) : digits;
  return `$${Number(n).toFixed(d)}`;
}

function pricingCopy(lang) {
  const dict = dictionaries[lang] || dictionaries[defaultLocale];
  const peak = PRICING.officialPeak;
  const std = PRICING.standard;
  const isZh = String(lang || "").startsWith("zh");
  const missL = isZh ? (lang === "zh-Hans" ? "输入（未命中）" : "輸入（未命中）") : "Input (cache miss)";
  const hitL = isZh ? (lang === "zh-Hans" ? "输入（缓存命中）" : "輸入（快取命中）") : "Input (cache hit)";
  const outL = isZh ? (lang === "zh-Hans" ? "输出" : "輸出") : "Output";
  const hitWord = isZh ? (lang === "zh-Hans" ? "缓存命中" : "快取命中") : "cache hit";
  const outWord = isZh ? (lang === "zh-Hans" ? "输出" : "輸出") : "Out";
  return {
    dict,
    period: dict["pricing.period"] || "/ 1M in",
    peakTitle: dict["pricing.cardTitle.peak"] || dict["pricing.toggle.monthly"] || "Official peak",
    ourTitle: dict["pricing.cardTitle.ours"] || BRAND,
    peakAmount: money(peak.inputMissPer1M, 2),
    ourAmount: money(std.inputMissPer1M, 3),
    peakNote: `${outWord} ${money(peak.outputPer1M, 2)} · ${hitWord} ${money(peak.inputCacheHitPer1M, 3)}`,
    ourNote: `${outWord} ${money(std.outputPer1M, 2)} · ${hitWord} ${money(std.inputCacheHitPer1M, 4)}`,
    peakItems: [
      `${missL} · ${money(peak.inputMissPer1M, 2)} / 1M`,
      `${hitL} · ${money(peak.inputCacheHitPer1M, 3)} / 1M`,
      `${outL} · ${money(peak.outputPer1M, 2)} / 1M`,
      dict["pricing.peak.item4"],
    ],
    ourItems: [
      `${missL} · ${money(std.inputMissPer1M, 3)} / 1M`,
      `${hitL} · ${money(std.inputCacheHitPer1M, 4)} / 1M`,
      `${outL} · ${money(std.outputPer1M, 2)} / 1M`,
      dict["pricing.item4"],
    ],
  };
}

function stampPricePanel(panel, { title, amount, period, note }) {
  if (!panel) return;
  const titleEl = panel.querySelector(".pricing_card-title");
  const amountEl = panel.querySelector(".pricing_amount");
  const periodEl = panel.querySelector(".pricing_period");
  if (titleEl) flattenTextEl(titleEl, title);
  if (amountEl) {
    amountEl.removeAttribute("data-i18n");
    flattenTextEl(amountEl, amount);
  }
  if (periodEl) flattenTextEl(periodEl, period);
  let noteEl = panel.querySelector(".pricing_note");
  if (!noteEl && note) {
    const col = panel.querySelector(".flex.flex-col.items-start") || panel;
    noteEl = document.createElement("p");
    noteEl.className = "pricing_note -mt-10 self-end py-12";
    col.appendChild(noteEl);
  }
  if (noteEl) flattenTextEl(noteEl, note || "");
}

function applyPricingList(items) {
  $all(".pricing_panel ul li").forEach((li, i) => {
    const value = items[i];
    if (value == null) return;
    const spans = [...li.children].filter((n) => n.tagName === "SPAN");
    const textEl = spans[spans.length - 1];
    if (!textEl) return;
    textEl.removeAttribute("data-i18n");
    flattenTextEl(textEl, value);
  });
}

/** Sync amount + title + 計費項目 + off-peak half chip as one unit. */
function syncPricingMode(lang) {
  if (syncPricingMode._lock) return;
  syncPricingMode._lock = true;
  try {
    const copy = pricingCopy(lang);
    const ours = isOurPricingMode();

    // monthly slot = peak, yearly slot = ours (both always correct)
    stampPricePanel($('.pricing_price[data-plan-price="monthly"]'), {
      title: copy.peakTitle,
      amount: copy.peakAmount,
      period: copy.period,
      note: copy.peakNote,
    });
    stampPricePanel($('.pricing_price[data-plan-price="yearly"]'), {
      title: copy.ourTitle,
      amount: copy.ourAmount,
      period: copy.period,
      note: copy.ourNote,
    });

    // Active panel must match mode even if Pricing.js swapped is-active oddly
    const active = $(".pricing_price.is-active");
    if (active) {
      stampPricePanel(active, ours
        ? { title: copy.ourTitle, amount: copy.ourAmount, period: copy.period, note: copy.ourNote }
        : { title: copy.peakTitle, amount: copy.peakAmount, period: copy.period, note: copy.peakNote });
    }

    applyPricingList(ours ? copy.ourItems : copy.peakItems);

    $all(".pricing_save").forEach((el) => {
      el.style.visibility = ours ? "visible" : "hidden";
      el.setAttribute("aria-hidden", ours ? "false" : "true");
      const label = el.querySelector("[data-i18n='pricing.save']") || el;
      if (copy.dict["pricing.save"]) flattenTextEl(label, copy.dict["pricing.save"]);
    });

    // Keep plans attr in sync so paper canvas + Pricing.js match
    const section = $("[data-pricing]");
    if (section) {
      section.setAttribute(
        "data-pricing-plans",
        JSON.stringify({
          monthly: {
            title: copy.peakTitle,
            amount: copy.peakAmount,
            period: copy.period,
            note: copy.peakNote,
            color: "#bce6fa",
          },
          yearly: {
            title: copy.ourTitle,
            amount: copy.ourAmount,
            period: copy.period,
            note: copy.ourNote,
            color: "#c4f041",
          },
        })
      );
    }
    refreshPricingPaper();
  } finally {
    syncPricingMode._lock = false;
  }
}

/** Force WebGL paper textures to rebuild after i18n/plan stamps. */
function refreshPricingPaper() {
  const section = $("[data-pricing]");
  const paper = section?.__cdPaper || window.__cdPaper;
  if (!paper) return;
  try {
    if (typeof paper.syncPlans === "function") paper.syncPlans();
    if (typeof paper.renderCards === "function") paper.renderCards(true);
    else if (typeof paper.touch === "function") paper.touch();
  } catch (_) {
    /* paper may not be ready yet */
  }
}

function ensurePeakDefault() {
  const pricing = $(".pricing");
  if (!pricing || pricing.dataset.cdPricingTouched === "1") return;
  pricing.classList.remove("is-yearly");
  $all(".pricing_option").forEach((btn) => {
    const plan = btn.getAttribute("data-plan");
    btn.classList.toggle("is-active", plan === "monthly");
  });
  $all(".pricing_price").forEach((el) => {
    const on = el.getAttribute("data-plan-price") === "monthly";
    el.classList.toggle("is-active", on);
    el.setAttribute("aria-hidden", on ? "false" : "true");
  });
  const sw = $("[data-switch]");
  if (sw) sw.setAttribute("aria-checked", "false");
}

function wirePricingToggle(lang) {
  const pricing = $(".pricing");
  if (!pricing) return;
  if (pricing.dataset.cdPricingWired !== "1") {
    pricing.dataset.cdPricingWired = "1";
    const bump = () => {
      pricing.dataset.cdPricingTouched = "1";
      // After Loopsii Pricing mutates class/amounts (+ paper texture refresh)
      [0, 16, 48, 120, 280, 600].forEach((ms) =>
        setTimeout(() => {
          syncPricingMode(getLang());
          refreshPricingPaper();
        }, ms)
      );
    };
    pricing.addEventListener(
      "click",
      (e) => {
        if (e.target.closest?.("[data-plan], [data-switch], .pricing_switch, .pricing_option, .pricing_knob")) {
          bump();
        }
      },
      true
    );
    // class on section (is-yearly) + is-active on panels
    new MutationObserver(() => syncPricingMode(getLang())).observe(pricing, {
      attributes: true,
      attributeFilter: ["class"],
      subtree: true,
    });
  }
  syncPricingMode(lang);
}

/** Keep Loopsii sheet DOM; default = official peak; toggle = CacheDeep active-window half-official. */
function bindPricingSheet(lang) {
  const copy = pricingCopy(lang);

  $all(".pricing_period").forEach((el) => {
    el.setAttribute("data-i18n", "pricing.period");
    flattenTextEl(el, copy.period);
  });

  if (copy.dict["pricing.save"]) {
    $all(".pricing_save [data-i18n='pricing.save']").forEach((el) => {
      flattenTextEl(el, copy.dict["pricing.save"]);
    });
  }

  ensurePeakDefault();
  wirePricingToggle(lang);
  syncPricingMode(lang);
}

function applyDict(lang) {
  const dict = dictionaries[lang] || dictionaries[defaultLocale];
  document.documentElement.lang = lang === "en" ? "en" : lang;
  const onDocs = /docs\.html/i.test(location.pathname);
  if (onDocs && dict["docs.meta.title"]) document.title = dict["docs.meta.title"];
  else if (dict["meta.title"]) document.title = dict["meta.title"];

  $all("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (!key || dict[key] == null) return;
    // Never i18n-mutate stacked hero chips via generic path
    if (el.closest?.(".hero_titles")) return;
    const mode = el.getAttribute("data-i18n-mode") || "text";
    const value = dict[key];
    if (key === "hero.lead") applyLead(el, value);
    else if (mode === "html") el.innerHTML = String(value).replace(/\n/g, "<br>");
    else if (mode === "aria-label") el.setAttribute("aria-label", String(value));
    else flattenTextEl(el, value);
  });

  // Nav labels once — collapse SplitText/WeightHover leftovers on i18n nav links
  $all(".nav_links a.nav_link [data-i18n^='nav.'], .nav_panel [data-i18n^='nav.']").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (!key || dict[key] == null) return;
    flattenTextEl(el, dict[key]);
    const host = el.closest("a.nav_link") || el.parentElement;
    if (!host) return;
    [...host.childNodes].forEach((node) => {
      if (node === el) return;
      if (node.nodeType === Node.TEXT_NODE && (node.textContent || "").trim()) node.textContent = "";
      else if (node.nodeType === Node.ELEMENT_NODE && node !== el && !node.hasAttribute?.("data-i18n")) {
        // drop SplitText char wrappers / clones outside the keyed span
        if (/char|split/i.test(node.className || "") || node.getAttribute?.("aria-hidden") === "true") node.remove();
      }
    });
    // If host text somehow doubled, force single label
    if ((host.textContent || "").trim() !== String(dict[key]).trim()) {
      host.replaceChildren(el);
      flattenTextEl(el, dict[key]);
    }
  });

  $all("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key && dict[key] != null) el.setAttribute("placeholder", dict[key]);
  });

  // Force keyed strings (Title/SplitText may remount without keeping copy)
  $all("[data-i18n='hero.rotating.one']").forEach((el) => flattenTextEl(el, dict["hero.rotating.one"]));
  $all("[data-i18n='hero.rotating.your']").forEach((el) => flattenTextEl(el, dict["hero.rotating.your"]));
  $all("[data-i18n='hero.lead']").forEach((el) => applyLead(el, dict["hero.lead"]));
  $all(".intro_note").forEach((el) => flattenTextEl(el, dict["intro.note"]));
  $all("[data-i18n='intro.what'], .intro_title").forEach((el) => {
    if (dict["intro.what"]) flattenTextEl(el, dict["intro.what"]);
  });

  // Title module clones lead into 3 stacked lines — keep one
  collapseTitleClones($(".hero_split[data-module='Title'], h2.hero_split"));

  // Corner mosaic labels (Tokens / Usage / …)
  const labelMap = [
    ["hero.label.tokens", /token|令牌|金鑰|密钥/i],
    ["hero.label.usage", /usage|用量/i],
    ["hero.label.completions", /completion|補全|补全|總計|总计/i],
    ["hero.label.caching", /cach|快取|缓存/i],
  ];
  $all(".hero_label-text").forEach((el) => {
    const raw = el.getAttribute("data-cd-label") || el.textContent.trim();
    if (!el.getAttribute("data-cd-label")) el.setAttribute("data-cd-label", raw);
    const key = labelMap.find(([, re]) => re.test(el.getAttribute("data-cd-label")))?.[0];
    if (key && dict[key]) flattenTextEl(el, dict[key]);
  });

  const chips = (dict["hero.chips"] || "").split("|").filter(Boolean);
  if (chips[0]) lockHeroTitle(chips[0]);
  syncLangButtons(lang);
  ensureMidSection(lang);
  ensureSpeedSection(lang);
  bindPricingSheet(lang);
}

/** Flatten GSAP Title clones so lead prints once. */
function collapseTitleClones(root) {
  if (!root) return;
  const dict = dictionaries[getLang()] || dictionaries[defaultLocale];
  const lead = dict["hero.lead"];
  if (!lead) return;
  const plain = plainFromHtml(lead);
  // Replace entire Title tree with a single clean span — kills line clones
  if (root.dataset.cdLeadFlat === "1" && root.childElementCount === 1) {
    const only = root.querySelector("[data-i18n='hero.lead']");
    if (only) {
      applyLead(only, lead);
      root.setAttribute("aria-label", plain);
      return;
    }
  }
  root.dataset.cdLeadFlat = "1";
  root.innerHTML = "";
  const span = document.createElement("span");
  span.setAttribute("data-i18n", "hero.lead");
  applyLead(span, lead);
  root.appendChild(span);
  root.setAttribute("aria-label", plain);
}

function syncLangButtons(lang) {
  $all("[data-cd-lang]").forEach((btn) => {
    const on = btn.getAttribute("data-cd-lang") === lang;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function setLang(next) {
  if (!locales.includes(next)) return;
  const root = document.documentElement;
  root.classList.add("volt-lang-switching");
  persistLang(next);
  root.lang = next;
  syncLangButtons(next);
  applyDict(next);
  // Title/SplitText may remount after lang switch — re-apply
  [80, 250, 700, 1500].forEach((ms) => setTimeout(() => applyDict(next), ms));
  [120, 400, 900].forEach((ms) => setTimeout(() => bindPricingSheet(next), ms));
  // Notify announce/promo/console/status surfaces.
  document.dispatchEvent(new CustomEvent("cd:lang", { detail: { lang: next } }));
  requestAnimationFrame(() => {
    setTimeout(() => root.classList.remove("volt-lang-switching"), 200);
  });
}

async function setTheme(_next, _originEl) {
  // Force light — theme toggle is a no-op.
  forceLightTheme();
}

function forceLightTheme() {
  if (document.body?.classList?.contains("cd-console-v6")) return;
  const html = document.documentElement;
  html.removeAttribute("hidden");
  localStorage.setItem(THEME_KEY, "light");
  html.dataset.theme = "light";
  html.classList.remove("theme-dark");
  html.classList.add("theme-light");
  html.removeAttribute("data-theme-dark");
}

function wireNavTools() {
  $all("[data-cd-lang]").forEach((btn) => {
    if (btn.dataset.cdLangWired === "1") return;
    btn.dataset.cdLangWired = "1";
    btn.style.setProperty("pointer-events", "auto", "important");
    btn.style.setProperty("cursor", "pointer");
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
  const themeBtn = $("button[data-cd-theme], a[data-cd-theme], [role=button][data-cd-theme]");
  if (themeBtn && themeBtn.dataset.cdThemeWired !== "1") {
    themeBtn.dataset.cdThemeWired = "1";
    themeBtn.setAttribute("hidden", "");
    themeBtn.setAttribute("aria-hidden", "true");
    themeBtn.addEventListener(
      "click",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        forceLightTheme();
      },
      true
    );
  }
}

async function forceReleaseLoader(reason) {
  const root = document.documentElement;
  if (
    _releasing ||
    (!root.classList.contains("is-loading") && root.classList.contains("cd-loader-released"))
  ) {
    return false;
  }
  _releasing = true;
  lockHeroTitle();
  if (_cancelLoaderIntro) {
    _cancelLoaderIntro();
    _cancelLoaderIntro = null;
  }
  const brand = document.querySelector(".cd-loader-brand");
  try {
    await playLoaderOutro(brand, { outroMs: 420 });
  } catch {
    /* ignore */
  }
  root.classList.remove("is-loading");
  root.classList.add("is-repeat", "cd-loader-released", "cd-force-scroll");
  root.classList.remove("lenis-stopped", "cd-native-scroll");
  const loader = document.querySelector("[data-loader]");
  if (loader) {
    loader.classList.add("is-clear", "volt-loader-done");
    loader.style.setProperty("display", "none", "important");
    loader.style.setProperty("pointer-events", "none", "important");
    loader.setAttribute("aria-hidden", "true");
  }
  document.querySelectorAll("main, .nav").forEach((el) => {
    el.style.setProperty("visibility", "visible", "important");
    el.style.setProperty("opacity", "1", "important");
  });
  const slide = document.querySelector(".nav_slide");
  if (slide) slide.style.setProperty("transform", "none", "important");
  // Nav mark: settle into calm loop
  $all(".nav_logo .cd-stack").forEach((el) => setStackPhase(el, "loop"));
  const getLenis = () =>
    window.lenis ||
    window.__lenis ||
    window.app?.scroll?.lenis ||
    window.app?.lenis ||
    null;
  const unlockNativeScroll = (why) => {
    try {
      const lenis = getLenis();
      lenis?.stop?.();
      lenis?.destroy?.();
    } catch {
      /* ignore */
    }
    root.classList.add("cd-native-scroll", "cd-force-scroll");
    root.classList.remove("lenis-stopped");
    // Keep .lenis class (other code may check it) but CSS native override wins
    root.style.setProperty("overflow", "auto", "important");
    document.body?.style.setProperty("overflow", "auto", "important");
    root.style.setProperty("height", "auto", "important");
    console.info(`[cachedeep] native scroll unlock (${why})`);
  };
  try {
    const lenis = getLenis();
    lenis?.start?.();
    lenis?.resize?.();
    // Nudge Lenis so wheel/touch resume after forced unlock
    requestAnimationFrame(() => {
      try {
        const l2 = getLenis();
        l2?.start?.();
        l2?.resize?.();
        if (typeof l2?.scrollTo === "function") {
          l2.scrollTo(l2.scroll || 0, { immediate: true });
        }
      } catch {
        /* ignore */
      }
    });
    // If Lenis class is on <html> but instance never drives scroll, fall back to native.
    // Otherwise overflow:hidden from cd-force-scroll.lenis locks the page.
    [120, 400, 900].forEach((ms) => {
      setTimeout(() => {
        if (root.classList.contains("cd-native-scroll")) return;
        const l3 = getLenis();
        const running =
          l3 &&
          l3.isStopped !== true &&
          typeof l3.raf === "function";
        if (!running && root.classList.contains("lenis")) {
          unlockNativeScroll(`lenis-inactive-${ms}ms`);
        }
      }, ms);
    });
  } catch {
    unlockNativeScroll("lenis-throw");
  }
  // Kill intro_logo GSAP mid-flight — snap, no 1fps duplicate frames
  snapIntroLogo();
  ensureHeroMark();
  wireSignupLinks();
  // api133-reduced-boot
  if (prefersReducedMotion()) {
    document.documentElement.classList.add("cd-native-scroll", "cd-force-scroll", "cd-reduced-motion");
    document.documentElement.classList.remove("is-loading");
    document.querySelector("[data-loader]")?.setAttribute("hidden", "");
  }
  ensureMidSection(getLang());
  ensureSpeedSection(getLang());
  // Re-lock / re-i18n after Title module may remount siblings
  const lang = getLang();
  [50, 200, 600, 1200, 2500].forEach((ms) =>
    setTimeout(() => {
      lockHeroTitle();
      applyDict(lang);
      snapIntroLogo();
      ensureHeroMark();
    }, ms)
  );
  console.info(`[cachedeep] loader released (${reason})`);
  _releasing = false;
  return true;
}

/** Park intro logo on mosaic without animated flight stutter. */
function snapIntroLogo() {
  const logo = $(".intro_logo");
  if (!logo) return;
  try {
    window.gsap?.killTweensOf?.(logo);
    window.ScrollTrigger?.getAll?.()?.forEach((t) => {
      if (t.trigger === logo || t.trigger?.contains?.(logo)) t.kill();
    });
  } catch {
    /* ignore */
  }
  // Keep whatever final mosaic transform GSAP already wrote; just stop tweening
  logo.style.setProperty("opacity", "1", "important");
  logo.style.setProperty("visibility", "visible", "important");
  logo.style.setProperty("transition", "opacity 0.45s ease");
}

/** One mid band — 01 cache / 02 model (+ CTAs); speed joins as beat 03. */
function ensureMidSection(lang) {
  if (document.body?.classList?.contains("cd-console-v7")) return;
  if ($(".cd-mid")) {
    // refresh copy only
    const dict = dictionaries[lang] || dictionaries[defaultLocale];
    $all(".cd-mid [data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key && dict[key] != null) flattenTextEl(el, dict[key]);
    });
    return;
  }
  const pricing = $(".pricing");
  const host = document.createElement("section");
  host.className = "cd-mid";
  host.setAttribute("data-cd-mid", "1");
  host.setAttribute("aria-label", "CacheDeep");
  host.innerHTML = `
    <div class="cd-mid_grid">
      <article class="cd-mid_beat">
        <p class="cd-mid_kicker">01</p>
        <h2 class="cd-mid_title" data-i18n="mid.beat1.title"></h2>
        <p class="cd-mid_body" data-i18n="mid.beat1.body"></p>
      </article>
      <article class="cd-mid_beat">
        <p class="cd-mid_kicker">02</p>
        <h2 class="cd-mid_title" data-i18n="mid.beat2.title"></h2>
        <p class="cd-mid_body" data-i18n="mid.beat2.body"></p>
        <div class="cd-mid_actions">
          <a class="cd-mid_btn--ghost" href="/docs/" data-i18n="mid.cta.docs"></a>
          <a class="cd-mid_btn--solid" href="/console/" data-i18n="mid.cta.console"></a>
        </div>
      </article>
    </div>`;
  if (pricing?.parentNode) {
    pricing.parentNode.insertBefore(host, pricing);
  } else {
    $("main")?.appendChild(host);
  }
  const dict = dictionaries[lang] || dictionaries[defaultLocale];
  $all(".cd-mid [data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key && dict[key] != null) flattenTextEl(el, dict[key]);
  });
}

/** One-job「快速響應」beat — Status CTA + optional live /api/pay/health RTT (no fake stats). */
function fillSpeedCopy(lang) {
  const dict = dictionaries[lang] || dictionaries[defaultLocale];
  $all(".cd-speed [data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key && dict[key] != null) flattenTextEl(el, dict[key]);
  });
  const live = $(".cd-speed_latency");
  if (!live) return;
  const ms = live.dataset.cdRttMs;
  if (ms) {
    const tpl = dict["speed.latency"] || "Path RTT · {ms} ms";
    flattenTextEl(live, tpl.replace("{ms}", ms));
    live.hidden = false;
  } else if (live.dataset.cdRttPending === "1") {
    flattenTextEl(live, dict["speed.latencyWait"] || "");
    live.hidden = false;
  } else {
    live.hidden = true;
    live.textContent = "";
  }
}

function probeSpeedLatency() {
  const live = $(".cd-speed_latency");
  if (!live || live.dataset.cdRttDone === "1") return;
  live.dataset.cdRttPending = "1";
  fillSpeedCopy(getLang());
  const started = performance.now();
  fetch("/api/pay/health", { method: "GET", cache: "no-store", credentials: "omit" })
    .then(async (res) => {
      const ms = Math.round(performance.now() - started);
      let json = null;
      try {
        json = await res.json();
      } catch {
        /* ignore */
      }
      live.dataset.cdRttPending = "0";
      live.dataset.cdRttDone = "1";
      if (res.ok && json && json.ok === true) {
        live.dataset.cdRttMs = String(ms);
      } else {
        delete live.dataset.cdRttMs;
      }
      fillSpeedCopy(getLang());
    })
    .catch(() => {
      live.dataset.cdRttPending = "0";
      live.dataset.cdRttDone = "1";
      delete live.dataset.cdRttMs;
      fillSpeedCopy(getLang());
    });
}

function ensureSpeedSection(lang) {
  if (document.body?.classList?.contains("cd-console-v7")) return;
  if ($(".cd-speed")) {
    fillSpeedCopy(lang);
    return;
  }
  const pricing = $(".pricing");
  const mid = $(".cd-mid");
  const grid = mid?.querySelector(".cd-mid_grid");
  const host = document.createElement(grid ? "article" : "section");
  host.className = grid ? "cd-mid_beat cd-speed" : "cd-speed";
  host.id = "speed";
  host.setAttribute("data-cd-speed", "1");
  host.innerHTML = `
    <div class="cd-speed_inner">
      <p class="cd-mid_kicker">03</p>
      <h2 class="cd-speed_title" data-i18n="speed.title"></h2>
      <p class="cd-speed_body" data-i18n="speed.body"></p>
      <p class="cd-speed_latency" data-cd-speed-latency hidden></p>
      <div class="cd-speed_actions">
        <a class="cd-speed_btn" href="/status/" data-i18n="speed.cta"></a>
      </div>
    </div>`;
  if (grid) {
    grid.appendChild(host);
  } else if (mid?.parentNode) {
    mid.parentNode.insertBefore(host, mid.nextSibling);
  } else if (pricing?.parentNode) {
    pricing.parentNode.insertBefore(host, pricing);
  } else {
    $("main")?.appendChild(host);
  }
  fillSpeedCopy(lang);
  probeSpeedLatency();
}

function watchLoaderThenI18n(lang) {
  const root = document.documentElement;
  let applied = false;
  const applyOnce = () => {
    if (applied) return;
    applied = true;
    applyDict(lang);
  };

  lockHeroTitle();

  if (!root.classList.contains("is-loading")) {
    applyOnce();
    return;
  }

  const obs = new MutationObserver(() => {
    lockHeroTitle();
    if (!root.classList.contains("is-loading")) {
      obs.disconnect();
      applyOnce();
    }
  });
  obs.observe(root, { attributes: true, attributeFilter: ["class"] });
  // Watch hero_titles for Title remounts during load (childList only — avoid loops)
  const hero = $(".hero_titles");
  if (hero) {
    const heroObs = new MutationObserver(() => {
      if (_lockingHero) return;
      if ($all(".hero_titles > .hero_title").length > 1) lockHeroTitle();
    });
    heroObs.observe(hero, { childList: true });
  }

  window.setTimeout(() => {
    forceReleaseLoader("timeout-3.5s");
    applyOnce();
  }, 3500);
  // Pricing module may rewrite amounts from cached plans — re-bind after it settles
  [500, 1200, 2200].forEach((ms) => setTimeout(() => bindPricingSheet(getLang()), ms));
  window.setTimeout(() => forceReleaseLoader("timeout-7s"), 7000);
}

function ensureCacheDeepWordmarks() {
  $all("a.nav_logo").forEach((a) => {
    if (a.dataset.cdBrand === "1" && a.querySelector(".cd-stack")) return;
    a.dataset.cdBrand = "1";
    a.setAttribute("aria-label", BRAND);
    a.innerHTML = deepStackWordmarkHtml({ title: BRAND });
    const stack = a.querySelector(".cd-stack");
    // Soft intro then loop on nav mark
    setStackPhase(stack, "intro");
    window.setTimeout(() => setStackPhase(stack, "loop"), 700);
  });
  const loader = document.querySelector("[data-loader]");
  if (loader && !loader.querySelector(".cd-loader-brand")) {
    loader.insertAdjacentHTML("beforeend", deepStackLoaderHtml({ title: BRAND }));
  }
  const brand = loader?.querySelector(".cd-loader-brand");
  if (brand && !brand.dataset.cdMotion) {
    brand.dataset.cdMotion = "1";
    _cancelLoaderIntro = playLoaderIntro(brand, { introMs: 900 });
  }
}

/** Inject Deep stack into a host, stripping Loopsii lottie/paths. */
function putDeepStack(host, className) {
  if (!host) return null;
  [...host.children].forEach((el) => {
    if (!el.classList?.contains("cd-stack")) el.remove();
  });
  let stack = host.querySelector(".cd-stack");
  if (!stack) {
    host.insertAdjacentHTML(
      "afterbegin",
      deepStackMarkSvg({ className, title: BRAND })
    );
    stack = host.querySelector(".cd-stack");
  }
  if (stack) setStackPhase(stack, "loop");
  return stack;
}

/**
 * Hero mosaic center logo: the VISIBLE mark is `.intro_mark` (lottie C on
 * `.intro_logo`), which GSAP parks over `.hero-el_loop`. Also keep
 * `.hero-el_mark` in sync underneath.
 */
function ensureHeroMark() {
  const intro = $(".intro_mark");
  putDeepStack(intro, "cd-stack cd-stack--hero cd-stack--intro cd-stack--loop");

  const mark = $(".hero-el_mark");
  putDeepStack(mark, "cd-stack cd-stack--hero cd-stack--loop");

  const cell = mark?.closest(".hero-el_loop");
  if (cell) {
    cell.classList.remove("invisible");
    cell.style.setProperty("visibility", "visible", "important");
    cell.style.setProperty("opacity", "1", "important");
  }
  // Paper plate behind Deep stack so lime reads on coral intro_logo-bg
  const introBg = $(".intro_logo-bg");
  if (introBg) {
    introBg.style.setProperty("background", "#fff", "important");
  }
}

function watchHeroMark() {
  const targets = [$(".intro_mark"), $(".hero-el_mark")].filter(Boolean);
  if (!targets.length) return;
  ensureHeroMark();
  targets.forEach((host) => {
    if (host.dataset.cdMarkWatch === "1") return;
    host.dataset.cdMarkWatch = "1";
    const obs = new MutationObserver(() => {
      if (!host.querySelector(".cd-stack") || [...host.children].some((c) => !c.classList?.contains("cd-stack"))) {
        ensureHeroMark();
      }
    });
    obs.observe(host, { childList: true, subtree: true });
  });
}

/** Ensure signup CTAs hit /console/ and are not blocked. */
function wireSignupLinks() {
  const tracks = [
    "nav-signup",
    "nav-panel-signup",
    "pricing-signup",
    "waitlist-signup",
    "dashboard-signup",
    "stack-signup",
    "folders-signup",
  ];
  const go = (e) => {
    // Capture-phase: beat SPA/transition hijacks; always leave for console
    e.preventDefault();
    e.stopPropagation();
    window.location.assign("/console/");
  };
  tracks.forEach((track) => {
    $all(`[data-track="${track}"]`).forEach((el) => {
      if (el.tagName === "A") {
        el.setAttribute("href", "/console/");
      }
      if (el.dataset.cdSignupWired === "1") return;
      el.dataset.cdSignupWired = "1";
      el.addEventListener("click", go, true);
      el.style.setProperty("pointer-events", "auto", "important");
      el.style.setProperty("cursor", "pointer");
      el.style.setProperty("position", "relative");
      el.style.setProperty("z-index", "50");
    });
  });
}

function watchHeroLead() {
  const split = $("h2.hero_split, .hero_split[data-module='Title']");
  if (!split || split.dataset.cdLeadWatch === "1") return;
  split.dataset.cdLeadWatch = "1";
  const obs = new MutationObserver(() => {
    if (split.querySelectorAll("[data-i18n='hero.lead']").length !== 1 || split.childElementCount > 1) {
      collapseTitleClones(split);
    }
  });
  obs.observe(split, { childList: true, subtree: true });
}

function boot() {
  const lang = getLang();
  const html = document.documentElement;
  forceLightTheme();
  html.dataset.lang = lang;
  html.dataset.brand = BRAND;
  lockHeroTitle();
  ensureCacheDeepWordmarks();
  watchHeroMark();
  watchHeroLead();
  wireSignupLinks();
  wireNavTools();
  syncLangButtons(lang);
  watchLoaderThenI18n(lang);
  ensureMidSection(lang);
  ensureSpeedSection(lang);
  // Lottie remounts into hero-el_mark after fonts/load — keep winning
  [600, 1200, 2500, 5000, 8000].forEach((ms) => setTimeout(() => ensureHeroMark(), ms));
  // Keep light even if something else flips class later
  [300, 1000, 3000].forEach((ms) => setTimeout(() => forceLightTheme(), ms));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

export { setTheme, setLang, applyDict, BRAND };
