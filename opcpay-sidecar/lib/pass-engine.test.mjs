/**
 * Pass engine: shared pool, admit fallback, soft cap, hot reload, slots.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-engine-"));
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
const { preparePassWallet, settlePassWallet } = await import("./pass-wallet.js");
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
assert.equal(eco.multiplier, 0.27);
assert.ok(Math.abs(flash.credits - 0.3 * 0.42) < 1e-9);
assert.ok(Math.abs(eco.credits - 0.3 * 0.27) < 1e-9);

const agg = aggregateConsumeLogs([flashLog, ecoLog]);
const expected = 0.3 * 0.42 + 0.3 * 0.27;
assert.ok(Math.abs(agg.totals.est_burn_usd - expected) < 1e-6);
assert.ok(Math.abs(agg.totals.shared_remaining_credits_usd - (74 - expected)) < 1e-3);
assert.equal(agg.models[0].pack_credit_usd, agg.models[1].pack_credit_usd);

const seeded = readPassEngineConfig();
assert.equal(seeded.plans.filter((p) => p.kind === "day" && p.published).length, 0);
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

const fallback = await admitPassRequest(
  { userId: "cd_uid_9", billingMode: "auto", payload: { messages: [] } },
  { prepareWallet: wallet }
);
assert.equal(fallback.billing, "payg");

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
  logBurn: { ok: true, burn7: usdToMicro(74), burn5: 0 },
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

const passOnlyMissing = await admitPassRequest({
  userId: null,
  tokenKey: "pass-only-key",
  billingMode: "pass_only",
  payload: { messages: [{ role: "user", content: "hi" }] },
});
assert.equal(passOnlyMissing.billing, "reject");
assert.equal(passOnlyMissing.error, "pass_required");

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

console.log("pass-engine ok");
