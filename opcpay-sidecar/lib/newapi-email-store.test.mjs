import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-email-store-"));
const dbPath = path.join(dir, "one-api.db");
const missingDbPath = path.join(dir, "missing-one-api.db");

process.env.CD_NEWAPI_DB_PATH = dbPath;
process.env.CD_PASS_TOKEN_DB_PATH = "";
process.env.CD_NEWAPI_ADMIN_TOKEN = "test-admin-token";
process.env.CD_NEWAPI_BASE = "http://newapi.test";

const seed = new DatabaseSync(dbPath);
seed.exec(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT,
    display_name TEXT,
    email TEXT,
    "group" TEXT,
    quota INTEGER,
    status INTEGER,
    role INTEGER,
    deleted_at TEXT
  );
`);
const insertUser = seed.prepare(`
  INSERT INTO users (id, username, display_name, email, "group", quota, status, role, deleted_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
insertUser.run(11, "alpha", "Alpha", "", "default", 0, 1, 1, null);
insertUser.run(12, "beta", "Beta", "taken@example.test", "default", 0, 1, 1, null);
insertUser.run(
  13,
  "gamma",
  "Gamma",
  "gone@example.test",
  "default",
  0,
  1,
  1,
  "2026-01-01 00:00:00"
);
insertUser.run(14, "delta", "Delta", "", "default", 0, 1, 1, null);
seed.close();

const {
  persistUserEmail,
  restoreUserEmail,
  listOtherEmailOwnerIds,
  normalizeAccountEmail,
  validateAccountEmail,
} = await import("./newapi-email-store.js");
const { updateUserFields } = await import("./newapi.js");

function readEmail(id) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT email FROM users WHERE id = ?").get(id);
    return row ? String(row.email || "") : null;
  } finally {
    db.close();
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(body);
    },
  };
}

test("persist writes normalized email and a second read matches", () => {
  const result = persistUserEmail(11, "  Bind.User@Example.TEST  ");
  assert.equal(result.ok, true);
  assert.equal(result.email, "bind.user@example.test");
  assert.equal(normalizeAccountEmail(readEmail(11)), "bind.user@example.test");
  assert.equal(readEmail(11), "bind.user@example.test");
});

test("another user cannot take an email stored on a live or soft-deleted row", () => {
  const liveClash = persistUserEmail(14, "TAKEN@example.test");
  assert.equal(liveClash.ok, false);
  assert.equal(liveClash.error, "email_in_use");
  assert.equal(readEmail(14), "");

  const deletedClash = persistUserEmail(14, "gone@example.test");
  assert.equal(deletedClash.ok, false);
  assert.equal(deletedClash.error, "email_in_use");
  assert.equal(readEmail(14), "");
  assert.equal(readEmail(12), "taken@example.test");
  assert.equal(readEmail(13), "gone@example.test");
});

test("missing DB file fails closed", () => {
  const previous = process.env.CD_NEWAPI_DB_PATH;
  process.env.CD_NEWAPI_DB_PATH = missingDbPath;
  try {
    const result = persistUserEmail(11, "fresh@example.test");
    assert.equal(result.ok, false);
    assert.ok(
      result.error === "email_store_unavailable" ||
        result.error === "email_not_saved"
    );
    assert.equal(fs.existsSync(missingDbPath), false);
  } finally {
    process.env.CD_NEWAPI_DB_PATH = previous;
  }
});

test("updateUserFields persists email when admin PUT drops it", async () => {
  const originalFetch = globalThis.fetch;
  const staleEmail = "";
  globalThis.fetch = async (url, opts = {}) => {
    const href = String(url);
    const method = String(opts.method || "GET").toUpperCase();
    if (method === "PUT" && href.includes("/api/user")) {
      return jsonResponse({ success: true, data: { id: 14 } });
    }
    if (method === "GET" && /\/api\/user\/14(?:\?|$)/.test(href)) {
      const email =
        process.env.CD_TEST_STALE_EMAIL === "1" ? staleEmail : readEmail(14);
      return jsonResponse({
        success: true,
        data: {
          id: 14,
          username: "delta",
          display_name: "Delta",
          email,
          group: "default",
          quota: 0,
          status: 1,
          role: 1,
        },
      });
    }
    return jsonResponse({ success: false, message: "unexpected" }, 500);
  };

  try {
    process.env.CD_NEWAPI_DB_PATH = dbPath;
    const saved = await updateUserFields(14, {
      email: "  Saved.Now@Example.TEST ",
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.user?.email, "saved.now@example.test");
    assert.equal(readEmail(14), "saved.now@example.test");

    const changed = await updateUserFields(14, {
      email: "changed.now@example.test",
    });
    assert.equal(changed.ok, true);
    assert.equal(changed.user?.email, "changed.now@example.test");
    assert.equal(readEmail(14), "changed.now@example.test");

    process.env.CD_NEWAPI_DB_PATH = missingDbPath;
    const failed = await updateUserFields(14, {
      email: "other@example.test",
    });
    assert.equal(failed.ok, false);
    assert.ok(
      failed.error === "email_not_saved" ||
        failed.error === "email_store_unavailable"
    );
    assert.equal(readEmail(14), "changed.now@example.test");

    process.env.CD_NEWAPI_DB_PATH = dbPath;
    process.env.CD_TEST_STALE_EMAIL = "1";
    const stale = await updateUserFields(14, {
      email: "still.stale@example.test",
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.error, "email_not_saved");
    assert.equal(readEmail(14), "changed.now@example.test");
  } finally {
    globalThis.fetch = originalFetch;
    process.env.CD_NEWAPI_DB_PATH = dbPath;
    delete process.env.CD_TEST_STALE_EMAIL;
  }
});

test("addresses longer than 50 characters are rejected", () => {
  const longLocal = `${"a".repeat(40)}@example.test`;
  assert.ok(longLocal.length > 50);
  const checked = validateAccountEmail(longLocal);
  assert.equal(checked.ok, false);
  assert.equal(checked.error, "invalid_email");
  const persisted = persistUserEmail(11, longLocal);
  assert.equal(persisted.ok, false);
  assert.equal(persisted.error, "invalid_email");
});

test("restore writes back a previously stored long address", () => {
  const longEmail = `${"b".repeat(40)}@example.test`;
  assert.ok(longEmail.length > 50);
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run(longEmail, 11);
  db.close();
  assert.equal(persistUserEmail(11, "short@example.test").ok, true);
  const restored = restoreUserEmail(11, longEmail, "short@example.test");
  assert.equal(restored.ok, true);
  assert.equal(readEmail(11), longEmail);
});

test("restore leaves a newer email and does not duplicate a reclaimed address", () => {
  assert.equal(persistUserEmail(11, "newer@example.test").ok, true);
  const skipped = restoreUserEmail(11, "older@example.test", "short@example.test");
  assert.equal(skipped.ok, true);
  assert.equal(skipped.skipped, true);
  assert.equal(readEmail(11), "newer@example.test");

  assert.equal(persistUserEmail(14, "claimed@example.test").ok, true);
  assert.equal(persistUserEmail(11, "failed@example.test").ok, true);
  const clash = restoreUserEmail(11, "claimed@example.test", "failed@example.test", []);
  assert.equal(clash.ok, false);
  assert.equal(clash.error, "email_in_use");
  assert.equal(readEmail(11), "");
  assert.equal(readEmail(14), "claimed@example.test");
});

test("restore keeps an email the account already shared", () => {
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run("shared@example.test", 11);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run("shared@example.test", 13);
  db.close();
  assert.equal(persistUserEmail(11, "moved@example.test").ok, true);
  const restored = restoreUserEmail(
    11,
    "shared@example.test",
    "moved@example.test",
    [13]
  );
  assert.equal(restored.ok, true);
  assert.equal(readEmail(11), "shared@example.test");
  assert.equal(readEmail(13), "shared@example.test");
});

test("failed owner lookup does not look like an empty owner list", () => {
  const previousPath = process.env.CD_NEWAPI_DB_PATH;
  process.env.CD_NEWAPI_DB_PATH = missingDbPath;
  try {
    const lookup = listOtherEmailOwnerIds("shared@example.test", 11);
    assert.equal(lookup.ok, false);
    assert.equal(lookup.error, "email_store_unavailable");
  } finally {
    process.env.CD_NEWAPI_DB_PATH = previousPath;
  }
});

test("unknown prior owners do not duplicate a reclaimed address", () => {
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run("", 11);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run("", 13);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run("", 14);
  db.close();
  assert.equal(persistUserEmail(11, "released@example.test").ok, true);
  assert.equal(persistUserEmail(11, "failed@example.test").ok, true);
  assert.equal(persistUserEmail(14, "released@example.test").ok, true);
  const restored = restoreUserEmail(11, "released@example.test", "failed@example.test");
  assert.equal(restored.ok, false);
  assert.equal(restored.error, "email_in_use");
  assert.equal(readEmail(11), "");
  assert.equal(readEmail(14), "released@example.test");
});

test("unknown prior owners restore a previous address nobody else holds", () => {
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run("kept@example.test", 11);
  db.close();
  assert.equal(persistUserEmail(11, "moved@example.test").ok, true);
  const restored = restoreUserEmail(11, "kept@example.test", "moved@example.test");
  assert.equal(restored.ok, true);
  assert.equal(readEmail(11), "kept@example.test");
});

test("unchanged long email does not block a profile save", async () => {
  const longEmail = `${"c".repeat(40)}@example.test`;
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run(longEmail, 14);
  db.close();
  const originalFetch = globalThis.fetch;
  let putCount = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const href = String(url);
    const method = String(opts.method || "GET").toUpperCase();
    if (method === "PUT" && href.includes("/api/user")) {
      putCount += 1;
      return jsonResponse({ success: true, data: { id: 14 } });
    }
    if (method === "GET" && /\/api\/user\/14(?:\?|$)/.test(href)) {
      return jsonResponse({
        success: true,
        data: {
          id: 14,
          username: "delta",
          display_name: "Delta",
          email: longEmail,
          group: "default",
          quota: 0,
          status: 1,
          role: 1,
        },
      });
    }
    return jsonResponse({ success: false, message: "unexpected" }, 500);
  };
  try {
    const saved = await updateUserFields(14, {
      email: longEmail,
      display_name: "Delta",
    });
    assert.equal(saved.ok, true);
    assert.equal(putCount, 1);
    assert.equal(readEmail(14), longEmail);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("read-only DB fails closed and leaves the stored email unchanged", () => {
  const before = readEmail(11);
  fs.chmodSync(dbPath, 0o444);
  try {
    const result = persistUserEmail(11, "readonly@example.test");
    assert.equal(result.ok, false);
    assert.equal(result.error, "email_not_saved");
    assert.equal(readEmail(11), before);
  } finally {
    fs.chmodSync(dbPath, 0o644);
  }
});

test.after(() => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});
