/**
 * Resolve Bearer → New API user_id / username via read-only one-api.db.
 * Used for free-window RPM ladder (per account) + whitelist bypass.
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const DB_PATH =
  process.env.CD_NEWAPI_DB_PATH || "/opt/cachedeep/new-api/data/one-api.db";

/** @type {{ db: import("node:sqlite").DatabaseSync | null, mtimeMs: number, at: number }} */
let _db = { db: null, mtimeMs: -1, at: 0 };

/** tokenKey → { userId, username, at } */
const _tokCache = new Map();
const TOK_TTL_MS = 30_000;

function openDb() {
  const now = Date.now();
  try {
    const st = fs.statSync(DB_PATH);
    if (_db.db && st.mtimeMs === _db.mtimeMs && now - _db.at < 60_000) {
      return _db.db;
    }
    if (_db.db) {
      try {
        _db.db.close();
      } catch {
        /* ignore */
      }
    }
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    _db = { db, mtimeMs: st.mtimeMs, at: now };
    return db;
  } catch {
    return null;
  }
}

/** Normalize Authorization / raw key → tokens.key value (no sk-). */
export function extractApiKey(authHeader) {
  let raw = String(authHeader || "").trim();
  if (!raw) return null;
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (/^sk-/i.test(raw)) raw = raw.slice(3);
  return raw || null;
}

/**
 * @param {string|null|undefined} authHeader
 * @returns {{ userId: number|null, username: string|null, tokenKey: string|null }}
 */
export function resolveNewApiIdentity(authHeader) {
  const tokenKey = extractApiKey(authHeader);
  if (!tokenKey) return { userId: null, username: null, tokenKey: null };

  const cached = _tokCache.get(tokenKey);
  if (cached && Date.now() - cached.at < TOK_TTL_MS) {
    return {
      userId: cached.userId,
      username: cached.username,
      tokenKey,
    };
  }

  const db = openDb();
  if (!db) {
    return { userId: null, username: null, tokenKey };
  }

  try {
    const row = db
      .prepare(
        `SELECT t.user_id AS user_id, u.username AS username
         FROM tokens t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.key = ? AND (t.deleted_at IS NULL OR t.deleted_at = '')
         LIMIT 1`
      )
      .get(tokenKey);
    const userId =
      row && Number.isFinite(Number(row.user_id))
        ? Math.floor(Number(row.user_id))
        : null;
    const username = row?.username != null ? String(row.username) : null;
    _tokCache.set(tokenKey, { userId, username, at: Date.now() });
    if (_tokCache.size > 8000) {
      const cutoff = Date.now() - TOK_TTL_MS;
      for (const [k, v] of _tokCache) {
        if (v.at < cutoff) _tokCache.delete(k);
      }
    }
    return { userId, username, tokenKey };
  } catch {
    return { userId: null, username: null, tokenKey };
  }
}

export function newApiIdentityStats() {
  return {
    db_path: DB_PATH,
    db_open: Boolean(_db.db),
    token_cache: _tokCache.size,
  };
}
