/**
 * Resolve a New API token to cd_uid_* when the proxy could not read user id.
 * Read-only. Missing DB leaves the caller to apply pass_only rejection.
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { payUserIdForApiId } from "./session.js";

const DB_PATH = process.env.CD_NEWAPI_DB_PATH || "/opt/cachedeep/new-api/data/one-api.db";

function normalizeTokenKey(tokenKey) {
  let raw = String(tokenKey || "").trim();
  if (!raw) return "";
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (/^sk-/i.test(raw)) raw = raw.slice(3);
  return raw;
}

export function resolveUserIdFromToken(tokenKey) {
  const key = normalizeTokenKey(tokenKey);
  if (!key || !fs.existsSync(DB_PATH)) return null;
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    const row = db
      .prepare(
        `SELECT t.user_id AS user_id
         FROM tokens t
         WHERE t.key = ? AND (t.deleted_at IS NULL OR t.deleted_at = '')
         LIMIT 1`
      )
      .get(key);
    const apiId = row?.user_id;
    return apiId == null ? null : payUserIdForApiId(apiId);
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}
