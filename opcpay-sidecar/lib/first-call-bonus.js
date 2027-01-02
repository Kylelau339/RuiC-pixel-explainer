/**
 * Split Welcome Bonus: Immediate grant (1 Deep) at signup + residual bonus (2 Deep)
 * unlocked automatically after the user's first real API call (logs.type = 2).
 *
 * Guarantees:
 * - Zero mutation of New API's one-api.db (read-only lookup with admin API fallback).
 * - Atomic idempotency via console-app.db `welcome_first_call_grants` + checkin.js
 *   `grantBonusDeep()` (`UNIQUE(ref_key)` in `bonus_credit_ledger`).
 * - Ambiguous New API network/5xx timeouts remain `pending` so retries never double-credit.
 * - Pre-rollout accounts (not enrolled) are NEVER backfilled.
 * - In-app persistent unread notice (`in_app_seen_at IS NULL`) synced across devices.
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getConsoleAppDb, withImmediateTx } from "./console-app-db.js";
import { grantBonusDeep } from "./checkin.js";
import { toNewApiUserId } from "./free-cards.js";
import { getUserById, listUserConsumeLogs } from "./newapi.js";
import { readSiteConfig } from "./site-config.js";

export const FIRST_CALL_BONUS_SOURCE = "first_call_welcome";
export const DEFAULT_ONE_API_DB_PATH = "/opt/cachedeep/new-api/data/one-api.db";

/** Per-user in-flight lock so worker + UI poll never race the same grant. */
const inFlightUsers = new Set();

function roundDeep(n) {
  return Math.round(Number(n) * 100) / 100;
}

export function firstCallBonusRefKey(userId) {
  const id = Number(toNewApiUserId(userId));
  return `${FIRST_CALL_BONUS_SOURCE}:${id}`;
}

export function readWelcomeSplitConfig() {
  try {
    const cfg = readSiteConfig();
    const s = cfg?.welcome_split || {};
    const imm = roundDeep(s.immediate_deep);
    const fc = roundDeep(s.first_call_deep);
    return {
      enabled: Boolean(s.enabled),
      immediate_deep: Number.isFinite(imm) && imm > 0 ? imm : 1,
      first_call_deep: Number.isFinite(fc) && fc > 0 ? fc : 2,
    };
  } catch {
    return { enabled: false, immediate_deep: 1, first_call_deep: 2 };
  }
}

function dbOf(deps = {}) {
  return deps.db || getConsoleAppDb(deps.dbPath);
}

function oneApiPathOf(deps = {}) {
  return deps.oneApiDbPath || process.env.CD_NEWAPI_DB_PATH || DEFAULT_ONE_API_DB_PATH;
}

function normalizeLogTimeIso(rawCreatedAt, fallbackIso) {
  const n = Number(rawCreatedAt);
  if (!Number.isFinite(n) || n <= 0) return fallbackIso;
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString();
}

/**
 * Enroll a newly registered account for the post-first-call welcome bonus.
 * Strictly idempotent (`INSERT OR IGNORE`): existing rows are never overwritten.
 */
export function enrollFirstCallBonus(userId, opts = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) return { ok: false, error: "invalid_user_id" };
  const immediateDeep = roundDeep(opts.immediateDeep ?? 1);
  const bonusDeep = roundDeep(opts.bonusDeep ?? 2);
  if (!(immediateDeep > 0) || !(bonusDeep > 0) || immediateDeep + bonusDeep > 100) {
    return { ok: false, error: "invalid_amounts" };
  }
  const db = dbOf(opts);
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  const refKey = firstCallBonusRefKey(apiId);

  const result = withImmediateTx(db, () => {
    const existing = db
      .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
      .get(apiId);
    if (existing) {
      return { enrolled: true, already: true, row: existing };
    }
    db.prepare(`
      INSERT INTO welcome_first_call_grants
        (newapi_user_id, immediate_deep, bonus_deep, status, bonus_ref_key, registered_at, updated_at)
      VALUES (?, ?, ?, 'awaiting_call', ?, ?, ?)
    `).run(apiId, immediateDeep, bonusDeep, refKey, nowIso, nowIso);
    const row = db
      .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
      .get(apiId);
    return { enrolled: true, already: false, row };
  });
  return { ok: true, ...result };
}

/**
 * Read-only check for a user's first real LLM relay consume call (`logs.type = 2`).
 * Counts $0 cache-hit calls (`quota = 0`) because New API still writes `type = 2`.
 * Excludes top-ups/redeems (`type = 1`), check-in credits, and error logs (`type = 5`).
 */
export async function detectFirstRealCall(userId, deps = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) return { found: false, error: "invalid_user_id" };

  const dbPath = oneApiPathOf(deps);
  if (!deps.skipOneApiDb && dbPath && fs.existsSync(dbPath)) {
    let ro = null;
    try {
      ro = new DatabaseSync(dbPath, { readOnly: true });
      const log = ro
        .prepare(
          "SELECT id, model_name, created_at FROM logs WHERE user_id = ? AND type = 2 ORDER BY id ASC LIMIT 1"
        )
        .get(apiId);
      if (log) {
        return {
          found: true,
          logId: Number(log.id) || null,
          model: String(log.model_name || "").slice(0, 80) || null,
          atIso: normalizeLogTimeIso(log.created_at, new Date(deps.nowMs ?? Date.now()).toISOString()),
          via: "one_api_db",
        };
      }
      // Also check active token count for funnel hints (read-only)
      let tokenCount = 0;
      try {
        const tc = ro.prepare("SELECT COUNT(*) AS c FROM tokens WHERE user_id = ?").get(apiId);
        tokenCount = Number(tc?.c) || 0;
      } catch {
        tokenCount = 0;
      }
      return { found: false, tokenCount, via: "one_api_db" };
    } catch {
      /* fall through to New API admin client */
    } finally {
      try { ro?.close(); } catch { /* ignore */ }
    }
  }

  // Fallback: New API admin API
  const getUser = deps.getUserFn || getUserById;
  try {
    const user = await getUser(apiId);
    if (!user) return { found: false, error: "user_not_found", via: "admin_api" };
    if (Number(user.request_count || 0) > 0) {
      let model = null;
      let logId = null;
      let atIso = new Date(deps.nowMs ?? Date.now()).toISOString();
      const listLogs = deps.listLogsFn || listUserConsumeLogs;
      if (user.username) {
        try {
          const logs = await listLogs({ username: user.username, page: 1, pageSize: 1 });
          const hit = Array.isArray(logs?.items) ? logs.items[0] : null;
          if (hit) {
            logId = Number(hit.id) || null;
            model = String(hit.model_name || "").slice(0, 80) || null;
            atIso = normalizeLogTimeIso(hit.created_at, atIso);
          }
        } catch {
          /* request_count > 0 is sufficient proof of real call */
        }
      }
      return { found: true, logId, model, atIso, via: "admin_api" };
    }
    return { found: false, via: "admin_api" };
  } catch (e) {
    return { found: false, error: e?.message || "detect_failed", via: "admin_api" };
  }
}

function serializeOnboardingRow(row, extra = {}) {
  if (!row) return { enrolled: false };
  const immediateDeep = roundDeep(row.immediate_deep);
  const bonusDeep = roundDeep(row.bonus_deep);
  const totalDeep = roundDeep(immediateDeep + bonusDeep);
  return {
    enrolled: true,
    status: row.status,
    immediate_deep: immediateDeep,
    bonus_deep: bonusDeep,
    total_deep: totalDeep,
    first_call_model: row.first_call_model || null,
    first_call_at: row.first_call_at || null,
    bonus_credited_at: row.bonus_credited_at || null,
    in_app_seen_at: row.in_app_seen_at || null,
    unread_notice: row.status === "credited" && !row.in_app_seen_at,
    registered_at: row.registered_at,
    ...extra,
  };
}

/**
 * Detect first real call and atomically grant the residual welcome bonus once.
 * Safe to invoke concurrently from both background worker and UI polling.
 */
export async function processFirstCallBonusForUser(userId, deps = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) return { ok: false, enrolled: false, error: "invalid_user_id" };

  const db = dbOf(deps);
  const row = db
    .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
    .get(apiId);
  if (!row) return { ok: true, enrolled: false };
  if (row.status === "credited") {
    return { ok: true, ...serializeOnboardingRow(row, { unlocked_just_now: false }) };
  }
  if (row.status === "cancelled" || row.status === "pending") {
    return { ok: true, ...serializeOnboardingRow(row, { unlocked_just_now: false }) };
  }

  if (inFlightUsers.has(apiId)) {
    return { ok: true, ...serializeOnboardingRow(row, { busy: true, unlocked_just_now: false }) };
  }
  inFlightUsers.add(apiId);
  try {
    const fresh = db
      .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
      .get(apiId);
    if (!fresh || (fresh.status !== "awaiting_call" && fresh.status !== "failed_retryable")) {
      return { ok: true, ...serializeOnboardingRow(fresh, { unlocked_just_now: false }) };
    }

    const hit = await detectFirstRealCall(apiId, deps);
    if (!hit.found) {
      return {
        ok: true,
        ...serializeOnboardingRow(fresh, {
          unlocked_just_now: false,
          has_key_hint: typeof hit.tokenCount === "number" ? hit.tokenCount > 0 : undefined,
        }),
      };
    }

    const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
    // Move to `pending` BEFORE calling New API so concurrent restarts never double-arm blindly.
    db.prepare(`
      UPDATE welcome_first_call_grants
      SET status = 'pending',
          first_call_log_id = COALESCE(first_call_log_id, ?),
          first_call_model  = COALESCE(first_call_model, ?),
          first_call_at     = COALESCE(first_call_at, ?),
          attempts          = attempts + 1,
          last_error        = NULL,
          updated_at        = ?
      WHERE newapi_user_id = ? AND status IN ('awaiting_call', 'failed_retryable')
    `).run(hit.logId, hit.model, hit.atIso, nowIso, apiId);

    const bonusFn = deps.grantBonusFn || grantBonusDeep;
    const g = await bonusFn({
      newApiUserId: apiId,
      source: FIRST_CALL_BONUS_SOURCE,
      refKey: fresh.bonus_ref_key,
      deep: fresh.bonus_deep,
      note: `First API call welcome bonus (${hit.model || "relay"})`,
      deps: deps.bonusDeps || (deps.db || deps.dbPath ? { db, creditFn: deps.creditFn, nowMs: deps.nowMs } : undefined),
    });

    const afterIso = new Date(deps.nowMs ?? Date.now()).toISOString();
    if (g?.ok) {
      db.prepare(`
        UPDATE welcome_first_call_grants
        SET status            = 'credited',
            bonus_credited_at = COALESCE(bonus_credited_at, ?),
            last_error        = NULL,
            updated_at        = ?
        WHERE newapi_user_id = ?
      `).run(g.credited_at || afterIso, afterIso, apiId);
      const done = db
        .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
        .get(apiId);
      return {
        ok: true,
        ...serializeOnboardingRow(done, { unlocked_just_now: !g.already }),
      };
    }

    const errText = String(g?.error || "grant_failed").slice(0, 200);
    if (g?.ambiguous) {
      // Ambiguous timeout: stay `pending` so manual reconcile prevents double credit.
      db.prepare(`
        UPDATE welcome_first_call_grants
        SET last_error = ?, updated_at = ?
        WHERE newapi_user_id = ?
      `).run(errText, afterIso, apiId);
    } else if (g?.error === "grant_pending") {
      // Already pending inside bonus_credit_ledger.
      db.prepare(`
        UPDATE welcome_first_call_grants
        SET status = 'pending', last_error = ?, updated_at = ?
        WHERE newapi_user_id = ?
      `).run(errText, afterIso, apiId);
    } else {
      // Pre-flight failure (safe to retry automatically).
      db.prepare(`
        UPDATE welcome_first_call_grants
        SET status = 'failed_retryable', last_error = ?, updated_at = ?
        WHERE newapi_user_id = ?
      `).run(errText, afterIso, apiId);
    }
    const cur = db
      .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
      .get(apiId);
    return { ok: false, error: errText, ...serializeOnboardingRow(cur, { unlocked_just_now: false }) };
  } finally {
    inFlightUsers.delete(apiId);
  }
}

/**
 * Customer-facing onboarding snapshot (runs fast live detection when still awaiting_call).
 */
export async function getOnboardingStatus(userId, deps = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) return { enrolled: false };
  const db = dbOf(deps);
  const row = db
    .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
    .get(apiId);
  if (!row) return { enrolled: false };
  if (row.status === "awaiting_call" || row.status === "failed_retryable") {
    const out = await processFirstCallBonusForUser(apiId, deps);
    const { ok: _ok, ...rest } = out;
    return rest;
  }
  return serializeOnboardingRow(row, { unlocked_just_now: false });
}

/** Mark the persistent in-app unlock notification banner as read. */
export function ackOnboardingNotice(userId, deps = {}) {
  const apiId = Number(toNewApiUserId(userId));
  if (!(apiId > 0)) return { ok: false, error: "invalid_user_id" };
  const db = dbOf(deps);
  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const res = db
    .prepare(`
      UPDATE welcome_first_call_grants
      SET in_app_seen_at = COALESCE(in_app_seen_at, ?), updated_at = ?
      WHERE newapi_user_id = ? AND status = 'credited'
    `)
    .run(nowIso, nowIso, apiId);
  const row = db
    .prepare("SELECT * FROM welcome_first_call_grants WHERE newapi_user_id = ?")
    .get(apiId);
  return {
    ok: true,
    updated: Number(res.changes || 0) > 0,
    ...serializeOnboardingRow(row),
  };
}

/** Run one background sweep over all `awaiting_call` / `failed_retryable` users. */
export async function runFirstCallBonusSweep(deps = {}) {
  const db = dbOf(deps);
  const limit = Math.min(200, Math.max(1, Number(deps.limit) || 50));
  const rows = db
    .prepare(`
      SELECT newapi_user_id
      FROM welcome_first_call_grants
      WHERE status IN ('awaiting_call', 'failed_retryable')
      ORDER BY updated_at ASC
      LIMIT ?
    `)
    .all(limit);
  let checked = 0;
  let credited = 0;
  let errors = 0;
  for (const r of rows) {
    checked += 1;
    try {
      const out = await processFirstCallBonusForUser(r.newapi_user_id, deps);
      if (out.status === "credited") credited += 1;
      else if (out.ok === false) errors += 1;
    } catch {
      errors += 1;
    }
  }
  return { ok: true, checked, credited, errors };
}

/** Admin overview snapshot (no PII / no secrets). */
export function getFirstCallBonusAdminSummary(deps = {}) {
  const db = dbOf(deps);
  const countsRows = db
    .prepare("SELECT status, COUNT(*) AS c FROM welcome_first_call_grants GROUP BY status")
    .all();
  const counts = {
    awaiting_call: 0,
    pending: 0,
    credited: 0,
    failed_retryable: 0,
    cancelled: 0,
  };
  let total = 0;
  for (const r of countsRows) {
    if (r.status in counts) counts[r.status] = Number(r.c) || 0;
    total += Number(r.c) || 0;
  }
  const recent = db
    .prepare(`
      SELECT newapi_user_id, immediate_deep, bonus_deep, status,
             first_call_model, first_call_at, bonus_credited_at,
             in_app_seen_at, attempts, last_error, registered_at, updated_at
      FROM welcome_first_call_grants
      ORDER BY registered_at DESC
      LIMIT 50
    `)
    .all();
  return {
    ok: true,
    config: readWelcomeSplitConfig(),
    total,
    counts,
    recent,
  };
}

let _wfcTimer = null;
/** Start the 15s background detector/granter loop inside opcpay-sidecar. */
export function startFirstCallBonusWorker(opts = {}) {
  if (_wfcTimer) return;
  const intervalMs = Math.max(5_000, Number(opts.intervalMs) || 15_000);
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const out = await runFirstCallBonusSweep(opts);
      if (out.credited > 0 || out.errors > 0) {
        console.log(JSON.stringify({ level: "info", msg: "first_call_bonus_sweep", ...out }));
      }
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "first_call_bonus_sweep_failed", error: String(e?.message || e).slice(0, 160) }));
    } finally {
      busy = false;
    }
  };
  _wfcTimer = setInterval(tick, intervalMs);
  _wfcTimer.unref?.();
}

export function stopFirstCallBonusWorker() {
  if (_wfcTimer) {
    clearInterval(_wfcTimer);
    _wfcTimer = null;
  }
}
