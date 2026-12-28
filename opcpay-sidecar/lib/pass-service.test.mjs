/**
 * Pass count-project rules. Mock client only — no live key, no payment, no consume.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-"));
process.env.CD_PASS_ENABLED = "1";
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_ENGINE_PATH = path.join(tmp, "pass-engine.json");
process.env.opcpay_pass_api_key = "test-pass-placeholder";
delete process.env.CD_PASS_WINDOW_HOURS;

const { windowMsFromOption, passPublicConfig } = await import("./pass-config.js");
const { syncPassCards } = await import("./pass-cards.js");
const { listEntitlements } = await import("./pass-store.js");
const { appendUsage } = await import("./pass-usage-ledger.js");

const activated = new Map();
/** Activate the user's next card, reusing the same card for a repeated key. */
async function activateNext(service, { userId, idempotencyKey }) {
  const memo = `${userId}:${idempotencyKey}`;
  let cardId = activated.get(memo);
  if (!cardId) {
    const card = syncPassCards(userId).find((row) => row.state === "unused" || row.state === "activating");
    cardId = card?.id || "card_missing";
    activated.set(memo, cardId);
  }
  const result = await service.activateCard({ userId, cardId });
  return { ...result, entitlement: listEntitlements(userId).find((row) => row.cardId === cardId) };
}

function spendHardCap(userId, atMs) {
  appendUsage({
    leaseId: `cap_${userId}`,
    userId,
    planId: "day_std",
    official_micro_usd: 25_000_000,
    upstream_micro_usd: 10_000_000,
    at: new Date(atMs).toISOString(),
  });
}
const { createPassService, evaluatePassGate, annotatePassProduct } = await import(
  "./pass-service.js"
);
const { getCreditBalance, listOrders, paidCumulativeDeep } = await import("./store.js");

const { defaultPassEngineConfig, writePassEngineConfig } = await import("./pass-engine-config.js");
const mapped = defaultPassEngineConfig();
mapped.plans = mapped.plans.map((plan) => {
  if (plan.id === "day_std") return { ...plan, sku_id: "sku_live_a", published: true };
  if (plan.id === "day_fast") return { ...plan, sku_id: "sku_live_b", published: true };
  return plan;
});
writePassEngineConfig(mapped, "test");

function caps(overrides = {}) {
  return {
    capabilities: {
      purchase_entry: true,
      entitlement_query: true,
      consumption: true,
      transaction_query: true,
      refund: false,
      consumption_reversal: false,
      ...overrides,
    },
  };
}

function countProduct() {
  return {
    capability_status: "ENABLED",
    product_name: "CacheDeep 通行證",
    billing_mode: "QUANTITY",
    quota_unit: "COUNT",
    charging_options: [
      {
        sku_id: "sku_live_a",
        display_name: "A 性價比 - 日卡",
        billing_mode: "QUANTITY",
        quota_unit: "COUNT",
        quota_amount: 1,
        price: "9.90",
        currency: "CNY",
      },
      {
        sku_id: "sku_live_b",
        display_name: "B 開發者高速 - 日卡",
        billing_mode: "QUANTITY",
        quota_unit: "COUNT",
        quota_amount: 2,
        price: "19.90",
        currency: "CNY",
      },
    ],
  };
}

function mockClient(state) {
  return {
    calls: [],
    async capabilities() {
      this.calls.push("capabilities");
      return state.caps;
    },
    async product() {
      this.calls.push("product");
      return state.product;
    },
    async access() {
      this.calls.push("access");
      if (state.accessHold) await state.accessHold;
      return { remaining: state.remaining, quota_unit: "COUNT", decision: state.remaining > 0 ? "ALLOW" : "PURCHASE_REQUIRED" };
    },
    async purchase(input) {
      this.calls.push(["purchase", input.skuId, input.idempotencyKey]);
      return {
        status: "READY",
        idempotency_key: input.idempotencyKey,
        purchase_url: "https://example.test/pay",
        purchase_qr_code: "https://example.test/qr",
      };
    },
    async transactionQuery(input) {
      const key = input?.idempotency_key || input?.idempotencyKey || "";
      this.calls.push(["transactionQuery", key]);
      const status = (state.txByKey && key && state.txByKey[key]) || state.txStatus;
      return { status, checked_at: "2026-12-21T00:00:00Z" };
    },
    async consume(input) {
      this.calls.push(["consume", input.amount, input.idempotencyKey]);
      state.consumeCount += 1;
      if (state.consumeMode === "unknown") {
        return { status: "UNKNOWN", confirmed: false, idempotency_key: input.idempotencyKey };
      }
      state.remaining = Math.max(0, state.remaining - input.amount);
      state.lastAmount = input.amount;
      return {
        status: "SUCCEEDED",
        confirmed: true,
        consumed: input.amount,
        quota_unit: "COUNT",
        idempotency_key: input.idempotencyKey,
      };
    },
    async consumption(_user, key) {
      this.calls.push(["consumption", key]);
      if (state.consumeCount > 0 && state.consumeMode !== "unknown") {
        return {
          status: "SUCCEEDED",
          confirmed: true,
          consumed: state.lastAmount || 1,
          quota_unit: "COUNT",
          idempotency_key: key,
        };
      }
      return { status: "UNKNOWN", confirmed: false, idempotency_key: key };
    },
    async refund() {
      this.calls.push("refund");
      throw new Error("refund must not be called");
    },
  };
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

await test("usage cap comes from the plan hard cap", () => {
  const cfg = passPublicConfig();
  assert.equal(cfg.usage_cap_source, "plan_hard_cap");
  assert.equal("usage_cap_requests" in cfg, false);
});

await test("window defaults to 24h and honors package hours", () => {
  assert.equal(windowMsFromOption(null), 24 * 60 * 60 * 1000);
  assert.equal(windowMsFromOption({ duration_hours: 12 }), 12 * 60 * 60 * 1000);
});

await test("annotator keeps live prices and drops non-count SKUs", () => {
  const annotated = annotatePassProduct({
    ...countProduct(),
    charging_options: [
      ...countProduct().charging_options,
      {
        sku_id: "point",
        billing_mode: "QUANTITY",
        quota_unit: "POINT",
        quota_amount: 10,
        price: "7.80",
      },
    ],
  });
  assert.equal(annotated.charging_options.length, 2);
  assert.equal(annotated.charging_options[0].price, "9.90");
  assert.equal(annotated.charging_options[1].quota_amount, 2);
});

await test("purchase return is not paid and PAID does not credit Deep", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const client = mockClient(state);
  let nowMs = Date.parse("2026-12-21T00:00:00Z");
  const service = createPassService({ client, now: () => nowMs });
  const bought = await service.purchase({
    userId: "cd_uid_9",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_pending1",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  assert.equal(bought.page_return_is_not_paid, true);
  assert.equal(bought.status, "READY");

  const pending = await service.queryTransaction({
    userId: "cd_uid_9",
    idempotencyKey: "passbuy_pending1",
  });
  assert.equal(pending.status, "PENDING");
  assert.equal(pending.paid, false);

  state.txStatus = "UNKNOWN";
  nowMs += 15_000;
  const unknown = await service.queryTransaction({
    userId: "cd_uid_9",
    idempotencyKey: "passbuy_pending1",
  });
  assert.equal(unknown.status, "UNKNOWN");
  assert.equal(unknown.paid, false);

  state.txStatus = "PAID";
  state.remaining = 1;
  nowMs += 15_000;
  const paid = await service.queryTransaction({
    userId: "cd_uid_9",
    idempotencyKey: "passbuy_pending1",
  });
  assert.equal(paid.status, "PAID");
  assert.equal(paid.deep_credited, false);
  const balance = getCreditBalance("cd_uid_9");
  assert.equal(balance.deep, 0);
  assert.equal(paidCumulativeDeep("cd_uid_9"), 0);
  const sale = listOrders().find(
    (row) => row.userId === "cd_uid_9" && row.product === "pass" && row.purchaseKey === "passbuy_pending1"
  );
  assert.equal(sale?.product, "pass");
  assert.equal(sale?.deep, 0);
  assert.equal(sale?.status, "paid");
  assert.equal(client.calls.includes("refund"), false);
});

async function buyAndPay(service, state, userId, key, skuId = "sku_live_a") {
  state.txStatus = "PENDING";
  await service.purchase({
    userId,
    skuId,
    idempotencyKey: key,
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  state.txStatus = "PAID";
  const credited = state.product.charging_options.find((row) => row.sku_id === skuId)?.quota_amount || 1;
  state.remaining = Math.max(credited, Number(state.remaining || 0));
  const paid = await service.queryTransaction({
    userId,
    idempotencyKey: key,
    force: true,
  });
  assert.equal(paid.paid, true);
  return paid;
}

await test("card activation consumes 1, starts window, retry does not consume twice", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const client = mockClient(state);
  let nowMs = Date.parse("2026-12-21T01:00:00Z");
  const service = createPassService({ client, now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_11", "passbuy_once");
  const first = await activateNext(service, {
    userId: "cd_uid_11",
    idempotencyKey: "passrdm_once",
  });
  assert.equal(first.consumed, 1);
  assert.equal(first.gate.pass_access, true);
  assert.equal(first.gate.covers_api_request, true);
  assert.equal(first.gate.group_ratio_override, null);
  const until = Date.parse(first.entitlement.validUntil);
  assert.equal(until - nowMs, 24 * 60 * 60 * 1000);

  const again = await activateNext(service, {
    userId: "cd_uid_11",
    idempotencyKey: "passrdm_once",
  });
  assert.equal(again.already, true);
  assert.equal(state.consumeCount, 1);

  await assert.rejects(
    () =>
      activateNext(service, {
        userId: "cd_uid_11",
        idempotencyKey: "passrdm_second",
      }),
    (err) => err.body?.error === "card_not_found"
  );
  assert.equal(state.consumeCount, 1);
});

await test("expiry and usage cap close the gate", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 1,
    txStatus: "PAID",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T02:00:00Z");
  const service = createPassService({
    client: mockClient(state),
    now: () => nowMs,
  });
  await buyAndPay(service, state, "cd_uid_12", "passbuy_cap");
  const redeemed = await activateNext(service, {
    userId: "cd_uid_12",
    idempotencyKey: "passrdm_cap",
  });
  assert.equal(redeemed.entitlement.usageCap, undefined);

  const one = await service.gate({ userId: "cd_uid_12", record: true });
  spendHardCap("cd_uid_12", nowMs);
  const two = await service.gate({ userId: "cd_uid_12", record: true });
  assert.equal(one.gate.pass_access, true);
  assert.equal(two.gate.reason, "usage_cap");
  assert.equal(two.gate.pass_access, false);

  nowMs += 24 * 60 * 60 * 1000 + 1;
  const expired = await service.gate({ userId: "cd_uid_12", record: true });
  assert.equal(expired.gate.reason, "expired");
  assert.equal(expired.recorded, false);
});

await test("zero remaining asks for purchase and closed consume stays closed", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PAID",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  await assert.rejects(
    () => activateNext(service, { userId: "cd_uid_13", idempotencyKey: "passrdm_empty" }),
    (err) => err.body?.error === "card_not_found"
  );

  await buyAndPay(service, state, "cd_uid_14", "passbuy_closed");
  state.caps = caps({ consumption: false });
  state.remaining = 1;
  await assert.rejects(
    () => activateNext(service, { userId: "cd_uid_14", idempotencyKey: "passrdm_closed" }),
    (err) => err.body?.error === "capability_closed"
  );
});

await test("unconfirmed consume does not open a window", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 1,
    txStatus: "PAID",
    consumeCount: 0,
    consumeMode: "unknown",
  };
  const service = createPassService({ client: mockClient(state) });
  await buyAndPay(service, state, "cd_uid_15", "passbuy_unk");
  state.consumeMode = "unknown";
  await assert.rejects(
    () => activateNext(service, { userId: "cd_uid_15", idempotencyKey: "passrdm_unk" }),
    (err) => err.body?.error === "consume_unconfirmed"
  );
  const gate = evaluatePassGate(null);
  assert.equal(gate.pass_access, false);
  const shown = await service.entitlement("cd_uid_15");
  assert.equal(shown.entitlement, null);
});

await test("point product billing is rejected on the pass annotator path", async () => {
  const state = {
    caps: caps(),
    product: {
      capability_status: "ENABLED",
      billing_mode: "QUANTITY",
      quota_unit: "POINT",
      charging_options: [
        {
          sku_id: "deep10",
          billing_mode: "QUANTITY",
          quota_unit: "POINT",
          quota_amount: 10,
          price: "7.80",
        },
      ],
    },
    remaining: 0,
    txStatus: "PAID",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  const product = await service.readProduct();
  assert.equal(product.sellable, false);
  assert.equal(product.sellable_error, "pass_quota_unit_mismatch");
});

await test("recover records a paid pass after the browser never polls", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  await service.purchase({
    userId: "cd_uid_21",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_recover",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  state.txStatus = "PAID";
  state.remaining = 1;
  await service.recoverUser("cd_uid_21");
  const sale = listOrders().find((row) => row.userId === "cd_uid_21" && row.product === "pass");
  assert.equal(sale?.deep, 0);
  assert.equal(sale?.status, "paid");
  const redeemed = await activateNext(service, {
    userId: "cd_uid_21",
    idempotencyKey: "passrdm_recover",
  });
  assert.equal(redeemed.consumed, 1);
});

await test("card activation uses the mapped plan window", async () => {
  const state = {
    caps: caps(),
    product: {
      ...countProduct(),
      charging_options: countProduct().charging_options.map((row) =>
        row.sku_id === "sku_live_b" ? { ...row, duration_hours: 12 } : row
      ),
    },
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T03:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_22", "passbuy_window", "sku_live_b");
  const redeemed = await activateNext(service, {
    userId: "cd_uid_22",
    idempotencyKey: "passrdm_window",
  });
  assert.equal(redeemed.entitlement.planId, "day_fast");
  assert.equal(Date.parse(redeemed.entitlement.validUntil) - nowMs, 24 * 60 * 60 * 1000);
  assert.equal(redeemed.consumed, 2);
});

await test("window usage is metered and the plan hard cap refuses", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let requests = 0;
  const service = createPassService({
    client: mockClient(state),
    readUsage: async () => ({ ok: true, requests }),
  });
  await buyAndPay(service, state, "cd_uid_23", "passbuy_meter");
  await activateNext(service, { userId: "cd_uid_23", idempotencyKey: "passrdm_meter" });
  requests = 500;
  const shown = await service.entitlement("cd_uid_23");
  assert.equal(listEntitlements("cd_uid_23")[0].usageUsed, 500);
  assert.equal(shown.gate.pass_access, true, "request counts alone do not cap a pass");
  spendHardCap("cd_uid_23", Date.now());
  const refused = await service.gate({ userId: "cd_uid_23", record: true });
  assert.equal(refused.refused, true);
  assert.equal(refused.gate.reason, "usage_cap");
  assert.equal(refused.gate.covers_api_request, false);
});

await test("same client key does not overwrite another user's pass", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  await buyAndPay(service, state, "cd_uid_31", "shared_key");
  await buyAndPay(service, state, "cd_uid_32", "shared_key");
  const { listPassLedger } = await import("./pass-store.js");
  const rows = listPassLedger().filter((row) => row.purchaseKey === "shared_key");
  assert.equal(rows.length, 2);
  assert.equal(rows.some((row) => row.userId === "cd_uid_31" && row.paidAt), true);
  assert.equal(rows.some((row) => row.userId === "cd_uid_32" && row.paidAt), true);
  const sales = listOrders().filter((row) => row.product === "pass" && row.purchaseKey === "shared_key");
  assert.equal(sales.length, 2);
});

await test("paid flag is written only after the sale row exists", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  await service.purchase({
    userId: "cd_uid_41",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_repair",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  const { savePassIntent, savePassLedger, getPassIntent, getPassLedgerByPurchase } = await import(
    "./pass-store.js"
  );
  state.txStatus = "PAID";
  state.remaining = 1;
  await service.queryTransaction({
    userId: "cd_uid_41",
    idempotencyKey: "passbuy_repair",
    force: true,
  });
  const ledger = getPassLedgerByPurchase("cd_uid_41", "passbuy_repair");
  savePassLedger({ id: ledger.id, userId: "cd_uid_41", paidAt: null, status: "intent" });
  savePassIntent({
    userId: "cd_uid_41",
    idempotencyKey: "passbuy_repair",
    paid: true,
    lastTransaction: { status: "PAID" },
    lastQueryAt: new Date().toISOString(),
  });
  assert.equal(getPassIntent("cd_uid_41", "passbuy_repair").paid, true);
  await service.queryTransaction({
    userId: "cd_uid_41",
    idempotencyKey: "passbuy_repair",
  });
  assert.equal(getPassLedgerByPurchase("cd_uid_41", "passbuy_repair")?.paidAt != null, true);
});

await test("recovery checks an older paid intent behind newer unpaid checkouts", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    txByKey: {},
    consumeCount: 0,
  };
  const client = mockClient(state);
  const service = createPassService({ client });
  const { savePassIntent, listAllUnsettledPassIntents } = await import("./pass-store.js");
  for (const intent of listAllUnsettledPassIntents()) {
    savePassIntent({
      userId: intent.userId,
      idempotencyKey: intent.idempotencyKey,
      createdAt: "2020-01-01T00:00:00Z",
    });
  }
  const base = Date.now();
  await service.purchase({
    userId: "cd_uid_61",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_old_paid",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  savePassIntent({
    userId: "cd_uid_61",
    idempotencyKey: "passbuy_old_paid",
    createdAt: new Date(base - 120_000).toISOString(),
  });
  for (let i = 0; i < 8; i += 1) {
    const key = `passbuy_newer_${i}`;
    await service.purchase({
      userId: "cd_uid_61",
      skuId: "sku_live_a",
      idempotencyKey: key,
      callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
    });
    savePassIntent({
      userId: "cd_uid_61",
      idempotencyKey: key,
      createdAt: new Date(base - 10_000 + i).toISOString(),
    });
    state.txByKey[key] = "PENDING";
  }
  state.txByKey.passbuy_old_paid = "PAID";
  state.remaining = 1;
  const { runPassRecoverOnce } = await import("./pass-recover.js");
  await runPassRecoverOnce({ client, now: () => Date.parse("2026-12-21T09:00:00Z") });
  const sale = listOrders().find(
    (row) => row.userId === "cd_uid_61" && row.purchaseKey === "passbuy_old_paid" && row.product === "pass"
  );
  assert.equal(sale?.status, "paid");
  assert.equal(sale?.deep, 0);
});

await test("long pass keys keep distinct finance order ids", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  const userId = "cd_uid_long_user_identifier";
  const prefix = `k${"a".repeat(40)}`;
  await buyAndPay(service, state, userId, `${prefix}1`);
  await buyAndPay(service, state, userId, `${prefix}2`);
  const sales = listOrders().filter((row) => row.userId === userId && row.product === "pass");
  assert.equal(sales.length, 2);
  assert.notEqual(sales[0].id, sales[1].id);
  assert.equal(sales.every((row) => row.id.length <= 64), true);
});

await test("expiry remainder ignores a purchase made after the window", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T05:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_71", "passbuy_exp_a");
  await activateNext(service, { userId: "cd_uid_71", idempotencyKey: "passrdm_exp_a" });
  nowMs += 24 * 60 * 60 * 1000 + 1;
  await buyAndPay(service, state, "cd_uid_71", "passbuy_exp_b");
  state.remaining = 1;
  await service.gate({ userId: "cd_uid_71" });
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  const snapped = getPassLedgerByPurchase("cd_uid_71", "passbuy_exp_a");
  assert.equal(snapped.remainingAtExpiry.remaining, 0);
});

await test("unpaid intent stays bound to the first sku", async () => {
  const state = {
    caps: caps(),
    product: {
      ...countProduct(),
      charging_options: countProduct().charging_options.map((row) =>
        row.sku_id === "sku_live_b" ? { ...row, duration_hours: 48 } : row
      ),
    },
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T06:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await service.purchase({
    userId: "cd_uid_81",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_bound",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  await assert.rejects(
    () =>
      service.purchase({
        userId: "cd_uid_81",
        skuId: "sku_live_b",
        idempotencyKey: "passbuy_bound",
        callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
      }),
    (err) => err.body?.error === "sku_mismatch" && err.body?.sku_id === "sku_live_a"
  );
  const { getPassIntent, getPassLedgerByPurchase } = await import("./pass-store.js");
  assert.equal(getPassIntent("cd_uid_81", "passbuy_bound").skuId, "sku_live_a");
  state.txStatus = "PAID";
  state.remaining = 1;
  await service.queryTransaction({
    userId: "cd_uid_81",
    idempotencyKey: "passbuy_bound",
    force: true,
  });
  const ledger = getPassLedgerByPurchase("cd_uid_81", "passbuy_bound");
  assert.equal(ledger.skuId, "sku_live_a");
  assert.equal(Number(ledger.grossCny), 9.9);
  const redeemed = await activateNext(service, {
    userId: "cd_uid_81",
    idempotencyKey: "passrdm_bound",
  });
  assert.equal(redeemed.entitlement.skuId, "sku_live_a");
  assert.equal(redeemed.entitlement.planId, "day_std");
  assert.equal(Date.parse(redeemed.entitlement.validUntil) - nowMs, 24 * 60 * 60 * 1000);
});

await test("late confirmation keeps counts from a checkout started in the window", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T07:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_91", "passbuy_late_a");
  await activateNext(service, { userId: "cd_uid_91", idempotencyKey: "passrdm_late_a" });
  state.txStatus = "PENDING";
  await service.purchase({
    userId: "cd_uid_91",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_late_b",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  nowMs += 24 * 60 * 60 * 1000 + 1;
  state.txStatus = "PAID";
  state.remaining = 1;
  await service.queryTransaction({
    userId: "cd_uid_91",
    idempotencyKey: "passbuy_late_b",
    force: true,
  });
  await service.gate({ userId: "cd_uid_91" });
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  assert.equal(getPassLedgerByPurchase("cd_uid_91", "passbuy_late_a").remainingAtExpiry.remaining, 1);
});

await test("recovery repairs a paid sale before newer unpaid checkouts", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    txByKey: {},
    consumeCount: 0,
  };
  const client = mockClient(state);
  const service = createPassService({ client });
  const { savePassIntent, savePassLedger, getPassLedgerByPurchase, listAllUnsettledPassIntents } =
    await import("./pass-store.js");
  for (const intent of listAllUnsettledPassIntents()) {
    savePassIntent({
      userId: intent.userId,
      idempotencyKey: intent.idempotencyKey,
      createdAt: "2020-01-01T00:00:00Z",
    });
  }
  await buyAndPay(service, state, "cd_uid_92", "passbuy_repair_sale");
  const ledger = getPassLedgerByPurchase("cd_uid_92", "passbuy_repair_sale");
  savePassLedger({ id: ledger.id, userId: "cd_uid_92", paidAt: null, status: "intent" });
  savePassIntent({
    userId: "cd_uid_92",
    idempotencyKey: "passbuy_repair_sale",
    paid: true,
    recoverCheckedAt: "2026-12-21T00:00:00Z",
    createdAt: new Date(Date.now() - 60_000).toISOString(),
  });
  for (let i = 0; i < 8; i += 1) {
    const key = `passbuy_repair_new_${i}`;
    await service.purchase({
      userId: "cd_uid_92",
      skuId: "sku_live_a",
      idempotencyKey: key,
      callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
    });
    state.txByKey[key] = "PENDING";
  }
  state.txByKey.passbuy_repair_sale = "PAID";
  state.txStatus = "PENDING";
  const { runPassRecoverOnce } = await import("./pass-recover.js");
  await runPassRecoverOnce({ client });
  assert.equal(getPassLedgerByPurchase("cd_uid_92", "passbuy_repair_sale")?.paidAt != null, true);
  await activateNext(service, { userId: "cd_uid_92", idempotencyKey: "passrdm_repair_sale" });
});

await test("expiry reconstruction includes an in-window purchase after a stale observation", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T08:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_93", "passbuy_stale_a");
  await activateNext(service, { userId: "cd_uid_93", idempotencyKey: "passrdm_stale_a" });
  await service.accessFor("cd_uid_93");
  await buyAndPay(service, state, "cd_uid_93", "passbuy_stale_b");
  nowMs += 24 * 60 * 60 * 1000 + 1;
  await buyAndPay(service, state, "cd_uid_93", "passbuy_stale_c");
  await service.gate({ userId: "cd_uid_93" });
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  assert.equal(getPassLedgerByPurchase("cd_uid_93", "passbuy_stale_a").remainingAtExpiry.remaining, 1);
});

await test("access observation waits out a concurrent redeem", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const service = createPassService({ client: mockClient(state) });
  await buyAndPay(service, state, "cd_uid_94", "passbuy_race_access");
  let release;
  state.accessHold = new Promise((resolve) => {
    release = resolve;
  });
  const accessPromise = service.accessFor("cd_uid_94");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const redeemPromise = activateNext(service, {
    userId: "cd_uid_94",
    idempotencyKey: "passrdm_race_access",
  });
  state.accessHold = null;
  release();
  await accessPromise;
  await redeemPromise;
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  const row = getPassLedgerByPurchase("cd_uid_94", "passbuy_race_access");
  assert.equal(row.remainingAtRedeem.remaining, 0);
  if (row.remainingObserved) assert.equal(row.remainingObserved.remaining, 0);
});

await test("expiry snapshot does not absorb a purchase confirmed during the balance read", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T09:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_95", "passbuy_race_exp");
  await activateNext(service, { userId: "cd_uid_95", idempotencyKey: "passrdm_race_exp" });
  nowMs += 24 * 60 * 60 * 1000 + 1;
  let release;
  state.accessHold = new Promise((resolve) => {
    release = resolve;
  });
  const snapPromise = service.gate({ userId: "cd_uid_95" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const buyPromise = buyAndPay(service, state, "cd_uid_95", "passbuy_race_later");
  state.accessHold = null;
  release();
  await snapPromise;
  await buyPromise;
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  assert.equal(getPassLedgerByPurchase("cd_uid_95", "passbuy_race_exp").remainingAtExpiry.remaining, 0);
});

await test("expiry reconstruction includes a checkout started before redeem and confirmed after", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T10:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_96", "passbuy_pre_a");
  state.txStatus = "PENDING";
  await service.purchase({
    userId: "cd_uid_96",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_pre_b",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  await activateNext(service, { userId: "cd_uid_96", idempotencyKey: "passrdm_pre_a" });
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  assert.equal(getPassLedgerByPurchase("cd_uid_96", "passbuy_pre_a").remainingAtRedeem.remaining, 0);
  nowMs += 1;
  state.txStatus = "PAID";
  state.remaining = 1;
  await service.queryTransaction({
    userId: "cd_uid_96",
    idempotencyKey: "passbuy_pre_b",
    force: true,
  });
  nowMs += 24 * 60 * 60 * 1000 + 1;
  await buyAndPay(service, state, "cd_uid_96", "passbuy_pre_c");
  await service.gate({ userId: "cd_uid_96" });
  assert.equal(getPassLedgerByPurchase("cd_uid_96", "passbuy_pre_a").remainingAtExpiry.remaining, 1);
});

await test("expiry reconstruction does not double-count a pack paid before redeem", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T11:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_97", "passbuy_prepaid_a");
  nowMs += 1;
  await buyAndPay(service, state, "cd_uid_97", "passbuy_prepaid_b");
  state.remaining = 2;
  await activateNext(service, { userId: "cd_uid_97", idempotencyKey: "passrdm_prepaid_a" });
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  const redeemed = getPassLedgerByPurchase("cd_uid_97", "passbuy_prepaid_a");
  assert.equal(redeemed.remainingAtRedeem.remaining, 1);
  assert.equal(redeemed.remainingAtRedeem.countedPurchaseIds.includes(redeemed.id), true);
  assert.equal(
    redeemed.remainingAtRedeem.countedPurchaseIds.includes(
      getPassLedgerByPurchase("cd_uid_97", "passbuy_prepaid_b").id
    ),
    true
  );
  nowMs += 24 * 60 * 60 * 1000 + 1;
  await buyAndPay(service, state, "cd_uid_97", "passbuy_prepaid_c");
  await service.gate({ userId: "cd_uid_97" });
  assert.equal(getPassLedgerByPurchase("cd_uid_97", "passbuy_prepaid_a").remainingAtExpiry.remaining, 1);
});

await test("abandoned later checkout does not block an expiry snapshot", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T12:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_98", "passbuy_abandon_a");
  await activateNext(service, { userId: "cd_uid_98", idempotencyKey: "passrdm_abandon_a" });
  const { getPassLedgerByPurchase, savePassIntent, savePassLedger } = await import("./pass-store.js");
  const redeemed = getPassLedgerByPurchase("cd_uid_98", "passbuy_abandon_a");
  savePassLedger({ id: redeemed.id, userId: "cd_uid_98", remainingAtRedeem: null });
  nowMs += 24 * 60 * 60 * 1000 + 1;
  state.txStatus = "PENDING";
  await service.purchase({
    userId: "cd_uid_98",
    skuId: "sku_live_a",
    idempotencyKey: "passbuy_abandon_b",
    callbackURL: "https://cachedeep.com/console?tab=credits&pass=return",
  });
  savePassIntent({
    userId: "cd_uid_98",
    idempotencyKey: "passbuy_abandon_b",
    createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
  });
  state.remaining = 3;
  await service.gate({ userId: "cd_uid_98" });
  const snapped = getPassLedgerByPurchase("cd_uid_98", "passbuy_abandon_a");
  assert.equal(snapped.remainingAtExpiry.remaining, 3);
  assert.equal(snapped.remainingAtExpiry.reconstructed, undefined);
});

await test("expiry snapshot is not replaced by a later live balance", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  let nowMs = Date.parse("2026-12-21T04:00:00Z");
  const service = createPassService({ client: mockClient(state), now: () => nowMs });
  await buyAndPay(service, state, "cd_uid_51", "passbuy_expiry");
  await activateNext(service, { userId: "cd_uid_51", idempotencyKey: "passrdm_expiry" });
  state.remaining = 4;
  nowMs += 24 * 60 * 60 * 1000 + 1;
  await service.gate({ userId: "cd_uid_51" });
  const { getPassLedgerByPurchase } = await import("./pass-store.js");
  const snapped = getPassLedgerByPurchase("cd_uid_51", "passbuy_expiry");
  assert.equal(snapped.remainingAtExpiry.remaining, 4);
  state.remaining = 9;
  const { getAdminPass } = await import("./pass-admin.js");
  await getAdminPass(snapped.id);
  assert.equal(getPassLedgerByPurchase("cd_uid_51", "passbuy_expiry").remainingAtExpiry.remaining, 4);
});

await test("redeem maps each paid sku to its plan", async () => {
  const { admitPassRequest } = await import("./pass-admit.js");
  const { releasePassSlot } = await import("./pass-slots.js");
  const config = defaultPassEngineConfig();
  config.plans = config.plans.map((plan) => {
    if (plan.id === "day_std") return { ...plan, sku_id: "sku_live_a", published: true };
    if (plan.id === "day_fast") return { ...plan, sku_id: "sku_live_b", published: true };
    return plan;
  });
  writePassEngineConfig(config, "test");
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 0,
    txStatus: "PENDING",
    consumeCount: 0,
  };
  const redeemAt = Date.now() - 1000;
  const service = createPassService({ client: mockClient(state), now: () => redeemAt });
  await buyAndPay(service, state, "cd_uid_201", "passbuy_std", "sku_live_a");
  const std = await activateNext(service, { userId: "cd_uid_201", idempotencyKey: "passrdm_std" });
  assert.equal(std.entitlement.skuId, "sku_live_a");
  assert.equal(std.entitlement.planId, "day_std");
  const stdAdmit = await admitPassRequest(
    { userId: "cd_uid_201", billingMode: "auto", payload: { messages: [{ role: "user", content: "hi" }] } },
    { prepareWallet: async () => ({ ok: true, waived: true }) }
  );
  assert.equal(stdAdmit.billing, "pass");
  assert.equal(stdAdmit.plan_id, "day_std");
  releasePassSlot(stdAdmit.lease_id);

  await buyAndPay(service, state, "cd_uid_202", "passbuy_fast", "sku_live_b");
  const fast = await activateNext(service, { userId: "cd_uid_202", idempotencyKey: "passrdm_fast" });
  assert.equal(fast.entitlement.skuId, "sku_live_b");
  assert.equal(fast.entitlement.planId, "day_fast");
  const fastAdmit = await admitPassRequest(
    { userId: "cd_uid_202", billingMode: "auto", payload: { messages: [{ role: "user", content: "hi" }] } },
    { prepareWallet: async () => ({ ok: true, waived: true }) }
  );
  assert.equal(fastAdmit.billing, "pass");
  assert.equal(fastAdmit.plan_id, "day_fast");
  assert.equal(fastAdmit.route, "fast");
  releasePassSlot(fastAdmit.lease_id);
});

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("pass-service tests passed");
