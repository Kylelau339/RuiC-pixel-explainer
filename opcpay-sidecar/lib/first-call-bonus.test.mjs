import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { closeConsoleAppDb, getConsoleAppDb } from "./console-app-db.js";
import {
  ackOnboardingNotice,
  detectFirstRealCall,
  enrollFirstCallBonus,
  getFirstCallBonusAdminSummary,
  getOnboardingStatus,
  processFirstCallBonusForUser,
  runFirstCallBonusSweep,
} from "./first-call-bonus.js";
import { mergeSiteConfig, normalizeSiteConfig, readSiteConfig } from "./site-config.js";

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-wfc-test-"));
  const consoleDbPath = path.join(dir, "console-app.db");
  const oneApiDbPath = path.join(dir, "one-api.db");
  const sitePath = path.join(dir, "site.json");
  const db = getConsoleAppDb(consoleDbPath);

  const one = new DatabaseSync(oneApiDbPath);
  one.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, request_count INTEGER DEFAULT 0);
    CREATE TABLE tokens (id INTEGER PRIMARY KEY, user_id INTEGER);
    CREATE TABLE logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type INTEGER, model_name TEXT, quota INTEGER, created_at INTEGER);
  `);

  return {
    dir,
    consoleDbPath,
    oneApiDbPath,
    sitePath,
    db,
    one,
    cleanup() {
      try { one.close(); } catch { /* ignore */ }
      try { closeConsoleAppDb(consoleDbPath); } catch { /* ignore */ }
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

test("welcome_split site-config keeps welcome_deep intact and validates bounds", () => {
  const env = makeTempEnv();
  const prevEnv = process.env.CD_SITE_CONFIG_PATH;
  process.env.CD_SITE_CONFIG_PATH = env.sitePath;
  try {
    fs.writeFileSync(
      env.sitePath,
      JSON.stringify({ welcome_deep: 3, promo: { cacheHitFree: true } }),
      "utf8"
    );
    const initial = readSiteConfig();
    assert.equal(initial.welcome_deep, 3);
    assert.equal(initial.welcome_split.enabled, false);
    assert.equal(initial.welcome_split.immediate_deep, 1);
    assert.equal(initial.welcome_split.first_call_deep, 2);

    const updated = mergeSiteConfig({
      welcome_split: { enabled: true, immediate_deep: 1, first_call_deep: 2 },
    });
    assert.equal(updated.welcome_deep, 3);
    assert.deepEqual(updated.welcome_split, {
      enabled: true,
      immediate_deep: 1,
      first_call_deep: 2,
    });

    // Reject absurd sum > 100
    const rejected = mergeSiteConfig({
      welcome_split: { immediate_deep: 80, first_call_deep: 50 },
    });
    assert.equal(rejected.welcome_split.immediate_deep, 1);
    assert.equal(rejected.welcome_split.first_call_deep, 2);

    // Default normalize safety
    assert.equal(normalizeSiteConfig({}).welcome_split.enabled, false);
  } finally {
    if (prevEnv == null) delete process.env.CD_SITE_CONFIG_PATH;
    else process.env.CD_SITE_CONFIG_PATH = prevEnv;
    env.cleanup();
  }
});

test("legacy non-enrolled user never receives backfill bonus", async () => {
  const env = makeTempEnv();
  try {
    env.one.prepare("INSERT INTO users (id, username, request_count) VALUES (101, 'olduser', 50)").run();
    env.one.prepare("INSERT INTO logs (user_id, type, model_name, quota, created_at) VALUES (101, 2, 'deepseek-v4.1-flash', 100, 1798800000)").run();
    let creditCalls = 0;
    const st = await getOnboardingStatus(101, {
      db: env.db,
      oneApiDbPath: env.oneApiDbPath,
      creditFn: async () => {
        creditCalls += 1;
        return { ok: true };
      },
    });
    assert.equal(st.enrolled, false);
    assert.equal(creditCalls, 0);
  } finally {
    env.cleanup();
  }
});

test("ignores type=1 top-up logs and triggers once on first type=2 call (including quota=0 cache hit)", async () => {
  const env = makeTempEnv();
  try {
    env.one.prepare("INSERT INTO users (id, username, request_count) VALUES (301, 'newbie', 0)").run();
    env.one.prepare("INSERT INTO tokens (id, user_id) VALUES (1, 301)").run();
    // Top-up log (type=1) MUST NOT unlock first-call bonus
    env.one.prepare("INSERT INTO logs (user_id, type, model_name, quota, created_at) VALUES (301, 1, '', 500000, 1798800010)").run();

    const en = enrollFirstCallBonus(301, { db: env.db, immediateDeep: 1, bonusDeep: 2, nowMs: 1798800000000 });
    assert.equal(en.ok, true);
    assert.equal(en.already, false);
    // Re-enroll is strictly idempotent
    const en2 = enrollFirstCallBonus(301, { db: env.db, immediateDeep: 9, bonusDeep: 9 });
    assert.equal(en2.already, true);
    assert.equal(en2.row.bonus_deep, 2);

    let creditCalls = 0;
    const creditFn = async (_uid, deep) => {
      creditCalls += 1;
      return { ok: true, deep };
    };

    const st0 = await getOnboardingStatus(301, { db: env.db, oneApiDbPath: env.oneApiDbPath, creditFn });
    assert.equal(st0.enrolled, true);
    assert.equal(st0.status, "awaiting_call");
    assert.equal(st0.has_key_hint, true);
    assert.equal(creditCalls, 0);

    // Insert a $0 cache-hit real consume call (type=2, quota=0)
    env.one.prepare("INSERT INTO logs (user_id, type, model_name, quota, created_at) VALUES (301, 2, 'deepseek-v4.1-flash', 0, 1798800050)").run();

    // Concurrent race: UI poll + background sweep at the exact same moment
    const [r1, r2] = await Promise.all([
      processFirstCallBonusForUser(301, { db: env.db, oneApiDbPath: env.oneApiDbPath, creditFn }),
      runFirstCallBonusSweep({ db: env.db, oneApiDbPath: env.oneApiDbPath, creditFn }),
    ]);

    assert.equal(creditCalls, 1, "Must credit strictly once under concurrent race");
    assert.equal(r1.status === "credited" || r2.credited === 1, true);

    const after = await getOnboardingStatus(301, { db: env.db, oneApiDbPath: env.oneApiDbPath, creditFn });
    assert.equal(after.status, "credited");
    assert.equal(after.first_call_model, "deepseek-v4.1-flash");
    assert.equal(after.unread_notice, true);
    assert.equal(after.total_deep, 3);
    assert.equal(creditCalls, 1);

    // Verify ledger row in bonus_credit_ledger
    const ledger = env.db.prepare("SELECT * FROM bonus_credit_ledger WHERE ref_key = 'first_call_welcome:301'").get();
    assert.equal(ledger.status, "credited");
    assert.equal(ledger.deep, 2);
    assert.equal(ledger.withdrawable, 0);

    // Ack dismisses persistent banner across devices
    const ack = ackOnboardingNotice(301, { db: env.db });
    assert.equal(ack.ok, true);
    assert.equal(ack.unread_notice, false);

    // Admin summary reflects exact counts
    const summary = getFirstCallBonusAdminSummary({ db: env.db });
    assert.equal(summary.total, 1);
    assert.equal(summary.counts.credited, 1);
  } finally {
    env.cleanup();
  }
});

test("ambiguous timeout stays pending (no double credit); preflight error retries cleanly", async () => {
  const env = makeTempEnv();
  try {
    // Case A: ambiguous timeout -> stays pending forever until manual reconcile
    env.one.prepare("INSERT INTO users (id, username, request_count) VALUES (302, 'ambig', 1)").run();
    env.one.prepare("INSERT INTO logs (user_id, type, model_name, quota, created_at) VALUES (302, 2, 'kimi-k3.2-flash', 200, 1798800100)").run();
    enrollFirstCallBonus(302, { db: env.db, immediateDeep: 1, bonusDeep: 2 });

    let ambCalls = 0;
    const rAmb = await processFirstCallBonusForUser(302, {
      db: env.db,
      oneApiDbPath: env.oneApiDbPath,
      creditFn: async () => {
        ambCalls += 1;
        return { ok: false, error: "timeout", preflight: false, ambiguous: true };
      },
    });
    assert.equal(rAmb.ok, false);
    assert.equal(rAmb.status, "pending");
    assert.equal(ambCalls, 1);

    // Second sweep MUST NOT re-credit ambiguous pending row
    const sweep = await runFirstCallBonusSweep({
      db: env.db,
      oneApiDbPath: env.oneApiDbPath,
      creditFn: async () => {
        ambCalls += 1;
        return { ok: true };
      },
    });
    assert.equal(sweep.checked, 0);
    assert.equal(ambCalls, 1);

    // Case B: preflight failure -> failed_retryable -> succeeds on retry
    env.one.prepare("INSERT INTO users (id, username, request_count) VALUES (303, 'retry', 1)").run();
    env.one.prepare("INSERT INTO logs (user_id, type, model_name, quota, created_at) VALUES (303, 2, 'deepseek-v4.1-flash', 50, 1798800105)").run();
    enrollFirstCallBonus(303, { db: env.db, immediateDeep: 1, bonusDeep: 2 });

    let callB = 0;
    const rFail = await processFirstCallBonusForUser(303, {
      db: env.db,
      oneApiDbPath: env.oneApiDbPath,
      creditFn: async () => {
        callB += 1;
        return { ok: false, error: "no_admin_token", preflight: true };
      },
    });
    assert.equal(rFail.ok, false);
    assert.equal(rFail.status, "failed_retryable");
    assert.equal(callB, 1);

    const rOk = await processFirstCallBonusForUser(303, {
      db: env.db,
      oneApiDbPath: env.oneApiDbPath,
      creditFn: async () => {
        callB += 1;
        return { ok: true };
      },
    });
    assert.equal(rOk.ok, true);
    assert.equal(rOk.status, "credited");
    assert.equal(callB, 2);

    // Admin API fallback works when one-api.db is absent
    const fallback = await detectFirstRealCall(303, {
      skipOneApiDb: true,
      getUserFn: async () => ({ id: 303, username: "retry", request_count: 1 }),
      listLogsFn: async () => ({ ok: true, items: [{ id: 9, model_name: "deepseek-v4.1-flash", created_at: 1798800105 }] }),
    });
    assert.equal(fallback.found, true);
    assert.equal(fallback.via, "admin_api");
    assert.equal(fallback.model, "deepseek-v4.1-flash");
  } finally {
    env.cleanup();
  }
});
