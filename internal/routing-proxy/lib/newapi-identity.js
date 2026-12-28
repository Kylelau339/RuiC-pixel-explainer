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
const CACHE_MAX = 8000;

function remember(cache, key, value) {
  if (key.length > 256) return;
  cache.delete(key);
  if (cache.size >= CACHE_MAX) {
    const cutoff = Date.now() - TOK_TTL_MS;
    for (const [k, v] of cache) if (v.at < cutoff) cache.delete(k);
    while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  cache.set(key, value);
}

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
    _db = { db: null, mtimeMs: -1, at: 0 };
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
  // New API treats anything after a dash as a channel selector.
  return raw.split("-")[0] || null;
}

/** Owner lookup for the sidecar. known=false when the database is unavailable. */
export function tokenOwner(tokenKey) {
  const key = extractApiKey(tokenKey);
  const db = openDb();
  if (!db) return { known: false, user_id: null };
  if (!key) return { known: true, user_id: null };
  try {
    const row = db
      .prepare(`SELECT user_id FROM tokens WHERE key = ? AND (deleted_at IS NULL OR deleted_at = '') LIMIT 1`)
      .get(key);
    return { known: true, user_id: row?.user_id == null ? null : Number(row.user_id) };
  } catch {
    return { known: false, user_id: null };
  }
}

/** Current quota state of a token, read fresh for each pass admission. */
export function tokenQuota(tokenKey) {
  const key = extractApiKey(tokenKey);
  const db = key ? openDb() : null;
  if (!db) return null;
  try {
    const row = db
      .prepare(`SELECT * FROM tokens WHERE key = ? AND (deleted_at IS NULL OR deleted_at = '') LIMIT 1`)
      .get(key);
    if (!row || row.id == null || row.remain_quota == null) return null;
    return { id: Number(row.id), unlimited: Boolean(row.unlimited_quota), remain_quota: Number(row.remain_quota) };
  } catch {
    return null;
  }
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
    remember(_tokCache, tokenKey, { userId, username, at: Date.now() });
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

/** Effective billing group of a Bearer key, or null when unknown. */
export function resolveNewApiGroup(authHeader) {
  const tokenKey = extractApiKey(authHeader);
  if (!tokenKey) return null;
  const db = openDb();
  if (!db) return null;
  try {
    const row = db.prepare(
      `SELECT t."group" AS token_group, u."group" AS user_group
       FROM tokens t JOIN users u ON u.id = t.user_id
       WHERE t.key = ? AND (t.deleted_at IS NULL OR t.deleted_at = '')
       LIMIT 1`
    ).get(tokenKey);
    if (!row) return null;
    return String(row.token_group || row.user_group || "default");
  } catch {
    return null;
  }
}

const _idCache = new Map();
/**
 * Looks up a tokens.key. `available` is false when the database cannot be read.
 * @returns {{ available: boolean, id: number|null }}
 */
export function lookupNewApiToken(tokenKey) {
  if (!tokenKey) return { available: true, id: null };
  const hit = _idCache.get(tokenKey);
  if (hit && Date.now() - hit.at < (hit.id == null ? 2_000 : TOK_TTL_MS)) return { available: true, id: hit.id };
  const db = openDb();
  if (!db) return { available: false, id: null };
  try {
    const row = db
      .prepare("SELECT id FROM tokens WHERE key = ? AND (deleted_at IS NULL OR deleted_at = '') LIMIT 1")
      .get(tokenKey);
    const id = row ? Number(row.id) : null;
    remember(_idCache, tokenKey, { id, at: Date.now() });
    return { available: true, id };
  } catch {
    return { available: false, id: null };
  }
}

const bearer = (v) => (v.startsWith("Bearer ") || v.startsWith("bearer ") ? v.slice(7).trim() : v);

/** The tokens.key New API's TokenAuth would use for this request. */
export function requestTokenKey(req, url) {
  const h = (name) => String(req.headers[name] || "");
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  let auth = h("authorization");
  for (const part of h("sec-websocket-protocol").split(",")) {
    const proto = part.trim();
    if (!proto.startsWith("openai-insecure-api-key.")) continue;
    const key = proto.slice("openai-insecure-api-key.".length);
    if (key) auth = `Bearer ${key}`;
    break;
  }
  if ((path.includes("/v1/messages") || path.includes("/v1/models")) && h("x-api-key")) auth = `Bearer ${h("x-api-key")}`;
  if (path === "/v1/models" || path.startsWith("/v1beta/models") || path.startsWith("/v1beta/openai/models") || path.startsWith("/v1/models/")) {
    const q = url.searchParams.get("key");
    if (q) auth = `Bearer ${q}`;
    if (h("x-goog-api-key")) auth = `Bearer ${h("x-goog-api-key")}`;
  }
  let key = bearer(auth);
  if (key === "" || key === "midjourney-proxy") key = bearer(h("mj-api-secret"));
  if (key.startsWith("sk-")) key = key.slice(3);
  return key.split("-")[0] || null;
}
