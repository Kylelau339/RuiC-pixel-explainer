/**
 * Pass count-project rules. Mock client only — no live key, no payment, no consume.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-"));
process.env.CD_PAY_DATA_DIR = tmp;
process.env.opcpay_pass_api_key = "test-pass-placeholder";
delete process.env.CD_PASS_USAGE_CAP_REQUESTS;
delete process.env.CD_PASS_WINDOW_HOURS;
delete process.env.CD_PASS_SKU_CAPS;

const { resolveUsageCap, windowMsFromOption, PASS_USAGE_CAP_DEFAULT } = await import(
  "./pass-config.js"
);
const { createPassService, evaluatePassGate, annotatePassProduct } = await import(
  "./pass-service.js"
);
const { getCreditBalance, listOrders, paidCumulativeDeep } = await import("./store.js");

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
    async transactionQuery() {
      this.calls.push("transactionQuery");
      return { status: state.txStatus, checked_at: "2026-12-21T00:00:00Z" };
    },
    async consume(input) {
      this.calls.push(["consume", input.amount, input.idempotencyKey]);
      state.consumeCount += 1;
      if (state.consumeMode === "unknown") {
        return { status: "UNKNOWN", confirmed: false, idempotency_key: input.idempotencyKey };
      }
      state.remaining = Math.max(0, state.remaining - 1);
      return {
        status: "SUCCEEDED",
        confirmed: true,
        consumed: 1,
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
          consumed: 1,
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

await test("safe cap default is finite", () => {
  const cap = resolveUsageCap(null);
  assert.equal(cap.cap, PASS_USAGE_CAP_DEFAULT);
  assert.equal(cap.defaulted, true);
  process.env.CD_PASS_USAGE_CAP_REQUESTS = "0";
  assert.equal(resolveUsageCap(null).cap, PASS_USAGE_CAP_DEFAULT);
  process.env.CD_PASS_USAGE_CAP_REQUESTS = "unlimited";
  assert.equal(resolveUsageCap(null).cap, PASS_USAGE_CAP_DEFAULT);
  process.env.CD_PASS_USAGE_CAP_REQUESTS = "40";
  assert.equal(resolveUsageCap(null).cap, 40);
  delete process.env.CD_PASS_USAGE_CAP_REQUESTS;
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
  const sale = listOrders().find((row) => row.idempotencyKey === "passbuy_pending1");
  assert.equal(sale?.product, "pass");
  assert.equal(sale?.deep, 0);
  assert.equal(sale?.status, "paid");
  assert.equal(client.calls.includes("refund"), false);
});

await test("redeem consumes 1, starts window, retry does not consume twice", async () => {
  const state = {
    caps: caps(),
    product: countProduct(),
    remaining: 1,
    txStatus: "PAID",
    consumeCount: 0,
  };
  const client = mockClient(state);
  let nowMs = Date.parse("2026-12-21T01:00:00Z");
  const service = createPassService({ client, now: () => nowMs });
  const first = await service.redeem({
    userId: "cd_uid_11",
    idempotencyKey: "passrdm_once",
  });
  assert.equal(first.consumed, 1);
  assert.equal(first.gate.pass_access, true);
  assert.equal(first.gate.covers_api_request, false);
  assert.equal(first.gate.group_ratio_override, null);
  const until = Date.parse(first.entitlement.validUntil);
  assert.equal(until - nowMs, 24 * 60 * 60 * 1000);

  const again = await service.redeem({
    userId: "cd_uid_11",
    idempotencyKey: "passrdm_once",
  });
  assert.equal(again.already, true);
  assert.equal(state.consumeCount, 1);

  await assert.rejects(
    () =>
      service.redeem({
        userId: "cd_uid_11",
        idempotencyKey: "passrdm_second",
      }),
    (err) => err.body?.error === "pass_already_active"
  );
  assert.equal(state.consumeCount, 1);
});

await test("expiry and usage cap close the gate", async () => {
  process.env.CD_PASS_USAGE_CAP_REQUESTS = "2";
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
  const redeemed = await service.redeem({
    userId: "cd_uid_12",
    idempotencyKey: "passrdm_cap",
  });
  assert.equal(redeemed.entitlement.usageCap, 2);

  const one = await service.gate({ userId: "cd_uid_12", record: true });
  const two = await service.gate({ userId: "cd_uid_12", record: true });
  assert.equal(one.gate.pass_access, true);
  assert.equal(two.gate.reason, "usage_cap");
  assert.equal(two.gate.pass_access, false);

  nowMs += 24 * 60 * 60 * 1000 + 1;
  const expired = await service.gate({ userId: "cd_uid_12", record: true });
  assert.equal(expired.gate.reason, "expired");
  assert.equal(expired.recorded, false);
  delete process.env.CD_PASS_USAGE_CAP_REQUESTS;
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
    () => service.redeem({ userId: "cd_uid_13", idempotencyKey: "passrdm_empty" }),
    (err) => err.status === 402 && err.body.error === "purchase_required"
  );

  state.caps = caps({ consumption: false });
  state.remaining = 1;
  await assert.rejects(
    () => service.redeem({ userId: "cd_uid_14", idempotencyKey: "passrdm_closed" }),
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
  await assert.rejects(
    () => service.redeem({ userId: "cd_uid_15", idempotencyKey: "passrdm_unk" }),
    (err) => err.body?.error === "consume_unconfirmed"
  );
  const gate = evaluatePassGate(null);
  assert.equal(gate.pass_access, false);
  const shown = service.entitlement("cd_uid_15");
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

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("pass-service tests passed");
