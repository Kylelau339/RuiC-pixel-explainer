/**
 * Regression checks for the pass wallet audit fixes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-fixes-"));
process.env.CD_PASS_ENABLED = "1";
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_ENGINE_PATH = path.join(tmp, "pass-engine.json");
process.env.opcpay_pass_api_key = "test-pass-placeholder";
process.env.CD_NEWAPI_DB_PATH = path.join(tmp, "none.db");
process.env.CD_UPSTREAM_CHANNELS_STATUS = path.join(tmp, "channels.json");
delete process.env.CD_NEWAPI_ADMIN_TOKEN;
process.env.CD_NEWAPI_BASE = "http://127.0.0.1:1";

const wallet = await import("./pass-wallet.js");
const settle = await import("./pass-settle.js");
const store = await import("./pass-store.js");
const ledger = await import("./pass-usage-ledger.js");
const config = await import("./pass-engine-config.js");
const pool = await import("./pass-pool.js");
const { estimateInputTokens } = await import("./pass-admit.js");
const { handlePassInternal, secretMatches } = await import("./pass-internal.js");
const { meterUserPass } = await import("./pass-meter.js");
const { grantPass } = await import("./pass-admin-ops.js");
const { createPassService } = await import("./pass-service.js");
const { tokenOwnedBy } = await import("./pass-token-identity.js");
const { prunePassLedgers, writeActivePassSnapshot } = await import("./pass-maintenance.js");

const holdsFile = path.join(tmp, "pass-wallet-holds.json");
const readHolds = () => JSON.parse(fs.readFileSync(holdsFile, "utf8"));
const now = () => Math.floor(Date.now() / 1000);

function fakeWallet(id, quota = 100_000) {
  const w = { quota, credits: [], debits: [], logs: [], adjust: [] };
  w.deps = {
    hasAdmin: () => true,
    getUser: async () => ({ id, username: `u${id}`, quota: w.quota }),
    credit: async (_id, q) => {
      w.quota += q;
      w.credits.push(q);
      return { ok: true };
    },
    debit: async (_id, deep) => {
      const q = Math.round(deep * 50_000);
      w.quota -= q;
      w.debits.push(q);
      w.adjust.push({ id: `adj${w.adjust.length}`, type: 3, created_at: now(), other: { op: { action: "user.quota_subtract", params: { quota: q } } } });
      return { ok: true };
    },
    listLogs: async () => ({ ok: true, items: w.logs }),
    listQuotaLogs: async () => ({ ok: true, items: w.adjust }),
  };
  return w;
}
const log = (id, extra = {}) => ({ id, model_name: "deepseek-v4.1-flash", prompt_tokens: 10, completion_tokens: 5, quota: 40, created_at: now(), ...extra });

// P5: the hold is on disk before quota is credited.
{
  const w = fakeWallet(201, 0);
  const credit = w.deps.credit;
  let onDisk = false;
  w.deps.credit = async (id, q) => {
    onDisk = Boolean(readHolds().holds.fix_persist);
    return credit(id, q);
  };
  await wallet.preparePassWallet({ leaseId: "fix_persist", userId: "201", officialMicroUsd: 1_000_000, model: "deepseek-v4.1-flash-eco" }, w.deps);
  assert.equal(onDisk, true);

  // P4: request id picks the right log even with identical token counts.
  w.logs = [log(1, { request_id: "other", quota: 99 }), log(2, { request_id: "mine", quota: 40 })];
  const r = await wallet.settlePassWallet("fix_persist", { prompt_tokens: 10, completion_tokens: 5, request_id: "mine" }, w.deps);
  assert.equal(r.credited_quota, 40);
  assert.deepEqual(readHolds().holds.fix_persist.claimed_log_ids, ["2"]);
}

// P4: an estimated hold does not claim a later PAYG log.
{
  const w = fakeWallet(202);
  await wallet.preparePassWallet({ leaseId: "fix_est", userId: "202", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash" }, w.deps);
  const finished = new Date(Date.now() - 120_000).toISOString();
  const h = readHolds();
  h.holds.fix_est.at = new Date(Date.now() - 180_000).toISOString();
  fs.writeFileSync(holdsFile, JSON.stringify(h));
  w.logs = [log(3)];
  const r = await wallet.settlePassWallet("fix_est", { prompt_tokens: 10, completion_tokens: 4, estimated: true, finished_at: finished }, w.deps);
  assert.equal(r.ok, true);
  assert.equal(r.credited_quota, 0);
  assert.deepEqual(w.credits, []);
}

// P4: a request id with no matching log waits instead of taking another log.
{
  const w = fakeWallet(203);
  await wallet.preparePassWallet({ leaseId: "fix_rid", userId: "203", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash" }, w.deps);
  w.logs = [log(4, { request_id: "someone" })];
  const r = await wallet.settlePassWallet("fix_rid", { prompt_tokens: 10, completion_tokens: 5, request_id: "wanted" }, w.deps);
  assert.equal(r.reason, "consume_log_pending");
  w.logs.push(log(5, { request_id: "wanted", quota: 0 }));
  const again = await wallet.settlePassWallet("fix_rid", { prompt_tokens: 10, completion_tokens: 5 }, w.deps);
  assert.equal(again.ok, true);
  assert.equal(again.credited_quota, 0);
}

// P5: a debit that landed before a crash is not repeated.
{
  const w = fakeWallet(204, 0);
  await wallet.preparePassWallet({ leaseId: "fix_debit", userId: "204", officialMicroUsd: 1_000_000, model: "deepseek-v4.1-flash" }, w.deps);
  const debit = w.deps.debit;
  w.deps.debit = async (...args) => {
    await debit(...args);
    throw new Error("crash");
  };
  const first = await wallet.settlePassWallet("fix_debit", { released: true }, w.deps);
  assert.equal(first.ok, false);
  w.deps.debit = debit;
  const second = await wallet.settlePassWallet("fix_debit", { released: true }, w.deps);
  assert.equal(second.ok, true);
  assert.equal(w.debits.length, 1);
  assert.equal(w.quota, 0);
}

// A failed hold credit is not confirmed by another credit, and a landed one is.
{
  const addLog = (id, quota) => ({ id, type: 3, created_at: now(), other: { op: { action: "user.quota_add", params: { quota } } } });
  const need = 500_000;
  const cases = [
    { name: "older same-amount credit", prior: true, move: () => {}, landed: false },
    { name: "unrelated top-up during the credit", move: (w) => { w.quota += need * 2; w.adjust.push(addLog("topup", need * 2)); }, own: need * 2, landed: false },
    { name: "landed with its log", prior: true, move: (w) => { w.quota += need; w.adjust.push(addLog("mine", need)); }, landed: true },
    { name: "older same-amount credit logged late", move: (w) => { w.adjust.push(addLog("late", need)); }, landed: false },
    { name: "landed while an older top-up is logged late", move: (w) => { w.quota += need; w.adjust.push(addLog("late", need * 3)); }, own: need, landed: false },
    { name: "older top-up logged late plus a new top-up", move: (w) => { w.quota += need * 2; w.adjust.push(addLog("late", need), addLog("topup", need * 2)); }, own: need * 2, landed: false },
    { name: "mixed late and new top-ups of other sizes", move: (w) => { w.quota += need * 4; w.adjust.push(addLog("late", need * 3), addLog("topup", need * 4)); }, own: need * 4, landed: false },
    { name: "new top-up not logged yet", move: (w) => { w.quota += need * 2; }, own: need * 2, landed: false },
    { name: "landed before its log", prior: true, move: (w) => { w.quota += need; }, landed: true },
  ];
  for (const [i, c] of cases.entries()) {
    const w = fakeWallet(220 + i, 0);
    if (c.prior) w.adjust.push(addLog("old", need));
    w.deps.credit = async () => {
      c.move(w);
      return { ok: false, error: "timeout" };
    };
    const leaseId = `fix_credit_${i}`;
    const r = await wallet.preparePassWallet({ leaseId, userId: String(220 + i), officialMicroUsd: 1_000_000, model: "deepseek-v4.1-flash" }, w.deps);
    assert.equal(r.ok, c.landed, c.name);
    await wallet.settlePassWallet(leaseId, { released: true }, w.deps);
    assert.equal(readHolds().holds[leaseId].settled, true, c.name);
    assert.equal(w.quota, c.own || 0, c.name);
    assert.equal(w.debits.length, c.landed ? 1 : 0, c.name);
  }

  // An unreadable balance keeps the hold open until the outcome is known.
  const w = fakeWallet(230, 0);
  const getUser = w.deps.getUser;
  let down = false;
  w.deps.getUser = async (...a) => (down ? null : getUser(...a));
  w.deps.credit = async () => {
    w.quota += need;
    down = true;
    return { ok: false, error: "timeout" };
  };
  const r = await wallet.preparePassWallet({ leaseId: "fix_credit_unknown", userId: "230", officialMicroUsd: 1_000_000 }, w.deps);
  assert.equal(r.ok, false);
  assert.equal(readHolds().holds.fix_credit_unknown.settled, false);
  down = false;
  await wallet.settlePassWallet("fix_credit_unknown", { released: true }, w.deps);
  assert.equal(readHolds().holds.fix_credit_unknown.settled, true);
  assert.equal(w.quota, 0);
}

// Per-user locks: one slow user does not block another user's PAYG admission.
{
  const w = fakeWallet(205);
  let unblock;
  const gate = new Promise((r) => (unblock = r));
  const slow = wallet.preparePassWallet({ leaseId: "fix_slow", userId: "205", officialMicroUsd: 50_000 }, { ...w.deps, getUser: async () => (await gate, { id: 205, quota: 100_000 }) });
  const other = await Promise.race([wallet.beginPaygAdmission("cd_uid_206"), new Promise((r) => setTimeout(() => r(null), 500))]);
  assert.equal(other?.ok, true);
  wallet.endPaygAdmission(other.leaseId);
  unblock();
  await slow;
  await wallet.settlePassWallet("fix_slow", { released: true }, w.deps);
}

// Free-card rebates skip pass usage.
assert.ok(wallet.passClaimedLogIds().has("2"));

// plan_id from the proxy is recorded.
{
  const r = await settle.settlePassRequest({ lease_id: "fix_plan", userId: "cd_uid_207", plan_id: "day_std", model: "deepseek-v4.1-flash", prompt_tokens: 10, completion_tokens: 2 }, { settleWallet: async () => ({ ok: true, credited_quota: 0 }) });
  assert.equal(r.usage.planId, "day_std");
}

// Input estimation covers system prompts, tools, and tool calls.
{
  const base = estimateInputTokens({ messages: [{ role: "user", content: "abcd" }] });
  assert.equal(estimateInputTokens({ system: "x".repeat(400), messages: [{ role: "user", content: "abcd" }] }), base + 100);
  assert.ok(estimateInputTokens({ messages: [{ role: "assistant", tool_calls: [{ function: { arguments: "y".repeat(400) } }] }] }) >= 100);
  assert.ok(estimateInputTokens({ tools: [{ name: "z".repeat(400) }] }) >= 100);
  assert.ok(estimateInputTokens({ contents: [{ parts: [{ text: "q".repeat(400) }] }] }) >= 100);
}

// Pool budget follows each channel's tier and scans run in the background.
{
  const cfg = config.readPassEngineConfig();
  assert.deepEqual(Object.entries(cfg.pool.channels).map(([id, c]) => [id, c.tier, c.credits_7d, c.credits_5h]), [
    ["1", "plus", 20, null], ["2", "plus", 20, null], ["4", "go", 15, 5], ["5", "go", 15, 5], ["6", "go", 15, 5],
  ]);
  assert.equal(config.poolBudget(cfg), 85, "2 Go Plus and 3 Go accounts");
  assert.equal(config.poolBudget(cfg, "5h"), 15, "only Go accounts have a 5-hour window");
  assert.equal(config.poolBudget({ ...cfg, pool: { ...cfg.pool, total_7d_credits_usd: 500 } }), 500);
  const t = Date.now();
  const sample = { id: 1, created_at: Math.floor(t / 1000) - 60, model_name: "deepseek-v4.1-flash", prompt_tokens: 1_000_000, completion_tokens: 0 };
  const listLogs = async ({ startTimestamp, endTimestamp }) => ({ ok: true, items: sample.created_at >= startTimestamp && sample.created_at <= endTimestamp ? [sample] : [] });
  await pool.refreshPoolLogs(cfg, t, { listLogs });
  const state = await pool.refreshPoolLogs(cfg, t + 1000, { listLogs });
  const total = [...state.buckets.values()].reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 0.3 * 0.42) < 1e-9, "overlap is not double counted");
  pool.resetPoolCache();
  fs.rmSync(pool.poolScanPath());
}

// Kimi logs cost the Kimi multiplier even though their name ends in -eco.
{
  const { codingCreditsFromLog } = await import("./route-mix.js");
  const { multiplierForModel } = await import("./pass-cost.js");
  const cfg = config.readPassEngineConfig();
  const kimi = codingCreditsFromLog({ model_name: "deepseek-v4.1-flash", prompt_tokens: 1_000_000, other: { admin_info: { cd_upstream_model: "kimi-k3.2-flash-eco", cd_requested_model: "kimi-k3.2-flash" } } }, cfg);
  assert.equal(kimi.bucket, "kimi");
  assert.equal(kimi.multiplier, 0.42);
  const eco = codingCreditsFromLog({ model_name: "deepseek-v4.1-flash", prompt_tokens: 1_000_000, other: { response_model: { requested_model: "deepseek-v4.1-flash-eco" } } }, { ...cfg, multipliers: { ...cfg.multipliers, eco_served_by_1214: false } });
  assert.equal(eco.bucket, "eco");
  assert.equal(eco.multiplier, cfg.multipliers.eco);
  assert.equal(multiplierForModel("kimi-k3.2-flash-eco", cfg), 0.42);
}

// Files saved before tiers were per channel take the seeded channel map. Admin choices stay.
{
  const cfg = config.defaultPassEngineConfig();
  const pool = (over) => config.validatePassEngineConfig({ ...cfg, pool: { ...cfg.pool, ...over } }).config.pool;
  const legacy = pool({ plan: "plus", accounts: 5, window_7d_credits_usd: 74, window_5h_credits_usd: 18 });
  assert.equal(legacy.channels["4"].tier, "go");
  assert.equal(legacy.plan, undefined);
  assert.equal(legacy.accounts, undefined);
  assert.equal(pool({ channels: { 7: { tier: "pro" } } }).channels["7"].credits_7d, 45);
  assert.equal(pool({ channels: { 7: { tier: "plus", credits_7d: 30, credits_5h: 9 } } }).channels["7"].credits_5h, null, "Plus has no 5-hour window");
  assert.equal(pool({ channels: { 7: { tier: "go", credits_7d: 12 } } }).channels["7"].credits_7d, 12);
  assert.equal(config.validatePassEngineConfig({ ...cfg, pool: { ...cfg.pool, channels: { x: { tier: "go" } } } }).ok, false);
  assert.equal(pool({ total_7d_credits_usd: 85 }).total_7d_credits_usd, 85);
}

// The budget follows the enabled Coding Plan channels and their tiers unless an admin sets a total.
{
  const cfg = config.readPassEngineConfig();
  const channels = [
    { id: 1, provider: "od", state: "active", status: 1 },
    { id: 2, provider: "od", state: "exhausted", status: 3 },
    { id: 3, provider: "od", state: "manual_disabled", status: 2 },
    { id: 4, provider: "od", state: "active", status: 1 },
    { id: 5, provider: "other", state: "active", status: 1 },
    { id: 6, provider: "od", state: "active", status: 1, tag: "cd-kimi-1" },
    { id: 7, provider: "od", state: "active", status: 1 },
  ];
  const snapshot = (list, at = new Date().toISOString()) => fs.writeFileSync(process.env.CD_UPSTREAM_CHANNELS_STATUS, JSON.stringify({ ok: true, at, channels: list }));
  snapshot(channels);
  assert.equal(config.poolBudget(cfg), 50, "Plus 20 + Go 15 + unknown channel as Go 15");
  assert.equal(config.poolBudget(cfg, "5h"), 10);

  // Usage of an account outside the budget does not reduce it. Unknown channels count.
  process.env.CD_NEWAPI_ADMIN_TOKEN = "test";
  // As in the running sidecar, the timer owns refreshes and reads never start one.
  pool.startPoolRefresh();
  await pool.refreshPoolLogs();
  pool.resetPoolCache();
  const t = Date.now();
  const log = (id, channel) => ({ id, channel, created_at: Math.floor(t / 1000) - 60, model_name: "deepseek-v4.1-flash", prompt_tokens: 10_000_000, completion_tokens: 0 });
  const items = [log(1, 1), log(2, 2), log(3, 6), log(4, undefined), log(5, 4)];
  const listLogs = async ({ startTimestamp, endTimestamp }) => ({ ok: true, items: items.filter((l) => l.created_at >= startTimestamp && l.created_at <= endTimestamp) });
  await pool.refreshPoolLogs(cfg, t, { listLogs });
  const each = 3 * 0.42;
  const remaining = async (c, at = t) => (await pool.sharedPoolState(c, at, [])).window_7d.remaining_credits_usd;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} vs ${b}`);
  const auto = await pool.sharedPoolState(cfg, t, []);
  assert.equal(auto.accounts, 3);
  assert.deepEqual(auto.account_tiers, { plus: 1, go: 2 });
  assert.equal(auto.budget_source, "channels");
  near(auto.window_7d.remaining_credits_usd, 50 - 4 * each);
  // A Plus account is active, so the 5-hour window shows Go usage only and never blocks.
  assert.equal(auto.window_5h.applies, false);
  assert.equal(auto.window_5h.budget_credits_usd, 10);
  near(auto.window_5h.burned_credits_usd, each);
  near(await remaining({ ...cfg, pool: { ...cfg.pool, total_7d_credits_usd: 50 } }), 50 - 5 * each);
  const total5h = await pool.sharedPoolState({ ...cfg, pool: { ...cfg.pool, total_5h_credits_usd: 50 } }, t, []);
  assert.equal(total5h.window_5h.applies, true);
  near(total5h.window_5h.remaining_credits_usd, 50 - 5 * each);
  near(total5h.window_7d.remaining_credits_usd, 50 - 4 * each);

  // With only Go accounts active, the 5-hour window applies.
  snapshot(channels.map((c) => (c.id === 1 || c.id === 6 ? { ...c, state: "exhausted", status: 3 } : c)));
  const goOnly = await pool.sharedPoolState(cfg, t, []);
  assert.equal(goOnly.accounts, 2);
  assert.equal(goOnly.window_7d.budget_credits_usd, 30);
  assert.equal(goOnly.window_5h.applies, true);
  near(goOnly.window_5h.burned_credits_usd, 2 * each);
  snapshot(channels);

  snapshot(channels.map((c) => ({ ...c, state: "exhausted", status: 3 })));
  assert.equal((await pool.sharedPoolState(cfg, t, [])).pass_blocked, true, "no enabled account");
  snapshot(channels, new Date(t - 25 * 3600_000).toISOString());
  const stale = await pool.sharedPoolState(cfg, t, []);
  assert.equal(stale.budget_source, "default", "old snapshot");
  assert.equal(stale.window_7d.budget_credits_usd, 85);
  fs.rmSync(process.env.CD_UPSTREAM_CHANNELS_STATUS);

  // A restart continues from the saved scan, however old, until its first refresh finishes.
  const later = t + 60 * 60_000;
  assert.equal((await pool.sharedPoolState(cfg, later, [])).pass_blocked, true, "stale while running");
  pool.resetPoolCache();
  const resumed = await pool.sharedPoolState(cfg, later, []);
  assert.equal(resumed.burn_status, "ok");
  assert.equal(resumed.pass_blocked, false);
  near(resumed.window_7d.remaining_credits_usd, 85 - 5 * each);

  // The first refresh after the gap adds only new logs, including late ones in the overlap.
  items.push(log(6, 1));
  const scanned = [];
  await pool.refreshPoolLogs(cfg, later, { listLogs: async (q) => (scanned.push(q.startTimestamp), listLogs(q)) });
  assert.ok(Math.min(...scanned) * 1000 >= t - 11 * 60_000, "incremental after a restart");
  near(await remaining(cfg, later), 85 - 6 * each);

  // A failed first refresh falls back to the normal stale limit.
  pool.resetPoolCache();
  assert.equal((await pool.sharedPoolState(cfg, later + 3600_000, [])).burn_status, "ok");
  await pool.refreshPoolLogs(cfg, later + 3600_000, { listLogs: async () => ({ ok: false, reason: "down" }) }).catch(() => {});
  assert.equal((await pool.sharedPoolState(cfg, later + 3600_000, [])).pass_blocked, true);

  // Unreadable or week-old scans are ignored.
  pool.resetPoolCache();
  assert.equal((await pool.sharedPoolState(cfg, t + 8 * 86400_000, [])).pass_blocked, true);
  fs.writeFileSync(pool.poolScanPath(), "{broken");
  pool.resetPoolCache();
  assert.equal((await pool.sharedPoolState(cfg, t, [])).pass_blocked, true);
  pool.resetPoolCache();
  fs.rmSync(pool.poolScanPath());
  delete process.env.CD_NEWAPI_ADMIN_TOKEN;
}

// Passes stay off while CD_PASS_ENABLED is unset, even with the pass key present.
{
  const { passConfigured } = await import("./pass-config.js");
  const saved = process.env.CD_PASS_ENABLED;
  delete process.env.CD_PASS_ENABLED;
  assert.equal(passConfigured(), false);
  process.env.CD_PASS_ENABLED = "yes";
  assert.equal(passConfigured(), true);
  process.env.CD_PASS_ENABLED = saved;
}
// meterUserPass keeps a concurrent pause.
{
  const userId = "cd_uid_208";
  store.saveEntitlement({ id: "m1", userId, redeemKey: "m1", planId: "day_std", validFrom: new Date(Date.now() - 1000).toISOString(), validUntil: new Date(Date.now() + 3600_000).toISOString() });
  await meterUserPass(userId, {
    readUsage: async () => {
      store.saveEntitlement({ ...store.listEntitlements(userId)[0], paused: true });
      return { ok: true, requests: 3 };
    },
  });
  const row = store.listEntitlements(userId)[0];
  assert.equal(row.paused, true);
  assert.equal(row.usageUsed, 3);
}

// Admin grants queue behind a running card.
{
  const userId = "cd_uid_209";
  const until = new Date(Date.now() + 3600_000).toISOString();
  store.saveEntitlement({ id: "g1", userId, redeemKey: "g1", cardId: "c1", planId: "day_std", validFrom: new Date(Date.now() - 1000).toISOString(), validUntil: until });
  const granted = grantPass({ userId, planId: "day_fast", actor: "test" }).entitlement;
  assert.equal(granted.queued, true);
  assert.equal(granted.validFrom, until);
  assert.equal(store.latestEntitlement(userId).id, "g1");
  assert.ok(writeActivePassSnapshot()["209"]);
}

// Repeated console refreshes reuse one recovery pass.
{
  let queries = 0;
  const client = {
    capabilities: async () => ({ capabilities: { purchase_entry: true, entitlement_query: true, consumption: true, transaction_query: true } }),
    transactionQuery: async () => (queries++, { status: "PENDING" }),
    access: async () => ({ remaining: 0 }),
  };
  const userId = "cd_uid_210";
  store.savePassIntent({ userId, idempotencyKey: "pending1", skuId: "x", createdAt: new Date().toISOString(), status: "READY", paid: false });
  const service = createPassService({ client, readUsage: async () => ({ ok: false }) });
  await service.recoverUser(userId, { throttle: true });
  await service.pocket(userId);
  await service.accessFor(userId);
  await service.entitlement(userId);
  assert.equal(queries, 1);
}

// Corrupt ledgers fail loudly.
{
  const file = path.join(tmp, "pass-cards.json");
  const prior = fs.existsSync(file) ? fs.readFileSync(file) : null;
  fs.writeFileSync(file, "{broken");
  assert.throws(() => store.listPassCards(), (e) => e.code === "pass_ledger_corrupt");
  if (prior) fs.writeFileSync(file, prior);
  else fs.unlinkSync(file);
}

// An append interrupted before or after the last byte keeps the usage ledger readable.
{
  const file = ledger.usageLedgerPath();
  ledger.appendUsage({ leaseId: "torn_a", userId: "cd_uid_211" });
  fs.truncateSync(file, fs.statSync(file).size - 1);
  ledger.appendUsage({ leaseId: "torn_b", userId: "cd_uid_211" });
  fs.appendFileSync(file, '{"leaseId":"torn_c"');
  ledger.appendUsage({ leaseId: "torn_d", userId: "cd_uid_211" });
  assert.deepEqual(ledger.userUsageRows("cd_uid_211").map((r) => r.leaseId), ["torn_a", "torn_b", "torn_d"]);
  assert.equal(fs.readFileSync(file, "utf8").trim().split("\n").every((l) => JSON.parse(l)), true);
}

// Pruning drops old settled data.
{
  ledger.appendUsage({ leaseId: "old", userId: "cd_uid_1", at: new Date(Date.now() - 60 * 86400_000).toISOString() });
  const out = prunePassLedgers(Date.now() + 8 * 86400_000);
  assert.ok(out.usage >= 1);
  assert.ok(out.wallet >= 1);
  assert.equal(ledger.latestUsageForLease("old"), null);
}

assert.equal(secretMatches("abc", "abc"), true);
assert.equal(secretMatches("abd", "abc"), false);
assert.equal(secretMatches("", "abc"), false);

// P2 over HTTP: a client that disconnects during admission releases its lease.
{
  const server = http.createServer((req, res) => {
    handlePassInternal(req, res, new URL(req.url, "http://x"), {
      send: (_q, s, status, body) => {
        s.writeHead(status, { "content-type": "application/json" });
        s.end(JSON.stringify(body));
      },
      readJson: async (q) => {
        let raw = "";
        for await (const c of q) raw += c;
        return JSON.parse(raw || "{}");
      },
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
  const ok = await post("/internal/pass/admit", { user_id: 300, payg_lease_id: "payg_http" });
  assert.equal(ok.billing, "payg");
  assert.equal(ok.payg_lease_id, "payg_http");
  await post("/internal/pass/release", { lease_id: "payg_http" });
  const late = await post("/internal/pass/admit", { user_id: 300, payg_lease_id: "payg_http" });
  assert.equal(late.error, "pass_released");
  server.close();
}

// P1 fallback: the user's own New API session proves ownership.
{
  const api = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (data) => res.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/api/user/self") return send({ id: 400 });
    if (url.pathname === "/api/token/search") return send({ items: [{ id: 1, user_id: 400, key: "own****" }] });
    if (url.pathname === "/api/token/1/key") return send({ key: "ownkey" });
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  process.env.CD_NEWAPI_BASE = `http://127.0.0.1:${api.address().port}`;
  process.env.CD_ROUTING_PROXY_URL = "http://127.0.0.1:1";
  assert.equal(await tokenOwnedBy("sk-ownkey", "cd_uid_400", { accessToken: "t" }), true);
  assert.equal(await tokenOwnedBy("sk-other", "cd_uid_400", { accessToken: "t" }), false);
  assert.equal(await tokenOwnedBy("sk-ownkey", "cd_uid_401", { accessToken: "t" }), false);
  api.close();
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("pass-fixes ok");
