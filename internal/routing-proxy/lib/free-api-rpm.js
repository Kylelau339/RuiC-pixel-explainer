/**
 * Free-API window + per-account 階梯 RPM (API-149).
 * Reads /opt/cachedeep/config/free-api-promo.json (mtime-cached).
 * Cumulative tokens → tier RPM; whitelist usernames/user_ids bypass.
 */
import fs from "node:fs";
import { getAccountTokens } from "./free-api-usage.js";

/** Kyle-locked tiers (tokens exclusive upper bound except last). */
export const DEFAULT_RPM_TIERS = Object.freeze([
  { upto_tokens: 1_000_000, rpm: 100 },
  { upto_tokens: 25_000_000, rpm: 65 },
  { upto_tokens: 70_000_000, rpm: 40 },
  { upto_tokens: 300_000_000, rpm: 30 },
  { upto_tokens: null, rpm: 25 },
]);

const DEFAULT = Object.freeze({
  enabled: true,
  timezone: "Asia/Hong_Kong",
  starts_at: "2026-11-23T00:00:00+08:00",
  ends_at: "2026-11-25T23:59:59+08:00",
  rpm_limit: 100,
  rpm_enabled: true,
  rpm_tiers: DEFAULT_RPM_TIERS.map((t) => ({ ...t })),
  rpm_bypass_usernames: ["kylelau340", "kylelau339"],
  rpm_bypass_user_ids: [10, 3],
  force_active: null,
  force_inactive: false,
  note: "API-149 tiered free-window RPM",
});

const CONFIG_PATH =
  process.env.CD_FREE_API_PROMO_PATH ||
  "/opt/cachedeep/config/free-api-promo.json";

let _cache = { mtimeMs: -1, cfg: { ...DEFAULT }, at: 0 };

function normalizeTiers(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_RPM_TIERS.map((t) => ({ ...t }));
  }
  const out = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const rpm = Number(row.rpm);
    if (!Number.isFinite(rpm) || rpm <= 0 || rpm > 1000) continue;
    let upto = row.upto_tokens;
    if (upto === null || upto === undefined || upto === "") {
      upto = null;
    } else {
      upto = Number(upto);
      if (!Number.isFinite(upto) || upto <= 0) continue;
      upto = Math.floor(upto);
    }
    out.push({ upto_tokens: upto, rpm: Math.floor(rpm) });
  }
  return out.length ? out : DEFAULT_RPM_TIERS.map((t) => ({ ...t }));
}

function normalizeBypassNames(raw) {
  if (!Array.isArray(raw)) return [...DEFAULT.rpm_bypass_usernames];
  return raw
    .map((s) => String(s || "").trim().toLowerCase())
    .filter(Boolean);
}

function normalizeBypassIds(raw) {
  if (!Array.isArray(raw)) return [...DEFAULT.rpm_bypass_user_ids];
  return raw
    .map((n) => Math.floor(Number(n)))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function normalize(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const rpm = Number(r.rpm_limit);
  const tiers = normalizeTiers(r.rpm_tiers);
  const entryRpm = tiers[0]?.rpm || 100;
  return {
    enabled: r.enabled !== false,
    timezone: String(r.timezone || DEFAULT.timezone),
    starts_at: String(r.starts_at || DEFAULT.starts_at),
    ends_at: String(r.ends_at || DEFAULT.ends_at),
    rpm_limit:
      Number.isFinite(rpm) && rpm > 0 && rpm < 1000
        ? Math.floor(rpm)
        : entryRpm,
    // Explicit false disables free-window RPM for everyone (tiers kept for re-enable).
    rpm_enabled: r.rpm_enabled !== false,
    rpm_tiers: tiers,
    rpm_bypass_usernames: normalizeBypassNames(r.rpm_bypass_usernames),
    rpm_bypass_user_ids: normalizeBypassIds(r.rpm_bypass_user_ids),
    force_active:
      r.force_active === true ? true : r.force_active === false ? false : null,
    force_inactive: Boolean(r.force_inactive),
    note: String(r.note || DEFAULT.note),
  };
}

function freeApiNow(now = new Date()) {
  const override = process.env.CD_FREE_API_NOW;
  if (override) {
    const d = new Date(override);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return now instanceof Date ? now : new Date(now);
}

function readCfg() {
  const now = Date.now();
  if (now - _cache.at < 2000 && _cache.cfg) {
    try {
      const st = fs.statSync(CONFIG_PATH);
      if (st.mtimeMs === _cache.mtimeMs) return _cache.cfg;
    } catch {
      return _cache.cfg;
    }
  }
  try {
    const st = fs.statSync(CONFIG_PATH);
    const cfg = normalize(JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")));
    _cache = { mtimeMs: st.mtimeMs, cfg, at: now };
    return cfg;
  } catch {
    _cache = { mtimeMs: -1, cfg: normalize(DEFAULT), at: now };
    return _cache.cfg;
  }
}

function formatTokens(n) {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return Number.isInteger(m) ? `${m}M` : `${m}M`;
  }
  return String(n);
}

function labelPrev(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].upto_tokens != null) return formatTokens(list[i].upto_tokens);
  }
  return "0";
}

function tierLabel(list, t) {
  let lo = 0;
  for (const row of list) {
    if (row === t) {
      // ASCII-only: safe for HTTP header values
      return `${formatTokens(lo)}_to_${formatTokens(t.upto_tokens)}`;
    }
    if (row.upto_tokens != null) lo = row.upto_tokens;
  }
  return "tier";
}

/**
 * @param {number} tokens
 * @param {Array<{upto_tokens:number|null, rpm:number}>} tiers
 */
export function resolveTierRpm(tokens, tiers = DEFAULT_RPM_TIERS) {
  const n = Math.max(0, Math.floor(Number(tokens) || 0));
  const list = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_RPM_TIERS;
  for (const t of list) {
    if (t.upto_tokens == null) {
      return {
        rpm: t.rpm,
        tier_label: `ge_${labelPrev(list)}`,
        upto_tokens: null,
      };
    }
    if (n < t.upto_tokens) {
      return {
        rpm: t.rpm,
        tier_label: tierLabel(list, t),
        upto_tokens: t.upto_tokens,
      };
    }
  }
  const last = list[list.length - 1];
  return {
    rpm: last?.rpm || 25,
    tier_label: "max",
    upto_tokens: last?.upto_tokens ?? null,
  };
}

export function resolveFreeApiWindow(now = freeApiNow()) {
  const cfg = readCfg();
  const t = freeApiNow(now);
  const starts = Date.parse(cfg.starts_at);
  const ends = Date.parse(cfg.ends_at);
  const starts_ms = Number.isFinite(starts) ? starts : 0;
  const ends_ms = Number.isFinite(ends) ? ends + 999 : 0;
  const base = {
    cfg,
    rpm_enabled: cfg.rpm_enabled !== false,
    rpm_limit: cfg.rpm_limit,
    rpm_tiers: cfg.rpm_tiers,
  };

  if (cfg.force_inactive) {
    return { active: false, reason: "force_inactive", ...base };
  }
  if (cfg.force_active === true) {
    return { active: true, reason: "force_active", ...base };
  }
  if (cfg.force_active === false) {
    return { active: false, reason: "force_active_false", ...base };
  }
  if (!cfg.enabled) {
    return { active: false, reason: "disabled", ...base };
  }
  const ms = t.getTime();
  if (ms < starts_ms) {
    return { active: false, reason: "before_window", ...base };
  }
  if (ms > ends_ms) {
    return { active: false, reason: "after_window", ...base };
  }
  return { active: true, reason: "in_window", ...base };
}

/**
 * Account key for ladder + RPM bucket.
 * Prefer New API user id; else auth fingerprint.
 */
export function accountKeyFromIdentity(identity, authFp) {
  if (identity?.userId != null && Number.isFinite(Number(identity.userId))) {
    return `uid:${Math.floor(Number(identity.userId))}`;
  }
  return `fp:${String(authFp || "anon").slice(0, 64) || "anon"}`;
}

export function isRpmBypass(identity, cfg = readCfg()) {
  if (!identity) return false;
  const ids = cfg.rpm_bypass_user_ids || [];
  if (
    identity.userId != null &&
    ids.includes(Math.floor(Number(identity.userId)))
  ) {
    return true;
  }
  const names = cfg.rpm_bypass_usernames || [];
  const uname = String(identity.username || "")
    .trim()
    .toLowerCase();
  if (uname && names.includes(uname)) return true;
  return false;
}

/** key → timestamps (ms) within last 60s */
const _buckets = new Map();

function prune(arr, cutoff) {
  let i = 0;
  while (i < arr.length && arr[i] < cutoff) i += 1;
  if (i > 0) arr.splice(0, i);
  return arr;
}

/**
 * @param {object} opts
 * @param {string} opts.accountKey
 * @param {{ userId?: number|null, username?: string|null }} [opts.identity]
 * @param {number} [opts.tokensOverride] smoke/ops
 */
export function checkFreeApiRpm(opts = {}) {
  const win = resolveFreeApiWindow();
  if (!win.active) {
    return {
      ok: true,
      remaining: null,
      limit: null,
      active: false,
      bypass: false,
      rpm_enabled: false,
      tokens: 0,
      tier_label: null,
    };
  }

  const cfg = win.cfg;
  // Master switch: free window may stay active (GroupRatio=0) while RPM is off.
  if (cfg.rpm_enabled === false) {
    return {
      ok: true,
      remaining: null,
      limit: null,
      active: true,
      bypass: false,
      rpm_enabled: false,
      tokens: getAccountTokens(opts.accountKey || "anon"),
      tier_label: "rpm_disabled",
      account_key: opts.accountKey,
    };
  }

  const identity = opts.identity || null;
  if (isRpmBypass(identity, cfg)) {
    return {
      ok: true,
      remaining: null,
      limit: null,
      active: true,
      bypass: true,
      rpm_enabled: true,
      tokens: getAccountTokens(opts.accountKey || "anon"),
      tier_label: "bypass",
      account_key: opts.accountKey,
    };
  }

  const accountKey = String(opts.accountKey || "fp:anon");
  const tokens =
    opts.tokensOverride != null
      ? Math.max(0, Math.floor(Number(opts.tokensOverride) || 0))
      : getAccountTokens(accountKey);
  const tier = resolveTierRpm(tokens, cfg.rpm_tiers);
  const limit = tier.rpm || cfg.rpm_limit || 100;

  const now = Date.now();
  const cutoff = now - 60_000;
  let arr = _buckets.get(accountKey);
  if (!arr) {
    arr = [];
    _buckets.set(accountKey, arr);
  }
  prune(arr, cutoff);
  if (arr.length >= limit) {
    const oldest = arr[0] || now;
    const retry_after = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
    return {
      ok: false,
      active: true,
      bypass: false,
      status: 429,
      limit,
      retry_after,
      tokens,
      tier_label: tier.tier_label,
      account_key: accountKey,
      body: {
        error: {
          message: `免費活動期間每分鐘請求上限為 ${limit} 次（目前用量階梯），請稍後再試。Free promo RPM limit is ${limit} for your usage tier. Please retry later.`,
          type: "rate_limit_error",
          code: "free_api_rpm_limit",
          rpm_limit: limit,
          tier: tier.tier_label,
          cumulative_tokens: tokens,
        },
      },
    };
  }
  arr.push(now);
  if (_buckets.size > 5000) {
    for (const [bk, bv] of _buckets) {
      prune(bv, cutoff);
      if (bv.length === 0) _buckets.delete(bk);
    }
  }
  return {
    ok: true,
    active: true,
    bypass: false,
    remaining: Math.max(0, limit - arr.length),
    limit,
    tokens,
    tier_label: tier.tier_label,
    account_key: accountKey,
  };
}

export function freeApiRpmStats() {
  return {
    keys: _buckets.size,
    window: resolveFreeApiWindow(),
  };
}

/** Public/site-config shape helpers */
export function publicRpmTiers(cfg = readCfg()) {
  return (cfg.rpm_tiers || DEFAULT_RPM_TIERS).map((t) => ({
    upto_tokens: t.upto_tokens,
    rpm: t.rpm,
  }));
}
