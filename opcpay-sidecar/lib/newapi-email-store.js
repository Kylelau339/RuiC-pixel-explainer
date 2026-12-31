/**
 * Persist a verified email onto New API `users.email`.
 * Live New API v1.0.0-rc.51 admin PUT /api/user/ drops email (EditWithTx).
 * OTP verification stays in the sidecar; this module only writes the column.
 * Never log emails, tokens, or secrets.
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const EMAIL_MAX_LEN = 50;

export function newApiEmailDbPath() {
  return (
    process.env.CD_NEWAPI_DB_PATH ||
    process.env.CD_PASS_TOKEN_DB_PATH ||
    "/opt/cachedeep/new-api/data/one-api.db"
  );
}

/**
 * @param {unknown} email
 * @returns {string}
 */
export function normalizeAccountEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

/**
 * @param {unknown} email
 * @returns {{ ok: true, email: string } | { ok: false, error: string }}
 */
export function validateAccountEmail(email) {
  const normalized = normalizeAccountEmail(email);
  if (!normalized || !normalized.includes("@") || normalized.length > EMAIL_MAX_LEN) {
    return { ok: false, error: "invalid_email" };
  }
  return { ok: true, email: normalized };
}

function closeDb(db) {
  try {
    db?.close();
  } catch {
    /* ignore */
  }
}

/**
 * Write only `users.email` for one user id after sidecar OTP verification.
 * @param {string|number} userId
 * @param {unknown} email
 * @returns {{ ok: true, email: string } | { ok: false, error: string }}
 */
export function persistUserEmail(userId, email) {
  const id = Number(userId);
  if (!(id > 0) || !Number.isInteger(id)) {
    return { ok: false, error: "invalid_user_id" };
  }
  const checked = validateAccountEmail(email);
  if (!checked.ok) return checked;
  const normalized = checked.email;

  const file = newApiEmailDbPath();
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) {
      return { ok: false, error: "email_store_unavailable" };
    }
  } catch {
    return { ok: false, error: "email_store_unavailable" };
  }

  try {
    fs.accessSync(file, fs.constants.W_OK);
  } catch {
    return { ok: false, error: "email_not_saved" };
  }

  let db;
  try {
    db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("BEGIN IMMEDIATE");

    const existing = db.prepare("SELECT id FROM users WHERE id = ?").get(id);
    if (!existing) {
      db.exec("ROLLBACK");
      return { ok: false, error: "not_found" };
    }

    const clash = db
      .prepare(
        `SELECT id FROM users
         WHERE LOWER(email) = ? AND id != ?
         LIMIT 1`
      )
      .get(normalized, id);
    if (clash) {
      db.exec("ROLLBACK");
      return { ok: false, error: "email_in_use" };
    }

    db.prepare("UPDATE users SET email = ? WHERE id = ?").run(normalized, id);

    const row = db.prepare("SELECT email FROM users WHERE id = ?").get(id);
    const stored = normalizeAccountEmail(row?.email);
    if (stored !== normalized) {
      db.exec("ROLLBACK");
      return { ok: false, error: "email_not_saved" };
    }
    db.exec("COMMIT");
    return { ok: true, email: stored };
  } catch {
    try {
      db?.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    return { ok: false, error: "email_not_saved" };
  } finally {
    closeDb(db);
  }
}

/**
 * Read `users.email` for one user. Used to snapshot the address before a write.
 * @param {string|number} userId
 * @returns {{ ok: true, email: string } | { ok: false, error: string }}
 */
export function readStoredUserEmail(userId) {
  const id = Number(userId);
  if (!(id > 0) || !Number.isInteger(id)) {
    return { ok: false, error: "invalid_user_id" };
  }
  const file = newApiEmailDbPath();
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 5000");
    const row = db.prepare("SELECT email FROM users WHERE id = ?").get(id);
    if (!row) return { ok: false, error: "not_found" };
    return { ok: true, email: normalizeAccountEmail(row.email) };
  } catch {
    return { ok: false, error: "email_store_unavailable" };
  } finally {
    closeDb(db);
  }
}

/**
 * Other user ids that currently store this email, including soft-deleted rows.
 * A failed lookup is reported separately from an empty owner list.
 * @param {unknown} email
 * @param {string|number} excludeUserId
 * @returns {{ ok: true, ids: number[] } | { ok: false, error: string }}
 */
export function listOtherEmailOwnerIds(email, excludeUserId) {
  const normalized = normalizeAccountEmail(email);
  const exclude = Number(excludeUserId);
  if (!normalized) return { ok: true, ids: [] };
  const file = newApiEmailDbPath();
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 5000");
    const rows = db
      .prepare(
        `SELECT id FROM users
         WHERE LOWER(email) = ? AND id != ?`
      )
      .all(normalized, exclude);
    return {
      ok: true,
      ids: rows.map((row) => Number(row.id)).filter((id) => id > 0),
    };
  } catch {
    return { ok: false, error: "email_store_unavailable" };
  } finally {
    closeDb(db);
  }
}

/**
 * Put `users.email` back after a confirm that could not be verified.
 * Restores the previously stored value as-is, including an empty address.
 * Writes only while the row still holds `expectedCurrentEmail`, so a later
 * successful change is left alone. A previous address is cleared when the
 * pre-attempt owner list is known and another row claimed it afterward, or
 * when that owner list is unknown and another row already stores the address.
 * A known pre-existing share, including with a soft-deleted row, is restored.
 * @param {string|number} userId
 * @param {unknown} previousEmail
 * @param {unknown} expectedCurrentEmail
 * @param {number[]|null} [priorOwnerIds]
 * @returns {{ ok: true, email: string, skipped?: boolean } | { ok: false, error: string }}
 */
export function restoreUserEmail(
  userId,
  previousEmail,
  expectedCurrentEmail,
  priorOwnerIds = null
) {
  const id = Number(userId);
  if (!(id > 0) || !Number.isInteger(id)) {
    return { ok: false, error: "invalid_user_id" };
  }
  const previous = normalizeAccountEmail(previousEmail);
  const expected = normalizeAccountEmail(expectedCurrentEmail);

  const file = newApiEmailDbPath();
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return { ok: false, error: "email_store_unavailable" };
    fs.accessSync(file, fs.constants.W_OK);
  } catch {
    return { ok: false, error: "email_not_saved" };
  }

  let db;
  try {
    db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("BEGIN IMMEDIATE");
    const existing = db.prepare("SELECT email FROM users WHERE id = ?").get(id);
    if (!existing) {
      db.exec("ROLLBACK");
      return { ok: false, error: "not_found" };
    }
    const current = normalizeAccountEmail(existing.email);
    if (expected && current !== expected) {
      db.exec("COMMIT");
      return { ok: true, email: current, skipped: true };
    }

    let nextEmail = previous;
    if (previous) {
      const owners = db
        .prepare(
          `SELECT id FROM users
           WHERE LOWER(email) = ? AND id != ?`
        )
        .all(previous, id)
        .map((row) => Number(row.id));
      const priorKnown = Array.isArray(priorOwnerIds);
      const prior = new Set(
        priorKnown ? priorOwnerIds.map((ownerId) => Number(ownerId)) : []
      );
      const claimedLater =
        priorKnown && owners.some((ownerId) => !prior.has(ownerId));
      const unknownClash = !priorKnown && owners.length > 0;
      if (claimedLater || unknownClash) nextEmail = "";
    }

    db.prepare("UPDATE users SET email = ? WHERE id = ?").run(nextEmail, id);
    const row = db.prepare("SELECT email FROM users WHERE id = ?").get(id);
    const stored = normalizeAccountEmail(row?.email);
    if (stored !== nextEmail) {
      db.exec("ROLLBACK");
      return { ok: false, error: "email_not_saved" };
    }
    db.exec("COMMIT");
    if (nextEmail !== previous) {
      return { ok: false, error: "email_in_use" };
    }
    return { ok: true, email: stored };
  } catch {
    try {
      db?.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    return { ok: false, error: "email_not_saved" };
  } finally {
    closeDb(db);
  }
}
