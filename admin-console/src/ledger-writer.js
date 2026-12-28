import { randomInt } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { HttpError } from "./util.js";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const newTokenKey = () => Array.from({ length: 48 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** GORM's SQLite timestamp format, as New API writes deleted_at. */
export function gormTime(d = new Date()) {
  const hk = new Date(d.getTime() + 8 * 3600e3).toISOString();
  return `${hk.slice(0, 10)} ${hk.slice(11, 23)}+08:00`;
}

/**
 * Narrow writes for the two operations New API offers no usable admin API for:
 * customer status and customer API tokens. Each call opens a short transaction.
 */
export function createLedgerWriter(cfg) {
  function tx(fn) {
    if (!cfg.writes) throw new HttpError(423, "readonly", "目前為唯讀模式，尚未開放寫入正式環境");
    let db;
    try {
      db = new DatabaseSync(cfg.ledgerDb);
      db.exec("PRAGMA busy_timeout = 10000; BEGIN IMMEDIATE;");
    } catch {
      try { db?.close(); } catch {}
      throw new HttpError(503, "ledger_readonly", "無法寫入 New API 帳本資料庫");
    }
    try {
      const out = fn(db);
      db.exec("COMMIT");
      return out;
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch {}
      throw e;
    } finally {
      db.close();
    }
  }

  const hasTable = (db, t) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));

  function setUserStatus(uid, enabled) {
    return tx((db) => {
      const u = db.prepare("SELECT id, role, status, auth_version FROM users WHERE id = ? AND deleted_at IS NULL").get(uid);
      if (!u) throw new HttpError(404, "not_found", "找不到客戶");
      const status = enabled ? 1 : 2;
      if (u.status === status) return { revoked: 0 };
      db.prepare("UPDATE users SET status = ?, auth_version = ? WHERE id = ?").run(status, Math.max(Number(u.auth_version) || 1, 1) + 1, uid);
      let revoked = 0;
      if (hasTable(db, "user_sessions")) {
        const now = Math.floor(Date.now() / 1000);
        revoked = Number(db.prepare("UPDATE user_sessions SET status = 'revoked', revoked_at = ?, revoked_reason = 'user_security_changed' WHERE user_id = ? AND status = 'active' AND expires_at > ?").run(now, uid, now).changes);
      }
      return { revoked };
    });
  }

  function bumpUser(db, uid, reason) {
    const u = db.prepare("SELECT id, role, auth_version FROM users WHERE id = ? AND deleted_at IS NULL").get(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    if (u.role >= 10) throw new HttpError(400, "protected_user", "不能修改管理員帳號");
    db.prepare("UPDATE users SET auth_version = ? WHERE id = ?").run(Math.max(Number(u.auth_version) || 1, 1) + 1, uid);
    if (hasTable(db, "user_sessions")) db.prepare("UPDATE user_sessions SET status = 'revoked', revoked_at = ?, revoked_reason = ? WHERE user_id = ? AND status = 'active'").run(Math.floor(Date.now() / 1000), reason, uid);
  }

  function deleteUser(uid) {
    tx((db) => {
      bumpUser(db, uid, "user_deleted");
      if (hasTable(db, "user_access_tokens")) db.prepare("DELETE FROM user_access_tokens WHERE user_id = ?").run(uid);
      db.prepare("UPDATE users SET deleted_at = ? WHERE id = ?").run(gormTime(), uid);
    });
  }

  function resetTwoFactor(uid) {
    tx((db) => {
      if (!hasTable(db, "two_fas") || !db.prepare("SELECT 1 FROM two_fas WHERE user_id = ? AND is_enabled = 1").get(uid)) throw new HttpError(400, "no_2fa", "此客戶未啟用兩步驗證");
      bumpUser(db, uid, "user_security_changed");
      if (hasTable(db, "two_fa_backup_codes")) db.prepare("DELETE FROM two_fa_backup_codes WHERE user_id = ?").run(uid);
      db.prepare("DELETE FROM two_fas WHERE user_id = ?").run(uid);
    });
  }

  const TOKEN_COLS = new Set(["name", "status", "expired_time", "remain_quota", "unlimited_quota", "model_limits_enabled", "model_limits", "allow_ips", "group", "cross_group_retry", "auto_groups", "key"]);

  function updateToken(tid, fields) {
    const cols = Object.keys(fields);
    if (!cols.length) return;
    if (cols.some((c) => !TOKEN_COLS.has(c))) throw new Error("invalid token column");
    tx((db) => {
      const r = db.prepare(`UPDATE tokens SET ${cols.map((c) => `"${c}" = ?`).join(", ")} WHERE id = ? AND deleted_at IS NULL`).run(...cols.map((c) => fields[c]), tid);
      if (!r.changes) throw new HttpError(404, "not_found", "找不到金鑰");
    });
  }

  function insertToken(t) {
    return tx((db) => {
      const now = Math.floor(Date.now() / 1000);
      const r = db.prepare(`INSERT INTO tokens (user_id, key, status, name, created_time, accessed_time, expired_time, remain_quota, unlimited_quota,
        model_limits_enabled, model_limits, allow_ips, used_quota, "group", cross_group_retry, auto_groups, allow_user_quota_query)
        VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', 0, '', 1)`).run(
        t.userId, t.key, t.name, now, now, t.expired_time ?? -1, t.remain_quota ?? 0, t.unlimited_quota ?? 1,
        t.model_limits_enabled ?? 0, t.model_limits ?? "", t.allow_ips ?? "",
      );
      return Number(r.lastInsertRowid);
    });
  }

  function deleteToken(tid) {
    tx((db) => {
      const r = db.prepare("UPDATE tokens SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").run(gormTime(), tid);
      if (!r.changes) throw new HttpError(404, "not_found", "找不到金鑰");
    });
  }

  /** Lets tokens pinned to the customer's previous group follow the new group. */
  function unpinTokens(uid, group) {
    return tx((db) => Number(db.prepare(`UPDATE tokens SET "group" = '' WHERE user_id = ? AND "group" = ? AND deleted_at IS NULL`).run(uid, group).changes));
  }

  return { deleteUser, resetTwoFactor, setUserStatus, updateToken, insertToken, deleteToken, unpinTokens };
}
