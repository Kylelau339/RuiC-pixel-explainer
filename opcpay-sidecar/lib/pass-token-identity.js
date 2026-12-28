/**
 * Resolve a New API token to cd_uid_*.
 * The sidecar runs on Node 20 without a database mount, so ownership is read
 * through the routing proxy or the caller's own New API session. A local
 * SQLite file is used only when one is mounted and node:sqlite exists.
 */
import fs from "node:fs";
import { payUserIdForApiId } from "./session.js";
import { normalizeTokenKey } from "./pass-billing-mode.js";
import { callRoutingProxy } from "./pass-proxy-client.js";
import { newApiBase } from "./newapi.js";

function dbPath() {
  return process.env.CD_NEWAPI_DB_PATH || "/opt/cachedeep/new-api/data/one-api.db";
}

async function ownerFromSqlite(key) {
  const file = dbPath();
  if (!fs.existsSync(file)) return undefined;
  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true });
    const row = db
      .prepare(
        `SELECT t.user_id AS user_id
         FROM tokens t
         WHERE t.key = ? AND (t.deleted_at IS NULL OR t.deleted_at = '')
         LIMIT 1`
      )
      .get(key);
    return row?.user_id == null ? null : payUserIdForApiId(row.user_id);
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

async function ownerFromProxy(key) {
  try {
    const data = await callRoutingProxy("/internal/pass/token-owner", { token_key: key });
    if (data.known !== true) return undefined;
    return data.user_id == null ? null : payUserIdForApiId(data.user_id);
  } catch {
    return undefined;
  }
}

async function userFetch(accessToken, apiId, pathname, method = "GET") {
  const res = await fetch(`${newApiBase()}${pathname}`, {
    method,
    headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}`, "New-Api-User": String(apiId) },
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success === false) return null;
  return data.data;
}

/** Ask New API, as the signed-in user, whether this key is one of theirs. */
async function ownedBySession(key, userId, accessToken) {
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  if (!/^\d+$/.test(apiId) || !accessToken) return false;
  try {
    const self = await userFetch(accessToken, apiId, "/api/user/self");
    if (String(self?.id ?? "") !== apiId) return false;
    const found = await userFetch(accessToken, apiId, `/api/token/search?token=${encodeURIComponent(key)}`);
    const items = Array.isArray(found) ? found : found?.items || [];
    for (const row of items.slice(0, 5)) {
      if (row?.user_id != null && String(row.user_id) !== apiId) continue;
      if (normalizeTokenKey(row?.key) === key) return true;
      if (String(row?.key || "").includes("*") && row.id != null) {
        const revealed = await userFetch(accessToken, apiId, `/api/token/${row.id}/key`, "POST");
        const full = typeof revealed === "string" ? revealed : revealed?.key;
        if (normalizeTokenKey(full) === key) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function resolveUserIdFromToken(tokenKey) {
  const key = normalizeTokenKey(tokenKey);
  if (!key) return null;
  const local = await ownerFromSqlite(key);
  if (local !== undefined) return local;
  return (await ownerFromProxy(key)) || null;
}

export async function tokenOwnedBy(tokenKey, userId, { accessToken } = {}) {
  const key = normalizeTokenKey(tokenKey);
  if (!key || !userId) return false;
  let owner = await ownerFromSqlite(key);
  if (owner === undefined) owner = await ownerFromProxy(key);
  if (owner !== undefined) return owner === userId;
  return ownedBySession(key, userId, accessToken);
}
