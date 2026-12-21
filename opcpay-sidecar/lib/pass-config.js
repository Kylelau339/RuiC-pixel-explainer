/**
 * CacheDeep 通行證 (count-pack) config.
 * Never reads or falls back to the point-project key `opcpay_api_key`.
 * Missing `opcpay_pass_api_key` disables pass checkout only.
 */

export const PASS_KEY_ENV = "opcpay_pass_api_key";
export const PASS_WINDOW_MS_DEFAULT = 24 * 60 * 60 * 1000;
/** Finite fair-use default. Never treated as unlimited. */
export const PASS_USAGE_CAP_DEFAULT = 200;

export function passApiKey() {
  return String(process.env[PASS_KEY_ENV] || "").trim();
}

export function passConfigured() {
  return Boolean(passApiKey());
}

/**
 * Day-card window. Package query wins when it states a duration.
 * Count SKUs normally have no duration; default is 24h from redeem.
 * @param {Record<string, unknown>|null|undefined} option
 */
export function windowMsFromOption(option) {
  const hours = Number(option?.duration_hours ?? option?.valid_hours);
  if (Number.isFinite(hours) && hours > 0 && hours <= 24 * 366) {
    return Math.round(hours * 60 * 60 * 1000);
  }
  const period = String(option?.duration_period || "").toUpperCase();
  const day = PASS_WINDOW_MS_DEFAULT;
  if (period === "WEEK") return 7 * day;
  if (period === "MONTH") return 30 * day;
  if (period === "QUARTER") return 90 * day;
  if (period === "YEAR") return 365 * day;

  const envHours = Number(process.env.CD_PASS_WINDOW_HOURS);
  if (Number.isFinite(envHours) && envHours > 0 && envHours <= 24 * 366) {
    return Math.round(envHours * 60 * 60 * 1000);
  }
  return PASS_WINDOW_MS_DEFAULT;
}

function parseSkuCaps() {
  const raw = String(process.env.CD_PASS_SKU_CAPS || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function finiteCap(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.floor(n);
}

/**
 * Required usage cap. Unset, zero, negative, or non-numeric values use the
 * safe default. The result is always a positive integer — never unlimited.
 * @param {string|null|undefined} skuId
 */
export function resolveUsageCap(skuId) {
  const skuCaps = parseSkuCaps();
  if (skuId && Object.prototype.hasOwnProperty.call(skuCaps, skuId)) {
    const skuCap = finiteCap(skuCaps[skuId]);
    if (skuCap != null) {
      return { cap: skuCap, source: "sku_config", defaulted: false };
    }
  }
  const envCap = finiteCap(process.env.CD_PASS_USAGE_CAP_REQUESTS);
  if (envCap != null) {
    return { cap: envCap, source: "config", defaulted: false };
  }
  return {
    cap: PASS_USAGE_CAP_DEFAULT,
    source: "safe_default",
    defaulted: true,
  };
}

export function passPublicConfig() {
  const cap = resolveUsageCap(null);
  return {
    window_ms_default: windowMsFromOption(null),
    usage_cap_requests: cap.cap,
    usage_cap_source: cap.source,
    usage_cap_defaulted: cap.defaulted,
    covers_api_request: false,
    group_ratio_override: null,
    billing: "deep_wallet_unchanged",
  };
}
