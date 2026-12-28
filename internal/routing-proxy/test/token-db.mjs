import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Minimal New API database holding the `sk-test` and `sk-denied` keys. */
export function tokenDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-tokens-"));
  const file = path.join(dir, "one-api.db");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, "group" TEXT);
    CREATE TABLE tokens (id INTEGER PRIMARY KEY, user_id INTEGER, key TEXT, "group" TEXT, deleted_at TEXT);
    INSERT INTO users VALUES (1, 'tester', 'default');
    INSERT INTO tokens VALUES (1, 1, 'test', '', NULL), (2, 1, 'denied', '', NULL);`);
  db.close();
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}
