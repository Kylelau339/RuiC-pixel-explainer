import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-checkin-"));
const dbPath = path.join(dir, "console-app.db");
const configPath = path.join(dir, "checkin.json");
const payDataDir = path.join(dir, "pay-data");
fs.mkdirSync(payDataDir, { recursive: true });
process.env.CD_PAY_DATA_DIR = payDataDir;
process.env.CD_CONSOLE_APP_DB_PATH = dbPath;
process.env.CD_CHECKIN_CONFIG_PATH = configPath;
process.env.CD_CHECKIN_HASH_SECRET = "test-secret-key-for-checkin-123456";
process.env.CD_DISPOSABLE_EMAIL_BLOCK = "1";

const { getConsoleAppDb, closeConsoleAppDb } = await import("./console-app-db.js");
const {
  dayKeyCst,
  yesterdayKeyCst,
  getCheckinConfig,
  saveCheckinConfig,
  setUserCheckinBan,
  getCheckinStatus,
  claimCheckin,
  getCheckinHistory,
  getCheckinStats,
  grantBonusDeep,
  listBonusLedgerOrdersForUser,
} = await import("./checkin.js");
const { paidCumulativeDeep } = await import("./store.js");

function makeUser(id, overrides = {}) {
  return {
    id,
    username: `user_${id}`,
    email: `user${id}@example.com`,
    status: 1,
    request_count: 3,
    created_at: Math.floor(Date.parse("2026-12-01T00:00:00Z") / 1000),
    ...overrides,
  };
}

try {
  // 1. Timezone boundary UTC+8 (2026-12-29 15:59Z = 23:59 CST vs 16:00Z = next day 00:00 CST)
  assert.equal(dayKeyCst(Date.parse("2026-12-29T15:59:59Z")), "2026-12-29");
  assert.equal(dayKeyCst(Date.parse("2026-12-29T16:00:00Z")), "2026-12-30");
  assert.equal(yesterdayKeyCst("2026-12-30"), "2026-12-29");
  assert.equal(yesterdayKeyCst("2027-01-01"), "2026-12-31");

  const db = getConsoleAppDb(dbPath);
  const credits = [];
  const baseUsers = new Map([
    [1, makeUser(1, { email: "alice.dev@gmail.com" })],
    [2, makeUser(2, { email: "a.licedev+tag@gmail.com" })], // same canonical Gmail as #1
    [3, makeUser(3, { email: "bob@example.com" })],
    [4, makeUser(4, { email: "carol@example.com" })],
    [5, makeUser(5, { email: "dave@euploading.com" })], // disposable
    [6, makeUser(6, { email: "fresh@example.com", request_count: 0, created_at: Math.floor(Date.parse("2026-12-29T10:00:00Z") / 1000) })],
    [7, makeUser(7, { email: "" })], // unverified/missing email
    [8, makeUser(8, { email: "race@example.com" })],
  ]);

  const commonDeps = (nowMs, extra = {}) => ({
    db,
    configPath,
    nowMs,
    skipRateLimit: true,
    paidDeepFn: () => 0,
    getUser: async (id) => baseUsers.get(Number(id)) || null,
    creditFn: async (id, deep, note) => {
      credits.push({ id, deep, note });
      return { ok: true, deep, quota: Math.round(deep * 50000) };
    },
    ...extra,
  });

  // 2. Admin config validation & persistence
  const initial = getCheckinConfig({ db, configPath });
  assert.deepEqual(initial.curve, [0.1, 0.1, 0.15, 0.15, 0.2, 0.2, 0.5]);
  assert.throws(() => saveCheckinConfig({ curve: [0.1, 0.2] }, { db, configPath }));
  saveCheckinConfig({ requireAdaptiveCaptcha: false, maxPerIpDay: 2, maxPerSubnetDay: 3, maxPerDeviceDay: 1 }, { db, configPath });

  // 3. Eligibility blocks: disposable, unverified, no activity
  const day1 = Date.parse("2026-12-29T12:00:00Z"); // 20:00 CST
  const badEmail = await claimCheckin("cd_uid_7", { ip: "10.0.1.1" }, commonDeps(day1));
  assert.equal(badEmail.error, "unverified_email");
  const badDisp = await claimCheckin("cd_uid_5", { ip: "10.0.1.2" }, commonDeps(day1));
  assert.equal(badDisp.error, "disposable_domain");
  const noAct = await claimCheckin("cd_uid_6", { ip: "10.0.1.3" }, commonDeps(day1));
  assert.equal(noAct.error, "no_activity");

  // 4. Full 7-day streak curve + reset after skipped day
  const expectedCurve = [0.1, 0.1, 0.15, 0.15, 0.2, 0.2, 0.5];
  for (let i = 0; i < 7; i += 1) {
    const ms = Date.parse(`2026-12-${String(20 + i).padStart(2, "0")}T04:00:00Z`);
    const r = await claimCheckin("cd_uid_1", { ip: "198.51.100.1", deviceId: "dev_alice" }, commonDeps(ms));
    assert.equal(r.ok, true, `day ${i + 1} failed: ${r.error}`);
    assert.equal(r.already, false);
    assert.equal(r.streak_day, i + 1);
    assert.equal(r.cycle_day, i + 1);
    assert.equal(r.reward_deep, expectedCurve[i]);
    assert.equal(r.withdrawable, false);
  }
  // Repeat same day -> already: true, no extra credit
  const countAfter7 = credits.length;
  const dup = await claimCheckin("cd_uid_1", { ip: "198.51.100.1", deviceId: "dev_alice" }, commonDeps(Date.parse("2026-12-26T05:00:00Z")));
  assert.equal(dup.ok, true);
  assert.equal(dup.already, true);
  assert.equal(credits.length, countAfter7, "duplicate claim must not credit again");

  // Skip Dec 27 -> Dec 28 resets streak to 1
  const reset = await claimCheckin("cd_uid_1", { ip: "198.51.100.1", deviceId: "dev_alice" }, commonDeps(Date.parse("2026-12-28T04:00:00Z")));
  assert.equal(reset.ok, true);
  assert.equal(reset.streak_day, 1);
  assert.equal(reset.longest_streak, 7);
  assert.equal(reset.reward_deep, 0.1);

  // 5. Canonical Gmail dedup blocks user 2 on same day as user 1
  const gmailDup = await claimCheckin("cd_uid_2", { ip: "203.0.113.5", deviceId: "dev_other" }, commonDeps(Date.parse("2026-12-28T05:00:00Z")));
  assert.equal(gmailDup.ok, false);
  assert.equal(gmailDup.error, "email_already_claimed");

  // 6. Device cap & IP cap
  const sameDev = await claimCheckin("cd_uid_3", { ip: "203.0.113.8", deviceId: "dev_alice" }, commonDeps(Date.parse("2026-12-28T05:00:00Z")));
  assert.equal(sameDev.error, "device_cap");
  const ok3 = await claimCheckin("cd_uid_3", { ip: "198.51.100.1", deviceId: "dev_bob" }, commonDeps(Date.parse("2026-12-28T05:00:00Z")));
  assert.equal(ok3.ok, true);
  const ipCap = await claimCheckin("cd_uid_4", { ip: "198.51.100.1", deviceId: "dev_carol" }, commonDeps(Date.parse("2026-12-28T05:00:00Z")));
  assert.equal(ipCap.error, "ip_cap");

  // 7. Concurrent double-claim race yields strictly 1 credit
  const raceBefore = credits.length;
  let slowCalls = 0;
  const raceDeps = commonDeps(Date.parse("2026-12-28T06:00:00Z"), {
    creditFn: async (id, deep, note) => {
      slowCalls += 1;
      await new Promise((r) => setTimeout(r, 40));
      credits.push({ id, deep, note });
      return { ok: true, deep };
    },
  });
  const [r1, r2] = await Promise.all([
    claimCheckin("cd_uid_8", { ip: "203.0.113.99", deviceId: "dev_race" }, raceDeps),
    claimCheckin("cd_uid_8", { ip: "203.0.113.99", deviceId: "dev_race" }, raceDeps),
  ]);
  assert.equal(slowCalls, 1, "concurrent race must invoke creditFn once");
  assert.equal(credits.length, raceBefore + 1);
  assert.ok([r1, r2].some((x) => x.ok === true));
  assert.ok([r1, r2].some((x) => x.already === true || x.error === "claim_pending"));

  // 8. Preflight error marks failed (retryable); ambiguous error keeps pending (no double credit)
  saveCheckinConfig({ dailyBudgetDeep: 200, requireAdaptiveCaptcha: true }, { db, configPath });
  const preflightFail = await claimCheckin(
    "cd_uid_4",
    { ip: "203.0.113.44", deviceId: "dev_carol" },
    commonDeps(Date.parse("2026-12-28T06:30:00Z"), {
      paidDeepFn: () => 50, // bypass adaptive captcha for paid user
      creditFn: async () => ({ ok: false, error: "no_admin_token", preflight: true }),
    })
  );
  assert.equal(preflightFail.ok, false);
  assert.equal(preflightFail.retryable, true);
  // Retry succeeds because preflight rolled back
  const retryOk = await claimCheckin(
    "cd_uid_4",
    { ip: "203.0.113.44", deviceId: "dev_carol" },
    commonDeps(Date.parse("2026-12-28T06:31:00Z"), { paidDeepFn: () => 50 })
  );
  assert.equal(retryOk.ok, true);

  // Adaptive captcha triggers for unpaid user sharing /24 subnet on same day
  const aliceDec29 = await claimCheckin(
    "cd_uid_1",
    { ip: "198.51.100.1", deviceId: "dev_alice" },
    commonDeps(Date.parse("2026-12-29T05:30:00Z"))
  );
  assert.equal(aliceDec29.ok, true);
  const needCap = await claimCheckin(
    "cd_uid_4",
    { ip: "198.51.100.200", deviceId: "dev_carol_2" },
    commonDeps(Date.parse("2026-12-29T06:00:00Z"))
  );
  assert.equal(needCap.error, "captcha_required");
  assert.equal(needCap.captcha_required, true);

  // Also triggers for young (<72h) unpaid account even on a clean subnet
  const youngUser = makeUser(10, {
    email: "young@example.com",
    request_count: 1,
    created_at: Math.floor(Date.parse("2026-12-28T00:00:00Z") / 1000),
  });
  baseUsers.set(10, youngUser);
  const youngCap = await claimCheckin(
    "cd_uid_10",
    { ip: "203.0.113.210", deviceId: "dev_young" },
    commonDeps(Date.parse("2026-12-29T06:00:30Z"))
  );
  assert.equal(youngCap.error, "captcha_required");

  const passCap = await claimCheckin(
    "cd_uid_4",
    { ip: "198.51.100.200", deviceId: "dev_carol_2", slideTicket: "valid_ticket" },
    commonDeps(Date.parse("2026-12-29T06:01:00Z"), {
      verifySlideFn: async (ticket) => ({ ok: ticket === "valid_ticket" }),
    })
  );
  assert.equal(passCap.ok, true);

  // 9. Daily budget fuse trips cleanly
  saveCheckinConfig({ dailyBudgetDeep: 0.05 }, { db, configPath });
  const fused = await claimCheckin(
    "cd_uid_3",
    { ip: "203.0.113.88", deviceId: "dev_bob" },
    commonDeps(Date.parse("2026-12-29T07:00:00Z"), { paidDeepFn: () => 10 })
  );
  assert.equal(fused.error, "budget_fused");
  saveCheckinConfig({ dailyBudgetDeep: 200 }, { db, configPath });

  // 10. Ban & unban + status + history + stats
  const ban = setUserCheckinBan(3, true, { db, configPath });
  assert.equal(ban.ok, true);
  const stBanned = await getCheckinStatus("cd_uid_3", commonDeps(Date.parse("2026-12-29T08:00:00Z")));
  assert.equal(stBanned.eligible, false);
  assert.equal(stBanned.ineligible_reason, "user_banned");
  setUserCheckinBan(3, false, { db, configPath });

  const stats = getCheckinStats({ day: "2026-12-28" }, { db, configPath });
  assert.equal(stats.ok, true);
  assert.ok(stats.credited_claims >= 3);
  assert.ok(stats.total_risk_blocks >= 3);

  // 11. Reusable grantBonusDeep (for email-growth 30d comeback / community points)
  const g1 = await grantBonusDeep({
    newApiUserId: 1,
    source: "comeback_30d",
    refKey: "comeback:1:2026-Q4",
    deep: 2,
    note: "30日回歸禮遇",
    deps: {
      db,
      creditFn: async (id, deep, note) => {
        credits.push({ id, deep, note });
        return { ok: true, deep };
      },
    },
  });
  assert.equal(g1.ok, true);
  assert.equal(g1.already, false);
  assert.equal(g1.withdrawable, false);
  const g2 = await grantBonusDeep({
    newApiUserId: 1,
    source: "comeback_30d",
    refKey: "comeback:1:2026-Q4",
    deep: 2,
    deps: { db, creditFn: async () => { throw new Error("must not call twice"); } },
  });
  assert.equal(g2.ok, true);
  assert.equal(g2.already, true);

  // Ambiguous bonus grant stays pending (never double-credits)
  const gAmb = await grantBonusDeep({
    newApiUserId: 3,
    source: "community_points",
    refKey: "comm:3:batch1",
    deep: 1,
    deps: { db, creditFn: async () => ({ ok: false, error: "timeout", ambiguous: true }) },
  });
  assert.equal(gAmb.ok, false);
  assert.equal(gAmb.ambiguous, true);
  const gAmbRetry = await grantBonusDeep({
    newApiUserId: 3,
    source: "community_points",
    refKey: "comm:3:batch1",
    deep: 1,
    deps: { db, creditFn: async () => { throw new Error("must stay pending"); } },
  });
  assert.equal(gAmbRetry.error, "grant_pending");

  // paidCumulativeDeep remains strictly 0 (bonus never counts as paid cash!)
  assert.equal(paidCumulativeDeep("cd_uid_1"), 0);

  const hist = getCheckinHistory("cd_uid_1", { limit: 20 }, { db });
  assert.equal(hist.ok, true);
  assert.equal(hist.withdrawable, false);
  assert.ok(hist.bonus_ledger.some((b) => b.source === "comeback_30d" && b.deep === 2));

  // Unified orders ledger projection includes checkin & bonus rows without exposing numeric user_id
  const unified1 = listBonusLedgerOrdersForUser("cd_uid_1", { db });
  assert.ok(unified1.some((o) => o.method === "checkin_bonus" && /^checkin-\d{4}-\d{2}-\d{2}$/.test(o.id) && o.withdrawable === false));
  assert.ok(unified1.some((o) => o.method === "winback_30d" || o.method === "comeback_30d"));
  assert.ok(unified1.every((o) => !String(o.id).includes(":1:")));
  const unified3 = listBonusLedgerOrdersForUser(3, { db });
  assert.ok(unified3.some((o) => o.method === "community_points" && o.status === "pending" && o.deep === 1 && o.amountUsd === 0.1));

  console.log("checkin.test ok");
} finally {
  closeConsoleAppDb(dbPath);
  fs.rmSync(dir, { recursive: true, force: true });
}
