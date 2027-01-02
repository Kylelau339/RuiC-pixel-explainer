/**
 * Daily Check-in (簽到) & Streak Credits + reusable non-withdrawable bonus grant.
 *
 * Persistence: `console-app.db` (via `console-app-db.js`).
 * Timezone: locked to Asia/Taipei (UTC+8) calendar days `YYYY-MM-DD`.
 *
 * All knobs are editable in Admin Dashboard via DB `settings` table
 * (`key = 'checkin_config'`), falling back to `/opt/cachedeep/config/checkin.json`
 * (`CD_CHECKIN_CONFIG_PATH`), then locked conservative defaults.
 *
 * Safety & Accounting:
 * - Atomic two-phase grant: commit `pending` row with UNIQUE constraint first,
 *   release SQLite lock, call `creditNewApiDeep`, then finalize `credited`.
 *   Definite preflight errors release the pending row; ambiguous/timeout errors
 *   leave `pending` for reconciliation so a user is never double-credited.
 * - Never writes `opcpay`/`stripe` rows to `orders.json` — `paidCumulativeDeep()`
 *   automatically excludes all check-in and bonus credits.
 */
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import {
  getConsoleAppDb,
  withImmediateTx,
  getAppSetting,
  setAppSetting,
} from "./console-app-db.js";
import {
  QUOTA_PER_DEEP,
  creditNewApiDeep,
  getUserById,
  isPreflightCreditError,
} from "./newapi.js";
import { paidCumulativeDeep } from "./store.js";
import { toNewApiUserId } from "./free-cards.js";
import { assertNotDisposableEmail } from "./disposable-email.js";
import { normalizeEmailCanonical } from "./gmail-normalize.js";
import { checkAuthRateLimit } from "./auth-rate-limit.js";
import { verifyTurnstile } from "./turnstile.js";
import { verifySlideTicket } from "./slide-captcha.js";

const CST_OFFSET_MS = 8 * 3600 * 1000;
const SETTINGS_KEY = "checkin_config";

export const DEFAULT_CHECKIN_CONFIG = Object.freeze({
  enabled: true,
  curve: Object.freeze([0.1, 0.1, 0.15, 0.15, 0.2, 0.2, 0.5]),
  dailyBudgetDeep: 200,
  monthlyUserCapDeep: 10,
  minAgeHours: 24,
  minApiCallsOrPaid: 1,
  maxPerIpDay: 2,
  maxPerSubnetDay: 5,
  maxPerDeviceDay: 1,
  requireAdaptiveCaptcha: true,
  bannedUserIds: Object.freeze([]),
});

function configFilePath(override) {
  return override || process.env.CD_CHECKIN_CONFIG_PATH || "/opt/cachedeep/config/checkin.json";
}

function roundDeep(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/** Calendar day YYYY-MM-DD in Asia/Taipei (UTC+8). */
export function dayKeyCst(nowMs = Date.now()) {
  return new Date(Number(nowMs) + CST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Previous calendar day YYYY-MM-DD in Asia/Taipei (UTC+8). */
export function yesterdayKeyCst(dayCst) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayCst || ""));
  if (!m) return "";
  const prevMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1, 12, 0, 0);
  return new Date(prevMs).toISOString().slice(0, 10);
}

function hashSecret() {
  return (
    process.env.CD_CHECKIN_HASH_SECRET ||
    process.env.CD_PAY_SESSION_SECRET ||
    "cachedeep-checkin-local-salt"
  );
}

function saltedHash(ns, value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return createHmac("sha256", hashSecret()).update(`${ns}:${raw}`).digest("hex").slice(0, 24);
}

/** Compute /24 IPv4 or /48 IPv6 subnet prefix for anti-farm caps. */
export function ipSubnet(ip) {
  const raw = String(ip || "").trim().toLowerCase().replace(/^::ffff:/, "");
  if (!raw) return "unknown";
  if (raw.includes(".")) {
    const parts = raw.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    return raw;
  }
  if (raw.includes(":")) {
    const groups = raw.split(":").filter((g) => g.length > 0);
    return `${groups.slice(0, 3).join(":")}::/48`;
  }
  return raw;
}

function sanitizeConfig(raw, base = DEFAULT_CHECKIN_CONFIG) {
  const src = raw && typeof raw === "object" ? raw : {};
  const curveIn = Array.isArray(src.curve) ? src.curve : base.curve;
  if (curveIn.length !== 7) {
    throw Object.assign(new Error("curve must have exactly 7 entries (D1-D7)"), { status: 400, code: "invalid_config" });
  }
  const curve = curveIn.map((v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10) {
      throw Object.assign(new Error("curve values must be numbers in [0, 10]"), { status: 400, code: "invalid_config" });
    }
    return roundDeep(n);
  });
  const numIn = (key, min, max, fallback) => {
    if (src[key] == null) return fallback;
    const n = Number(src[key]);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw Object.assign(new Error(`${key} must be in [${min}, ${max}]`), { status: 400, code: "invalid_config" });
    }
    return n;
  };
  const bansRaw = Array.isArray(src.bannedUserIds) ? src.bannedUserIds : base.bannedUserIds;
  const bannedUserIds = [...new Set(
    bansRaw.map((id) => Number(toNewApiUserId(id))).filter((n) => Number.isSafeInteger(n) && n > 0)
  )];
  return {
    enabled: src.enabled != null ? Boolean(src.enabled) : Boolean(base.enabled),
    curve,
    dailyBudgetDeep: roundDeep(numIn("dailyBudgetDeep", 0, 100000, base.dailyBudgetDeep)),
    monthlyUserCapDeep: roundDeep(numIn("monthlyUserCapDeep", 0, 10000, base.monthlyUserCapDeep)),
    minAgeHours: Math.floor(numIn("minAgeHours", 0, 720, base.minAgeHours)),
    minApiCallsOrPaid: Math.floor(numIn("minApiCallsOrPaid", 0, 1000, base.minApiCallsOrPaid)),
    maxPerIpDay: Math.floor(numIn("maxPerIpDay", 1, 1000, base.maxPerIpDay)),
    maxPerSubnetDay: Math.floor(numIn("maxPerSubnetDay", 1, 5000, base.maxPerSubnetDay)),
    maxPerDeviceDay: Math.floor(numIn("maxPerDeviceDay", 1, 100, base.maxPerDeviceDay)),
    requireAdaptiveCaptcha:
      src.requireAdaptiveCaptcha != null ? Boolean(src.requireAdaptiveCaptcha) : Boolean(base.requireAdaptiveCaptcha),
    bannedUserIds,
  };
}

function dbOf(deps = {}) {
  return deps.db || getConsoleAppDb(deps.dbPath);
}

/**
 * Load effective check-in configuration (DB settings -> JSON file -> defaults).
 */
export function getCheckinConfig(deps = {}) {
  const db = dbOf(deps);
  const fromDb = getAppSetting(db, SETTINGS_KEY, null);
  if (fromDb && typeof fromDb === "object") {
    try { return sanitizeConfig(fromDb, DEFAULT_CHECKIN_CONFIG); } catch { /* fall through */ }
  }
  const file = configFilePath(deps.configPath);
  if (fs.existsSync(file)) {
    try {
      const fromFile = JSON.parse(fs.readFileSync(file, "utf8"));
      return sanitizeConfig(fromFile, DEFAULT_CHECKIN_CONFIG);
    } catch { /* fall through */ }
  }
  return {
    ...DEFAULT_CHECKIN_CONFIG,
    curve: [...DEFAULT_CHECKIN_CONFIG.curve],
    bannedUserIds: [...DEFAULT_CHECKIN_CONFIG.bannedUserIds],
  };
}

/**
 * Persist updated check-in config (admin only). Validates strictly.
 * Writes to DB `settings` table (SSOT) and mirrors to `checkin.json` if writable.
 */
export function saveCheckinConfig(patch, deps = {}) {
  const db = dbOf(deps);
  const current = getCheckinConfig(deps);
  const merged = sanitizeConfig({ ...current, ...(patch && typeof patch === "object" ? patch : {}) }, current);
  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  setAppSetting(db, SETTINGS_KEY, merged, nowIso);
  if (deps.configPath || fs.existsSync(path.dirname(configFilePath()))) {
    const file = configFilePath(deps.configPath);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ ...merged, updatedAt: nowIso }, null, 2) + "\n", "utf8");
      fs.renameSync(tmp, file);
    } catch {
      /* read-only config mount is fine; DB is authoritative */
    }
  }
  return { ok: true, config: merged, updated_at: nowIso };
}

/** Ban or unban a New API user ID from daily check-in. */
export function setUserCheckinBan(userId, banned, deps = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) {
    return { ok: false, status: 400, error: "invalid_user_id" };
  }
  const cur = getCheckinConfig(deps);
  const next = new Set(cur.bannedUserIds);
  if (banned) next.add(apiId);
  else next.delete(apiId);
  const saved = saveCheckinConfig({ bannedUserIds: [...next].sort((a, b) => a - b) }, deps);
  return { ok: true, user_id: apiId, banned: Boolean(banned), bannedUserIds: saved.config.bannedUserIds };
}

function logRiskEvent(db, { apiId, dayCst, reason, ipHash, deviceHash, nowIso }) {
  try {
    db.prepare(`
      INSERT INTO checkin_risk_events (newapi_user_id, day_cst, reason, ip_hash, device_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(apiId || null, dayCst, String(reason).slice(0, 64), ipHash || null, deviceHash || null, nowIso);
  } catch {
    /* audit failure never crashes claim */
  }
}

function userCreatedMs(user) {
  const raw = Number(user?.created_at || user?.CreatedAt || user?.created_time || user?.CreatedTime || 0);
  if (!(raw > 0)) return 0;
  return raw > 1e12 ? raw : raw * 1000;
}

function monthEarnedDeep(db, apiId, dayCst) {
  const prefix = `${dayCst.slice(0, 7)}-%`;
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(reward_deep), 0) AS s
       FROM checkin_claims
       WHERE newapi_user_id = ? AND day_cst LIKE ? AND status IN ('pending', 'credited')`
    )
    .get(Number(apiId), prefix);
  return roundDeep(row?.s || 0);
}

function dayTotalDeep(db, dayCst) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(reward_deep), 0) AS s
       FROM checkin_claims
       WHERE day_cst = ? AND status IN ('pending', 'credited')`
    )
    .get(dayCst);
  return roundDeep(row?.s || 0);
}

function countDistinctUsers(db, col, dayCst, hashVal) {
  if (!hashVal) return 0;
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT newapi_user_id) AS n
       FROM checkin_claims
       WHERE day_cst = ? AND ${col} = ? AND status IN ('pending', 'credited')`
    )
    .get(dayCst, hashVal);
  return Number(row?.n || 0);
}

function isBasicValidEmail(email) {
  const s = String(email || "").trim().toLowerCase();
  const at = s.lastIndexOf("@");
  return at > 0 && s.slice(at + 1).includes(".") && !/\s/.test(s);
}

function nextStreakPreview(db, apiId, todayCst, curve) {
  const row = db
    .prepare("SELECT * FROM checkin_streaks WHERE newapi_user_id = ?")
    .get(Number(apiId));
  const lastDay = row?.last_day_cst || null;
  const yesterday = yesterdayKeyCst(todayCst);
  const currentStreak = Number(row?.current_streak || 0);
  const longestStreak = Number(row?.longest_streak || 0);
  const claimedToday = lastDay === todayCst;
  const effectiveStreak = claimedToday
    ? currentStreak
    : lastDay === yesterday
      ? currentStreak
      : 0;
  const nextStreakDay = claimedToday ? currentStreak : effectiveStreak + 1;
  const cycleDay = ((Math.max(1, nextStreakDay) - 1) % 7) + 1;
  const nextRewardDeep = roundDeep(curve[cycleDay - 1] ?? 0);
  const schedule = curve.map((deep, idx) => {
    const day = idx + 1;
    let state = "locked";
    if (claimedToday) {
      state = day <= cycleDay ? "claimed" : "locked";
    } else if (day < cycleDay) {
      state = "claimed";
    } else if (day === cycleDay) {
      state = "today";
    }
    return { day, reward_deep: roundDeep(deep), state };
  });
  return {
    claimed_today: claimedToday,
    current_streak: effectiveStreak,
    longest_streak: longestStreak,
    next_streak_day: nextStreakDay,
    cycle_day: cycleDay,
    next_reward_deep: nextRewardDeep,
    total_claims: Number(row?.total_claims || 0),
    total_bonus_deep: roundDeep(row?.total_bonus_deep || 0),
    schedule,
  };
}

/**
 * Reusable non-withdrawable bonus credit helper.
 * Used by Daily Check-in, `@email-growth` (30d comeback 2 Deep), and
 * `@community-changelog` points redemption.
 *
 * Guarantees idempotency on `refKey` (`UNIQUE` in `bonus_credit_ledger`),
 * never double-credits on ambiguous timeouts, and never writes paid-rail orders.
 */
export async function grantBonusDeep({
  newApiUserId,
  source,
  refKey,
  deep,
  note = "",
  deps = {},
} = {}) {
  const apiId = Number(toNewApiUserId(newApiUserId));
  const src = String(source || "").trim().toLowerCase();
  const key = String(refKey || "").trim();
  const amount = roundDeep(deep);
  if (!(apiId > 0)) return { ok: false, status: 400, error: "invalid_user_id" };
  if (!/^[a-z0-9_]{2,32}$/.test(src)) return { ok: false, status: 400, error: "invalid_source" };
  if (!key || key.length > 128) return { ok: false, status: 400, error: "invalid_ref_key" };
  if (!(amount > 0 && amount <= 100)) return { ok: false, status: 400, error: "invalid_deep_amount" };

  const quota = Math.round(amount * QUOTA_PER_DEEP);
  const db = dbOf(deps);
  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();

  const reserve = withImmediateTx(db, () => {
    const existing = db.prepare("SELECT * FROM bonus_credit_ledger WHERE ref_key = ?").get(key);
    if (existing) {
      if (existing.status === "credited") {
        return { kind: "already", row: existing };
      }
      if (existing.status === "pending") {
        return { kind: "pending", row: existing };
      }
      // Failed preflight row can be safely re-armed
      db.prepare("UPDATE bonus_credit_ledger SET status = 'pending', error = NULL, created_at = ? WHERE ref_key = ?").run(nowIso, key);
      return { kind: "armed" };
    }
    db.prepare(`
      INSERT INTO bonus_credit_ledger (newapi_user_id, source, ref_key, deep, quota, status, withdrawable, note, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)
    `).run(apiId, src, key, amount, quota, String(note || "").slice(0, 200), nowIso);
    return { kind: "armed" };
  });

  if (reserve.kind === "already") {
    return {
      ok: true,
      already: true,
      source: src,
      ref_key: key,
      newapi_user_id: apiId,
      deep: roundDeep(reserve.row.deep),
      quota: Number(reserve.row.quota),
      withdrawable: false,
    };
  }
  if (reserve.kind === "pending") {
    return {
      ok: false,
      status: 409,
      error: "grant_pending",
      retryable: true,
      ref_key: key,
    };
  }

  const creditFn = deps.creditFn || creditNewApiDeep;
  let credited;
  try {
    credited = await creditFn(apiId, amount, key);
  } catch (e) {
    credited = { ok: false, error: e?.message || "credit_exception", ambiguous: true };
  }

  if (!credited?.ok) {
    const errText = String(credited?.error || "credit_failed").slice(0, 200);
    if (isPreflightCreditError(credited)) {
      db.prepare("UPDATE bonus_credit_ledger SET status = 'failed', error = ? WHERE ref_key = ?").run(errText, key);
      return { ok: false, status: 502, error: errText, ref_key: key, retryable: true };
    }
    // Ambiguous network/5xx: keep pending so manual/reconcile prevents double credit
    db.prepare("UPDATE bonus_credit_ledger SET error = ? WHERE ref_key = ?").run(errText, key);
    return { ok: false, status: 502, error: errText, ref_key: key, ambiguous: true };
  }

  const creditedIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  db.prepare("UPDATE bonus_credit_ledger SET status = 'credited', error = NULL, credited_at = ? WHERE ref_key = ?").run(creditedIso, key);
  return {
    ok: true,
    already: false,
    source: src,
    ref_key: key,
    newapi_user_id: apiId,
    deep: amount,
    quota,
    withdrawable: false,
    credited_at: creditedIso,
  };
}

const BONUS_SOURCE_TO_METHOD = Object.freeze({
  checkin: "checkin_bonus",
  first_call_welcome: "first_call_bonus",
  winback_30d: "winback_30d",
  comeback_30d: "comeback_30d",
  community_redeem: "community_points",
  community_points: "community_points",
});

function formatPublicBonusId(row) {
  const src = String(row.source || "").toLowerCase();
  const ref = String(row.ref_key || "");
  if (src === "checkin") {
    const m = ref.match(/(\d{4}-\d{2}-\d{2})$/);
    if (m) return `checkin-${m[1]}`;
  }
  if (src === "first_call_welcome") return "first-call-bonus";
  if (src === "winback_30d") return `winback-${row.id}`;
  if (src === "comeback_30d") return `comeback-${row.id}`;
  if (src === "community_redeem" || src === "community_points") return `community-${row.id}`;
  return `bonus-${row.id}`;
}

/**
 * Read non-withdrawable bonus credit ledger rows formatted as console `/orders` rows
 * so check-in and first-call rewards appear cleanly inside ONE unified Balance/Orders table.
 * Does NOT touch `orders.json`, revenue stats, or invite qualification.
 */
export function listBonusLedgerOrdersForUser(userId, opts = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) return [];
  const limit = Math.min(200, Math.max(1, Number(opts.limit) || 100));
  const db = dbOf(opts);
  const rows = db
    .prepare(`
      SELECT id, source, ref_key, deep, status, note, created_at, credited_at
      FROM bonus_credit_ledger
      WHERE newapi_user_id = ? AND status IN ('credited', 'pending')
      ORDER BY COALESCE(credited_at, created_at) DESC, id DESC
      LIMIT ?
    `)
    .all(apiId, limit);
  return rows.map((r) => {
    const deep = roundDeep(r.deep);
    return {
      id: formatPublicBonusId(r),
      idempotencyKey: `bonus:${r.id}`,
      method: BONUS_SOURCE_TO_METHOD[String(r.source || "").toLowerCase()] || "checkin_bonus",
      amountUsd: Math.round(deep * 0.1 * 10000) / 10000,
      deep,
      status: r.status === "credited" ? "paid" : "pending",
      note: String(r.note || ""),
      withdrawable: false,
      createdAt: r.credited_at || r.created_at,
    };
  });
}

/**
 * Evaluate non-mutating eligibility for status display.
 */
async function evaluateEligibility({ db, apiId, user, config, dayCst, paidDeep, nowMs }) {
  if (!config.enabled) return { eligible: false, reason: "checkin_disabled" };
  if (config.bannedUserIds.includes(Number(apiId))) return { eligible: false, reason: "user_banned" };
  if (!user) return { eligible: false, reason: "user_not_found" };
  if (Number(user.status) !== 1) return { eligible: false, reason: "account_disabled" };
  if (!isBasicValidEmail(user.email)) return { eligible: false, reason: "unverified_email" };
  if (!assertNotDisposableEmail(user.email).ok) return { eligible: false, reason: "disposable_domain" };

  const createdMs = userCreatedMs(user);
  const ageHours = createdMs > 0 ? (nowMs - createdMs) / 3600_000 : 9999;
  const reqCount = Math.max(0, Number(user.request_count || 0));
  const meetsActivity =
    ageHours >= config.minAgeHours ||
    reqCount >= config.minApiCallsOrPaid ||
    paidDeep > 0;
  if (!meetsActivity) {
    return { eligible: false, reason: "no_activity", age_hours: Math.floor(ageHours) };
  }

  const preview = nextStreakPreview(db, apiId, dayCst, config.curve);
  if (!preview.claimed_today) {
    if (monthEarnedDeep(db, apiId, dayCst) + preview.next_reward_deep > config.monthlyUserCapDeep + 1e-9) {
      return { eligible: false, reason: "monthly_cap_reached" };
    }
    if (dayTotalDeep(db, dayCst) + preview.next_reward_deep > config.dailyBudgetDeep + 1e-9) {
      return { eligible: false, reason: "budget_fused" };
    }
  }
  return { eligible: true, reason: null, age_hours: Math.floor(ageHours) };
}

/**
 * Customer status endpoint payload (`GET /api/pay/checkin/status`).
 */
export async function getCheckinStatus(sessionUserId, deps = {}) {
  const apiId = Number(toNewApiUserId(sessionUserId));
  if (!(apiId > 0)) return { ok: false, status: 401, error: "unauthorized" };
  const db = dbOf(deps);
  const config = getCheckinConfig(deps);
  const nowMs = deps.nowMs ?? Date.now();
  const todayCst = dayKeyCst(nowMs);
  const loadUser = deps.getUser || getUserById;
  const paidFn = deps.paidDeepFn || paidCumulativeDeep;
  const user = await loadUser(apiId).catch(() => null);
  const paidDeep = Number(paidFn(sessionUserId) || 0);

  const preview = nextStreakPreview(db, apiId, todayCst, config.curve);
  const elig = await evaluateEligibility({ db, apiId, user, config, dayCst: todayCst, paidDeep, nowMs });
  const recent = db
    .prepare(
      `SELECT day_cst, streak_day, cycle_day, reward_deep, status, credited_at, created_at
       FROM checkin_claims
       WHERE newapi_user_id = ?
       ORDER BY day_cst DESC
       LIMIT 14`
    )
    .all(apiId);
  const monthEarned = monthEarnedDeep(db, apiId, todayCst);
  const todayTotal = dayTotalDeep(db, todayCst);

  // Next midnight UTC+8 in ms
  const nextResetUtcMs =
    Date.UTC(
      Number(todayCst.slice(0, 4)),
      Number(todayCst.slice(5, 7)) - 1,
      Number(todayCst.slice(8, 10)) + 1,
      0, 0, 0
    ) - CST_OFFSET_MS;

  return {
    ok: true,
    enabled: config.enabled,
    tz: "Asia/Taipei",
    today_cst: todayCst,
    next_reset_at: new Date(nextResetUtcMs).toISOString(),
    claimed_today: preview.claimed_today,
    current_streak: preview.current_streak,
    longest_streak: preview.longest_streak,
    cycle_day: preview.cycle_day,
    next_reward_deep: preview.next_reward_deep,
    week_schedule: preview.schedule,
    month_earned_deep: monthEarned,
    month_cap_deep: config.monthlyUserCapDeep,
    daily_budget_remaining_deep: roundDeep(Math.max(0, config.dailyBudgetDeep - todayTotal)),
    total_claims: preview.total_claims,
    total_bonus_deep: preview.total_bonus_deep,
    eligible: elig.eligible,
    ineligible_reason: elig.reason,
    withdrawable: false,
    recent,
  };
}

/**
 * Customer check-in claim (`POST /api/pay/checkin/claim`).
 */
export async function claimCheckin(sessionUserId, input = {}, deps = {}) {
  const apiId = Number(toNewApiUserId(sessionUserId));
  if (!(apiId > 0)) return { ok: false, status: 401, error: "unauthorized" };
  const db = dbOf(deps);
  const config = getCheckinConfig(deps);
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const todayCst = dayKeyCst(nowMs);
  const ip = String(input.ip || "").trim();
  const deviceId = String(input.deviceId || "").trim();
  const ua = String(input.userAgent || "").trim().slice(0, 180);
  const ipHash = saltedHash("ip", ip || "unknown");
  const subnetHash = saltedHash("subnet", ipSubnet(ip));
  const deviceHash = deviceId ? saltedHash("dev", `${deviceId}:${ua.slice(0, 60)}`) : "";

  const fail = (status, error, message, riskReason = error, extra = {}) => {
    logRiskEvent(db, { apiId, dayCst: todayCst, reason: riskReason, ipHash, deviceHash, nowIso });
    return { ok: false, status, error, message, ...extra };
  };

  if (!config.enabled) return fail(403, "checkin_disabled", "每日簽到目前暫停");
  if (config.bannedUserIds.includes(apiId)) return fail(403, "user_banned", "此帳號目前無法參與簽到");

  // Rate limits (before hitting New API)
  if (!deps.skipRateLimit) {
    const rlUser = checkAuthRateLimit("checkin_claim_u", String(apiId), { max: 5, windowSec: 60 });
    if (!rlUser.ok) {
      return fail(429, "rate_limited", "操作過於頻繁，請稍後再試", "cooldown", { retryAfterSec: rlUser.retryAfterSec });
    }
    if (ip) {
      const rlIp = checkAuthRateLimit("checkin_claim_ip", ip, { max: 20, windowSec: 600 });
      if (!rlIp.ok) {
        return fail(429, "rate_limited", "操作過於頻繁，請稍後再試", "ip_rate_limit", { retryAfterSec: rlIp.retryAfterSec });
      }
    }
  }

  // Fast idempotent return if already claimed today
  const existingEarly = db
    .prepare("SELECT * FROM checkin_claims WHERE newapi_user_id = ? AND day_cst = ?")
    .get(apiId, todayCst);
  if (existingEarly?.status === "credited") {
    const st = db.prepare("SELECT * FROM checkin_streaks WHERE newapi_user_id = ?").get(apiId);
    return {
      ok: true,
      already: true,
      today_cst: todayCst,
      reward_deep: roundDeep(existingEarly.reward_deep),
      streak_day: Number(existingEarly.streak_day),
      cycle_day: Number(existingEarly.cycle_day),
      current_streak: Number(st?.current_streak || existingEarly.streak_day),
      longest_streak: Number(st?.longest_streak || existingEarly.streak_day),
      withdrawable: false,
    };
  }
  if (existingEarly?.status === "pending") {
    return { ok: false, status: 409, error: "claim_pending", message: "今日簽到入帳處理中，請稍後重新整理" };
  }

  const loadUser = deps.getUser || getUserById;
  const paidFn = deps.paidDeepFn || paidCumulativeDeep;
  const user = await loadUser(apiId).catch(() => null);
  const paidDeep = Number(paidFn(sessionUserId) || 0);
  const elig = await evaluateEligibility({ db, apiId, user, config, dayCst: todayCst, paidDeep, nowMs });
  if (!elig.eligible) {
    const msgMap = {
      checkin_disabled: "每日簽到目前暫停",
      user_banned: "此帳號目前無法參與簽到",
      user_not_found: "找不到帳號資料",
      account_disabled: "帳號已停用",
      unverified_email: "請先驗證 Email 後再簽到",
      disposable_domain: "此電郵域名無法參與簽到",
      no_activity: "新帳號需註冊滿 24 小時，或完成至少 1 次 API 呼叫／儲值後即可簽到",
      monthly_cap_reached: "本月簽到獎勵已達上限",
      budget_fused: "今日全站簽到額度已發放完畢，請明日再來",
    };
    return fail(403, elig.reason, msgMap[elig.reason] || "暫不符合簽到資格");
  }

  const emailCanon = normalizeEmailCanonical(user.email) || String(user.email || "").trim().toLowerCase();
  const emailCanonHash = saltedHash("email", emailCanon);

  // Adaptive captcha for unpaid accounts sharing subnet or newer than 72h
  if (config.requireAdaptiveCaptcha && paidDeep <= 0) {
    const subnetUsers = countDistinctUsers(db, "subnet_hash", todayCst, subnetHash);
    const needCaptcha = subnetUsers > 0 || (elig.age_hours != null && elig.age_hours < 72);
    if (needCaptcha) {
      const captchaKind = String(input.captcha_kind || "").toLowerCase();
      const slideTicket = String(input.slideTicket || "").trim();
      const turnstileToken = String(input.turnstileToken || "").trim();
      let captchaOk = false;
      if (slideTicket || captchaKind === "puzzle") {
        const vSlide = deps.verifySlideFn || verifySlideTicket;
        const r = slideTicket ? await vSlide(slideTicket, { ip }) : { ok: false };
        captchaOk = Boolean(r?.ok);
      } else if (turnstileToken) {
        const vTurn = deps.verifyTurnstileFn || verifyTurnstile;
        const r = await vTurn({ token: turnstileToken, ip });
        captchaOk = Boolean(r?.ok);
      }
      if (!captchaOk) {
        return fail(403, "captcha_required", "請先完成人機驗證後再簽到", "captcha_required", {
          captcha_required: true,
        });
      }
    }
  }

  const idempotencyKey = `checkin:${apiId}:${todayCst}`;

  // Phase 1: atomic reserve inside synchronous BEGIN IMMEDIATE
  const reserve = withImmediateTx(db, () => {
    const existing = db
      .prepare("SELECT * FROM checkin_claims WHERE newapi_user_id = ? AND day_cst = ?")
      .get(apiId, todayCst);
    if (existing) {
      if (existing.status === "credited") return { kind: "already", row: existing };
      if (existing.status === "pending") return { kind: "pending", row: existing };
      // Previous failed preflight attempt: remove so we can re-evaluate & re-insert cleanly
      db.prepare("DELETE FROM checkin_claims WHERE id = ? AND status = 'failed'").run(existing.id);
    }

    // Duplicate canonical email same day
    if (countDistinctUsers(db, "email_canon_hash", todayCst, emailCanonHash) > 0) {
      return { kind: "block", status: 403, error: "email_already_claimed", message: "此信箱今日已簽到過" };
    }
    if (ipHash && countDistinctUsers(db, "ip_hash", todayCst, ipHash) >= config.maxPerIpDay) {
      return { kind: "block", status: 429, error: "ip_cap", message: "此網路今日簽到帳號數已達上限" };
    }
    if (subnetHash && countDistinctUsers(db, "subnet_hash", todayCst, subnetHash) >= config.maxPerSubnetDay) {
      return { kind: "block", status: 429, error: "subnet_cap", message: "此網段今日簽到帳號數已達上限" };
    }
    if (deviceHash && countDistinctUsers(db, "device_hash", todayCst, deviceHash) >= config.maxPerDeviceDay) {
      return { kind: "block", status: 429, error: "device_cap", message: "此裝置今日已簽到過" };
    }

    const preview = nextStreakPreview(db, apiId, todayCst, config.curve);
    const rewardDeep = preview.next_reward_deep;
    const rewardQuota = Math.round(rewardDeep * QUOTA_PER_DEEP);

    if (monthEarnedDeep(db, apiId, todayCst) + rewardDeep > config.monthlyUserCapDeep + 1e-9) {
      return { kind: "block", status: 403, error: "monthly_cap_reached", message: "本月簽到獎勵已達上限" };
    }
    if (dayTotalDeep(db, todayCst) + rewardDeep > config.dailyBudgetDeep + 1e-9) {
      return { kind: "block", status: 429, error: "budget_fused", message: "今日全站簽到額度已發放完畢，請明日再來" };
    }

    db.prepare(`
      INSERT INTO checkin_claims
        (newapi_user_id, day_cst, streak_day, cycle_day, reward_deep, reward_quota,
         status, idempotency_key, ip_hash, subnet_hash, device_hash, email_canon_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
    `).run(
      apiId,
      todayCst,
      preview.next_streak_day,
      preview.cycle_day,
      rewardDeep,
      rewardQuota,
      idempotencyKey,
      ipHash,
      subnetHash,
      deviceHash,
      emailCanonHash,
      nowIso
    );
    return {
      kind: "armed",
      rewardDeep,
      rewardQuota,
      streakDay: preview.next_streak_day,
      cycleDay: preview.cycle_day,
    };
  });

  if (reserve.kind === "already") {
    const st = db.prepare("SELECT * FROM checkin_streaks WHERE newapi_user_id = ?").get(apiId);
    return {
      ok: true,
      already: true,
      today_cst: todayCst,
      reward_deep: roundDeep(reserve.row.reward_deep),
      streak_day: Number(reserve.row.streak_day),
      cycle_day: Number(reserve.row.cycle_day),
      current_streak: Number(st?.current_streak || reserve.row.streak_day),
      longest_streak: Number(st?.longest_streak || reserve.row.streak_day),
      withdrawable: false,
    };
  }
  if (reserve.kind === "pending") {
    return { ok: false, status: 409, error: "claim_pending", message: "今日簽到入帳處理中，請稍後重新整理" };
  }
  if (reserve.kind === "block") {
    return fail(reserve.status, reserve.error, reserve.message);
  }

  // Phase 2: external New API wallet credit (outside SQLite lock)
  const creditFn = deps.creditFn || creditNewApiDeep;
  let credited;
  try {
    credited = await creditFn(apiId, reserve.rewardDeep, idempotencyKey);
  } catch (e) {
    credited = { ok: false, error: e?.message || "credit_exception", ambiguous: true };
  }

  if (!credited?.ok) {
    const errText = String(credited?.error || "credit_failed").slice(0, 200);
    if (isPreflightCreditError(credited)) {
      db.prepare("UPDATE checkin_claims SET status = 'failed', newapi_error = ? WHERE idempotency_key = ?").run(errText, idempotencyKey);
      return { ok: false, status: 502, error: errText, message: "簽到入帳暫時失敗，請稍後再試", retryable: true };
    }
    db.prepare("UPDATE checkin_claims SET newapi_error = ? WHERE idempotency_key = ?").run(errText, idempotencyKey);
    return { ok: false, status: 502, error: errText, message: "入帳確認中，請稍後重新整理", ambiguous: true };
  }

  // Phase 3: finalize credited row + streak + bonus ledger atomically
  const creditedIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const streak = withImmediateTx(db, () => {
    db.prepare(
      `UPDATE checkin_claims SET status = 'credited', newapi_error = NULL, credited_at = ?
       WHERE idempotency_key = ?`
    ).run(creditedIso, idempotencyKey);

    const prev = db.prepare("SELECT * FROM checkin_streaks WHERE newapi_user_id = ?").get(apiId);
    const longest = Math.max(Number(prev?.longest_streak || 0), reserve.streakDay);
    const totalClaims = Number(prev?.total_claims || 0) + 1;
    const totalBonus = roundDeep(Number(prev?.total_bonus_deep || 0) + reserve.rewardDeep);
    db.prepare(`
      INSERT INTO checkin_streaks (newapi_user_id, current_streak, longest_streak, last_day_cst, total_claims, total_bonus_deep, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(newapi_user_id) DO UPDATE SET
        current_streak = excluded.current_streak,
        longest_streak = excluded.longest_streak,
        last_day_cst = excluded.last_day_cst,
        total_claims = excluded.total_claims,
        total_bonus_deep = excluded.total_bonus_deep,
        updated_at = excluded.updated_at
    `).run(apiId, reserve.streakDay, longest, todayCst, totalClaims, totalBonus, creditedIso);

    db.prepare(`
      INSERT OR IGNORE INTO bonus_credit_ledger
        (newapi_user_id, source, ref_key, deep, quota, status, withdrawable, note, created_at, credited_at)
      VALUES (?, 'checkin', ?, ?, ?, 'credited', 0, ?, ?, ?)
    `).run(
      apiId,
      idempotencyKey,
      reserve.rewardDeep,
      reserve.rewardQuota,
      `每日簽到第 ${reserve.streakDay} 天（D${reserve.cycleDay}）`,
      nowIso,
      creditedIso
    );

    return { current_streak: reserve.streakDay, longest_streak: longest, total_claims: totalClaims, total_bonus_deep: totalBonus };
  });

  return {
    ok: true,
    already: false,
    today_cst: todayCst,
    reward_deep: reserve.rewardDeep,
    reward_quota: reserve.rewardQuota,
    streak_day: reserve.streakDay,
    cycle_day: reserve.cycleDay,
    ...streak,
    withdrawable: false,
    credited_at: creditedIso,
  };
}

/** Customer claim history (`GET /api/pay/checkin/history?limit=30`). */
export function getCheckinHistory(sessionUserId, { limit = 30 } = {}, deps = {}) {
  const apiId = Number(toNewApiUserId(sessionUserId));
  if (!(apiId > 0)) return { ok: false, status: 401, error: "unauthorized" };
  const db = dbOf(deps);
  const lim = Math.min(100, Math.max(1, Math.floor(Number(limit) || 30)));
  const items = db
    .prepare(
      `SELECT day_cst, streak_day, cycle_day, reward_deep, status, created_at, credited_at
       FROM checkin_claims
       WHERE newapi_user_id = ?
       ORDER BY day_cst DESC
       LIMIT ?`
    )
    .all(apiId, lim);
  const bonusItems = db
    .prepare(
      `SELECT source, ref_key, deep, status, withdrawable, note, created_at, credited_at
       FROM bonus_credit_ledger
       WHERE newapi_user_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(apiId, lim);
  return { ok: true, items, bonus_ledger: bonusItems, withdrawable: false };
}

/** Admin stats (`GET /admin/checkin/stats?day=YYYY-MM-DD`). */
export function getCheckinStats(query = {}, deps = {}) {
  const db = dbOf(deps);
  const config = getCheckinConfig(deps);
  const dayCst = /^\d{4}-\d{2}-\d{2}$/.test(String(query.day || ""))
    ? String(query.day)
    : dayKeyCst(deps.nowMs ?? Date.now());
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS claims,
         SUM(CASE WHEN status = 'credited' THEN 1 ELSE 0 END) AS credited_claims,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_claims,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_claims,
         COALESCE(SUM(CASE WHEN status IN ('pending', 'credited') THEN reward_deep ELSE 0 END), 0) AS issued_deep
       FROM checkin_claims
       WHERE day_cst = ?`
    )
    .get(dayCst);
  const riskBlocks = db
    .prepare(
      `SELECT reason, COUNT(*) AS count
       FROM checkin_risk_events
       WHERE day_cst = ?
       GROUP BY reason
       ORDER BY count DESC`
    )
    .all(dayCst);
  const issuedDeep = roundDeep(row?.issued_deep || 0);
  const recent7 = db
    .prepare(
      `SELECT day_cst, COUNT(*) AS claims, COALESCE(SUM(reward_deep), 0) AS deep
       FROM checkin_claims
       WHERE status = 'credited'
       GROUP BY day_cst
       ORDER BY day_cst DESC
       LIMIT 7`
    )
    .all();
  return {
    ok: true,
    day_cst: dayCst,
    enabled: config.enabled,
    claims: Number(row?.claims || 0),
    credited_claims: Number(row?.credited_claims || 0),
    pending_claims: Number(row?.pending_claims || 0),
    failed_claims: Number(row?.failed_claims || 0),
    issued_deep: issuedDeep,
    daily_budget_deep: config.dailyBudgetDeep,
    budget_remaining_deep: roundDeep(Math.max(0, config.dailyBudgetDeep - issuedDeep)),
    risk_blocks: riskBlocks,
    total_risk_blocks: riskBlocks.reduce((s, r) => s + Number(r.count || 0), 0),
    recent_days: recent7.map((r) => ({ day_cst: r.day_cst, claims: Number(r.claims), deep: roundDeep(r.deep) })),
    banned_count: config.bannedUserIds.length,
  };
}
