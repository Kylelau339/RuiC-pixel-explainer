import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { redact } from "./util.js";

const SECRET_KEYS = /pass(word|wd|phrase)|secret|token|key|totp|image|^current$|^next$|^code$|^currentCode$/i;
const OVERRIDE_KEYS = /^(headerOverride|header_override|paramOverride|param_override|setting|settings)$/;
const COUNT_KEYS = new Set(["maxTokens", "max_tokens", "max_tokens_cap", "input_tokens"]);

function scrub(value, depth = 0) {
  if (value == null) return null;
  if (depth > 6) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = OVERRIDE_KEYS.test(k) && v && (typeof v === "string" || /override/i.test(k)) ? "[redacted]" : SECRET_KEYS.test(k) && !(COUNT_KEYS.has(k) && (v == null || typeof v === "number")) ? "[redacted]" : scrub(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string") return redact(value).slice(0, 300);
  return value;
}

/** The console's own state: operators, sessions, audit trail and operator-owned records. */
export function openStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, "admin.db");
  const db = new DatabaseSync(file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS operators (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'viewer',
      password_hash TEXT NOT NULL,
      totp_secret TEXT,
      totp_pending TEXT,
      totp_last_step INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_login_at INTEGER,
      email TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      operator_id INTEGER NOT NULL,
      csrf TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      operator TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      ok INTEGER NOT NULL DEFAULT 1,
      ip TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
    CREATE TABLE IF NOT EXISTS docs (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      key TEXT NOT NULL,
      level TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      delivery TEXT NOT NULL DEFAULT 'inbox',
      read INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS notifications_key ON notifications(key, at);
    CREATE TABLE IF NOT EXISTS throttle (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      first INTEGER NOT NULL,
      until INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS idempotency (
      key TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      status TEXT NOT NULL,
      result TEXT
    );
    CREATE TABLE IF NOT EXISTS spend (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      operator TEXT NOT NULL,
      action TEXT NOT NULL,
      deep REAL NOT NULL
    );
  `);

  db.exec(`UPDATE idempotency SET result = '{"codes":[],"replayed":true}' WHERE key LIKE '%:/redemptions:%' AND result LIKE '%"codes":["%'`);
  if (!db.prepare("PRAGMA table_info(notifications)").all().some((c) => c.name === "link")) db.exec("ALTER TABLE notifications ADD COLUMN link TEXT NOT NULL DEFAULT ''");
  if (!db.prepare("PRAGMA table_info(operators)").all().some((c) => c.name === "email")) db.exec("ALTER TABLE operators ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  if (!db.prepare("PRAGMA table_info(operators)").all().some((c) => c.name === "totp_bound")) db.exec("ALTER TABLE operators ADD COLUMN totp_bound INTEGER NOT NULL DEFAULT 0");
  db.exec("UPDATE operators SET totp_bound = 1 WHERE totp_secret IS NOT NULL AND totp_bound = 0");
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_challenges (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      operator_id INTEGER NOT NULL,
      code_hash TEXT NOT NULL,
      setup_hash TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      verified_at INTEGER,
      used_at INTEGER,
      password_set INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS email_challenges_email ON email_challenges(email, created_at);
  `);
  if (!db.prepare("PRAGMA table_info(email_challenges)").all().some((c) => c.name === "password_set")) db.exec("ALTER TABLE email_challenges ADD COLUMN password_set INTEGER NOT NULL DEFAULT 0");

  const getDocStmt = db.prepare("SELECT value FROM docs WHERE name = ?");
  const putDocStmt = db.prepare(
    "INSERT INTO docs(name, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  );

  return {
    db,
    doc(name, fallback) {
      const row = getDocStmt.get(name);
      return row ? JSON.parse(row.value) : structuredClone(fallback);
    },
    putDoc(name, value) {
      putDocStmt.run(name, JSON.stringify(value), Date.now());
      return value;
    },
    updateDoc(name, fallback, fn) {
      const current = this.doc(name, fallback);
      const next = fn(current) ?? current;
      return this.putDoc(name, next);
    },
    audit({ operator, action, target = "", ok = true, ip = "", detail = {} }) {
      db.prepare(
        "INSERT INTO audit(at, operator, action, target, ok, ip, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(Date.now(), String(operator || "system"), action, String(target ?? ""), ok ? 1 : 0, ip, JSON.stringify(scrub(detail)));
    },
    listAudit({ limit = 100, offset = 0, q = "" } = {}) {
      const like = `%${q}%`;
      const where = q ? "WHERE operator LIKE ? OR action LIKE ? OR target LIKE ?" : "";
      const args = q ? [like, like, like] : [];
      const total = db.prepare(`SELECT COUNT(*) AS n FROM audit ${where}`).get(...args).n;
      const items = db
        .prepare(`SELECT * FROM audit ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
        .all(...args, limit, offset)
        .map((r) => ({ ...r, ok: Boolean(r.ok), detail: JSON.parse(r.detail) }));
      return { total, items };
    },
    exportDocs() {
      return Object.fromEntries(db.prepare("SELECT name, value FROM docs").all().map((r) => [r.name, JSON.parse(r.value)]));
    },
    backups() {
      const dir = path.join(dataDir, "backups");
      return fs.readdirSync(dir).filter((f) => f.endsWith(".db")).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).map(([f]) => f);
    },
    backup({ manual = false } = {}) {
      const dir = path.join(dataDir, "backups");
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const now = new Date().toISOString();
      const prefix = manual ? "manual-" : "admin-";
      const stamp = manual ? now.replace(/[:.]/g, "-") : now.slice(0, 10);
      const target = path.join(dir, `${prefix}${stamp}.db`);
      if (!manual && fs.existsSync(target)) return target;
      db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
      fs.chmodSync(target, 0o600);
      const old = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith(".db")).sort().slice(0, -14);
      for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
      return target;
    },
    close() {
      db.close();
    },
  };
}
