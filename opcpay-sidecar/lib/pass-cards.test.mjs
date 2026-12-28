/**
 * 卡包 rules. Mock OPCPay client only.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-cards-"));
process.env.CD_PASS_ENABLED = "1";
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_ENGINE_PATH = path.join(tmp, "pass-engine.json");
process.env.opcpay_pass_api_key = "test-pass-placeholder";
delete process.env.CD_PASS_WINDOW_HOURS;

const { createPassService } = await import("./pass-service.js");
const { defaultPassEngineConfig, validatePassEngineConfig, writePassEngineConfig } = await import("./pass-engine-config.js");
const store = await import("./pass-store.js");
const { admitPassRequest } = await import("./pass-admit.js");
const { releasePassSlot } = await import("./pass-slots.js");
const { appendUsage } = await import("./pass-usage-ledger.js");
const { extendPass, revokePass } = await import("./pass-admin-ops.js");
const { buildPassSummary, listAdminPasses, refundAdminCard, userPassSummary } = await import("./pass-admin.js");
const { handlePassHttp } = await import("./pass-routes.js");
const ui = await import("../../internal/cachedeep-web/public/volt/pass-cards.js");

const DAY = 24 * 60 * 60 * 1000;
const config = defaultPassEngineConfig();
config.plans = config.plans.map((plan) => {
  if (plan.id === "day_std") return { ...plan, sku_id: "sku_day", published: true };
  if (plan.id === "month_std") return { ...plan, sku_id: "sku_month", published: true, price_cny: 99 };
  if (plan.id === "day_fast") return { ...plan, sku_id: "sku_pair", published: true };
  return plan;
});
writePassEngineConfig(config, "test");

const product = {
  capability_status: "ENABLED",
  product_name: "CacheDeep 通行證",
  billing_mode: "QUANTITY",
  quota_unit: "COUNT",
  charging_options: [
    { sku_id: "sku_day", display_name: "日卡標準", billing_mode: "QUANTITY", quota_unit: "COUNT", quota_amount: 1, price: "7.90" },
    { sku_id: "sku_month", display_name: "月卡", billing_mode: "QUANTITY", quota_unit: "COUNT", quota_amount: 1, price: "99.00" },
    { sku_id: "sku_pair", display_name: "雙卡", billing_mode: "QUANTITY", quota_unit: "COUNT", quota_amount: 2, price: "15.00" },
  ],
};

function harness() {
  const state = { remaining: 0, tx: {}, consumed: new Map(), consumeCalls: 0, mode: "ok", refundCalls: 0 };
  const client = {
    async capabilities() {
      return {
        capabilities: {
          purchase_entry: true,
          entitlement_query: true,
          consumption: true,
          transaction_query: true,
          refund: false,
          consumption_reversal: false,
        },
      };
    },
    async product() {
      return state.product || product;
    },
    async access() {
      return { remaining: state.remaining, quota_unit: "COUNT" };
    },
    async purchase(input) {
      return { status: "READY", idempotency_key: input.idempotencyKey, purchase_url: "https://example.test/pay" };
    },
    async transactionQuery(input) {
      return { status: state.tx[input.idempotency_key] || "PENDING" };
    },
    async consume(input) {
      state.consumeCalls += 1;
      await new Promise((r) => setTimeout(r, 5));
      if (state.consumed.has(input.idempotencyKey)) return state.consumed.get(input.idempotencyKey);
      if (state.mode === "fail") return { status: "FAILED", confirmed: false, reason_code: "x" };
      if (state.mode === "unknown") return { status: "UNKNOWN", confirmed: false };
      state.remaining -= input.amount;
      const done = { status: "SUCCEEDED", confirmed: true, consumed: input.amount, quota_unit: "COUNT" };
      state.consumed.set(input.idempotencyKey, done);
      if (state.mode === "lost") throw new Error("timeout");
      return done;
    },
    async consumption(_user, key) {
      return state.consumed.get(key) || { status: "UNKNOWN", confirmed: false };
    },
    async refund() {
      state.refundCalls += 1;
      throw new Error("refund must not be called");
    },
  };
  const clock = { ms: Date.parse("2026-12-28T00:00:00Z") };
  const make = () => createPassService({ client, now: () => clock.ms, readUsage: async () => ({ ok: false }) });
  return { state, client, clock, service: make(), make };
}

async function buy(h, userId, key, skuId = "sku_day") {
  await h.service.purchase({ userId, skuId, idempotencyKey: key, callbackURL: "https://cachedeep.com/console" });
  h.state.tx[key] = "PAID";
  h.state.remaining += (h.state.product || product).charging_options.find((o) => o.sku_id === skuId).quota_amount;
  const paid = await h.service.queryTransaction({ userId, idempotencyKey: key, force: true });
  assert.equal(paid.paid, true);
  return store.listPassCards(userId).filter((card) => card.purchaseKey === key);
}

async function admit(userId, nowMs) {
  const res = await admitPassRequest(
    { userId, billingMode: "pass_only", payload: { messages: [{ role: "user", content: "hi" }] } },
    { nowMs, prepareWallet: async () => ({ ok: true, waived: true }), pool: { pass_blocked: false } }
  );
  if (res.lease_id) releasePassSlot(res.lease_id);
  return res;
}

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`fail ${name}`);
    console.error(err);
  }
}

await test("purchase saves an unused card only after payment", async () => {
  const h = harness();
  const userId = "cd_uid_101";
  await h.service.purchase({ userId, skuId: "sku_day", idempotencyKey: "buy_1", callbackURL: "https://cachedeep.com/console" });
  await h.service.queryTransaction({ userId, idempotencyKey: "buy_1", force: true });
  assert.equal(store.listPassCards(userId).length, 0);

  h.state.tx.buy_1 = "PAID";
  h.state.remaining = 1;
  await h.service.queryTransaction({ userId, idempotencyKey: "buy_1", force: true });
  await h.service.queryTransaction({ userId, idempotencyKey: "buy_1", force: true });
  const cards = store.listPassCards(userId);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, "unused");
  assert.equal(cards[0].kind, "day");
  assert.equal(cards[0].planId, "day_std");
  assert.equal(store.listEntitlements(userId).length, 0);
  assert.equal(h.state.consumeCalls, 0);

  const pair = await buy(h, userId, "buy_pair", "sku_pair");
  assert.equal(pair.length, 1);
  assert.equal(pair[0].consumeAmount, 2);
  const shown = await h.service.readProduct();
  assert.equal(shown.product.charging_options.find((o) => o.sku_id === "sku_month").kind, "month");
});

await test("pocket lists unused cards and their time never starts", async () => {
  const h = harness();
  const userId = "cd_uid_102";
  const empty = await h.service.pocket(userId);
  assert.deepEqual(empty.cards, []);
  await buy(h, userId, "buy_d", "sku_day");
  await buy(h, userId, "buy_m", "sku_month");
  h.clock.ms += 90 * DAY;
  const pocket = await h.service.pocket(userId);
  assert.equal(pocket.counts.unused, 2);
  assert.equal(pocket.counts.active, 0);
  assert.equal(pocket.next_is_queued, false);
  for (const card of pocket.cards) {
    assert.equal(card.status, "unused");
    assert.equal(card.valid_from, null);
    assert.equal(card.valid_until, null);
    assert.equal(card.refundable, true);
  }
  const month = pocket.cards.find((c) => c.kind === "month");
  assert.equal(month.window_ms, 30 * DAY);
  assert.equal((await admit(userId, h.clock.ms)).error, "pass_required");
  assert.equal((await h.service.pocket("cd_uid_999")).cards.length, 0);
});

await test("pocket recovers a payment the browser never confirmed", async () => {
  const h = harness();
  h.clock.ms = Date.now();
  const userId = "cd_uid_103";
  await h.service.purchase({ userId, skuId: "sku_day", idempotencyKey: "buy_lost", callbackURL: "https://cachedeep.com/console" });
  h.state.tx.buy_lost = "PAID";
  h.state.remaining = 1;
  const pocket = await h.service.pocket(userId);
  assert.equal(pocket.counts.unused, 1);
});

await test("activation starts the chosen card's window and the server enforces it", async () => {
  const h = harness();
  const userId = "cd_uid_104";
  const [day] = await buy(h, userId, "buy_d", "sku_day");
  const [month] = await buy(h, userId, "buy_m", "sku_month");
  h.clock.ms += 3 * DAY;
  const res = await h.service.activateCard({ userId, cardId: month.id });
  assert.equal(res.already, false);
  assert.equal(res.card.status, "active");
  assert.equal(Date.parse(res.card.valid_from), h.clock.ms);
  assert.equal(Date.parse(res.card.valid_until), h.clock.ms + 30 * DAY);
  assert.equal(res.card.refundable, false);
  assert.equal(store.getPassCard(day.id).state, "unused");
  const decision = await admit(userId, h.clock.ms);
  assert.equal(decision.billing, "pass");
  assert.equal(decision.plan_id, "month_std");
  h.clock.ms += DAY;
  const pocket = await h.service.pocket(userId);
  assert.equal(pocket.cards[0].remaining_ms, 29 * DAY);
  await assert.rejects(
    () => h.service.activateCard({ userId: "cd_uid_105", cardId: day.id }),
    (err) => err.body?.error === "card_not_found"
  );
});

await test("expiry closes the window and marks the card expired", async () => {
  const h = harness();
  const userId = "cd_uid_106";
  const [card] = await buy(h, userId, "buy_e");
  await h.service.activateCard({ userId, cardId: card.id });
  assert.equal((await admit(userId, h.clock.ms + DAY - 1)).billing, "pass");
  h.clock.ms += DAY;
  const pocket = await h.service.pocket(userId);
  assert.equal(pocket.cards[0].status, "expired");
  assert.equal(pocket.cards[0].remaining_ms, 0);
  assert.equal(pocket.counts.expired, 1);
  assert.equal((await admit(userId, h.clock.ms)).error, "pass_required");
  assert.equal((await h.service.gate({ userId })).gate.reason, "expired");
  const again = await h.service.activateCard({ userId, cardId: card.id });
  assert.equal(again.already, true);
  assert.equal(again.card.status, "expired");
  assert.equal(store.listEntitlements(userId).length, 1);
});

await test("double activation opens one window", async () => {
  const h = harness();
  const userId = "cd_uid_107";
  const [card] = await buy(h, userId, "buy_x");
  await buy(h, userId, "buy_y");
  const [a, b] = await Promise.all([
    h.service.activateCard({ userId, cardId: card.id }),
    h.make().activateCard({ userId, cardId: card.id }),
  ]);
  assert.deepEqual([a.already, b.already].sort(), [false, true]);
  assert.equal(a.card.valid_until, b.card.valid_until);
  h.clock.ms += 60_000;
  const refreshed = await h.make().activateCard({ userId, cardId: card.id });
  assert.equal(refreshed.already, true);
  assert.equal(refreshed.card.valid_from, a.card.valid_from);
  assert.equal(store.listEntitlements(userId).length, 1);
  assert.equal(h.state.consumed.size, 1);
  assert.equal(h.state.remaining, 1);
});

await test("a lost consume reply is finished once on retry or refresh", async () => {
  const h = harness();
  const userId = "cd_uid_108";
  const [one] = await buy(h, userId, "buy_l1");
  const [two] = await buy(h, userId, "buy_l2");
  h.state.mode = "lost";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: one.id }), (e) => e.body?.error === "consume_unconfirmed");
  assert.equal(store.listEntitlements(userId).length, 0);
  await assert.rejects(() => h.service.refundCard({ userId, cardId: one.id }), (e) => e.body?.error === "card_activating");
  h.state.mode = "ok";
  const retried = await h.service.activateCard({ userId, cardId: one.id });
  assert.equal(retried.card.status, "active");
  assert.equal(h.state.consumed.size, 1);

  h.state.mode = "lost";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: two.id }), (e) => e.body?.error === "consume_unconfirmed");
  h.state.mode = "ok";
  const pocket = await h.service.pocket(userId);
  assert.equal(pocket.cards.find((c) => c.id === two.id).status, "queued");
  assert.equal(store.listEntitlements(userId).length, 2);
  assert.equal(h.state.consumed.size, 2);
});

await test("a failed consume leaves the card unused", async () => {
  const h = harness();
  const userId = "cd_uid_109";
  const [card] = await buy(h, userId, "buy_f");
  h.state.mode = "fail";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: card.id }), (e) => e.body?.error === "consume_failed");
  assert.equal(store.getPassCard(card.id).state, "unused");
  assert.equal(store.listEntitlements(userId).length, 0);
  h.state.mode = "ok";
  assert.equal((await h.service.activateCard({ userId, cardId: card.id })).card.status, "active");
});

await test("a second card queues behind the running window", async () => {
  const h = harness();
  const userId = "cd_uid_110";
  const [first] = await buy(h, userId, "buy_q1", "sku_day");
  const [second] = await buy(h, userId, "buy_q2", "sku_day");
  const [third] = await buy(h, userId, "buy_q3", "sku_month");
  const start = h.clock.ms;
  await h.service.activateCard({ userId, cardId: first.id });
  h.clock.ms += 60 * 60 * 1000;
  appendUsage({ userId, at: new Date(h.clock.ms).toISOString(), official_micro_usd: 30_000_000, prompt_tokens: 10 });
  assert.equal((await admit(userId, h.clock.ms)).error, "pass_hard_cap");

  const queued = await h.service.activateCard({ userId, cardId: second.id });
  assert.equal(queued.queued, true);
  assert.equal(queued.card.status, "queued");
  assert.equal(Date.parse(queued.card.valid_from), start + DAY);
  assert.equal(Date.parse(queued.card.valid_until), start + 2 * DAY);
  const later = await h.service.activateCard({ userId, cardId: third.id });
  assert.equal(Date.parse(later.card.valid_from), start + 2 * DAY);
  assert.equal(store.latestEntitlement(userId, h.clock.ms).cardId, first.id);
  assert.equal((await admit(userId, h.clock.ms)).error, "pass_hard_cap");

  h.clock.ms = start + DAY;
  const pocket = await h.service.pocket(userId);
  const byId = Object.fromEntries(pocket.cards.map((c) => [c.id, c.status]));
  assert.equal(byId[first.id], "expired");
  assert.equal(byId[second.id], "active");
  assert.equal(byId[third.id], "queued");
  assert.equal((await admit(userId, h.clock.ms)).plan_id, "day_std");
  assert.equal((await admit(userId, start + 2 * DAY)).plan_id, "month_std");
});

await test("admin extend and revoke keep queued cards back to back", async () => {
  const h = harness();
  h.clock.ms = Date.now();
  const userId = "cd_uid_111";
  const [a] = await buy(h, userId, "buy_a1");
  const [b] = await buy(h, userId, "buy_a2");
  await h.service.activateCard({ userId, cardId: a.id });
  await h.service.activateCard({ userId, cardId: b.id });
  const extended = extendPass({ userId, hours: 2, actor: "t" }).entitlement;
  const find = (id) => store.listEntitlements(userId).find((e) => e.cardId === id);
  assert.equal(find(b.id).validFrom, extended.validUntil);
  revokePass({ userId, actor: "t" });
  assert.ok(Date.parse(find(b.id).validFrom) <= Date.now());
  assert.equal(store.latestEntitlement(userId).cardId, b.id);
});

await test("unused cards can be refunded and activated cards cannot", async () => {
  const h = harness();
  const userId = "cd_uid_112";
  const [unused] = await buy(h, userId, "buy_r1");
  const [used] = await buy(h, userId, "buy_r2");
  const [queued] = await buy(h, userId, "buy_r3");
  await h.service.activateCard({ userId, cardId: used.id });
  await h.service.activateCard({ userId, cardId: queued.id });

  const refunded = await refundAdminCard({ userId: "112", cardId: unused.id, actor: "t" });
  assert.equal(refunded.card.status, "refunded");
  assert.equal((await refundAdminCard({ userId: "112", cardId: unused.id, actor: "t" })).already, true);
  await assert.rejects(() => h.service.activateCard({ userId, cardId: unused.id }), (e) => e.body?.error === "card_refunded");
  for (const card of [used, queued]) {
    await assert.rejects(
      () => refundAdminCard({ userId: "112", cardId: card.id, actor: "t" }),
      (e) => e.body?.error === "card_not_refundable"
    );
  }

  h.state.tx.buy_r2 = "REFUNDED";
  await h.service.queryTransaction({ userId, idempotencyKey: "buy_r2", force: true });
  const pocket = await h.service.pocket(userId);
  assert.equal(pocket.cards.find((c) => c.id === used.id).status, "active");
  assert.ok(store.listPassEvents({ userId }).some((e) => e.kind === "refund_after_activation"));

  const [late] = await buy(h, userId, "buy_r4");
  h.state.tx.buy_r4 = "REFUNDED";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: late.id }), (e) => e.body?.error === "card_refunded");
  assert.equal(store.getPassCard(late.id).state, "refunded");
  assert.equal(h.state.refundCalls, 0);
});

await test("admin ledger lists every card state", async () => {
  const h = harness();
  h.clock.ms = Date.now() - 2 * DAY;
  const userId = "cd_uid_115";
  const [old] = await buy(h, userId, "buy_m1");
  await h.service.activateCard({ userId, cardId: old.id });
  h.clock.ms = Date.now() - 1000;
  const [live] = await buy(h, userId, "buy_m2");
  const [next] = await buy(h, userId, "buy_m3");
  await buy(h, userId, "buy_m4");
  const [back] = await buy(h, userId, "buy_m5");
  await h.service.activateCard({ userId, cardId: live.id });
  await h.service.activateCard({ userId, cardId: next.id });
  await refundAdminCard({ userId, cardId: back.id, actor: "t" });
  const cards = listAdminPasses({ user: userId }).passes.flatMap((row) => row.cards);
  assert.deepEqual(cards.map((c) => c.status).sort(), ["active", "expired", "queued", "refunded", "unused"]);
  assert.equal(cards.filter((c) => c.refundable).length, 1);
});

await test("a refund during a pending activation cannot start a new consume", async () => {
  const h = harness();
  const userId = "cd_uid_116";
  const [card] = await buy(h, userId, "buy_p1");
  await buy(h, userId, "buy_p2");
  h.state.mode = "unknown";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: card.id }), (e) => e.body?.error === "consume_unconfirmed");
  h.state.mode = "ok";
  h.state.tx.buy_p1 = "REFUNDED";
  const calls = h.state.consumeCalls;
  const key = store.getPassCard(card.id).consumeKey;
  await assert.rejects(() => h.service.activateCard({ userId, cardId: card.id }), (e) => e.body?.error === "consume_unconfirmed");
  assert.equal(store.getPassCard(card.id).state, "activating");
  h.state.consumed.set(key, { status: "PROCESSING", confirmed: false });
  await h.service.pocket(userId);
  assert.equal(store.getPassCard(card.id).state, "activating");
  const lookup = h.client.consumption;
  h.client.consumption = async () => {
    throw Object.assign(new Error("missing"), { status: 404 });
  };
  await h.service.pocket(userId);
  assert.equal(store.getPassCard(card.id).state, "activating");
  h.client.consumption = lookup;
  h.state.consumed.set(key, { status: "FAILED", confirmed: false });
  await assert.rejects(() => h.service.activateCard({ userId, cardId: card.id }), (e) => e.body?.error === "card_refunded");
  assert.equal(h.state.consumeCalls, calls);
  assert.equal(store.getPassCard(card.id).state, "refunded");
  assert.equal(store.listEntitlements(userId).length, 0);

  const [seen] = await buy(h, userId, "buy_p3");
  h.state.mode = "unknown";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: seen.id }));
  h.state.mode = "ok";
  h.state.tx.buy_p3 = "REFUNDED";
  await h.service.queryTransaction({ userId, idempotencyKey: "buy_p3", force: true });
  await h.service.pocket(userId);
  assert.equal(store.getPassCard(seen.id).state, "activating");
  h.state.consumed.set(store.getPassCard(seen.id).consumeKey, { status: "FAILED", confirmed: false });
  await h.service.pocket(userId);
  assert.equal(store.getPassCard(seen.id).state, "refunded");

  const [spent] = await buy(h, userId, "buy_p4");
  h.state.mode = "lost";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: spent.id }));
  h.state.mode = "ok";
  h.state.tx.buy_p4 = "REFUNDED";
  const done = await h.service.activateCard({ userId, cardId: spent.id });
  assert.equal(done.card.status, "active");
  assert.ok(store.listPassEvents({ userId }).some((e) => e.kind === "refund_after_activation" && e.cardId === spent.id));

  const [slow] = await buy(h, userId, "buy_p5");
  h.state.mode = "unknown";
  await assert.rejects(() => h.service.activateCard({ userId, cardId: slow.id }));
  h.state.mode = "ok";
  h.state.tx.buy_p5 = "REFUNDED";
  await h.service.queryTransaction({ userId, idempotencyKey: "buy_p5", force: true });
  await h.service.pocket(userId);
  assert.equal(store.getPassCard(slow.id).state, "activating");
  h.state.consumed.set(store.getPassCard(slow.id).consumeKey, { status: "SUCCEEDED", confirmed: true, consumed: 1, quota_unit: "COUNT" });
  await h.service.pocket(userId);
  assert.equal(store.getPassCard(slow.id).state, "activated");
  assert.ok(store.listPassEvents({ userId }).some((e) => e.kind === "refund_after_activation" && e.cardId === slow.id));
});

await test("admin sale status follows active, queued, and refunded cards", async () => {
  const h = harness();
  const userId = "cd_uid_117";
  const status = (key) => listAdminPasses({ user: userId }).passes.find((row) => row.purchase_key === key).status;
  h.clock.ms = Date.now() - 1000;
  const [first] = await buy(h, userId, "buy_s1", "sku_pair");
  assert.equal(status("buy_s1"), "paid_unredeemed");
  await h.service.activateCard({ userId, cardId: first.id });
  assert.equal(status("buy_s1"), "active");
  assert.equal(userPassSummary(117).status, "active");
  assert.equal(userPassSummary(117).gate.pass_access, true);

  const [queued] = await buy(h, userId, "buy_s2");
  await h.service.activateCard({ userId, cardId: queued.id });
  assert.equal(status("buy_s2"), "queued");

  const before = buildPassSummary().paid_unredeemed;
  const [voided] = await buy(h, userId, "buy_s3");
  assert.equal(buildPassSummary().paid_unredeemed, before + 1);
  await refundAdminCard({ userId, cardId: voided.id, actor: "t" });
  assert.equal(status("buy_s3"), "refunded");
  assert.equal(buildPassSummary().paid_unredeemed, before);
});

const realProduct = {
  capability_status: "ENABLED",
  product_name: "CacheDeep 通行证",
  billing_mode: "QUANTITY",
  quota_unit: "COUNT",
  charging_options: [
   {
    "billing_mode": "QUANTITY",
    "currency": "CNY",
    "display_name": " A 性价比 - 日卡",
    "entitlement_rule": "QUOTA",
    "plan_id": "PI0806000221840947",
    "price": "9.90",
    "price_version": 1,
    "quota_amount": 1,
    "quota_unit": "COUNT",
    "sku_id": "S0806000221850007"
   },
   {
    "billing_mode": "QUANTITY",
    "currency": "CNY",
    "display_name": "B 开发者高速 - 日卡",
    "entitlement_rule": "QUOTA",
    "plan_id": "PI0806000221840948",
    "price": "19.90",
    "price_version": 1,
    "quota_amount": 2,
    "quota_unit": "COUNT",
    "sku_id": "S0806000221850008"
   }
  ],
};
const [realA, realB] = realProduct.charging_options;

async function withRealMapping(fn) {
  writePassEngineConfig(defaultPassEngineConfig(), "test");
  const h = harness();
  h.state.product = structuredClone(realProduct);
  try {
    await fn(h);
  } finally {
    writePassEngineConfig(config, "test");
  }
}

await test("real OPCPay options are offered with their live names and prices", () =>
  withRealMapping(async (h) => {
    const shown = (await h.service.readProduct()).product.charging_options;
    assert.deepEqual(
      shown.map((o) => [o.sku_id, o.plan_id, o.display_name, o.price, o.kind, o.cards]),
      [
        [realA.sku_id, "day_std", "A 性价比 - 日卡", "9.90", "day", 1],
        [realB.sku_id, "day_fast", "B 开发者高速 - 日卡", "19.90", "day", 1],
      ]
    );
    h.state.product.charging_options[0].price = "10.90";
    assert.equal((await h.service.readPlans())[0].price_cny, 10.9);
    h.state.product.charging_options.pop();
    assert.deepEqual((await h.service.readPlans()).map((p) => p.id), ["day_std"]);
    await assert.rejects(
      () => h.service.purchase({ userId: "cd_uid_120", skuId: realB.sku_id, idempotencyKey: "gone" }),
      (e) => e.body?.error === "unknown_sku"
    );
  })
);

await test("one B purchase issues one B card and activation consumes 2 counts", () =>
  withRealMapping(async (h) => {
    const userId = "cd_uid_121";
    const b = await buy(h, userId, "real_b", realB.sku_id);
    const a = await buy(h, userId, "real_a", realA.sku_id);
    assert.equal(b.length, 1);
    assert.equal(a.length, 1);
    assert.equal(b[0].planId, "day_fast");
    assert.equal(b[0].displayName, "B 开发者高速 - 日卡");
    assert.equal(store.getPassLedger(b[0].passId).grossCny, 19.9);
    assert.equal(h.state.remaining, 3);

    h.state.mode = "lost";
    await assert.rejects(() => h.service.activateCard({ userId, cardId: b[0].id }), (e) => e.body?.error === "consume_unconfirmed");
    h.state.mode = "ok";
    const done = await h.service.activateCard({ userId, cardId: b[0].id });
    assert.equal(done.consumed, 2);
    assert.equal(done.card.plan_id, "day_fast");
    assert.equal(h.state.consumed.size, 1);
    assert.equal(h.state.remaining, 1);
    assert.equal((await admit(userId, h.clock.ms)).plan_id, "day_fast");
    assert.equal((await h.service.activateCard({ userId, cardId: a[0].id })).consumed, 1);
    assert.equal(h.state.remaining, 0);

    const other = "cd_uid_122";
    const [short] = await buy(h, other, "real_short", realB.sku_id);
    h.state.remaining = 1;
    await assert.rejects(() => h.service.activateCard({ userId: other, cardId: short.id }), (e) => e.body?.error === "purchase_required");
    h.state.remaining = 2;
    const retried = await h.service.activateCard({ userId: other, cardId: short.id });
    assert.equal(retried.consumed, 2);
    assert.equal(h.state.remaining, 0);
  })
);

await test("a month card is offered once it exists in OPCPay and is mapped", () =>
  withRealMapping(async (h) => {
    const userId = "cd_uid_123";
    h.state.product.charging_options.push({ ...realA, sku_id: "S_month", display_name: "C 月卡", price: "99.00", quota_amount: 10 });
    assert.equal((await h.service.readPlans()).length, 2);
    await assert.rejects(
      () => h.service.purchase({ userId, skuId: "S_month", idempotencyKey: "early" }),
      (e) => e.body?.error === "plan_not_offered"
    );
    const next = defaultPassEngineConfig();
    next.plans = next.plans.map((p) => (p.id === "month_std" ? { ...p, sku_id: "S_month", published: true } : p));
    writePassEngineConfig(next, "test");
    const month = (await h.service.readPlans()).find((p) => p.id === "month_std");
    assert.deepEqual([month.name, month.kind, month.price_cny, month.window], ["C 月卡", "month", 99, "30d"]);
    const [card] = await buy(h, userId, "real_m", "S_month");
    const done = await h.service.activateCard({ userId, cardId: card.id });
    assert.equal(done.consumed, 10);
    assert.equal(Date.parse(done.card.valid_until) - h.clock.ms, 30 * DAY);

    next.plans = next.plans.map((p) => (p.id === "week_std" ? { ...p, sku_id: "S_month" } : p));
    assert.ok(validatePassEngineConfig(next).errors.includes("sku_id:S_month"));
  })
);

await test("card activation is the only way to open a window", async () => {
  const h = harness();
  const userId = "cd_uid_113";
  const [card] = await buy(h, userId, "buy_old");
  assert.equal(h.service.redeem, undefined);
  await h.service.activateCard({ userId, cardId: card.id });
  assert.equal(store.getPassCard(card.id).state, "activated");
  assert.equal((await h.service.activateCard({ userId, cardId: card.id })).already, true);
});

await test("card routes use the session user only", async () => {
  const call = async (method, pathname, body, session) => {
    let out;
    await handlePassHttp({ method, headers: {} }, {}, new URL(`http://x${pathname}`), pathname, {
      send: (_req, _res, status, payload) => {
        out = { status, payload };
      },
      requireSession: () => session,
      readJson: async () => body,
    });
    return out;
  };
  assert.equal(await call("GET", "/pass/cards", {}, null), undefined);
  const { opcpay } = await import("opcpay");
  const product = opcpay.prototype.product;
  opcpay.prototype.product = async () => {
    throw Object.assign(new Error("down"), { status: 502, body: { error: "upstream_down" } });
  };
  try {
    for (const route of ["/pass/plans", "/pass/product", "/pass/capabilities"]) {
      assert.equal(await call("GET", route, {}, null), undefined);
    }
    const failedPlans = await call("GET", "/pass/plans", {}, { userId: "cd_uid_114" });
    assert.equal(failedPlans.status, 502);
    assert.equal(failedPlans.payload.error, "pass_upstream_unavailable");
  } finally {
    opcpay.prototype.product = product;
  }
  const session = { userId: "cd_uid_114" };
  assert.equal((await call("POST", "/pass/cards/activate", { card_id: "card_1", user_id: "cd_uid_1" }, session)).status, 400);
  assert.equal((await call("POST", "/pass/cards/activate", { card_id: "../x" }, session)).status, 400);
  assert.equal((await call("POST", "/pass/cards/activate", { card_id: "card_missing" }, session)).status, 404);
});

await test("console shows remaining time on the server clock", () => {
  const t = (key, vars) => `${key}:${JSON.stringify(vars)}`;
  assert.deepEqual(ui.durationParts(DAY + 2 * 3600_000), { days: 1, hours: 2, minutes: 0 });
  assert.equal(ui.formatDuration(30_000, t), 'console.pass.dur.m:{"m":1}');
  const offset = ui.clockOffset("2026-12-28T00:00:00Z", Date.parse("2026-12-28T01:00:00Z"));
  const card = { status: "active", valid_until: "2026-12-28T02:00:00Z" };
  assert.equal(ui.remainingMs(card, offset, Date.parse("2026-12-28T01:00:00Z")), 2 * 3600_000);
  assert.equal(ui.pocketStale([card], offset, Date.parse("2026-12-28T03:00:00Z")), true);
});

if (failed) process.exit(1);
console.log("pass-cards tests passed");
