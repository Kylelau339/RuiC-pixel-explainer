/**
 * Live public pricing SSOT + New API GroupRatio sync.
 * File: /opt/cachedeep/config/pricing.json (no reboot for reads).
 * Sell via group_ratio only — do not rewrite model/completion/cache base.
 *
 * API-103: half official in BOTH peak and off-peak windows (DeepSeek schedule).
 *   Peak sell → group_ratio 0.5  → $0.15 / $0.003 / $0.60
 *   Off-peak  → group_ratio 0.25 → $0.075 / $0.0015 / $0.30
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  cnDayFlags,
  CN_HOLIDAY_META,
  allHolidayRanges,
  coveredHolidayYears,
  allMakeupWorkdays,
} from "./cn-holidays.js";
import { resolveFreeApiPromo, freeApiNow } from "./free-api-promo.js";
import { consoleModelRatios, consoleTierRatios } from "./console-models.js";

const MODEL = "deepseek-v4.1-flash";
/** Second public model: flat price equal to the DeepSeek peak sell price. */
const KIMI_MODEL = "kimi-k3.2-flash";
const HEADLINE = {
  "zh-Hant": "官方一半價。快取命中價格再低。",
  "zh-Hans": "官方一半价。缓存命中价格再低。",
  en: "About half official. Cache hits even lower.",
};

const PEAK = {
  input_miss: 0.3,
  input_cache_hit: 0.006,
  output: 1.2,
};

const OFFICIAL_OFF_PEAK = {
  input_miss: 0.15,
  input_cache_hit: 0.003,
  output: 0.6,
};

/** Half of official peak (group_ratio 0.5 vs peak base). */
export const STANDARD_PEAK_RATIO = 0.5;
/** Half of official off-peak (= 0.25× peak base). */
export const STANDARD_OFF_PEAK_RATIO = 0.25;
/** Promo stays independent of window flip. */
export const PROMO_RATIO_DEFAULT = 0.225;

const BILLING_BASE = {
  model_ratio: 0.15,
  completion_ratio: 4,
  cache_ratio: 0.02,
  note: "Peak / cache-miss anchor. Sell via group_ratio only. Peak sell=0.5; off-peak sell=0.25.",
};

const DEFAULT_SCHEDULE = {
  timezone_note:
    "Windows in UTC; Beijing = UTC+8 (09:00–12:00 and 14:00–18:00).",
  peak_windows_utc: [
    { days: "Mon-Fri", start: "01:00", end: "04:00" },
    { days: "Mon-Fri", start: "06:00", end: "10:00" },
  ],
  off_peak_all_day: "Weekends + Mainland China public holidays",
  cn_holidays: {
    covered_years: CN_HOLIDAY_META.covered_years,
    source: CN_HOLIDAY_META.source,
  },
};

function roundMoney(n, digits = 6) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function numOr(n, fallback) {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}

function dollarsFromRatio(ratio, peak = PEAK) {
  const r = numOr(ratio, STANDARD_OFF_PEAK_RATIO);
  return {
    group_ratio: r,
    input_miss: roundMoney(peak.input_miss * r, 6),
    input_cache_hit: roundMoney(peak.input_cache_hit * r, 6),
    output: roundMoney(peak.output * r, 6),
  };
}

function ratioFromMiss(miss, peakMiss = PEAK.input_miss) {
  const m = numOr(miss, peakMiss * STANDARD_OFF_PEAK_RATIO);
  const denom = numOr(peakMiss, 0.3) || 0.3;
  return roundMoney(m / denom, 6);
}

function parseHm(hm) {
  const [h, m] = String(hm || "00:00")
    .split(":")
    .map((x) => Number(x));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * DeepSeek Flash peak windows: Mon–Fri UTC 01:00–04:00 and 06:00–10:00.
 * Weekends + CN public holidays = off-peak all day.
 * Make-up workdays (调休) count as weekdays.
 *
 * @param {Date} [now]
 * @returns {{ window: 'peak'|'off_peak', reason: string, ymd_shanghai: string, utc_weekday: number, utc_minutes: number }}
 */
export function resolvePricingWindow(now = new Date()) {
  const { ymd, isHoliday, isMakeupWorkday } = cnDayFlags(now);
  const utcDay = now.getUTCDay(); // 0=Sun … 6=Sat
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const isWeekend = utcDay === 0 || utcDay === 6;

  if (isHoliday) {
    return {
      window: "off_peak",
      reason: "cn_public_holiday",
      ymd_shanghai: ymd,
      utc_weekday: utcDay,
      utc_minutes: utcMinutes,
    };
  }

  const treatAsWeekday = !isWeekend || isMakeupWorkday;
  if (!treatAsWeekday) {
    return {
      window: "off_peak",
      reason: "weekend",
      ymd_shanghai: ymd,
      utc_weekday: utcDay,
      utc_minutes: utcMinutes,
    };
  }

  // Peak: [01:00, 04:00) and [06:00, 10:00) UTC
  const inMorning = utcMinutes >= parseHm("01:00") && utcMinutes < parseHm("04:00");
  const inAfternoon = utcMinutes >= parseHm("06:00") && utcMinutes < parseHm("10:00");
  if (inMorning || inAfternoon) {
    return {
      window: "peak",
      reason: isMakeupWorkday ? "makeup_workday_peak_window" : "weekday_peak_window",
      ymd_shanghai: ymd,
      utc_weekday: utcDay,
      utc_minutes: utcMinutes,
    };
  }

  return {
    window: "off_peak",
    reason: isMakeupWorkday ? "makeup_workday_off_peak_gap" : "weekday_off_peak_gap",
    ymd_shanghai: ymd,
    utc_weekday: utcDay,
    utc_minutes: utcMinutes,
  };
}

function normalizeWindowTier(raw, defaultRatio, peak) {
  const incoming = raw && typeof raw === "object" ? raw : {};
  const hasRatio =
    incoming.group_ratio != null && Number.isFinite(Number(incoming.group_ratio));
  const hasMiss =
    incoming.input_miss != null && Number.isFinite(Number(incoming.input_miss));

  let derived;
  if (hasRatio) {
    derived = dollarsFromRatio(incoming.group_ratio, peak);
  } else if (hasMiss) {
    derived = dollarsFromRatio(ratioFromMiss(incoming.input_miss, peak.input_miss), peak);
  } else {
    derived = dollarsFromRatio(defaultRatio, peak);
  }
  return derived;
}

function normalizePromoTier(raw, defaults, peak) {
  const base = { ...defaults };
  const incoming = raw && typeof raw === "object" ? raw : {};
  const hasRatio =
    incoming.group_ratio != null && Number.isFinite(Number(incoming.group_ratio));
  const hasMiss =
    incoming.input_miss != null && Number.isFinite(Number(incoming.input_miss));

  let derived;
  if (hasRatio && !hasMiss) {
    derived = dollarsFromRatio(incoming.group_ratio, peak);
  } else if (hasMiss && !hasRatio) {
    derived = dollarsFromRatio(ratioFromMiss(incoming.input_miss, peak.input_miss), peak);
  } else if (hasRatio && hasMiss) {
    derived = dollarsFromRatio(incoming.group_ratio, peak);
  } else {
    derived = {
      group_ratio: base.group_ratio,
      input_miss: base.input_miss,
      input_cache_hit: base.input_cache_hit,
      output: base.output,
    };
  }

  const hit = numOr(incoming.input_cache_hit, derived.input_cache_hit);
  const out = numOr(incoming.output, derived.output);
  const hitOk = Math.abs(hit - derived.input_cache_hit) < 1e-6;
  const outOk = Math.abs(out - derived.output) < 1e-6;

  return {
    group: String(incoming.group || base.group || "promo"),
    group_ratio: derived.group_ratio,
    input_miss: derived.input_miss,
    input_cache_hit: hitOk ? hit : derived.input_cache_hit,
    output: outOk ? out : derived.output,
  };
}

/**
 * Per-model price list. DeepSeek follows the peak/off-peak window; Kimi is
 * pinned to the DeepSeek peak sell price in both windows.
 */
function modelPrices(model, peakTier, activeTier) {
  const amounts = (t) => ({
    input_miss: t.input_miss,
    input_cache_hit: t.input_cache_hit,
    output: t.output,
  });
  return [
    { model, schedule: "peak_off_peak", ...amounts(activeTier) },
    { model: KIMI_MODEL, schedule: "flat", ...amounts(peakTier) },
  ];
}

/**
 * GroupRatio is shared by every model, so Kimi's ModelRatio is scaled against
 * the active window to keep model_ratio × group_ratio at the peak value.
 */
export function kimiModelRatio(pricing) {
  const base = numOr(pricing?.billing_base?.model_ratio, BILLING_BASE.model_ratio);
  const peakRatio = numOr(pricing?.standard?.peak?.group_ratio, STANDARD_PEAK_RATIO);
  const activeRatio = numOr(pricing?.standard?.group_ratio, peakRatio);
  if (!(activeRatio > 0)) return base;
  return roundMoney((base * peakRatio) / activeRatio, 9);
}

export function defaultPricing(now = new Date()) {
  const peakTier = dollarsFromRatio(STANDARD_PEAK_RATIO);
  const offPeakTier = dollarsFromRatio(STANDARD_OFF_PEAK_RATIO);
  const resolved = resolvePricingWindow(now);
  const active = resolved.window === "peak" ? peakTier : offPeakTier;
  return {
    model: MODEL,
    currency: "USD",
    unit: "per_1M_tokens",
    headline: { ...HEADLINE },
    billing_base: { ...BILLING_BASE },
    official_peak: { ...PEAK },
    official_off_peak: { ...OFFICIAL_OFF_PEAK },
    standard: {
      group: "standard",
      peak: { ...peakTier },
      off_peak: { ...offPeakTier },
      ...active,
    },
    models: modelPrices(MODEL, peakTier, active),
    promo: {
      group: "promo",
      ...dollarsFromRatio(PROMO_RATIO_DEFAULT),
    },
    schedule: {
      ...DEFAULT_SCHEDULE,
      cn_holidays: {
        ...DEFAULT_SCHEDULE.cn_holidays,
        holiday_ranges: allHolidayRanges(),
        makeup_workdays: [...allMakeupWorkdays()],
      },
    },
    active_window: resolved.window,
    active_window_meta: {
      reason: resolved.reason,
      ymd_shanghai: resolved.ymd_shanghai,
      as_of: now.toISOString(),
    },
    active_campaign: null,
    published_at: null,
    etag: "pricing-v3-half-official",
    billing_hook: {
      target: "new-api",
      option_key: "GroupRatio",
      last_sync: null,
      last_error: null,
      last_window: null,
    },
  };
}

export function pricingPath() {
  return (
    process.env.CD_PRICING_PATH ||
    "/opt/cachedeep/config/pricing.json"
  );
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

/**
 * Normalize file/PUT payload. Always re-derives active_window + flat standard
 * dollars from now (unless force_window for tests).
 */
export function normalizePricing(raw, now = new Date()) {
  const base = defaultPricing(now);
  const peak = {
    input_miss: numOr(raw?.official_peak?.input_miss, PEAK.input_miss),
    input_cache_hit: numOr(
      raw?.official_peak?.input_cache_hit,
      PEAK.input_cache_hit
    ),
    output: numOr(raw?.official_peak?.output, PEAK.output),
  };
  const official_off_peak = {
    input_miss: numOr(
      raw?.official_off_peak?.input_miss,
      OFFICIAL_OFF_PEAK.input_miss
    ),
    input_cache_hit: numOr(
      raw?.official_off_peak?.input_cache_hit,
      OFFICIAL_OFF_PEAK.input_cache_hit
    ),
    output: numOr(raw?.official_off_peak?.output, OFFICIAL_OFF_PEAK.output),
  };
  const headline = {
    ...HEADLINE,
    ...(raw?.headline && typeof raw.headline === "object" ? raw.headline : {}),
  };
  const billing_base = {
    ...BILLING_BASE,
    ...(raw?.billing_base && typeof raw.billing_base === "object"
      ? {
          model_ratio: numOr(raw.billing_base.model_ratio, BILLING_BASE.model_ratio),
          completion_ratio: numOr(
            raw.billing_base.completion_ratio,
            BILLING_BASE.completion_ratio
          ),
          cache_ratio: numOr(raw.billing_base.cache_ratio, BILLING_BASE.cache_ratio),
          note: String(raw.billing_base.note || BILLING_BASE.note),
        }
      : {}),
  };

  const stdRaw = raw?.standard && typeof raw.standard === "object" ? raw.standard : {};
  // Legacy flat standard.group_ratio → treat as off_peak override if peak/off_peak absent
  const peakTier = normalizeWindowTier(
    stdRaw.peak ||
      (stdRaw.group_ratio != null && !stdRaw.off_peak && !stdRaw.peak
        ? null
        : stdRaw.peak),
    STANDARD_PEAK_RATIO,
    peak
  );
  const offPeakTier = normalizeWindowTier(
    stdRaw.off_peak ||
      (stdRaw.group_ratio != null && !stdRaw.peak
        ? { group_ratio: stdRaw.group_ratio, input_miss: stdRaw.input_miss }
        : null),
    STANDARD_OFF_PEAK_RATIO,
    peak
  );

  // If legacy only had flat 0.25, keep peak at 0.5 defaults and off_peak from flat.
  const peakFinal =
    stdRaw.peak != null
      ? peakTier
      : dollarsFromRatio(STANDARD_PEAK_RATIO, peak);
  const offPeakFinal =
    stdRaw.off_peak != null || stdRaw.group_ratio != null
      ? offPeakTier
      : dollarsFromRatio(STANDARD_OFF_PEAK_RATIO, peak);

  const forceWindow =
    raw?.force_window === "peak" || raw?.force_window === "off_peak"
      ? raw.force_window
      : null;
  const resolved = forceWindow
    ? {
        window: forceWindow,
        reason: "forced",
        ymd_shanghai: cnDayFlags(now).ymd,
        utc_weekday: now.getUTCDay(),
        utc_minutes: now.getUTCHours() * 60 + now.getUTCMinutes(),
      }
    : resolvePricingWindow(now);
  const active =
    resolved.window === "peak" ? peakFinal : offPeakFinal;

  const hook = raw?.billing_hook || {};
  const schedule = {
    ...DEFAULT_SCHEDULE,
    ...(raw?.schedule && typeof raw.schedule === "object" ? raw.schedule : {}),
    cn_holidays: {
      ...DEFAULT_SCHEDULE.cn_holidays,
      ...(raw?.schedule?.cn_holidays || {}),
      covered_years: coveredHolidayYears(),
      holiday_ranges: allHolidayRanges(),
      makeup_workdays: [...allMakeupWorkdays()],
    },
  };

  return {
    model: String(raw?.model || MODEL),
    currency: "USD",
    unit: "per_1M_tokens",
    headline,
    billing_base,
    official_peak: peak,
    official_off_peak,
    standard: {
      group: "standard",
      peak: peakFinal,
      off_peak: offPeakFinal,
      group_ratio: active.group_ratio,
      input_miss: active.input_miss,
      input_cache_hit: active.input_cache_hit,
      output: active.output,
    },
    models: modelPrices(String(raw?.model || MODEL), peakFinal, active),
    promo: normalizePromoTier(raw?.promo, base.promo, peak),
    schedule,
    active_window: resolved.window,
    active_window_meta: {
      reason: resolved.reason,
      ymd_shanghai: resolved.ymd_shanghai,
      as_of: now.toISOString(),
    },
    active_campaign:
      raw?.active_campaign && typeof raw.active_campaign === "object"
        ? {
            name: String(raw.active_campaign.name || ""),
            badge_label: String(
              raw.active_campaign.badge_label || raw.active_campaign.name || ""
            ),
          }
        : null,
    published_at: raw?.published_at || null,
    etag: String(raw?.etag || "pricing-v3-half-official"),
    billing_hook: {
      target: "new-api",
      option_key: "GroupRatio",
      last_sync: hook.last_sync || null,
      last_error: hook.last_error || null,
      last_window: hook.last_window || null,
    },
  };
}

export function publicPricingPayload(cfg, now = new Date()) {
  const p = normalizePricing(cfg, now);
  return {
    model: p.model,
    currency: p.currency,
    unit: p.unit,
    headline: p.headline,
    billing_base: {
      model_ratio: p.billing_base.model_ratio,
      completion_ratio: p.billing_base.completion_ratio,
      cache_ratio: p.billing_base.cache_ratio,
    },
    official_peak: p.official_peak,
    official_off_peak: p.official_off_peak,
    standard: p.standard,
    models: p.models,
    promo: p.promo,
    schedule: {
      timezone_note: p.schedule.timezone_note,
      peak_windows_utc: p.schedule.peak_windows_utc,
      off_peak_all_day: p.schedule.off_peak_all_day,
      cn_holidays: {
        covered_years: p.schedule.cn_holidays.covered_years,
        source: p.schedule.cn_holidays.source,
      },
    },
    active_window: p.active_window,
    active_window_meta: p.active_window_meta,
    active_campaign: p.active_campaign,
    published_at: p.published_at,
    etag: p.etag,
    billing_hook: {
      option_key: p.billing_hook.option_key,
      last_sync: p.billing_hook.last_sync,
      last_window: p.billing_hook.last_window,
      sync_ok: p.billing_hook.last_error == null,
    },
  };
}

export function readPricing(now = new Date()) {
  const file = pricingPath();
  const base = defaultPricing(now);
  try {
    if (!fs.existsSync(file)) {
      writePricing(base);
      return { ...base };
    }
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return normalizePricing(raw, now);
  } catch (e) {
    return {
      ...base,
      billing_hook: {
        ...base.billing_hook,
        last_error: `read_failed: ${e.message}`,
      },
    };
  }
}

export function writePricing(cfg) {
  const file = pricingPath();
  ensureDir(file);
  const next = normalizePricing(cfg);
  next.published_at = new Date().toISOString();
  if (!next.etag || next.etag === "pricing-default") {
    next.etag = "pricing-v3-half-official";
  }
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  return next;
}

/**
 * Merge partial PUT onto current pricing.
 * Accepts { standard: { peak: { group_ratio }, off_peak: { group_ratio } } }
 * or legacy { standard: { group_ratio } } (maps to off_peak).
 */
function mergeTier(cur, patch) {
  const next = { ...cur, ...(patch || {}) };
  if (patch?.input_miss != null && patch.group_ratio == null) delete next.group_ratio;
  return next;
}

export function mergePricing(partial) {
  const cur = readPricing();
  const pStd = partial?.standard || {};
  const nextStd = {
    ...cur.standard,
    ...pStd,
    peak: mergeTier(cur.standard.peak, pStd.peak),
    off_peak: mergeTier(cur.standard.off_peak, pStd.off_peak),
  };
  // Legacy flat ratio on standard without peak/off_peak → off_peak
  if ((pStd.group_ratio != null || pStd.input_miss != null) && pStd.peak == null && pStd.off_peak == null) {
    nextStd.off_peak = mergeTier(nextStd.off_peak, pStd.group_ratio != null ? { group_ratio: pStd.group_ratio } : { input_miss: pStd.input_miss });
  }

  const next = {
    ...cur,
    ...(partial || {}),
    headline: {
      ...cur.headline,
      ...(partial?.headline || {}),
    },
    billing_base: {
      ...cur.billing_base,
      ...(partial?.billing_base || {}),
    },
    official_peak: {
      ...cur.official_peak,
      ...(partial?.official_peak || {}),
    },
    official_off_peak: {
      ...cur.official_off_peak,
      ...(partial?.official_off_peak || {}),
    },
    standard: nextStd,
    promo: mergeTier(cur.promo, partial?.promo),
    schedule: {
      ...cur.schedule,
      ...(partial?.schedule || {}),
    },
    billing_hook: {
      ...cur.billing_hook,
      ...(partial?.billing_hook || {}),
    },
  };
  if ("active_campaign" in (partial || {})) {
    next.active_campaign = partial.active_campaign;
  }
  if (partial?.etag) next.etag = String(partial.etag);
  if (partial?.force_window) next.force_window = partial.force_window;
  return writePricing(next);
}

function overridePath() {
  return (
    process.env.CD_BILLING_OVERRIDE_PATH ||
    path.join(path.dirname(pricingPath()), "billing-override.json")
  );
}

function readOverrideFile() {
  const file = overridePath();
  try {
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, "utf8")) || {};
  } catch {
    return {};
  }
}

/**
 * PUT New API GroupRatio from active window (standard) + promo.
 * value must be a JSON string map group→ratio (New API CheckGroupRatio).
 */
let groupRatioQueue = Promise.resolve();
function withGroupRatioLock(fn) {
  const run = groupRatioQueue.then(fn, fn);
  groupRatioQueue = run.catch(() => {});
  return run;
}

export function syncNewApiGroupRatio(pricing, now = new Date()) {
  return withGroupRatioLock(() => syncGroupRatioNow(pricing, now));
}

/** Patch operator-managed groups under the same lock as the pricing sync. */
export function patchNewApiGroupRatio(patch) {
  return withGroupRatioLock(async () => {
    const base = process.env.CD_NEWAPI_BASE || "http://127.0.0.1:3001";
    const token = process.env.CD_NEWAPI_ADMIN_TOKEN || process.env.NEW_API_TOKEN || "";
    if (!token) return { ok: false, error: "no_admin_token" };
    const headers = { Authorization: `Bearer ${token}`, "New-Api-User": process.env.CD_NEWAPI_ADMIN_USER_ID || "1" };
    const getRes = await fetch(`${base}/api/option/`, { headers, signal: AbortSignal.timeout(10000) });
    const body = await getRes.json().catch(() => null);
    const row = (Array.isArray(body?.data) ? body.data : []).find((r) => r.key === "GroupRatio");
    if (!row?.value) return { ok: false, error: "group_ratio_unreadable" };
    const merged = { ...JSON.parse(row.value), ...patch };
    const putRes = await fetch(`${base}/api/option/`, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ key: "GroupRatio", value: JSON.stringify(merged) }),
      signal: AbortSignal.timeout(10000),
    });
    const out = await putRes.json().catch(() => null);
    if (!putRes.ok || out?.success === false) return { ok: false, error: out?.message || `option_put_${putRes.status}` };
    return { ok: true, merged };
  });
}

async function syncGroupRatioNow(pricing, now) {
  const clock = freeApiNow(now);
  const p = normalizePricing(pricing || readPricing(clock), clock);
  const free = resolveFreeApiPromo(clock);
  // API-134: timed free window → GroupRatio 0 (zero customer cost).
  const desired = free.active
    ? { default: 0, standard: 0, promo: 0 }
    : {
        default: p.standard.group_ratio,
        standard: p.standard.group_ratio,
        promo: p.promo.group_ratio,
      };
  Object.assign(desired, consoleTierRatios(desired.default));
  const base =
    process.env.CD_NEWAPI_BASE || "http://127.0.0.1:3001";
  const token =
    process.env.CD_NEWAPI_ADMIN_TOKEN ||
    process.env.NEW_API_TOKEN ||
    "";
  const result = {
    ok: false,
    option_key: "GroupRatio",
    active_window: p.active_window,
    free_api_active: free.active,
    free_api_reason: free.reason,
    desired,
    model_ratio: { ...consoleModelRatios(numOr(p.standard?.group_ratio, 0)), [KIMI_MODEL]: kimiModelRatio(p) },
    attempted: Boolean(token),
    detail: null,
  };

  try {
    const prev = readOverrideFile();
    ensureDir(overridePath());
    fs.writeFileSync(
      overridePath(),
      JSON.stringify(
        {
          ...prev,
          GroupRatio: desired,
          ModelRatio: {
            ...(prev.ModelRatio && typeof prev.ModelRatio === "object" ? prev.ModelRatio : {}),
            ...result.model_ratio,
          },
          pricing_etag: p.etag,
          active_window: p.active_window,
          free_api_active: free.active,
          free_api_reason: free.reason,
          note: free.active
            ? "API-134 free API window: GroupRatio forced to 0 (zero customer cost)."
            : "Sell via group_ratio; peak=0.5 / off_peak=0.25 of peak base. Promo independent.",
          updated_at: new Date().toISOString(),
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    result.override_path = overridePath();
  } catch (e) {
    result.detail = `override_write_failed: ${e.message}`;
  }

  if (!token) {
    result.detail =
      (result.detail ? result.detail + "; " : "") +
      "CD_NEWAPI_ADMIN_TOKEN unset — wrote billing-override.json only; set token for live /api/option sync";
    return result;
  }

  try {
    let merged = null;
    let list = [];
    const getRes = await fetch(`${base}/api/option/`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "New-Api-User": process.env.CD_NEWAPI_ADMIN_USER_ID || "1",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (getRes.ok) {
      const body = await getRes.json();
      const rows = Array.isArray(body?.data) ? body.data : body?.data || body;
      list = Array.isArray(rows) ? rows : [];
      const row = list.find(
        (r) => r.key === "GroupRatio" || r.Key === "GroupRatio"
      );
      if (row?.value) {
        try {
          const parsed =
            typeof row.value === "string" ? JSON.parse(row.value) : row.value;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            merged = { ...parsed, ...desired };
            // The pentest group follows standard pricing when it exists.
            if (Object.hasOwn(parsed, "pentest") && !Object.hasOwn(desired, "pentest")) merged.pentest = desired.default;
          }
        } catch {
          merged = null;
        }
      }
    }
    // Never PUT a partial GroupRatio map: that would wipe operator-managed groups.
    if (!merged) {
      result.detail = "group_ratio_unreadable";
      return result;
    }

    const putOption = async (key, value) => {
      const res = await fetch(`${base}/api/option/`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "New-Api-User": process.env.CD_NEWAPI_ADMIN_USER_ID || "1",
        },
        body: JSON.stringify({ key, value: JSON.stringify(value) }),
        signal: AbortSignal.timeout(10000),
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    };

    // Never PUT a partial ModelRatio map: that would wipe every other model.
    let currentModelRatio = null;
    const modelRow = list.find(
      (r) => r.key === "ModelRatio" || r.Key === "ModelRatio"
    );
    try {
      const parsed =
        typeof modelRow?.value === "string" ? JSON.parse(modelRow.value) : modelRow?.value;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length) {
        currentModelRatio = parsed;
      }
    } catch {
      currentModelRatio = null;
    }
    const nextKimi = result.model_ratio[KIMI_MODEL];
    const prevKimi = Number(currentModelRatio?.[KIMI_MODEL]);
    const accepted = (put) => {
      try {
        if (JSON.parse(put.text)?.success === false) return false;
      } catch {
        /* non-JSON body: trust the status */
      }
      return put.ok;
    };
    const syncModelRatio = async () => {
      if (!currentModelRatio) return "ModelRatio unavailable";
      if (Object.entries(result.model_ratio).every(([m, v]) => Number(currentModelRatio[m]) === v)) return null;
      const put = await putOption("ModelRatio", { ...currentModelRatio, ...result.model_ratio });
      return accepted(put) ? null : `ModelRatio option_put_${put.status}: ${put.text.slice(0, 200)}`;
    };

    // Apply the decrease first so a failed second write never overcharges Kimi.
    const modelFirst = prevKimi > nextKimi || Object.entries(result.model_ratio).some(([m, v]) => Number(currentModelRatio?.[m]) > v);
    let modelError = modelFirst ? await syncModelRatio() : null;
    const putRes = await putOption("GroupRatio", merged);
    putRes.ok = accepted(putRes);
    if (!modelFirst) modelError = putRes.ok ? await syncModelRatio() : null;
    result.ok = putRes.ok && !modelError;
    result.model_ratio_ok = !modelError && putRes.ok;
    result.model_ratio_error = modelError;
    result.merged = merged;
    result.detail = putRes.ok
      ? free.active
        ? `GroupRatio synced → free_api active (${free.reason}) default/standard/promo=0`
        : `GroupRatio synced → window=${p.active_window} default/standard=${desired.standard}, promo=${desired.promo}`
      : `option_put_${putRes.status}: ${putRes.text.slice(0, 200)}`;
    if (modelError) result.detail += `; ${modelError}`;
    else if (putRes.ok) result.detail += `; ModelRatio ${KIMI_MODEL}=${nextKimi}`;
  } catch (e) {
    result.detail = `option_sync_error: ${e.message}`;
  }
  return result;
}

/**
 * Flip GroupRatio when active window changes (≤1 min timer).
 * Persists last_window + last_sync on pricing.json.
 */
let _windowTimer = null;
let _lastFlippedWindow = null;
let _retrySync = false;

export function getPricingWindowSyncStatus() {
  return {
    running: Boolean(_windowTimer),
    last_flipped_window: _lastFlippedWindow,
    interval_ms: Number(process.env.CD_PRICING_WINDOW_MS || 30_000),
  };
}

export async function runPricingWindowSyncOnce(opts = {}) {
  const force = opts.force === true;
  const now = new Date();
  const cfg = readPricing(now);
  const window = cfg.active_window;
  const prevWindow = cfg.billing_hook.last_window || _lastFlippedWindow;
  const lastError = String(cfg.billing_hook.last_error || "");
  const failed = Boolean(lastError) && !lastError.startsWith("read_failed") && Boolean(process.env.CD_NEWAPI_ADMIN_TOKEN || process.env.NEW_API_TOKEN);
  if (!force && prevWindow === window && !_retrySync && !failed) {
    return {
      flipped: false,
      window,
      prev_window: prevWindow,
      sync: null,
    };
  }

  const sync = await syncNewApiGroupRatio(cfg, now);
  _retrySync = sync.attempted && !sync.ok;
  const latest = readPricing();
  const hooked = {
    ...latest,
    etag: latest.etag || "pricing-v3-half-official",
    billing_hook: {
      ...latest.billing_hook,
      last_sync: new Date().toISOString(),
      last_error: sync.ok ? null : sync.detail,
      last_window: window,
    },
  };
  writePricing(hooked);
  _lastFlippedWindow = window;
  return {
    flipped: true,
    window,
    prev_window: prevWindow,
    sync,
  };
}

export function startPricingWindowSync() {
  if (_windowTimer) return getPricingWindowSyncStatus();
  const ms = Math.max(
    15_000,
    Number(process.env.CD_PRICING_WINDOW_MS || 30_000) || 30_000
  );
  // Kick once on boot so GroupRatio matches current window
  runPricingWindowSyncOnce({ force: true }).catch((e) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "pricing_window_sync_boot_failed",
        error: e.message,
      })
    );
  });
  _windowTimer = setInterval(() => {
    runPricingWindowSyncOnce().catch((e) => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "pricing_window_sync_tick_failed",
          error: e.message,
        })
      );
    });
  }, ms);
  if (typeof _windowTimer.unref === "function") _windowTimer.unref();
  return getPricingWindowSyncStatus();
}

export {
  dollarsFromRatio,
  ratioFromMiss,
  MODEL,
  KIMI_MODEL,
  PEAK,
  OFFICIAL_OFF_PEAK,
  BILLING_BASE,
  HEADLINE,
  DEFAULT_SCHEDULE,
};
