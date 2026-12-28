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
  // New API treats anything after a dash as a channel selector.
  return raw.split("-")[0] || null;
}

const bearer = (v) => (v.startsWith("Bearer ") || v.startsWith("bearer ") ? v.slice(7).trim() : v);

/** The tokens.key New API will authenticate this request with. */
export function requestTokenKey(req, url) {
  const h = (name) => String(req.headers[name] || "");
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep raw */
  }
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

export function resolveRequestIdentity(req, url) {
  const key = requestTokenKey(req, url);
  return resolveNewApiIdentity(key);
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

const TOKEN_SCOPE = ["group", "model_limits_enabled", "model_limits", "allow_ips", "cross_group_retry"];

/** An unlimited token of the same user with identical restrictions. */
export function unlimitedSiblingKey(tokenKey) {
  const key = extractApiKey(tokenKey);
  const db = key ? openDb() : null;
  if (!db) return null;
  try {
    const own = db.prepare(`SELECT * FROM tokens WHERE key = ? AND (deleted_at IS NULL OR deleted_at = '') LIMIT 1`).get(key);
    if (!own || own.unlimited_quota) return null;
    const now = Math.floor(Date.now() / 1000);
    const live = (t) => (t.status == null || Number(t.status) === 1) && (t.expired_time == null || Number(t.expired_time) < 0 || Number(t.expired_time) > now);
    if (!live(own) && Number(own.status) !== 4) return null;
    if (own.expired_time != null && Number(own.expired_time) >= 0 && Number(own.expired_time) <= now) return null;
    const rows = db
      .prepare(`SELECT * FROM tokens WHERE user_id = ? AND unlimited_quota = 1 AND (deleted_at IS NULL OR deleted_at = '') ORDER BY id`)
      .all(own.user_id);
    const match = rows.find((t) => live(t) && TOKEN_SCOPE.every((f) => String(t[f] ?? "") === String(own[f] ?? "")));
    return match?.key ? String(match.key) : null;
  } catch {
    return null;
  }
}

/** Replace the credential New API will read with another key of the same user. */
export function swapRequestKey(headers, url, key) {
  const next = { ...headers };
  const target = new URL(url.href);
  const sk = `sk-${key}`;
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep raw */
  }
  next.authorization = `Bearer ${sk}`;
  if ((path.includes("/v1/messages") || path.includes("/v1/models")) && next["x-api-key"]) next["x-api-key"] = sk;
  if (path === "/v1/models" || path.startsWith("/v1beta/models") || path.startsWith("/v1beta/openai/models") || path.startsWith("/v1/models/")) {
    if (target.searchParams.get("key")) target.searchParams.set("key", sk);
    if (next["x-goog-api-key"]) next["x-goog-api-key"] = sk;
  }
  return { headers: next, search: target.search };
}
