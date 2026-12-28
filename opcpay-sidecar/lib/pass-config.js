/**
 * CacheDeep 通行證 (count-pack) config.
 * Never reads or falls back to the point-project key `opcpay_api_key`.
 * Missing `opcpay_pass_api_key` disables pass checkout only.
 * Passes also stay off until CD_PASS_ENABLED is set, the same switch the routing proxy reads.
 */

export const PASS_KEY_ENV = "opcpay_pass_api_key";
export const PASS_WINDOW_MS_DEFAULT = 24 * 60 * 60 * 1000;

export function passApiKey() {
  return String(process.env[PASS_KEY_ENV] || "").trim();
}

/** Same parse as the routing proxy's pass bridge. */
export function passSwitchedOn() {
  return /^(1|true|yes|on)$/i.test(String(process.env.CD_PASS_ENABLED || "").trim());
}

export function passConfigured() {
  return Boolean(passApiKey()) && passSwitchedOn();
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

export function passPublicConfig() {
  return {
    window_ms_default: windowMsFromOption(null),
    usage_cap_source: "plan_hard_cap",
    covers_api_request: true,
    group_ratio_override: null,
    billing: "pass_then_deep",
  };
}
