/**
 * Mainland China public-holiday calendar for DeepSeek peak/off-peak.
 * Holidays → off-peak all day. Make-up workdays (调休) → treat as weekdays
 * for peak UTC windows. Dates are Asia/Shanghai civil days.
 *
 * Covered years: **2026** (State Council 国办发明电〔2025〕7号).
 * 2027: not yet published — falls back to weekend-only until extended.
 */

/** Inclusive YYYY-MM-DD ranges that are official holiday (off-peak all day). */
export const CN_HOLIDAY_RANGES_2026 = [
  ["2026-01-01", "2026-01-03"], // 元旦
  ["2026-02-15", "2026-02-23"], // 春节
  ["2026-04-04", "2026-04-06"], // 清明
  ["2026-05-01", "2026-05-05"], // 劳动节
  ["2026-06-19", "2026-06-21"], // 端午
  ["2026-09-25", "2026-09-27"], // 中秋
  ["2026-10-01", "2026-10-07"], // 国庆
];

/** Saturdays/Sundays that are make-up workdays (peak windows apply). */
export const CN_MAKEUP_WORKDAYS_2026 = [
  "2026-01-04",
  "2026-02-14",
  "2026-02-28",
  "2026-05-09",
  "2026-09-20",
  "2026-10-10",
];

export const CN_HOLIDAY_META = {
  covered_years: [2026],
  source: "国务院办公厅 国办发明电〔2025〕7号 (2025-11-04)",
  note: "2027+ require annual State Council notice; until then only weekends force all-day off-peak.",
};

function ymdInShanghai(d = new Date()) {
  // en-CA → YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function cmpYmd(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function inRanges(ymd, ranges) {
  for (const [start, end] of ranges) {
    if (cmpYmd(ymd, start) >= 0 && cmpYmd(ymd, end) <= 0) return true;
  }
  return false;
}

/** All holiday ranges currently known (extend when 2027 notice lands). */
export function allHolidayRanges() {
  return [...CN_HOLIDAY_RANGES_2026];
}

export function allMakeupWorkdays() {
  return new Set(CN_MAKEUP_WORKDAYS_2026);
}

/**
 * @param {Date} [now]
 * @returns {{ ymd: string, isHoliday: boolean, isMakeupWorkday: boolean }}
 */
export function cnDayFlags(now = new Date()) {
  const ymd = ymdInShanghai(now);
  const isHoliday = inRanges(ymd, allHolidayRanges());
  const isMakeupWorkday = allMakeupWorkdays().has(ymd);
  return { ymd, isHoliday, isMakeupWorkday };
}
