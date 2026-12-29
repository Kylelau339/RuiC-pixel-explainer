/**
 * Pass engine: shared pool, admit fallback, soft cap, hot reload, slots.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-engine-"));
process.env.CD_PASS_ENABLED = "1";
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_ENGINE_PATH = path.join(tmp, "pass-engine.json");

const { aggregateConsumeLogs, codingCreditsFromLog } = await import("./route-mix.js");
const {
  readPassEngineConfig,
  writePassEngineConfig,
  defaultPassEngineConfig,
} = await import("./pass-engine-config.js");
const { saveEntitlement } = await import("./pass-store.js");
const { admitPassRequest } = await import("./pass-admit.js");
const { appendUsage } = await import("./pass-usage-ledger.js");
const { acquirePassSlot, releasePassSlot, passSlotCount, resetPassSlots } = await import("./pass-slots.js");
const { usdToMicro } = await import("./pass-cost.js");
const {
  preparePassWallet,
  settlePassWallet,
  reconcilePassWalletHolds,
  beginPaygAdmission,
  endPaygAdmission,
  openPassHoldForUser,
  forgetStalePaygLeases,
} = await import("./pass-wallet.js");
const { estimateInputTokens } = await import("./pass-admit.js");

const flashLog = {
  type: 2,
  model_name: "deepseek-v4.1-flash",
  prompt_tokens: 1_000_000,
  completion_tokens: 0,
  other: { cache_tokens: 0 },
};
const ecoLog = {
  type: 2,
  model_name: "deepseek-v4.1-flash-eco",
  prompt_tokens: 1_000_000,
  completion_tokens: 0,
  other: { cache_tokens: 0 },
};

const flash = codingCreditsFromLog(flashLog);
const eco = codingCreditsFromLog(ecoLog);
assert.equal(flash.multiplier, 0.42);
assert.equal(eco.multiplier, 0.27, "eco is charged at the Eco rate once Eco traffic reaches Eco");
const ownEco = codingCreditsFromLog(ecoLog, {
  ...readPassEngineConfig(),
  multipliers: { ...readPassEngineConfig().multipliers, eco_served_by_1214: false },
});
assert.equal(ownEco.multiplier, 0.27);
assert.ok(Math.abs(flash.credits - 0.3 * 0.42) < 1e-9);
assert.ok(Math.abs(eco.credits - 0.3 * 0.27) < 1e-9);

const agg = aggregateConsumeLogs([flashLog, ecoLog]);
const expected = 0.3 * 0.42 + 0.3 * 0.27;
assert.ok(Math.abs(agg.totals.est_burn_usd - expected) < 1e-6);
assert.ok(Math.abs(agg.totals.shared_remaining_credits_usd - (85 - expected)) < 1e-3);
assert.equal(agg.models[0].pack_credit_usd, agg.models[1].pack_credit_usd);
assert.ok(agg.models[0].est_burn_usd !== agg.models[1].est_burn_usd);

const seeded = readPassEngineConfig();
assert.deepEqual(seeded.plans.filter((p) => p.published).map((p) => p.id), ["day_std", "day_fast"]);
assert.equal(seeded.plans.find((p) => p.id === "day_lite").price_cny, 3.9);
assert.equal(seeded.plans.find((p) => p.id === "day_fast").hard_usd, 40);

const wallet = async () => ({ ok: true, waived: true });

saveEntitlement({
  id: "ent_payg",
  userId: "cd_uid_8",
  redeemKey: "r8",
  planId: "day_std",
  validFrom: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 3600_000).toISOString(),
});

const passFirst = await admitPassRequest(
  { userId: "cd_uid_8", billingMode: "auto", payload: { messages: [{ role: "user", content: "hi" }] } },
  { prepareWallet: wallet }
);
assert.equal(passFirst.billing, "pass");
assert.equal(passFirst.route, "eco");
assert.equal(passFirst.http_status, 200);
releasePassSlot(passFirst.lease_id);

let billedHoldModel = null;
const billedAdmit = await admitPassRequest(
  {
    userId: "cd_uid_8",
    billingMode: "auto",
    billingModel: "text-embedding-3-small",
    payload: { model: "text-embedding-3-small", input: "hello" },
  },
  {
    prepareWallet: async (input) => {
      billedHoldModel = input.model;
      return { ok: true, waived: true };
    },
  }
);
assert.equal(billedAdmit.billing, "pass");
assert.equal(billedHoldModel, "text-embedding-3-small");
assert.equal(billedAdmit.model, passFirst.model);
releasePassSlot(billedAdmit.lease_id);

const fallback = await admitPassRequest(
  { userId: "cd_uid_9", billingMode: "auto", payload: { messages: [] } },
  { prepareWallet: wallet }
);
assert.equal(fallback.billing, "payg");
endPaygAdmission(fallback.payg_lease_id);

saveEntitlement({
  id: "ent_unmapped",
  userId: "cd_uid_11",
  redeemKey: "r11",
  skuId: "sku_unmapped",
  validFrom: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 3600_000).toISOString(),
});
const unmapped = await admitPassRequest(
  { userId: "cd_uid_11", billingMode: "auto", payload: { messages: [{ role: "user", content: "hi" }] } },
  { prepareWallet: wallet }
);
assert.equal(unmapped.billing, "reject");
assert.equal(unmapped.error, "pass_plan_missing");

const { keyFingerprint } = await import("./pass-billing-mode.js");
assert.equal(keyFingerprint("sk-abc"), keyFingerprint("abc"));
assert.equal(keyFingerprint("  sk-abc  "), keyFingerprint("abc"));

const { sharedPoolState } = await import("./pass-pool.js");
const blockedPool = await sharedPoolState(readPassEngineConfig(), Date.now(), [], {
  logBurn: { ok: true, burn7: usdToMicro(85), burn5: 0 },
});
assert.equal(blockedPool.pass_blocked, true);
assert.equal(blockedPool.spill_to_api_wallet, false);

const { writePassEngineConfig: writeCfg } = await import("./pass-engine-config.js");
assert.throws(() => writeCfg({ plans: [] }, "test"), /invalid_pass_config/);

const { expirePassSlots, acquirePassSlot: acquireAgain } = await import("./pass-slots.js");
resetPassSlots();
assert.equal(acquireAgain({ leaseId: "ttl", userId: "cd_uid_8", limit: 1 }).ok, true);
expirePassSlots(Date.now() + 16 * 60_000);
assert.equal(passSlotCount("cd_uid_8"), 1);
expirePassSlots(Date.now() + 24 * 60 * 60_000 + 1000);
assert.equal(passSlotCount("cd_uid_8"), 0);
resetPassSlots();

appendUsage({
  userId: "cd_uid_8",
  official_micro_usd: usdToMicro(13),
  upstream_micro_usd: usdToMicro(13) * 0.27,
  prompt_tokens: 1000,
  cache_tokens: 100,
  route: "eco",
});
const slowed = await admitPassRequest(
  { userId: "cd_uid_8", billingMode: "auto", payload: { messages: [{ role: "user", content: "again" }] } },
  { prepareWallet: wallet }
);
assert.equal(slowed.billing, "pass");
assert.equal(slowed.http_status, 200);
assert.equal(slowed.soft_crossed, true);
assert.equal(slowed.tok_s, 20);
releasePassSlot(slowed.lease_id);

saveEntitlement({
  id: "ent_fast",
  userId: "cd_uid_10",
  redeemKey: "r10",
  planId: "day_fast",
  validFrom: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 3600_000).toISOString(),
});
appendUsage({
  userId: "cd_uid_10",
  official_micro_usd: usdToMicro(16),
  upstream_micro_usd: 1,
  prompt_tokens: 1000,
  cache_tokens: 10,
  route: "fast",
});
const switched = await admitPassRequest(
  { userId: "cd_uid_10", billingMode: "auto", payload: { messages: [{ role: "user", content: "fast" }] } },
  { prepareWallet: wallet }
);
assert.equal(switched.http_status, 200);
assert.equal(switched.route, "eco");
assert.notEqual(switched.http_status, 429);
releasePassSlot(switched.lease_id);

resetPassSlots();
const firstSlot = acquirePassSlot({ leaseId: "a", userId: "cd_uid_8", limit: 1 });
assert.equal(firstSlot.ok, true);
const blocked = acquirePassSlot({ leaseId: "b", userId: "cd_uid_8", limit: 1 });
assert.equal(blocked.ok, false);
releasePassSlot("a");
assert.equal(passSlotCount("cd_uid_8"), 0);

const before = readPassEngineConfig();
const next = defaultPassEngineConfig();
next.multipliers.flash_1214 = 0.5;
next.plans = before.plans.map((plan) =>
  plan.id === "day_std" ? { ...plan, tok_s: 11, soft_tok_s: 7 } : plan
);
writePassEngineConfig(next, "test");
const reloaded = readPassEngineConfig();
assert.equal(reloaded.multipliers.flash_1214, 0.5);
assert.equal(codingCreditsFromLog(flashLog).multiplier, 0.5);
appendUsage({
  userId: "cd_uid_8",
  official_micro_usd: usdToMicro(1),
  upstream_micro_usd: 1,
  prompt_tokens: 10,
  cache_tokens: 1,
  route: "eco",
});
const afterEdit = await admitPassRequest(
  { userId: "cd_uid_8", billingMode: "auto", payload: { messages: [{ role: "user", content: "edit" }] } },
  { prepareWallet: wallet }
);
assert.equal(afterEdit.tok_s, 7);
releasePassSlot(afterEdit.lease_id);

assert.equal(
  estimateInputTokens({ input: "abcd".repeat(10), instructions: "efgh" }),
  11
);

const credited = [];
await preparePassWallet(
  { leaseId: "lease_wallet", userId: "12", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  {
    hasAdmin: () => true,
    getUser: async () => ({ id: 12, username: "pat", quota: 80_000 }),
    credit: async () => ({ ok: true }),
  }
);
const walletSettle = await settlePassWallet(
  "lease_wallet",
  { prompt_tokens: 10, completion_tokens: 4 },
  {
    hasAdmin: () => true,
    listLogs: async () => ({
      ok: true,
      items: [
        {
          id: 1,
          model_name: "deepseek-v4.1-flash",
          prompt_tokens: 900,
          completion_tokens: 40,
          quota: 5000,
          created_at: Math.floor(Date.now() / 1000),
        },
        {
          id: 2,
          model_name: "deepseek-v4.1-flash-eco",
          prompt_tokens: 10,
          completion_tokens: 4,
          quota: 120,
          created_at: Math.floor(Date.now() / 1000),
        },
      ],
    }),
    credit: async (_id, quota) => {
      credited.push(quota);
      return { ok: true };
    },
    debit: async () => ({ ok: true }),
  }
);
assert.equal(walletSettle.ok, true);
assert.deepEqual(credited, [120]);

const mapped = defaultPassEngineConfig();
mapped.plans = mapped.plans.map((plan) => (plan.id === "day_lite" ? { ...plan, sku_id: "sku_day_lite" } : plan));
writePassEngineConfig(mapped, "test");
assert.equal(readPassEngineConfig().plans.find((plan) => plan.id === "day_lite").sku_id, "sku_day_lite");

await preparePassWallet(
  { leaseId: "hold_payg_block", userId: "12", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  {
    hasAdmin: () => true,
    getUser: async () => ({ id: 12, username: "pat", quota: 80_000 }),
    credit: async () => ({ ok: true }),
  }
);
const paygDuringHold = await admitPassRequest({
  userId: "cd_uid_12",
  billingMode: "payg_only",
  payload: { messages: [{ role: "user", content: "hi" }] },
});
assert.equal(paygDuringHold.billing, "reject");
assert.equal(paygDuringHold.error, "pass_hold_open");
await settlePassWallet("hold_payg_block", { prompt_tokens: 0, completion_tokens: 0 }, {
  hasAdmin: () => true,
  getUser: async () => ({ id: 12, username: "pat", quota: 80_000 }),
  credit: async () => ({ ok: true }),
  debit: async () => ({ ok: true }),
  listLogs: async () => ({ ok: true, items: [] }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
});

const passOnlyMissing = await admitPassRequest({
  userId: null,
  tokenKey: "pass-only-key",
  billingMode: "pass_only",
  payload: { messages: [{ role: "user", content: "hi" }] },
});
assert.equal(passOnlyMissing.billing, "reject");
assert.equal(passOnlyMissing.error, "pass_required");

const savedAdmin = process.env.CD_NEWAPI_ADMIN_TOKEN;
const savedNewApi = process.env.NEW_API_TOKEN;
delete process.env.CD_NEWAPI_ADMIN_TOKEN;
delete process.env.NEW_API_TOKEN;
saveEntitlement({
  id: "ent_no_admin",
  userId: "cd_uid_77",
  redeemKey: "r77",
  planId: "day_std",
  validFrom: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 3600_000).toISOString(),
});
const missingAdmin = await admitPassRequest({
  userId: "cd_uid_77",
  billingMode: "auto",
  payload: { messages: [{ role: "user", content: "hi" }] },
});
assert.equal(missingAdmin.billing, "reject");
assert.equal(missingAdmin.error, "pass_billing_unavailable");
if (savedAdmin == null) delete process.env.CD_NEWAPI_ADMIN_TOKEN;
else process.env.CD_NEWAPI_ADMIN_TOKEN = savedAdmin;
if (savedNewApi == null) delete process.env.NEW_API_TOKEN;
else process.env.NEW_API_TOKEN = savedNewApi;

let balance = 10;
const credits = [];
const debits = [];
const walletDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 44, username: "lee", quota: balance }),
  credit: async (_id, quota) => {
    balance += quota;
    credits.push(quota);
    return { ok: true };
  },
  debit: async (_id, deep) => {
    const quota = Math.round(deep * 50000);
    if (balance < quota) return { ok: false };
    balance -= quota;
    debits.push(quota);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 9,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 20,
        completion_tokens: 5,
        quota: 30,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
};
await preparePassWallet(
  { leaseId: "hold_a", userId: "44", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  walletDeps
);
await preparePassWallet(
  { leaseId: "hold_b", userId: "44", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  walletDeps
);
const firstHold = await settlePassWallet("hold_a", { prompt_tokens: 20, completion_tokens: 5 }, walletDeps);
assert.equal(firstHold.ok, true);
assert.equal(debits.length, 0);
const secondHold = await settlePassWallet("hold_b", { prompt_tokens: 0, completion_tokens: 0 }, {
  ...walletDeps,
  listLogs: async () => ({ ok: true, items: [] }),
});
assert.equal(secondHold.ok, true);
assert.equal(debits.length, 1);
assert.ok(balance < 100);

let twinBalance = 100_000;
const twinCredits = [];
const twinLogs = [
  {
    id: 31,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 12,
    completion_tokens: 3,
    quota: 25,
    created_at: Math.floor(Date.now() / 1000),
  },
  {
    id: 32,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 12,
    completion_tokens: 3,
    quota: 25,
    created_at: Math.floor(Date.now() / 1000) + 1,
  },
];
const twinDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 61, username: "twin", quota: twinBalance }),
  credit: async (_id, quota) => {
    twinBalance += quota;
    twinCredits.push(quota);
    return { ok: true };
  },
  debit: async (_id, deep) => {
    const quota = Math.round(deep * 50000);
    if (twinBalance < quota) return { ok: false };
    twinBalance -= quota;
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: twinLogs }),
};
await preparePassWallet(
  { leaseId: "hold_twin_a", userId: "61", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  twinDeps
);
await preparePassWallet(
  { leaseId: "hold_twin_b", userId: "61", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  twinDeps
);
assert.equal((await settlePassWallet("hold_twin_a", { prompt_tokens: 12, completion_tokens: 3 }, twinDeps)).ok, true);
assert.equal((await settlePassWallet("hold_twin_b", { prompt_tokens: 12, completion_tokens: 3 }, twinDeps)).ok, true);
assert.deepEqual(twinCredits, [25, 25]);

const mixedCredits = [];
const mixedDeps = {
  ...twinDeps,
  getUser: async () => ({ id: 62, username: "mix", quota: 100_000 }),
  credit: async (_id, quota) => {
    mixedCredits.push(quota);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [
      { ...twinLogs[0], id: 41, quota: 25 },
      { ...twinLogs[1], id: 42, quota: 80 },
    ],
  }),
};
await preparePassWallet(
  { leaseId: "hold_mix", userId: "62", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  mixedDeps
);
const mixed = await settlePassWallet("hold_mix", { prompt_tokens: 12, completion_tokens: 3 }, mixedDeps);
assert.equal(mixed.ok, false);
assert.equal(mixed.reason, "consume_log_ambiguous");
assert.deepEqual(mixedCredits, []);

let retryBalance = 20;
const retryCredits = [];
let releaseAttempts = 0;
const retryDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 63, username: "retry", quota: retryBalance }),
  credit: async (_id, quota) => {
    retryBalance += quota;
    retryCredits.push(quota);
    return { ok: true };
  },
  debit: async (_id, deep) => {
    releaseAttempts += 1;
    if (releaseAttempts === 1) return { ok: false };
    const quota = Math.round(deep * 50000);
    if (retryBalance < quota) return { ok: false };
    retryBalance -= quota;
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 51,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 9,
        completion_tokens: 2,
        quota: 40,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
};
await preparePassWallet(
  { leaseId: "hold_retry", userId: "63", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  retryDeps
);
const firstRetry = await settlePassWallet("hold_retry", { prompt_tokens: 9, completion_tokens: 2 }, retryDeps);
assert.equal(firstRetry.ok, false);
retryBalance = Math.max(0, retryBalance - 15);
const secondRetry = await settlePassWallet("hold_retry", { prompt_tokens: 9, completion_tokens: 2 }, retryDeps);
assert.equal(secondRetry.ok, true);
assert.deepEqual(retryCredits.filter((quota) => quota === 40), [40]);

let lowBalance = 0;
const lowDebits = [];
const lowDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 64, username: "low", quota: lowBalance }),
  credit: async (_id, quota) => {
    lowBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    const quota = Math.round(deep * 50000);
    if (lowBalance < quota) return { ok: false };
    lowBalance -= quota;
    lowDebits.push(quota);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 61,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 8,
        completion_tokens: 2,
        quota: 40,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
};
await preparePassWallet(
  { leaseId: "hold_low", userId: "64", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  lowDeps
);
lowBalance = 15;
const lowSettle = await settlePassWallet("hold_low", { prompt_tokens: 8, completion_tokens: 2 }, lowDeps);
assert.equal(lowSettle.ok, true);
assert.deepEqual(lowDebits, [55]);
assert.equal(lowBalance, 0);

const expiredCredits = [];
const expiredDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 65, username: "exp", quota: 100_000 }),
  credit: async (_id, quota) => {
    expiredCredits.push(quota);
    return { ok: true };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 71,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 30,
        completion_tokens: 6,
        quota: 70,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
};
await preparePassWallet(
  { leaseId: "hold_expired", userId: "65", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  expiredDeps
);
const holdsFile = path.join(tmp, "pass-wallet-holds.json");
const holds = JSON.parse(fs.readFileSync(holdsFile, "utf8"));
holds.holds.hold_expired.at = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString();
fs.writeFileSync(holdsFile, JSON.stringify(holds));
await reconcilePassWalletHolds(expiredDeps);
assert.deepEqual(expiredCredits, []);
assert.equal(JSON.parse(fs.readFileSync(holdsFile, "utf8")).holds.hold_expired.settled, true);

const recoveredCredits = [];
let recoveredBalance = 100_000;
const recoveredDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 66, username: "rec", quota: recoveredBalance }),
  credit: async (_id, quota) => {
    recoveredBalance += quota;
    recoveredCredits.push(quota);
    return { ok: true };
  },
  debit: async (_id, deep) => {
    recoveredBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 81,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 14,
        completion_tokens: 3,
        quota: 44,
        created_at: Math.floor((Date.now() - 2 * 24 * 60 * 60_000 + 60_000) / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_recovered", userId: "66", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  recoveredDeps
);
const recoveredHolds = JSON.parse(fs.readFileSync(holdsFile, "utf8"));
recoveredHolds.holds.hold_recovered.at = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString();
fs.writeFileSync(holdsFile, JSON.stringify(recoveredHolds));
await reconcilePassWalletHolds(recoveredDeps);
assert.deepEqual(recoveredCredits, []);
assert.equal(JSON.parse(fs.readFileSync(holdsFile, "utf8")).holds.hold_recovered.settled, true);

let crashBalance = 100_000;
let crashCredits = 0;
const crashDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 67, username: "crash", quota: crashBalance }),
  credit: async (_id, quota) => {
    crashCredits += 1;
    if (crashCredits === 1) throw new Error("credit crashed");
    crashBalance += quota;
    return { ok: true };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 91,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 6,
        completion_tokens: 1,
        quota: 18,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_crash", userId: "67", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  crashDeps
);
const crashed = await settlePassWallet("hold_crash", { prompt_tokens: 6, completion_tokens: 1 }, crashDeps);
assert.equal(crashed.ok, false);
const crashRetry = await settlePassWallet("hold_crash", { prompt_tokens: 6, completion_tokens: 1 }, crashDeps);
assert.equal(crashRetry.ok, true);
assert.equal(crashCredits, 2);
assert.equal(crashBalance, 100_018);

let landedCredits = 0;
const landedDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 68, username: "landed", quota: 100_000 }),
  credit: async () => {
    landedCredits += 1;
    return { ok: true };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 92,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 6,
        completion_tokens: 1,
        quota: 18,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({
    ok: true,
    items: landedCredits
      ? [
          {
            id: 501,
            type: 3,
            content: "管理员增加用户额度 18 quota points",
            quota: 18,
            created_at: Math.floor(Date.now() / 1000),
          },
        ]
      : [],
  }),
};
await preparePassWallet(
  { leaseId: "hold_landed", userId: "68", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  landedDeps
);
const landedHolds = JSON.parse(fs.readFileSync(holdsFile, "utf8"));
landedHolds.holds.hold_landed.refund_pending = true;
landedHolds.holds.hold_landed.refunded_quota = 18;
landedHolds.holds.hold_landed.claimed_log_ids = ["92"];
landedHolds.holds.hold_landed.usage = { prompt_tokens: 6, completion_tokens: 1, cache_tokens: 0 };
fs.writeFileSync(holdsFile, JSON.stringify(landedHolds));
const refundsFile = path.join(tmp, "pass-wallet-refunds.json");
fs.writeFileSync(
  refundsFile,
  JSON.stringify({
    credits: {
      "hold_landed:92": {
        status: "started",
        apiId: "68",
        quota: 18,
        seen_log_ids: [],
        at: new Date(Date.now() - 1000).toISOString(),
      },
    },
  })
);
landedCredits = 1;
const landedRetry = await settlePassWallet("hold_landed", { prompt_tokens: 6, completion_tokens: 1 }, landedDeps);
assert.equal(landedRetry.ok, true);
assert.equal(landedCredits, 1);

let ownBalance = 100;
const ownDebits = [];
const ownDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 69, username: "own", quota: ownBalance }),
  credit: async (_id, quota) => {
    ownBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    const quota = Math.round(deep * 50000);
    ownDebits.push(quota);
    ownBalance -= quota;
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: [] }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_own", userId: "69", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  ownDeps
);
ownBalance = 80;
const ownSettle = await settlePassWallet("hold_own", { prompt_tokens: 0, completion_tokens: 0 }, ownDeps);
assert.equal(ownSettle.ok, true);
assert.deepEqual(ownDebits, []);
assert.equal(ownBalance, 80);

let pairBalanceA = 100_000;
let pairBalanceB = 100_000;
const pairDeps = (id, username, balanceRef) => ({
  hasAdmin: () => true,
  getUser: async () => ({ id, username, quota: balanceRef() }),
  credit: async (_id, quota) => {
    if (id === 70) pairBalanceA += quota;
    else pairBalanceB += quota;
    return { ok: true };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: id === 70 ? 101 : 102,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 4,
        completion_tokens: 1,
        quota: 11,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
});
await preparePassWallet(
  { leaseId: "hold_pair_a", userId: "70", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  pairDeps(70, "pair-a", () => pairBalanceA)
);
await preparePassWallet(
  { leaseId: "hold_pair_b", userId: "71", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  pairDeps(71, "pair-b", () => pairBalanceB)
);
const paired = await Promise.all([
  settlePassWallet("hold_pair_a", { prompt_tokens: 4, completion_tokens: 1 }, pairDeps(70, "pair-a", () => pairBalanceA)),
  settlePassWallet("hold_pair_b", { prompt_tokens: 4, completion_tokens: 1 }, pairDeps(71, "pair-b", () => pairBalanceB)),
]);
assert.equal(paired[0].ok, true);
assert.equal(paired[1].ok, true);
const pairReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
assert.equal(pairReceipts.credits["hold_pair_a:101"].status, "credited");
assert.equal(pairReceipts.credits["hold_pair_b:102"].status, "credited");

assert.equal(mixed.ok, false);
assert.equal(openPassHoldForUser("62"), false);
const paygAfterStuck = await admitPassRequest({
  userId: "cd_uid_62",
  billingMode: "payg_only",
  payload: { messages: [{ role: "user", content: "hi" }] },
});
assert.equal(paygAfterStuck.billing, "payg");
endPaygAdmission(paygAfterStuck.payg_lease_id);

const paygGate = await beginPaygAdmission("88");
assert.equal(paygGate.ok, true);
const blockedHold = await preparePassWallet(
  { leaseId: "hold_race", userId: "88", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  {
    hasAdmin: () => true,
    getUser: async () => ({ id: 88, username: "race", quota: 100_000 }),
    credit: async () => ({ ok: true }),
  }
);
assert.equal(blockedHold.ok, false);
assert.equal(blockedHold.reason, "payg_inflight");
endPaygAdmission(paygGate.leaseId);
await preparePassWallet(
  { leaseId: "hold_race", userId: "88", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  {
    hasAdmin: () => true,
    getUser: async () => ({ id: 88, username: "race", quota: 100_000 }),
    credit: async () => ({ ok: true }),
  }
);
const paygBlocked = await beginPaygAdmission("88");
assert.equal(paygBlocked.ok, false);
assert.equal(paygBlocked.reason, "pass_hold_open");
await settlePassWallet("hold_race", { prompt_tokens: 0, completion_tokens: 0 }, {
  hasAdmin: () => true,
  getUser: async () => ({ id: 88, username: "race", quota: 100_000 }),
  credit: async () => ({ ok: true }),
  debit: async () => ({ ok: true }),
  listLogs: async () => ({ ok: true, items: [] }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
});

let landedFailCredits = 0;
let landedFailBalance = 100_000;
const landedFailLogs = [];
const landedFailDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 89, username: "landfail", quota: landedFailBalance }),
  credit: async (_id, quota) => {
    landedFailCredits += 1;
    landedFailBalance += quota;
    landedFailLogs.push({
      id: 700 + landedFailCredits,
      type: 3,
      content: `管理员增加用户额度 ${quota} quota points`,
      quota,
      created_at: Math.floor(Date.now() / 1000),
    });
    return { ok: false };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 93,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 6,
        completion_tokens: 1,
        quota: 18,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({ ok: true, items: landedFailLogs }),
};
await preparePassWallet(
  { leaseId: "hold_landfail", userId: "89", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  landedFailDeps
);
const landFailSettle = await settlePassWallet(
  "hold_landfail",
  { prompt_tokens: 6, completion_tokens: 1 },
  landedFailDeps
);
assert.equal(landFailSettle.ok, true);
assert.equal(landedFailCredits, 1);
const landFailRetry = await settlePassWallet(
  "hold_landfail",
  { prompt_tokens: 6, completion_tokens: 1 },
  landedFailDeps
);
assert.equal(landFailRetry.ok, true);
assert.equal(landedFailCredits, 1);

let failedReceiptCredits = 0;
const failedReceiptDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 90, username: "failedrcpt", quota: 100_000 }),
  credit: async () => {
    failedReceiptCredits += 1;
    return { ok: true };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 94,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 6,
        completion_tokens: 1,
        quota: 18,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({
    ok: true,
    items: [
      {
        id: 801,
        type: 3,
        content: "管理员增加用户额度 18 quota points",
        quota: 18,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
};
await preparePassWallet(
  { leaseId: "hold_failed_receipt", userId: "90", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  failedReceiptDeps
);
const failedReceiptHolds = JSON.parse(fs.readFileSync(holdsFile, "utf8"));
failedReceiptHolds.holds.hold_failed_receipt.refund_pending = true;
failedReceiptHolds.holds.hold_failed_receipt.refunded_quota = 18;
failedReceiptHolds.holds.hold_failed_receipt.claimed_log_ids = ["94"];
failedReceiptHolds.holds.hold_failed_receipt.usage = { prompt_tokens: 6, completion_tokens: 1, cache_tokens: 0 };
fs.writeFileSync(holdsFile, JSON.stringify(failedReceiptHolds));
fs.writeFileSync(
  refundsFile,
  JSON.stringify({
    credits: {
      "hold_failed_receipt:94": {
        status: "failed",
        apiId: "90",
        quota: 18,
        seen_log_ids: [],
        at: new Date(Date.now() - 1000).toISOString(),
      },
    },
  })
);
const failedReceiptRetry = await settlePassWallet(
  "hold_failed_receipt",
  { prompt_tokens: 6, completion_tokens: 1 },
  failedReceiptDeps
);
assert.equal(failedReceiptRetry.ok, true);
assert.equal(failedReceiptCredits, 0);

const orphanCredits = [];
const orphanDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 91, username: "orphan", quota: 100_000 }),
  credit: async (_id, quota) => {
    orphanCredits.push(quota);
    return { ok: true };
  },
  debit: async () => ({ ok: true }),
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 95,
        model_name: "deepseek-v4.1-flash-eco",
        prompt_tokens: 11,
        completion_tokens: 2,
        quota: 33,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_orphan", userId: "91", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  orphanDeps
);
const orphanHolds = JSON.parse(fs.readFileSync(holdsFile, "utf8"));
orphanHolds.holds.hold_orphan.at = new Date(Date.now() - 20_000).toISOString();
fs.writeFileSync(holdsFile, JSON.stringify(orphanHolds));
assert.equal(openPassHoldForUser("91"), true);
await reconcilePassWalletHolds(orphanDeps);
assert.equal(openPassHoldForUser("91"), true, "a restart waits for the proxy to settle");
orphanHolds.holds.hold_orphan.at = new Date(Date.now() - 3 * 60_000).toISOString();
fs.writeFileSync(holdsFile, JSON.stringify(orphanHolds));
await reconcilePassWalletHolds(orphanDeps);
assert.deepEqual(orphanCredits, [33]);
assert.equal(JSON.parse(fs.readFileSync(holdsFile, "utf8")).holds.hold_orphan.settled, true);
assert.equal(openPassHoldForUser("91"), false);

const { settlePassRequest } = await import("./pass-settle.js");
await preparePassWallet(
  {
    leaseId: "hold_floor",
    userId: "92",
    officialMicroUsd: 50_000,
    model: "deepseek-v4.1-flash-eco",
    inputTokens: 4000,
  },
  {
    hasAdmin: () => true,
    getUser: async () => ({ id: 92, username: "floor", quota: 100_000 }),
    credit: async () => ({ ok: true }),
  }
);
const floored = await settlePassRequest(
  {
    leaseId: "hold_floor",
    userId: "cd_uid_92",
    model: "deepseek-v4.1-flash-eco",
    prompt_tokens: 0,
    completion_tokens: 2,
    estimated: true,
  },
  { settleWallet: async () => ({ ok: true }) }
);
assert.equal(floored.usage.prompt_tokens, 4000);
assert.ok(floored.usage.official_micro_usd > 0);

const { rollingUsage } = await import("./pass-usage-ledger.js");
const embedCap = await settlePassRequest(
  {
    leaseId: "hold_embed_cap",
    userId: "cd_uid_99",
    model: "text-embedding-3-small",
    prompt_tokens: 4,
    completion_tokens: 0,
    non_chat: true,
  },
  { settleWallet: async () => ({ ok: true, credited_quota: 250_000 }) }
);
assert.equal(embedCap.usage.official_micro_usd, 500_000);
assert.equal(rollingUsage("cd_uid_99", "24h").official_micro_usd, 500_000);
assert.equal(rollingUsage("cd_uid_99", "24h").requests, 1);

const chatNamedNonChat = await settlePassRequest(
  {
    leaseId: "hold_chat_named_nonchat",
    userId: "cd_uid_99",
    model: "deepseek-v4.1-flash-eco",
    prompt_tokens: 4,
    completion_tokens: 0,
    non_chat: true,
  },
  { settleWallet: async () => ({ ok: true, credited_quota: 250_000 }) }
);
assert.equal(chatNamedNonChat.usage.official_micro_usd, 500_000);

const chatCap = await settlePassRequest(
  {
    leaseId: "hold_chat_cap",
    userId: "cd_uid_99",
    model: "deepseek-v4.1-flash-eco",
    prompt_tokens: 4,
    completion_tokens: 0,
  },
  { settleWallet: async () => ({ ok: true, credited_quota: 250_000 }) }
);
assert.ok(chatCap.usage.official_micro_usd < 500_000);
assert.equal(rollingUsage("cd_uid_99", "24h").requests, 3);

const { latestUsageForLease } = await import("./pass-usage-ledger.js");
appendUsage({
  leaseId: "hold_cap_retry",
  userId: "cd_uid_99",
  model: "deepseek-v4.1-flash",
  prompt_tokens: 4,
  completion_tokens: 0,
  official_micro_usd: 2,
  upstream_micro_usd: 1,
  non_chat: true,
});
const capRetry = await settlePassRequest(
  { leaseId: "hold_cap_retry", userId: "cd_uid_99", model: "deepseek-v4.1-flash", non_chat: true },
  { settleWallet: async () => ({ ok: true, already: true, credited_quota: 250_000 }) }
);
assert.equal(capRetry.usage.official_micro_usd, 500_000);
assert.equal(latestUsageForLease("hold_cap_retry").official_micro_usd, 500_000);

let pendingBalance = 100;
const pendingDebits = [];
let pendingLogs = [];
const pendingDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 93, username: "pending", quota: pendingBalance }),
  credit: async (_id, quota) => {
    pendingBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    const quota = Math.round(deep * 50000);
    pendingDebits.push(quota);
    pendingBalance -= quota;
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: pendingLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_pending", userId: "93", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  pendingDeps
);
pendingBalance -= 40;
const pendingSettle = await settlePassWallet(
  "hold_pending",
  { prompt_tokens: 8, completion_tokens: 2 },
  pendingDeps
);
assert.equal(pendingSettle.ok, false);
assert.equal(pendingBalance, 100);
assert.equal(openPassHoldForUser("93"), false);
const paygDuringRefund = await beginPaygAdmission("93");
assert.equal(paygDuringRefund.ok, true);
endPaygAdmission(paygDuringRefund.leaseId);
const blockedWhileRefund = await preparePassWallet(
  { leaseId: "hold_pending_next", userId: "93", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  pendingDeps
);
assert.equal(blockedWhileRefund.ok, false);
assert.equal(blockedWhileRefund.reason, "refund_pending");
pendingLogs = [
  {
    id: 9301,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const pendingRetry = await settlePassWallet(
  "hold_pending",
  { prompt_tokens: 8, completion_tokens: 2 },
  pendingDeps
);
assert.equal(pendingRetry.ok, true);
assert.equal(pendingBalance, 100);

let spendBalance = 100;
let spendLogs = [];
const spendDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 93, username: "spend", quota: spendBalance }),
  credit: async (_id, quota) => {
    spendBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    spendBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: spendLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_payg_spend", userId: "304", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  spendDeps
);
spendBalance -= 40;
assert.equal((await settlePassWallet("hold_payg_spend", { prompt_tokens: 8, completion_tokens: 2 }, spendDeps)).ok, false);
assert.equal(spendBalance, 100);
spendBalance -= 15;
spendLogs = [
  {
    id: 9304,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_payg_spend", { prompt_tokens: 8, completion_tokens: 2 }, spendDeps)).ok, true);
assert.equal(spendBalance, 85);

let unackedBalance = 100;
let unackedCredits = 0;
let failUnackedCredit = false;
let unackedQuotaLogs = [];
const unackedLogs = [
  {
    id: 9305,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const unackedDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 305, username: "unacked", quota: unackedBalance }),
  credit: async (_id, quota) => {
    unackedBalance += quota;
    unackedCredits += 1;
    if (failUnackedCredit) return { ok: false };
    return { ok: true };
  },
  debit: async (_id, deep) => {
    unackedBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: unackedLogs }),
  listQuotaLogs: async () => ({ ok: true, items: unackedQuotaLogs }),
};
await preparePassWallet(
  { leaseId: "hold_landed_refund", userId: "305", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  unackedDeps
);
const creditsAfterHold = unackedCredits;
unackedBalance -= 40;
failUnackedCredit = true;
assert.equal((await settlePassWallet("hold_landed_refund", { prompt_tokens: 8, completion_tokens: 2 }, unackedDeps)).ok, false);
assert.equal(unackedCredits, creditsAfterHold + 1);
assert.equal(unackedBalance, 140);
failUnackedCredit = false;
unackedQuotaLogs = [
  {
    id: 8305,
    type: 3,
    content: "管理员增加用户额度 40 quota points",
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_landed_refund", { prompt_tokens: 8, completion_tokens: 2 }, unackedDeps)).ok, true);
assert.equal(unackedCredits, creditsAfterHold + 1);
assert.equal(unackedBalance, 100);

let delayedBalance = 100;
let delayedCredits = 0;
let failDelayedCredit = false;
let delayedQuotaLogs = [];
const delayedLogs = [
  {
    id: 9306,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const delayedDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 306, username: "delayed", quota: delayedBalance }),
  credit: async (_id, quota) => {
    delayedCredits += 1;
    if (failDelayedCredit) return { ok: false };
    delayedBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    delayedBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: delayedLogs }),
  listQuotaLogs: async () => ({ ok: true, items: delayedQuotaLogs }),
};
await preparePassWallet(
  { leaseId: "hold_delayed_refund", userId: "306", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  delayedDeps
);
const delayedCreditsAfterHold = delayedCredits;
delayedBalance -= 40;
failDelayedCredit = true;
assert.equal((await settlePassWallet("hold_delayed_refund", { prompt_tokens: 8, completion_tokens: 2 }, delayedDeps)).ok, false);
assert.equal(delayedCredits, delayedCreditsAfterHold + 1);
assert.equal(delayedBalance, 100);
failDelayedCredit = false;
delayedBalance += 40;
delayedQuotaLogs = [
  {
    id: 8306,
    type: 3,
    content: "管理员增加用户额度 40 quota points",
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_delayed_refund", { prompt_tokens: 8, completion_tokens: 2 }, delayedDeps)).ok, true);
assert.equal(delayedCredits, delayedCreditsAfterHold + 1);
assert.equal(delayedBalance, 100);

function quotaLogsSince(items, query) {
  const start = Number(query?.startTimestamp) || 0;
  return { ok: true, items: items.filter((log) => !log.created_at || Number(log.created_at) >= start) };
}

let lateReleaseBalance = 100;
let lateReleaseCredits = 0;
let failLateReleaseCredit = false;
let lateReleaseLogs = [];
const lateReleaseConsume = [
  {
    id: 9307,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const lateReleaseDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 307, username: "late-release", quota: lateReleaseBalance }),
  credit: async (_id, quota) => {
    lateReleaseCredits += 1;
    if (failLateReleaseCredit) return { ok: false };
    lateReleaseBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    lateReleaseBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: lateReleaseConsume }),
  listQuotaLogs: async (query) => quotaLogsSince(lateReleaseLogs, query),
};
await preparePassWallet(
  { leaseId: "hold_late_release", userId: "307", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  lateReleaseDeps
);
const lateReleaseCreditsAfterHold = lateReleaseCredits;
lateReleaseBalance -= 40;
failLateReleaseCredit = true;
assert.equal((await settlePassWallet("hold_late_release", { prompt_tokens: 8, completion_tokens: 2 }, lateReleaseDeps)).ok, false);
assert.equal(lateReleaseBalance, 100);
lateReleaseBalance += 40;
const lateReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
const lateReceiptKey = Object.keys(lateReceipts.credits).find((key) => key.startsWith("hold_late_release:"));
lateReceipts.credits[lateReceiptKey].at = new Date(Date.now() - 12_000).toISOString();
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(lateReceipts));
lateReleaseLogs = [
  {
    id: 8307,
    type: 3,
    content: "管理员增加用户额度 40 quota points",
    quota: 40,
    created_at: Math.floor(Date.now() / 1000) - 10,
  },
];
failLateReleaseCredit = false;
assert.equal((await settlePassWallet("hold_late_release", { prompt_tokens: 8, completion_tokens: 2 }, lateReleaseDeps)).ok, true);
assert.equal(lateReleaseCredits, lateReleaseCreditsAfterHold + 1);
assert.equal(lateReleaseBalance, 140);

let sameSecondBalance = 100;
let sameSecondCredits = 0;
let sameSecondLogs = [];
const sameSecondConsume = [
  {
    id: 9308,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const sameSecondDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 308, username: "same-second", quota: sameSecondBalance }),
  credit: async (_id, quota) => {
    sameSecondCredits += 1;
    sameSecondBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    sameSecondBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: sameSecondConsume }),
  listQuotaLogs: async (query) => quotaLogsSince(sameSecondLogs, query),
};
await preparePassWallet(
  { leaseId: "hold_same_second", userId: "308", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  sameSecondDeps
);
const sameSecondCreditsAfterHold = sameSecondCredits;
sameSecondBalance = 100;
const sameSecondHolds = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-holds.json"), "utf8"));
const sameSecondReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
sameSecondHolds.holds.hold_same_second.refund_pending = true;
sameSecondHolds.holds.hold_same_second.refunded_quota = 40;
sameSecondHolds.holds.hold_same_second.claimed_log_ids = ["9308"];
sameSecondHolds.holds.hold_same_second.quota_released = true;
sameSecondHolds.holds.hold_same_second.quota_released_at = new Date().toISOString();
sameSecondHolds.holds.hold_same_second.release_adjust_ids = ["8308"];
sameSecondHolds.holds.hold_same_second.request_done = true;
sameSecondHolds.users = sameSecondHolds.users || {};
sameSecondHolds.users["308"] = {
  temporary: 0,
  own: 100,
  last_quota: 100,
  awaiting_refund: true,
  released_balance: 100,
  outstanding_refund: 40,
};
sameSecondHolds.holds.hold_same_second.refund_counted = true;
sameSecondReceipts.credits["hold_same_second:9308"] = {
  status: "failed",
  apiId: "308",
  quota: 40,
  at: new Date().toISOString(),
  seen_log_ids: [],
};
fs.writeFileSync(path.join(tmp, "pass-wallet-holds.json"), JSON.stringify(sameSecondHolds));
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(sameSecondReceipts));
sameSecondLogs = [
  {
    id: 8308,
    type: 3,
    content: "管理员增加用户额度 40 quota points",
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
sameSecondBalance += 40;
assert.equal((await settlePassWallet("hold_same_second", { prompt_tokens: 8, completion_tokens: 2 }, sameSecondDeps)).ok, true);
assert.equal(sameSecondCredits, sameSecondCreditsAfterHold);
assert.equal(sameSecondBalance, 140);

let wrongLogBalance = 100;
let wrongLogItems = [];
const wrongLogConsume = [
  {
    id: 9309,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const wrongLogDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 309, username: "wrong-log", quota: wrongLogBalance }),
  credit: async (_id, quota) => {
    wrongLogBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    wrongLogBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: wrongLogConsume }),
  listQuotaLogs: async (query) => quotaLogsSince(wrongLogItems, query),
};
await preparePassWallet(
  { leaseId: "hold_wrong_log", userId: "309", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  wrongLogDeps
);
wrongLogBalance -= 40;
assert.equal((await settlePassWallet("hold_wrong_log", { prompt_tokens: 8, completion_tokens: 2 }, wrongLogDeps)).ok, true);
assert.equal(wrongLogBalance, 100);
const wrongHolds = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-holds.json"), "utf8"));
const wrongReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
const wrongReceiptKey = Object.keys(wrongReceipts.credits).find((key) => key.startsWith("hold_wrong_log:"));
wrongReceipts.credits[wrongReceiptKey].status = "credited";
delete wrongReceipts.credits[wrongReceiptKey].adjust_log_id;
wrongReceipts.credits[wrongReceiptKey].quota_before = 100;
wrongReceipts.credits[wrongReceiptKey].quota_after = 100;
wrongReceipts.credits[wrongReceiptKey].seen_log_ids = [];
wrongHolds.holds.hold_wrong_log.settled = false;
wrongHolds.holds.hold_wrong_log.refund_credited = false;
wrongHolds.holds.hold_wrong_log.refund_pending = true;
wrongHolds.holds.hold_wrong_log.refund_clawed = false;
wrongHolds.holds.hold_wrong_log.refund_counted = false;
wrongHolds.holds.hold_wrong_log.quota_released = true;
wrongHolds.holds.hold_wrong_log.quota_released_at = new Date().toISOString();
wrongHolds.holds.hold_wrong_log.release_adjust_ids = ["8109"];
wrongHolds.holds.hold_wrong_log.refunded_quota = 40;
wrongHolds.users = wrongHolds.users || {};
wrongHolds.users["309"] = {
  temporary: 0,
  own: 100,
  last_quota: 100,
  awaiting_refund: true,
  released_balance: 100,
  outstanding_refund: 40,
};
fs.writeFileSync(path.join(tmp, "pass-wallet-holds.json"), JSON.stringify(wrongHolds));
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(wrongReceipts));
wrongLogBalance = 140;
wrongLogItems = [
  { id: 8109, type: 3, content: "管理员增加用户额度", created_at: Math.floor(Date.now() / 1000) - 3 },
  {
    id: 8309,
    type: 3,
    content: "管理员增加用户额度 40 quota points",
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_wrong_log", { prompt_tokens: 8, completion_tokens: 2 }, wrongLogDeps)).ok, true);
assert.equal(wrongLogBalance, 100);

let delayedLogBalance = 140;
let delayedLogCredits = 0;
let delayedLogItems = [];
const delayedLogDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 310, username: "delayed-log", quota: delayedLogBalance }),
  credit: async (_id, quota) => {
    delayedLogCredits += 1;
    delayedLogBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    delayedLogBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [{ id: 9310, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }],
  }),
  listQuotaLogs: async (query) => quotaLogsSince(delayedLogItems, query),
};
await preparePassWallet(
  { leaseId: "hold_delayed_log", userId: "310", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  delayedLogDeps
);
const delayedLogCreditsAfterHold = delayedLogCredits;
delayedLogBalance = 140;
const delayedLogHolds = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-holds.json"), "utf8"));
const delayedLogReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
delayedLogHolds.holds.hold_delayed_log.refund_pending = true;
delayedLogHolds.holds.hold_delayed_log.refunded_quota = 40;
delayedLogHolds.holds.hold_delayed_log.claimed_log_ids = ["9310"];
delayedLogHolds.holds.hold_delayed_log.quota_released = true;
delayedLogHolds.holds.hold_delayed_log.quota_released_at = new Date().toISOString();
delayedLogHolds.holds.hold_delayed_log.release_adjust_ids = [];
delayedLogHolds.holds.hold_delayed_log.refund_counted = true;
delayedLogHolds.holds.hold_delayed_log.request_done = true;
delayedLogHolds.users["310"] = {
  temporary: 0,
  own: 140,
  last_quota: 140,
  awaiting_refund: true,
  released_balance: 140,
  outstanding_refund: 40,
};
delayedLogReceipts.credits["hold_delayed_log:9310"] = {
  status: "failed",
  apiId: "310",
  quota: 40,
  quota_before: 100,
  quota_after: 140,
  quota_checked_at: new Date(Date.now() - 1000).toISOString(),
  at: new Date().toISOString(),
  seen_log_ids: [],
};
fs.writeFileSync(path.join(tmp, "pass-wallet-holds.json"), JSON.stringify(delayedLogHolds));
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(delayedLogReceipts));
delayedLogItems = [{
  id: 8310,
  type: 3,
  content: "管理员增加用户额度 40 quota points",
  quota: 40,
  created_at: Math.floor(Date.now() / 1000),
}];
assert.equal((await settlePassWallet("hold_delayed_log", { prompt_tokens: 8, completion_tokens: 2 }, delayedLogDeps)).ok, true);
assert.equal(delayedLogCredits, delayedLogCreditsAfterHold);
assert.equal(delayedLogBalance, 140);

let inflightBalance = 140;
const inflightDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 311, username: "inflight", quota: inflightBalance }),
  credit: async (_id, quota) => {
    inflightBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    inflightBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [{ id: 9311, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }],
  }),
  listQuotaLogs: async () => ({
    ok: true,
    items: [{
      id: 8311,
      type: 3,
      content: "管理员增加用户额度 40 quota points",
      quota: 40,
      created_at: Math.floor(Date.now() / 1000),
    }],
  }),
};
await preparePassWallet(
  { leaseId: "hold_inflight_snapshot", userId: "311", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  inflightDeps
);
inflightBalance = 140;
const inflightHolds = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-holds.json"), "utf8"));
const inflightReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
inflightHolds.holds.hold_inflight_snapshot.refund_pending = true;
inflightHolds.holds.hold_inflight_snapshot.refunded_quota = 40;
inflightHolds.holds.hold_inflight_snapshot.claimed_log_ids = ["9311"];
inflightHolds.holds.hold_inflight_snapshot.quota_released = true;
inflightHolds.holds.hold_inflight_snapshot.quota_released_at = new Date(Date.now() - 2000).toISOString();
inflightHolds.holds.hold_inflight_snapshot.release_adjust_ids = ["8311"];
inflightHolds.holds.hold_inflight_snapshot.refund_counted = true;
inflightHolds.holds.hold_inflight_snapshot.request_done = true;
inflightHolds.users["311"] = {
  temporary: 0,
  own: 100,
  last_quota: 100,
  awaiting_refund: true,
  released_balance: 100,
  outstanding_refund: 40,
};
inflightReceipts.credits["hold_inflight_snapshot:9311"] = {
  status: "failed",
  apiId: "311",
  quota: 40,
  at: new Date(Date.now() - 2000).toISOString(),
  seen_log_ids: [],
};
fs.writeFileSync(path.join(tmp, "pass-wallet-holds.json"), JSON.stringify(inflightHolds));
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(inflightReceipts));
assert.equal((await settlePassWallet("hold_inflight_snapshot", { prompt_tokens: 8, completion_tokens: 2 }, inflightDeps)).ok, true);
assert.equal(inflightBalance, 100);

let boundBalance = 140;
let boundCredits = 0;
const boundDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 312, username: "bound-log", quota: boundBalance }),
  credit: async (_id, quota) => {
    boundCredits += 1;
    boundBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    boundBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [{ id: 9312, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }],
  }),
  listQuotaLogs: async () => ({
    ok: true,
    items: [{
      id: 8412,
      type: 3,
      content: "管理员增加用户额度 40 quota points",
      quota: 40,
      created_at: Math.floor(Date.now() / 1000),
    }],
  }),
};
await preparePassWallet(
  { leaseId: "hold_bound_log", userId: "312", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  boundDeps
);
const boundCreditsAfterHold = boundCredits;
boundBalance = 140;
const boundHolds = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-holds.json"), "utf8"));
const boundReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
boundHolds.holds.hold_bound_log.refund_pending = true;
boundHolds.holds.hold_bound_log.refunded_quota = 40;
boundHolds.holds.hold_bound_log.claimed_log_ids = ["9312"];
boundHolds.holds.hold_bound_log.quota_released = true;
boundHolds.holds.hold_bound_log.quota_released_at = new Date(Date.now() - 2000).toISOString();
boundHolds.holds.hold_bound_log.release_adjust_ids = [];
boundHolds.holds.hold_bound_log.refund_counted = true;
boundHolds.holds.hold_bound_log.request_done = true;
boundHolds.users["312"] = {
  temporary: 0,
  own: 100,
  last_quota: 100,
  awaiting_refund: true,
  released_balance: 100,
  outstanding_refund: 40,
};
boundHolds.holds.hold_sibling = {
  userId: "312",
  apiId: "312",
  settled: false,
  refunded_quota: 40,
  refund_pending: true,
};
boundReceipts.credits["hold_bound_log:9312"] = {
  status: "credited",
  apiId: "312",
  quota: 40,
  at: new Date(Date.now() - 1000).toISOString(),
  seen_log_ids: [],
};
fs.writeFileSync(path.join(tmp, "pass-wallet-holds.json"), JSON.stringify(boundHolds));
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(boundReceipts));
await settlePassWallet("hold_bound_log", { prompt_tokens: 8, completion_tokens: 2 }, boundDeps);
assert.equal(boundCredits, boundCreditsAfterHold);
const boundReceiptAfter = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
assert.equal(boundReceiptAfter.credits["hold_bound_log:9312"].adjust_log_id || null, null);

let siblingBalance = 100;
let siblingFail = false;
let siblingLogs = [];
const siblingDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 313, username: "sibling", quota: siblingBalance }),
  credit: async (_id, quota) => {
    if (siblingFail) return { ok: false };
    siblingBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    siblingBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: siblingLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_sibling_a", userId: "313", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  siblingDeps
);
await preparePassWallet(
  { leaseId: "hold_sibling_b", userId: "313", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  siblingDeps
);
siblingBalance -= 80;
siblingFail = true;
siblingLogs = [
  { id: 9313, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) },
  { id: 9314, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) },
];
assert.equal((await settlePassWallet("hold_sibling_a", { prompt_tokens: 8, completion_tokens: 2 }, siblingDeps)).ok, false);
assert.equal((await settlePassWallet("hold_sibling_b", { prompt_tokens: 8, completion_tokens: 2 }, siblingDeps)).ok, false);
siblingFail = false;
assert.equal((await settlePassWallet("hold_sibling_a", { prompt_tokens: 8, completion_tokens: 2 }, siblingDeps)).ok, true);
assert.equal((await settlePassWallet("hold_sibling_b", { prompt_tokens: 8, completion_tokens: 2 }, siblingDeps)).ok, true);
assert.equal(siblingBalance, 100);

let spendAfterBalance = 100;
let failSpendAfter = false;
let spendAfterQuotaLogs = [];
const spendAfterDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 314, username: "spend-after", quota: spendAfterBalance }),
  credit: async (_id, quota) => {
    if (failSpendAfter) return { ok: false };
    spendAfterBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    spendAfterBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: failSpendAfter || spendAfterQuotaLogs.length
      ? [{ id: 9315, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }]
      : [],
  }),
  listQuotaLogs: async () => ({ ok: true, items: spendAfterQuotaLogs }),
};
await preparePassWallet(
  { leaseId: "hold_spend_after", userId: "314", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  spendAfterDeps
);
spendAfterBalance -= 40;
failSpendAfter = true;
assert.equal((await settlePassWallet("hold_spend_after", { prompt_tokens: 8, completion_tokens: 2 }, spendAfterDeps)).ok, false);
assert.equal(spendAfterBalance, 100);
failSpendAfter = false;
spendAfterBalance += 40;
spendAfterQuotaLogs = [{
  id: 8315,
  type: 3,
  content: "管理员增加用户额度 40 quota points",
  quota: 40,
  created_at: Math.floor(Date.now() / 1000),
}];
spendAfterBalance -= 15;
assert.equal((await settlePassWallet("hold_spend_after", { prompt_tokens: 8, completion_tokens: 2 }, spendAfterDeps)).ok, true);
assert.equal(spendAfterBalance, 85);

let topupBalance = 100;
let failTopup = false;
let topupQuotaLogs = [];
const topupDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 315, username: "topup-after", quota: topupBalance }),
  credit: async (_id, quota) => {
    topupBalance += quota;
    if (failTopup) return { ok: false };
    return { ok: true };
  },
  debit: async (_id, deep) => {
    topupBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [{ id: 9316, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }],
  }),
  listQuotaLogs: async () => ({ ok: true, items: topupQuotaLogs }),
};
await preparePassWallet(
  { leaseId: "hold_topup_after", userId: "315", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  topupDeps
);
topupBalance -= 40;
failTopup = true;
assert.equal((await settlePassWallet("hold_topup_after", { prompt_tokens: 8, completion_tokens: 2 }, topupDeps)).ok, false);
topupQuotaLogs = [{
  id: 8316,
  type: 3,
  content: "管理员增加用户额度 40 quota points",
  quota: 40,
  created_at: Math.floor(Date.now() / 1000),
}];
topupBalance += 40;
failTopup = false;
assert.equal((await settlePassWallet("hold_topup_after", { prompt_tokens: 8, completion_tokens: 2 }, topupDeps)).ok, true);
assert.equal(topupBalance, 140);

let retryLandBalance = 100;
let failRetryLand = false;
let retryLandLogs = [];
const retryLandDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 316, username: "retry-land", quota: retryLandBalance }),
  credit: async (_id, quota) => {
    retryLandBalance += quota;
    if (failRetryLand) return { ok: false };
    return { ok: true };
  },
  debit: async (_id, deep) => {
    retryLandBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [{ id: 9317, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }],
  }),
  listQuotaLogs: async () => ({ ok: true, items: retryLandLogs }),
};
await preparePassWallet(
  { leaseId: "hold_retry_land", userId: "316", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  retryLandDeps
);
retryLandBalance -= 40;
failRetryLand = true;
const retryLandCredit = retryLandDeps.credit;
retryLandDeps.credit = async () => ({ ok: false });
assert.equal((await settlePassWallet("hold_retry_land", { prompt_tokens: 8, completion_tokens: 2 }, retryLandDeps)).ok, false);
assert.equal(retryLandBalance, 100);
retryLandDeps.credit = async (_id, quota) => {
  retryLandBalance += quota;
  retryLandLogs = [{
    id: 8317,
    type: 3,
    content: "管理员增加用户额度 40 quota points",
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  }];
  return { ok: false };
};
assert.equal((await settlePassWallet("hold_retry_land", { prompt_tokens: 8, completion_tokens: 2 }, retryLandDeps)).ok, true);
assert.equal(retryLandBalance, 100);
retryLandDeps.credit = retryLandCredit;

let unreadBalance = 140;
const unreadDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 317, username: "unread-quota", quota: unreadBalance }),
  credit: async (_id, quota) => {
    unreadBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    unreadBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [{ id: 9318, model_name: "deepseek-v4.1-flash-eco", prompt_tokens: 8, completion_tokens: 2, quota: 40, created_at: Math.floor(Date.now() / 1000) }],
  }),
  listQuotaLogs: async () => ({
    ok: true,
    items: [{
      id: 8318,
      type: 3,
      content: "管理员增加用户额度 40 quota points",
      quota: 40,
      created_at: Math.floor(Date.now() / 1000),
    }],
  }),
};
await preparePassWallet(
  { leaseId: "hold_unread_quota", userId: "317", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  unreadDeps
);
unreadBalance = 140;
const unreadHolds = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-holds.json"), "utf8"));
const unreadReceipts = JSON.parse(fs.readFileSync(path.join(tmp, "pass-wallet-refunds.json"), "utf8"));
unreadHolds.holds.hold_unread_quota.refund_pending = true;
unreadHolds.holds.hold_unread_quota.refunded_quota = 40;
unreadHolds.holds.hold_unread_quota.claimed_log_ids = ["9318"];
unreadHolds.holds.hold_unread_quota.quota_released = true;
unreadHolds.holds.hold_unread_quota.quota_released_at = new Date().toISOString();
unreadHolds.holds.hold_unread_quota.release_adjust_ids = [];
unreadHolds.holds.hold_unread_quota.refund_counted = true;
unreadHolds.holds.hold_unread_quota.request_done = true;
unreadHolds.users["317"] = {
  temporary: 0,
  own: 140,
  last_quota: 140,
  awaiting_refund: true,
  released_balance: 140,
  outstanding_refund: 40,
};
unreadReceipts.credits["hold_unread_quota:9318"] = {
  status: "failed",
  apiId: "317",
  quota: 40,
  quota_before: null,
  quota_after: null,
  quota_checked_at: new Date(Date.now() - 1000).toISOString(),
  at: new Date().toISOString(),
  seen_log_ids: [],
};
fs.writeFileSync(path.join(tmp, "pass-wallet-holds.json"), JSON.stringify(unreadHolds));
fs.writeFileSync(path.join(tmp, "pass-wallet-refunds.json"), JSON.stringify(unreadReceipts));
assert.equal((await settlePassWallet("hold_unread_quota", { prompt_tokens: 8, completion_tokens: 2 }, unreadDeps)).ok, true);
assert.equal(unreadBalance, 140);

let releaseBalance = 20;
let releaseFails = true;
const releaseDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 94, username: "release", quota: releaseBalance }),
  credit: async (_id, quota) => {
    releaseBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    if (releaseFails) return { ok: false };
    releaseBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: [] }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_release_fail", userId: "94", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  releaseDeps
);
const failedRelease = await settlePassWallet(
  "hold_release_fail",
  { prompt_tokens: 0, completion_tokens: 0 },
  releaseDeps
);
assert.equal(failedRelease.ok, false);
assert.equal(openPassHoldForUser("94"), true);
const paygWhileReleaseOpen = await beginPaygAdmission("94");
assert.equal(paygWhileReleaseOpen.ok, false);
releaseFails = false;
const releasedRetry = await settlePassWallet(
  "hold_release_fail",
  { prompt_tokens: 0, completion_tokens: 0 },
  releaseDeps
);
assert.equal(releasedRetry.ok, true);
assert.equal(openPassHoldForUser("94"), false);

let embedBalance = 100;
const embedCredits = [];
const embedDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 98, username: "embed", quota: embedBalance }),
  credit: async (_id, quota) => {
    embedBalance += quota;
    embedCredits.push(quota);
    return { ok: true };
  },
  debit: async (_id, deep) => {
    embedBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({
    ok: true,
    items: [
      {
        id: 9801,
        model_name: "text-embedding-3-small",
        prompt_tokens: 4,
        completion_tokens: 0,
        quota: 12,
        created_at: Math.floor(Date.now() / 1000),
      },
    ],
  }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_embed", userId: "98", officialMicroUsd: 50_000, model: "text-embedding-3-small" },
  embedDeps
);
const embedSettle = await settlePassWallet(
  "hold_embed",
  { prompt_tokens: 4, completion_tokens: 0, model: "text-embedding-3-small" },
  embedDeps
);
assert.equal(embedSettle.ok, true);
assert.equal(embedCredits.at(-1), 12);

let overlapBalance = 100;
const overlapCredits = [];
let overlapLogs = [];
const overlapDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 97, username: "overlap", quota: overlapBalance }),
  credit: async (_id, quota) => {
    overlapBalance += quota;
    overlapCredits.push(quota);
    return { ok: true };
  },
  debit: async (_id, deep) => {
    overlapBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: overlapLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_overlap_a", userId: "97", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  overlapDeps
);
await preparePassWallet(
  { leaseId: "hold_overlap_b", userId: "97", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  overlapDeps
);
overlapBalance -= 40;
const overlapAPending = await settlePassWallet(
  "hold_overlap_a",
  { prompt_tokens: 8, completion_tokens: 2 },
  overlapDeps
);
assert.equal(overlapAPending.ok, false);
overlapBalance -= 30;
const overlapBPending = await settlePassWallet(
  "hold_overlap_b",
  { prompt_tokens: 6, completion_tokens: 1 },
  overlapDeps
);
assert.equal(overlapBPending.ok, false);
assert.equal(overlapBalance, 100);
overlapLogs = [
  {
    id: 9701,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
  {
    id: 9702,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 6,
    completion_tokens: 1,
    quota: 30,
    created_at: Math.floor(Date.now() / 1000),
  },
];
const overlapARetry = await settlePassWallet(
  "hold_overlap_a",
  { prompt_tokens: 8, completion_tokens: 2 },
  overlapDeps
);
assert.equal(overlapARetry.ok, true);
assert.equal(overlapBalance, 100);
const blockedOverlap = await preparePassWallet(
  { leaseId: "hold_overlap_next", userId: "97", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  overlapDeps
);
assert.equal(blockedOverlap.ok, false);
assert.equal(blockedOverlap.reason, "refund_pending");
const overlapBRetry = await settlePassWallet(
  "hold_overlap_b",
  { prompt_tokens: 6, completion_tokens: 1 },
  overlapDeps
);
assert.equal(overlapBRetry.ok, true);
assert.deepEqual(overlapCredits.slice(-2), [40, 30]);
assert.equal(overlapBalance, 100);

let gainBalance = 100;
let gainLogs = [];
const gainDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 201, username: "gain", quota: gainBalance }),
  credit: async (_id, quota) => {
    gainBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    gainBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: gainLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_gain_a", userId: "201", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  gainDeps
);
await preparePassWallet(
  { leaseId: "hold_gain_b", userId: "201", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  gainDeps
);
gainBalance -= 40;
await settlePassWallet("hold_gain_a", { prompt_tokens: 8, completion_tokens: 2 }, gainDeps);
gainBalance -= 30;
await settlePassWallet("hold_gain_b", { prompt_tokens: 6, completion_tokens: 1 }, gainDeps);
assert.equal(gainBalance, 100);
gainBalance += 25;
gainLogs = [
  {
    id: 9601,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
  {
    id: 9602,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 6,
    completion_tokens: 1,
    quota: 30,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_gain_a", { prompt_tokens: 8, completion_tokens: 2 }, gainDeps)).ok, true);
assert.equal(gainBalance, 125);
assert.equal((await settlePassWallet("hold_gain_b", { prompt_tokens: 6, completion_tokens: 1 }, gainDeps)).ok, true);
assert.equal(gainBalance, 125);

let earlyBalance = 100;
let earlyLogs = [];
const earlyDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 202, username: "early", quota: earlyBalance }),
  credit: async (_id, quota) => {
    earlyBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep) => {
    earlyBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: earlyLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_early_a", userId: "202", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  earlyDeps
);
await preparePassWallet(
  { leaseId: "hold_early_b", userId: "202", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  earlyDeps
);
earlyBalance -= 40;
earlyLogs = [
  {
    id: 9501,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_early_a", { prompt_tokens: 8, completion_tokens: 2 }, earlyDeps)).ok, true);
earlyBalance -= 30;
assert.equal((await settlePassWallet("hold_early_b", { prompt_tokens: 6, completion_tokens: 1 }, earlyDeps)).ok, false);
assert.equal(earlyBalance, 100);
earlyLogs.push({
  id: 9502,
  model_name: "deepseek-v4.1-flash-eco",
  prompt_tokens: 6,
  completion_tokens: 1,
  quota: 30,
  created_at: Math.floor(Date.now() / 1000),
});
assert.equal((await settlePassWallet("hold_early_b", { prompt_tokens: 6, completion_tokens: 1 }, earlyDeps)).ok, true);
assert.equal(earlyBalance, 100);

let waveBalance = 100;
let waveLogs = [];
let waveFailRelease = false;
const waveDeps = {
  hasAdmin: () => true,
  getUser: async () => ({ id: 203, username: "wave", quota: waveBalance }),
  credit: async (_id, quota) => {
    waveBalance += quota;
    return { ok: true };
  },
  debit: async (_id, deep, reason) => {
    if (waveFailRelease && reason === "pass-hold-release") return { ok: false };
    waveBalance -= Math.round(deep * 50000);
    return { ok: true };
  },
  listLogs: async () => ({ ok: true, items: waveLogs }),
  listQuotaLogs: async () => ({ ok: true, items: [] }),
};
await preparePassWallet(
  { leaseId: "hold_wave_a", userId: "203", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  waveDeps
);
await preparePassWallet(
  { leaseId: "hold_wave_b", userId: "203", officialMicroUsd: 5_000_000, model: "deepseek-v4.1-flash-eco" },
  waveDeps
);
waveBalance -= 30;
assert.equal((await settlePassWallet("hold_wave_b", { prompt_tokens: 6, completion_tokens: 1 }, waveDeps)).ok, false);
waveBalance -= 40;
waveLogs = [
  {
    id: 9401,
    model_name: "deepseek-v4.1-flash-eco",
    prompt_tokens: 8,
    completion_tokens: 2,
    quota: 40,
    created_at: Math.floor(Date.now() / 1000),
  },
];
assert.equal((await settlePassWallet("hold_wave_a", { prompt_tokens: 8, completion_tokens: 2 }, waveDeps)).ok, true);
waveLogs.push({
  id: 9402,
  model_name: "deepseek-v4.1-flash-eco",
  prompt_tokens: 6,
  completion_tokens: 1,
  quota: 30,
  created_at: Math.floor(Date.now() / 1000),
});
waveFailRelease = true;
assert.equal((await settlePassWallet("hold_wave_b", { prompt_tokens: 6, completion_tokens: 1 }, waveDeps)).ok, false);
waveFailRelease = false;
assert.equal((await settlePassWallet("hold_wave_b", { prompt_tokens: 6, completion_tokens: 1 }, waveDeps)).ok, true);
assert.equal(waveBalance, 100);
const waveNext = await preparePassWallet(
  { leaseId: "hold_wave_next", userId: "203", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  waveDeps
);
assert.equal(waveNext.ok, true);

const minted = await beginPaygAdmission("95", "payg_lost_admit");
assert.equal(minted.leaseId, "payg_lost_admit");
assert.equal(endPaygAdmission("payg_lost_admit"), true);
const stale = await beginPaygAdmission("96", "payg_stale");
assert.equal(stale.ok, true);
forgetStalePaygLeases(Date.now() + 25 * 60 * 60_000);
const afterStale = await preparePassWallet(
  { leaseId: "hold_after_stale", userId: "96", officialMicroUsd: 50_000, model: "deepseek-v4.1-flash-eco" },
  {
    hasAdmin: () => true,
    getUser: async () => ({ id: 96, username: "stale", quota: 100_000 }),
    credit: async () => ({ ok: true }),
  }
);
assert.equal(afterStale.ok, true);

console.log("pass-engine ok");
