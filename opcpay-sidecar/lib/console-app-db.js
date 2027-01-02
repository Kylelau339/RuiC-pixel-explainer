/**
 * Shared zero-dependency SQLite store for customer console features
 * (daily check-in streaks, non-withdrawable bonus credit ledger, risk events,
 * and admin-editable key-value settings).
 *
 * Uses Node >=22.13 built-in `node:sqlite` (`DatabaseSync`) — no extra deps.
 * Never opens or mutates New API's `one-api.db`.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "./env.js";

const DEFAULT_VPS_DATA_DIR = "/data";

/** @type {Map<string, DatabaseSync>} */
const pool = new Map();

export function resolveConsoleAppDbPath(overridePath) {
  if (overridePath) return path.resolve(String(overridePath));
  if (process.env.CD_CONSOLE_APP_DB_PATH) {
    return path.resolve(process.env.CD_CONSOLE_APP_DB_PATH);
  }
  if (fs.existsSync(DEFAULT_VPS_DATA_DIR)) {
    return path.join(DEFAULT_VPS_DATA_DIR, "console-app.db");
  }
  return path.join(dataDir(), "console-app.db");
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS checkin_claims (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  newapi_user_id   INTEGER NOT NULL,
  day_cst          TEXT    NOT NULL,
  streak_day       INTEGER NOT NULL,
  cycle_day        INTEGER NOT NULL,
  reward_deep      REAL    NOT NULL,
  reward_quota     INTEGER NOT NULL,
  status           TEXT    NOT NULL CHECK (status IN ('pending', 'credited', 'failed')),
  idempotency_key  TEXT    NOT NULL UNIQUE,
  ip_hash          TEXT    NOT NULL,
  subnet_hash      TEXT    NOT NULL,
  device_hash      TEXT    NOT NULL DEFAULT '',
  email_canon_hash TEXT    NOT NULL,
  newapi_error     TEXT,
  created_at       TEXT    NOT NULL,
  credited_at      TEXT,
  UNIQUE (newapi_user_id, day_cst)
);
CREATE INDEX IF NOT EXISTS idx_checkin_day_ip     ON checkin_claims(day_cst, ip_hash);
CREATE INDEX IF NOT EXISTS idx_checkin_day_subnet ON checkin_claims(day_cst, subnet_hash);
CREATE INDEX IF NOT EXISTS idx_checkin_day_device ON checkin_claims(day_cst, device_hash);
CREATE INDEX IF NOT EXISTS idx_checkin_day_email  ON checkin_claims(day_cst, email_canon_hash);
CREATE INDEX IF NOT EXISTS idx_checkin_user_month ON checkin_claims(newapi_user_id, day_cst);

CREATE TABLE IF NOT EXISTS checkin_streaks (
  newapi_user_id   INTEGER PRIMARY KEY,
  current_streak   INTEGER NOT NULL DEFAULT 0,
  longest_streak   INTEGER NOT NULL DEFAULT 0,
  last_day_cst     TEXT,
  total_claims     INTEGER NOT NULL DEFAULT 0,
  total_bonus_deep REAL    NOT NULL DEFAULT 0,
  updated_at       TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS bonus_credit_ledger (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  newapi_user_id  INTEGER NOT NULL,
  source          TEXT    NOT NULL,
  ref_key         TEXT    NOT NULL UNIQUE,
  deep            REAL    NOT NULL,
  quota           INTEGER NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'credited' CHECK (status IN ('pending', 'credited', 'failed')),
  withdrawable    INTEGER NOT NULL DEFAULT 0,
  note            TEXT    NOT NULL DEFAULT '',
  error           TEXT,
  created_at      TEXT    NOT NULL,
  credited_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_bonus_user_created ON bonus_credit_ledger(newapi_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bonus_source_day   ON bonus_credit_ledger(source, created_at);

CREATE TABLE IF NOT EXISTS checkin_risk_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  newapi_user_id  INTEGER,
  day_cst         TEXT    NOT NULL,
  reason          TEXT    NOT NULL,
  ip_hash         TEXT,
  device_hash     TEXT,
  created_at      TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkin_risk_day ON checkin_risk_events(day_cst, reason);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS welcome_first_call_grants (
  newapi_user_id      INTEGER PRIMARY KEY,
  immediate_deep      REAL    NOT NULL,
  bonus_deep          REAL    NOT NULL,
  status              TEXT    NOT NULL CHECK (status IN ('awaiting_call', 'pending', 'credited', 'failed_retryable', 'cancelled')),
  first_call_log_id   INTEGER,
  first_call_model    TEXT,
  first_call_at       TEXT,
  bonus_ref_key       TEXT    NOT NULL UNIQUE,
  bonus_credited_at   TEXT,
  in_app_seen_at      TEXT,
  last_error          TEXT,
  attempts            INTEGER NOT NULL DEFAULT 0,
  registered_at       TEXT    NOT NULL,
  updated_at          TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wfc_status ON welcome_first_call_grants(status, updated_at);
`;

function initDb(db) {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);
  // Forward-compatible migration for any pre-existing bonus_credit_ledger table
  const cols = db.prepare("PRAGMA table_info(bonus_credit_ledger)").all().map((c) => c.name);
  if (!cols.includes("status")) {
    db.exec("ALTER TABLE bonus_credit_ledger ADD COLUMN status TEXT NOT NULL DEFAULT 'credited';");
  }
  if (!cols.includes("error")) {
    db.exec("ALTER TABLE bonus_credit_ledger ADD COLUMN error TEXT;");
  }
  if (!cols.includes("credited_at")) {
    db.exec("ALTER TABLE bonus_credit_ledger ADD COLUMN credited_at TEXT;");
  }
}

/**
 * Open (or reuse pooled) console-app.db connection with WAL + schema migrated.
 * Pass `dbPath` explicitly in tests or isolated callers.
 * @param {string} [dbPath]
 * @returns {DatabaseSync}
 */
export function getConsoleAppDb(dbPath) {
  const file = resolveConsoleAppDbPath(dbPath);
  const existing = pool.get(file);
  if (existing) {
    try {
      existing.prepare("SELECT 1").get();
      return existing;
    } catch {
      pool.delete(file);
      try { existing.close(); } catch { /* ignore */ }
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  initDb(db);
  // Best-effort restrictive permissions (0640 when setgid dir, else 0600)
  try {
    const mode = fs.statSync(path.dirname(file)).mode & 0o2000 ? 0o640 : 0o600;
    fs.chmodSync(file, mode);
  } catch {
    /* ignore on Windows / restricted FS */
  }
  pool.set(file, db);
  return db;
}

/**
 * Execute a synchronous function inside `BEGIN IMMEDIATE ... COMMIT`
 * with automatic `ROLLBACK` on throw. Never pass an async function.
 * @template T
 * @param {DatabaseSync} db
 * @param {() => T} fn
 * @returns {T}
 */
export function withImmediateTx(db, fn) {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const out = fn();
    db.exec("COMMIT;");
    return out;
  } catch (err) {
    try { db.exec("ROLLBACK;"); } catch { /* ignore */ }
    throw err;
  }
}

/** Read a JSON value from the `settings` table. */
export function getAppSetting(db, key, fallback = null) {
  const row = db.prepare("SELECT value_json FROM settings WHERE key = ?").get(String(key));
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return fallback;
  }
}

/** Upsert a JSON value into the `settings` table. */
export function setAppSetting(db, key, value, nowIso = new Date().toISOString()) {
  const json = JSON.stringify(value);
  db.prepare(`
    INSERT INTO settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
  `).run(String(key), json, nowIso);
  return value;
}

/** Close a specific pooled DB (or all pooled DBs when omitted). */
export function closeConsoleAppDb(dbPath) {
  if (dbPath) {
    const file = resolveConsoleAppDbPath(dbPath);
    const db = pool.get(file);
    if (db) {
      pool.delete(file);
      try { db.close(); } catch { /* ignore */ }
    }
    return;
  }
  for (const [file, db] of pool.entries()) {
    pool.delete(file);
    try { db.close(); } catch { /* ignore */ }
  }
}
