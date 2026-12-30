/**
 * CacheDeep embedded SQLite support store (zero-dep Node 22 node:sqlite).
 * Single-writer owner: cachedeep-opcpay (/data/support.db).
 * admin-console reads/mutates strictly over loopback HTTP with X-CD-Console-Token.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "./env.js";

export const TICKET_CATEGORIES = Object.freeze([
  "billing",
  "api_error",
  "auth_key",
  "feature",
  "account",
  "other",
]);

export const TICKET_PRIORITIES = Object.freeze([
  "low",
  "normal",
  "high",
  "urgent",
]);

export const TICKET_STATUSES = Object.freeze([
  "open",
  "waiting_admin",
  "waiting_customer",
  "resolved",
  "closed",
]);

export const AI_MODES = Object.freeze([
  "paused",
  "auto_draft",
  "human_approved",
]);

export const ALLOWED_SCOPES = Object.freeze([
  "tickets:read",
  "tickets:internal_read",
  "tickets:draft",
  "tickets:triage",
  "tickets:reply",
  "tickets:close",
]);

export const DEFAULT_MCP_SCOPES = Object.freeze([
  "tickets:read",
  "tickets:draft",
  "tickets:triage",
]);

export const ALLOWLIST_TAGS = Object.freeze([
  "billing",
  "refund-check",
  "api-error",
  "auth",
  "kimi",
  "deepseek",
  "pass",
  "cache",
  "latency",
  "feature",
  "bug",
  "vip",
  "needs-human",
  "ai_suggest_close",
  "ai_drafted",
  "injection_flag",
  "secret_redacted",
]);

export const DEFAULT_SETTINGS = Object.freeze({
  ai_send_enabled: "0", // HARD OFF by default — operator must explicitly enable
  sla_text_zh: "通常 4–12 小時內回覆（台北時間 09:00–23:00）",
  sla_text_zh_hans: "通常 4–12 小时内回复（北京时间 09:00–23:00）",
  sla_text_en: "Typical reply within 4–12 hours (09:00–23:00 UTC+8)",
  upload_cap_mb: "200",
  email_debounce_min: "10",
  max_open_tickets_per_user: "10",
});

const PUBLIC_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generatePublicTicketId(nowMs = Date.now()) {
  const d = new Date(nowMs + 8 * 3600_000);
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const bytes = randomBytes(4);
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    suffix += PUBLIC_ID_ALPHABET[bytes[i] % PUBLIC_ID_ALPHABET.length];
  }
  return `CD-TKT-${yy}${mm}${dd}-${suffix}`;
}

export function hashIp(ip) {
  const raw = String(ip || "").trim();
  if (!raw) return "";
  return createHash("sha256").update(`cd-sup-ip:${raw}`).digest("hex").slice(0, 16);
}

export function sha256Hex(input) {
  return createHash("sha256").update(String(input ?? ""), "utf8").digest("hex");
}

function defaultSupportDbPath() {
  return process.env.CD_SUPPORT_DB_PATH || path.join(dataDir(), "support.db");
}

function defaultUploadsDir(dbPath) {
  return (
    process.env.CD_SUPPORT_UPLOADS_DIR ||
    path.join(path.dirname(dbPath), "support-uploads")
  );
}

/**
 * Open or initialize support.db with WAL, foreign keys, settings seeds, and optional FTS5.
 * @param {{ dbPath?: string, uploadsDir?: string }} [opts]
 */
export function openSupportDb(opts = {}) {
  const dbPath = opts.dbPath || defaultSupportDbPath();
  const uploadsDir = opts.uploadsDir || defaultUploadsDir(dbPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  fs.mkdirSync(uploadsDir, { recursive: true, mode: 0o700 });

  const db = new DatabaseSync(dbPath);
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    /* ignore on Windows / non-POSIX */
  }

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS tickets (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      public_id             TEXT NOT NULL UNIQUE,
      user_id               TEXT NOT NULL,
      newapi_user_id        INTEGER NOT NULL,
      user_email_snapshot   TEXT NOT NULL DEFAULT '',
      subject               TEXT NOT NULL,
      category              TEXT NOT NULL CHECK (category IN ('billing','api_error','auth_key','feature','account','other')),
      priority              TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
      status                TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting_admin','waiting_customer','resolved','closed')),
      assignee              TEXT NOT NULL DEFAULT '',
      tags_json             TEXT NOT NULL DEFAULT '[]',
      channel               TEXT NOT NULL DEFAULT 'console' CHECK (channel IN ('console','email','mcp')),
      ai_mode               TEXT NOT NULL DEFAULT 'auto_draft' CHECK (ai_mode IN ('paused','auto_draft','human_approved')),
      unread_by_customer    INTEGER NOT NULL DEFAULT 0,
      unread_by_admin       INTEGER NOT NULL DEFAULT 1,
      risk_flags_json       TEXT NOT NULL DEFAULT '[]',
      context_json          TEXT NOT NULL DEFAULT '{}',
      last_message_at       INTEGER NOT NULL,
      last_customer_msg_at  INTEGER,
      last_admin_msg_at     INTEGER,
      first_response_at     INTEGER,
      sla_due_at            INTEGER,
      created_at            INTEGER NOT NULL,
      updated_at            INTEGER NOT NULL,
      closed_at             INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tickets_status_admin ON tickets(status, unread_by_admin, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tickets_public_id ON tickets(public_id);

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id         INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      sender_type       TEXT NOT NULL CHECK (sender_type IN ('customer','admin','ai_agent','system')),
      sender_id         TEXT NOT NULL,
      sender_display    TEXT NOT NULL,
      visibility        TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','internal_note')),
      approval_status   TEXT NOT NULL DEFAULT 'sent' CHECK (approval_status IN ('draft','approved','rejected','sent')),
      approved_by       TEXT,
      approved_at       INTEGER,
      body_text         TEXT NOT NULL,
      body_sha256       TEXT NOT NULL,
      client_msg_id     TEXT UNIQUE,
      reply_to_id       INTEGER REFERENCES ticket_messages(id),
      risk_flags_json   TEXT NOT NULL DEFAULT '[]',
      email_notified_at INTEGER,
      created_at        INTEGER NOT NULL,
      edited_at         INTEGER,
      deleted_at        INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_msgs_ticket ON ticket_messages(ticket_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_msgs_drafts ON ticket_messages(approval_status, created_at DESC) WHERE approval_status = 'draft';

    CREATE TABLE IF NOT EXISTS ticket_attachments (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id           INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      message_id          INTEGER NOT NULL REFERENCES ticket_messages(id) ON DELETE CASCADE,
      storage_key         TEXT NOT NULL UNIQUE,
      original_name       TEXT NOT NULL,
      mime_type           TEXT NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp','text/plain')),
      size_bytes          INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
      sha256              TEXT NOT NULL,
      scan_status         TEXT NOT NULL DEFAULT 'clean' CHECK (scan_status IN ('clean','quarantined')),
      uploaded_by         TEXT NOT NULL,
      created_at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attach_ticket ON ticket_attachments(ticket_id, message_id);

    CREATE TABLE IF NOT EXISTS ticket_audit (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id   INTEGER,
      actor_type  TEXT NOT NULL CHECK (actor_type IN ('customer','admin','mcp_agent','system')),
      actor_id    TEXT NOT NULL,
      token_id    INTEGER,
      action      TEXT NOT NULL,
      outcome     TEXT NOT NULL DEFAULT 'ok',
      diff_json   TEXT NOT NULL DEFAULT '{}',
      risk_flags  TEXT NOT NULL DEFAULT '[]',
      ip_hash     TEXT NOT NULL DEFAULT '',
      request_id  TEXT NOT NULL DEFAULT '',
      latency_ms  INTEGER,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_ticket ON ticket_audit(ticket_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_token ON ticket_audit(token_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON ticket_audit(created_at DESC);

    CREATE TABLE IF NOT EXISTS mcp_tokens (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      label            TEXT NOT NULL,
      token_hash       TEXT NOT NULL UNIQUE,
      scopes_json      TEXT NOT NULL,
      safe_mode        INTEGER NOT NULL DEFAULT 1,
      rate_limit_rpm   INTEGER NOT NULL DEFAULT 30,
      daily_send_cap   INTEGER NOT NULL DEFAULT 20,
      allowed_ips_json TEXT NOT NULL DEFAULT '[]',
      expires_at       INTEGER NOT NULL,
      revoked_at       INTEGER,
      last_used_at     INTEGER,
      created_by       TEXT NOT NULL,
      created_at       INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Append-only safeguard on ticket_audit (best-effort triggers).
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_ticket_audit_no_update
    BEFORE UPDATE ON ticket_audit
    BEGIN
      SELECT RAISE(ABORT, 'ticket_audit_immutable');
    END;
    CREATE TRIGGER IF NOT EXISTS trg_ticket_audit_no_delete
    BEFORE DELETE ON ticket_audit
    BEGIN
      SELECT RAISE(ABORT, 'ticket_audit_immutable');
    END;
  `);

  const seedStmt = db.prepare(
    "INSERT OR IGNORE INTO support_settings(key, value, updated_by, updated_at) VALUES (?, ?, 'system', ?)"
  );
  const now = Date.now();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    seedStmt.run(k, String(v), now);
  }

  let hasFts5 = false;
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS ticket_fts USING fts5(
        ticket_id UNINDEXED,
        public_id UNINDEXED,
        subject,
        body_text
      );
    `);
    hasFts5 = true;
  } catch {
    hasFts5 = false;
  }

  const getSettingStmt = db.prepare(
    "SELECT value FROM support_settings WHERE key = ?"
  );
  const setSettingStmt = db.prepare(`
    INSERT INTO support_settings(key, value, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `);
  const insertAuditStmt = db.prepare(`
    INSERT INTO ticket_audit(
      ticket_id, actor_type, actor_id, token_id, action, outcome,
      diff_json, risk_flags, ip_hash, request_id, latency_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  function indexSearchDoc(ticketId, publicId, subject, bodyText) {
    if (!hasFts5) return;
    try {
      db.prepare(
        "INSERT INTO ticket_fts(ticket_id, public_id, subject, body_text) VALUES (?, ?, ?, ?)"
      ).run(String(ticketId), String(publicId), String(subject || ""), String(bodyText || ""));
    } catch {
      /* non-fatal search index error */
    }
  }

  function getSetting(key, fallback = "") {
    const row = getSettingStmt.get(String(key));
    return row ? String(row.value) : fallback;
  }

  function getAllSettings() {
    const rows = db.prepare("SELECT key, value, updated_by, updated_at FROM support_settings").all();
    const map = { ...DEFAULT_SETTINGS };
    const meta = {};
    for (const r of rows) {
      map[r.key] = String(r.value);
      meta[r.key] = { updatedBy: r.updated_by, updatedAt: r.updated_at };
    }
    return { values: map, meta };
  }

  function setSetting(key, value, updatedBy = "system") {
    setSettingStmt.run(String(key), String(value), String(updatedBy || "system"), Date.now());
  }

  function logAudit({
    ticketId = null,
    actorType = "system",
    actorId = "system",
    tokenId = null,
    action,
    outcome = "ok",
    diff = {},
    riskFlags = [],
    ip = "",
    requestId = "",
    latencyMs = null,
  }) {
    insertAuditStmt.run(
      ticketId == null ? null : Number(ticketId),
      actorType,
      String(actorId || "system").slice(0, 120),
      tokenId == null ? null : Number(tokenId),
      String(action || "unknown").slice(0, 100),
      String(outcome || "ok").slice(0, 60),
      JSON.stringify(diff || {}).slice(0, 4000),
      JSON.stringify(Array.isArray(riskFlags) ? riskFlags : []).slice(0, 1000),
      hashIp(ip),
      String(requestId || "").slice(0, 80),
      latencyMs == null ? null : Math.max(0, Math.round(Number(latencyMs))),
      Date.now()
    );
  }

  function safeJsonArray(raw) {
    try {
      const parsed = JSON.parse(String(raw || "[]"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function safeJsonObject(raw) {
    try {
      const parsed = JSON.parse(String(raw || "{}"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  function totalUploadBytes() {
    const row = db
      .prepare("SELECT COALESCE(SUM(size_bytes), 0) AS total FROM ticket_attachments")
      .get();
    return Number(row?.total || 0);
  }

  function uniquePublicId() {
    const check = db.prepare("SELECT 1 FROM tickets WHERE public_id = ?");
    for (let i = 0; i < 8; i++) {
      const id = generatePublicTicketId();
      if (!check.get(id)) return id;
    }
    return `CD-TKT-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
  }

  function searchTicketIds({ query, status, dateFromMs, dateToMs, limit = 25 }) {
    const cap = Math.min(25, Math.max(1, Number(limit) || 25));
    const q = String(query || "").trim();
    const params = [];
    const conds = [];
    if (status && TICKET_STATUSES.includes(status)) {
      conds.push("t.status = ?");
      params.push(status);
    }
    if (Number.isFinite(dateFromMs)) {
      conds.push("t.last_message_at >= ?");
      params.push(Number(dateFromMs));
    }
    if (Number.isFinite(dateToMs)) {
      conds.push("t.last_message_at <= ?");
      params.push(Number(dateToMs));
    }
    if (q) {
      if (hasFts5) {
        // Safely quote every token for FTS5 MATCH (prevents FTS operator injection).
        const tokens = q
          .replace(/["'*^(){}:\\]/g, " ")
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 8);
        if (tokens.length > 0) {
          const matchExpr = tokens.map((tok) => `"${tok.replace(/"/g, '""')}"*`).join(" AND ");
          try {
            const where = conds.length ? `AND ${conds.join(" AND ")}` : "";
            return db
              .prepare(`
                SELECT DISTINCT t.id
                FROM ticket_fts f
                JOIN tickets t ON t.id = CAST(f.ticket_id AS INTEGER)
                WHERE ticket_fts MATCH ? ${where}
                ORDER BY t.last_message_at DESC
                LIMIT ?
              `)
              .all(matchExpr, ...params, cap)
              .map((r) => Number(r.id));
          } catch {
            /* fall back to LIKE on CJK / punctuation edge cases */
          }
        }
      }
      const escaped = q.replace(/[\\%_]/g, "\\$&");
      const like = `%${escaped}%`;
      conds.push(`(
        t.public_id LIKE ? ESCAPE '\\'
        OR t.subject LIKE ? ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM ticket_messages m
          WHERE m.ticket_id = t.id AND m.visibility = 'public' AND m.deleted_at IS NULL
            AND m.body_text LIKE ? ESCAPE '\\'
        )
      )`);
      params.push(like, like, like);
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    return db
      .prepare(`SELECT t.id FROM tickets t ${where} ORDER BY t.last_message_at DESC LIMIT ?`)
      .all(...params, cap)
      .map((r) => Number(r.id));
  }

  return {
    db,
    dbPath,
    uploadsDir,
    hasFts5,
    getSetting,
    getAllSettings,
    setSetting,
    logAudit,
    indexSearchDoc,
    searchTicketIds,
    totalUploadBytes,
    uniquePublicId,
    safeJsonArray,
    safeJsonObject,
    close() {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    },
  };
}

let singleton = null;

export function getSupportDb() {
  if (!singleton) {
    singleton = openSupportDb();
  }
  return singleton;
}
