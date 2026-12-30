/**
 * Public pricing fetch layer for CacheDeep landing/docs/admin preview.
 * Prefer this module over editing brand.js when a sibling owns overlay/dictionaries.
 * Fallback: last-known (localStorage) → embedded snapshot matching brand.js defaults.
 *
 * API-304: off-peak 0.25× / peak 0.5× official peak. Landing uses active-window compact amounts;
 * docs table uses peak/off-peak + official peak/off-peak columns.
 */

const STORAGE_KEY = "cd_pricing_last_known_v3";
const DEFAULT_URLS = ["/api/public/pricing", "/volt/pricing.json"];

export const PRICING_HEADLINE = {
  "zh-Hant": "離峰 0.25× 官方高峰價。快取命中價格再低。",
  "zh-Hans": "离峰 0.25× 官方高峰价。缓存命中价格再低。",
  en: "Off-peak 0.25× official peak. Cache hits even lower.",
};

/** Static fallback — used only if fetch + storage fail. Active = off-peak half. */
export const FALLBACK_PRICING = {
  model: "deepseek-v4.1-flash",
  currency: "USD",
  unit: "per_1M_tokens",
  headline: { ...PRICING_HEADLINE },
  standard: {
    group: "standard",
    peak: {
      group_ratio: 0.5,
      input_miss: 0.15,
      input_cache_hit: 0.003,
      output: 0.6,
    },
    off_peak: {
      group_ratio: 0.25,
      input_miss: 0.075,
      input_cache_hit: 0.0015,
      output: 0.3,
    },
    group_ratio: 0.25,
    input_miss: 0.075,
    input_cache_hit: 0.0015,
    output: 0.3,
  },
  promo: {
    group: "promo",
    group_ratio: 0.225,
    input_miss: 0.0675,
    input_cache_hit: 0.00135,
    output: 0.27,
  },
  official_peak: {
    input_miss: 0.3,
    input_cache_hit: 0.006,
    output: 1.2,
  },
  official_off_peak: {
    input_miss: 0.15,
    input_cache_hit: 0.003,
    output: 0.6,
  },
  schedule: {
    peak_windows_utc: [
      { days: "Mon-Fri", start: "01:00", end: "04:00" },
      { days: "Mon-Fri", start: "06:00", end: "10:00" },
    ],
    off_peak_all_day: "Weekends + Mainland China public holidays",
  },
  active_window: "off_peak",
  active_campaign: null,
  published_at: "2026-11-18T04:20:00Z",
  etag: "pricing-fallback-v3-half-official",
};

let memoryCache = null;

function readStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.standard?.input_miss != null) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

function writeStorage(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* ignore */
  }
}

function normalize(raw) {
  if (!raw || typeof raw !== "object") return null;
  const standard = raw.standard;
  if (!standard || standard.input_miss == null) return null;
  const peakTier = {
    ...FALLBACK_PRICING.standard.peak,
    ...(standard.peak || {}),
  };
  const offPeakTier = {
    ...FALLBACK_PRICING.standard.off_peak,
    ...(standard.off_peak || {}),
  };
  return {
    ...FALLBACK_PRICING,
    ...raw,
    headline: { ...PRICING_HEADLINE, ...(raw.headline || {}) },
    model: raw.model || "deepseek-v4.1-flash",
    standard: {
      ...FALLBACK_PRICING.standard,
      ...standard,
      peak: peakTier,
      off_peak: offPeakTier,
    },
    promo: { ...FALLBACK_PRICING.promo, ...(raw.promo || {}) },
    official_peak: {
      ...FALLBACK_PRICING.official_peak,
      ...(raw.official_peak || {}),
    },
    official_off_peak: {
      ...FALLBACK_PRICING.official_off_peak,
      ...(raw.official_off_peak || {}),
    },
    active_window: raw.active_window || FALLBACK_PRICING.active_window,
  };
}

async function fetchOne(url, signal) {
  const res = await fetch(url, {
    signal,
    headers: { Accept: "application/json" },
    cache: "no-cache",
  });
  if (!res.ok) throw new Error(`pricing ${res.status}`);
  return normalize(await res.json());
}

/**
 * @param {{ urls?: string[], signal?: AbortSignal }} [opts]
 * @returns {Promise<{ pricing: object, source: 'network'|'last-known'|'fallback' }>}
 */
export async function loadPublicPricing(opts = {}) {
  const urls = opts.urls || DEFAULT_URLS;
  for (const url of urls) {
    try {
      const pricing = await fetchOne(url, opts.signal);
      if (pricing) {
        memoryCache = pricing;
        writeStorage(pricing);
        return { pricing, source: "network" };
      }
    } catch {
      /* try next */
    }
  }

  const stored = normalize(readStorage()) || memoryCache;
  if (stored) {
    memoryCache = stored;
    return { pricing: stored, source: "last-known" };
  }

  memoryCache = FALLBACK_PRICING;
  return { pricing: FALLBACK_PRICING, source: "fallback" };
}

/** Map feed → brand.js-shaped PRICING object for overlay/dictionaries consumers. */
export function toBrandPricing(pricing) {
  const p = pricing || FALLBACK_PRICING;
  return {
    standard: {
      groupRatio: p.standard.group_ratio,
      inputMissPer1M: p.standard.input_miss,
      inputCacheHitPer1M: p.standard.input_cache_hit,
      outputPer1M: p.standard.output,
      peak: {
        groupRatio: p.standard.peak?.group_ratio ?? 0.5,
        inputMissPer1M: p.standard.peak?.input_miss ?? 0.15,
        inputCacheHitPer1M: p.standard.peak?.input_cache_hit ?? 0.003,
        outputPer1M: p.standard.peak?.output ?? 0.6,
      },
      offPeak: {
        groupRatio: p.standard.off_peak?.group_ratio ?? 0.25,
        inputMissPer1M: p.standard.off_peak?.input_miss ?? 0.075,
        inputCacheHitPer1M: p.standard.off_peak?.input_cache_hit ?? 0.0015,
        outputPer1M: p.standard.off_peak?.output ?? 0.3,
      },
    },
    promo: {
      groupRatio: p.promo.group_ratio,
      inputMissPer1M: p.promo.input_miss,
      inputCacheHitPer1M: p.promo.input_cache_hit,
      outputPer1M: p.promo.output,
    },
    officialPeak: {
      inputMissPer1M: p.official_peak.input_miss,
      inputCacheHitPer1M: p.official_peak.input_cache_hit,
      outputPer1M: p.official_peak.output,
    },
    officialOffPeak: {
      inputMissPer1M: p.official_off_peak?.input_miss ?? 0.15,
      inputCacheHitPer1M: p.official_off_peak?.input_cache_hit ?? 0.003,
      outputPer1M: p.official_off_peak?.output ?? 0.6,
    },
    activeWindow: p.active_window || "off_peak",
  };
}

export function headlineFor(lang, pricing) {
  const h = pricing?.headline || PRICING_HEADLINE;
  return h[lang] || h["zh-Hant"] || PRICING_HEADLINE["zh-Hant"];
}

/** Apply live amounts onto elements that opt in via data-cd-price-* attributes. */
export function applyPricingToDom(pricing, root = document) {
  const std = pricing.standard;
  const peak = pricing.official_peak;
  const offOfficial = pricing.official_off_peak || FALLBACK_PRICING.official_off_peak;
  const oursPeak = std.peak || FALLBACK_PRICING.standard.peak;
  const oursOff = std.off_peak || FALLBACK_PRICING.standard.off_peak;
  const kimi =
    (Array.isArray(pricing.models) &&
      pricing.models.find((m) => m?.model === "kimi-k3.2-flash")) ||
    oursPeak;
  const money = (n, d = 2) => `$${Number(n).toFixed(d)}`;
  // Public sell price: cache hits stay $0 unless the feed explicitly turns that off.
  // The listed hit rates remain on the payload for admin and official columns.
  const hitFree = pricing.cache_hit_free !== false;
  const sellHit = (amount, decimals) => (hitFree ? "$0" : money(amount, decimals));
  // Compact hero amounts: avoid $0.150 / $0.0030 when peak window is active.
  // Trim padding zeros only beyond minFrac (keep $0.30, drop $0.150).
  const moneyCompact = (n, minFrac = 2, maxFrac = 4) => {
    const x = Number(n);
    if (!Number.isFinite(x)) return "";
    let s = x.toFixed(maxFrac);
    while (s.includes(".")) {
      const frac = s.split(".")[1] || "";
      if (frac.length <= minFrac || !s.endsWith("0")) break;
      s = s.slice(0, -1);
    }
    if (s.endsWith(".")) s = s.slice(0, -1);
    return `$${s}`;
  };

  root.querySelectorAll("[data-cd-price]").forEach((el) => {
    const key = el.getAttribute("data-cd-price");
    const map = {
      // Active-window compact (landing card / legacy)
      "standard.miss": moneyCompact(std.input_miss, 2, 3),
      "standard.hit": moneyCompact(std.input_cache_hit, 3, 4),
      "standard.out": money(std.output, 2),
      // Docs full breakdown
      "ours.peak.miss": money(oursPeak.input_miss, 2),
      "ours.peak.hit": sellHit(oursPeak.input_cache_hit, 3),
      "ours.peak.out": money(oursPeak.output, 2),
      "ours.offpeak.miss": money(oursOff.input_miss, 3),
      "ours.offpeak.hit": sellHit(oursOff.input_cache_hit, 4),
      "ours.offpeak.out": money(oursOff.output, 2),
      "kimi.miss": money(kimi.input_miss, 2),
      "kimi.hit": sellHit(kimi.input_cache_hit, 3),
      "kimi.out": money(kimi.output, 2),
      "peak.miss": money(peak.input_miss, 2),
      "peak.hit": money(peak.input_cache_hit, 3),
      "peak.out": money(peak.output, 2),
      "official.offpeak.miss": money(offOfficial.input_miss, 2),
      "official.offpeak.hit": money(offOfficial.input_cache_hit, 3),
      "official.offpeak.out": money(offOfficial.output, 2),
      headline: headlineFor(document.documentElement.lang || "zh-Hant", pricing),
      "active.window": pricing.active_window || "",
    };
    if (map[key] != null) el.textContent = map[key];
  });

  const badge = pricing.active_campaign;

  const fmtMult = (n) => {
    const x = Number(n);
    if (!Number.isFinite(x)) return "";
    const s = x % 1 === 0 ? String(x) : String(Number(x.toFixed(3)));
    return `${s}×`;
  };
  root.querySelectorAll("[data-cd-mult]").forEach((el) => {
    const key = el.getAttribute("data-cd-mult");
    if (key === "peak") el.textContent = fmtMult(oursPeak.group_ratio ?? 0.5);
    if (key === "offpeak") el.textContent = fmtMult(oursOff.group_ratio ?? 0.25);
  });
  const win = pricing.active_window || "off_peak";
  root.querySelectorAll("[data-cd-window-label]").forEach((el) => {
    const lang = document.documentElement.lang || "zh-Hant";
    let peak = "Peak window";
    let off = "Off-peak window";
    if (lang.startsWith("zh")) {
      if (lang.includes("Hans") || lang === "zh-CN") {
        peak = "高峰时段";
        off = "离峰时段";
      } else {
        peak = "高峰時段";
        off = "離峰時段";
      }
    }
    el.textContent = win === "peak" ? peak : off;
    el.setAttribute("data-cd-window", win);
  });

  root.querySelectorAll("[data-cd-campaign-badge]").forEach((el) => {
    if (!badge) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.textContent = badge.badge_label || badge.name || "";
  });
}

/** Boot helper for pages that only need a side-effect refresh. */
export async function bootPricingFeed(opts) {
  const result = await loadPublicPricing(opts);
  applyPricingToDom(result.pricing);
  document.dispatchEvent(
    new CustomEvent("cd:pricing", { detail: result })
  );
  return result;
}
