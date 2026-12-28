/**
 * 卡包 display helpers. The server owns every window; the console only shows it.
 */

/** Split a duration into whole days, hours, and minutes, rounding up to a minute. */
export function durationParts(ms) {
  const total = Math.max(0, Math.ceil(Number(ms || 0) / 60000));
  return {
    days: Math.floor(total / 1440),
    hours: Math.floor((total % 1440) / 60),
    minutes: total % 60,
  };
}

export function formatDuration(ms, t) {
  const { days, hours, minutes } = durationParts(ms);
  if (days === 1 && hours === 0 && minutes === 0) return t("console.pass.dur.h", { h: 24 });
  if (days > 0) {
    return hours > 0
      ? t("console.pass.dur.dh", { d: days, h: hours })
      : t("console.pass.dur.d", { d: days });
  }
  if (hours > 0) {
    return minutes > 0
      ? t("console.pass.dur.hm", { h: hours, m: minutes })
      : t("console.pass.dur.h", { h: hours });
  }
  return t("console.pass.dur.m", { m: minutes });
}

/** Offset between the server clock and this browser. */
export function clockOffset(serverNow, localNow = Date.now()) {
  const server = Date.parse(serverNow || "");
  return Number.isFinite(server) ? server - localNow : 0;
}

export function remainingMs(card, offset = 0, localNow = Date.now()) {
  const until = Date.parse(card?.valid_until || "");
  if (!Number.isFinite(until)) return 0;
  return Math.max(0, until - (localNow + offset));
}

/** True when a shown card has crossed a boundary and the pocket needs a reload. */
export function pocketStale(cards, offset = 0, localNow = Date.now()) {
  const now = localNow + offset;
  return (cards || []).some((card) => {
    if (card.status === "active") return Date.parse(card.valid_until) <= now;
    if (card.status === "queued") return Date.parse(card.valid_from) <= now;
    return false;
  });
}

export function formatWhen(iso, lang = "zh-Hant") {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const locale = lang === "en" ? "en-GB" : lang === "zh-Hans" ? "zh-CN" : "zh-HK";
  return new Intl.DateTimeFormat(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}
