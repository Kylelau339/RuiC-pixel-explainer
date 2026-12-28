/**
 * Temporary remain_quota for limited tokens during pass requests.
 * New API has no admin endpoint for another user's token, so this applies
 * relative updates through a writable SQLite path (CD_PASS_TOKEN_DB_PATH).
 * Receipts live in the same database so each update applies once.
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

function dbPath() {
  return String(process.env.CD_PASS_TOKEN_DB_PATH || "").trim();
}

export function tokenQuotaWritable() {
  const file = dbPath();
  if (!file) return false;
  try {
    fs.accessSync(file, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function adjustTokenQuota(body) {
  if (!tokenQuotaWritable()) return { status: 501, body: { ok: false, error: "token_db_readonly" } };
  const receipt = String(body?.receipt || "");
  const tokenId = Number(body?.token_id);
  const userId = Number(body?.user_id);
  if (!receipt || !Number.isInteger(tokenId) || !Number.isInteger(userId)) {
    return { status: 400, body: { ok: false, error: "invalid_token_quota" } };
  }
  const db = new DatabaseSync(dbPath());
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(`CREATE TABLE IF NOT EXISTS cd_pass_token_receipts (
      receipt TEXT PRIMARY KEY, token_id INTEGER NOT NULL, delta INTEGER NOT NULL, at INTEGER NOT NULL)`);
    db.exec("BEGIN IMMEDIATE");
    try {
      const prior = db.prepare("SELECT delta FROM cd_pass_token_receipts WHERE receipt = ?").get(receipt);
      if (body.op === "status") {
        db.exec("COMMIT");
        return { status: 200, body: { ok: true, applied: Boolean(prior) } };
      }
      if (prior) {
        db.exec("COMMIT");
        return { status: 200, body: { ok: true, already: true } };
      }
      const delta = Math.round(Number(body.delta) || 0);
      const used = Math.round(Number(body.used_delta) || 0);
      const row = db.prepare("SELECT * FROM tokens WHERE id = ? AND user_id = ?").get(tokenId, userId);
      if (!row && body.op === "add") {
        db.exec("ROLLBACK");
        return { status: 404, body: { ok: false, error: "token_missing" } };
      }
      if (row && !row.unlimited_quota) {
        if ("used_quota" in row && used) {
          db.prepare("UPDATE tokens SET remain_quota = remain_quota + ?, used_quota = MAX(0, used_quota + ?) WHERE id = ?").run(delta, used, tokenId);
        } else {
          db.prepare("UPDATE tokens SET remain_quota = remain_quota + ? WHERE id = ?").run(delta, tokenId);
        }
        // New API marks an exhausted token with status 4.
        if (delta > 0 && Number(row.status) === 4) {
          db.prepare("UPDATE tokens SET status = 1 WHERE id = ? AND remain_quota > 0").run(tokenId);
        }
        if (delta < 0 && Number(row.status) === 1) {
          db.prepare("UPDATE tokens SET status = 4 WHERE id = ? AND remain_quota <= 0").run(tokenId);
        }
      }
      db.prepare("INSERT INTO cd_pass_token_receipts (receipt, token_id, delta, at) VALUES (?, ?, ?, ?)").run(receipt, tokenId, delta, Date.now());
      db.prepare("DELETE FROM cd_pass_token_receipts WHERE at < ?").run(Date.now() - 14 * 86_400_000);
      db.exec("COMMIT");
      return { status: 200, body: { ok: true } };
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  } catch {
    return { status: 503, body: { ok: false, error: "token_quota_failed" } };
  } finally {
    db.close();
  }
}
