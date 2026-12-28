import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Stripe from "stripe";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-refunds-"));
Object.assign(process.env, {
  CD_PAY_DATA_DIR: dir,
  CD_NEWAPI_ADMIN_TOKEN: "test",
  STRIPE_ENV_FILE: path.join(dir, "none"),
  STRIPE_SECRET_KEY: "sk_test_fake",
});
const R = await import("../lib/refunds.js");
const { QUOTA_PER_DEEP } = await import("../lib/newapi.js");
const file = path.join(dir, "refunds.json");

let balance = 1000, debitStatus = 200, debits = [], stripeCalls = [], stripeResult;
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  if (req.url === "/api/user/manage") {
    debits.push(JSON.parse(body));
    res.writeHead(debitStatus, { "content-type": "application/json" });
    return res.end(JSON.stringify({ success: debitStatus === 200, message: "x" }));
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ success: true, data: { id: 7, quota: balance * QUOTA_PER_DEEP } }));
});

const s = new Stripe("sk_test_fake");
Object.getPrototypeOf(s.checkout.sessions).retrieve = async () => ({ payment_intent: "pi_1" });
Object.getPrototypeOf(s.refunds).create = async (params, opts) => {
  stripeCalls.push({ params, opts });
  if (stripeResult instanceof Error) throw stripeResult;
  return stripeResult;
};

const order = (o = {}) => ({ id: "o1", userId: "cd_uid_7", status: "paid", rail: "opcpay", gross: 20, deep: 30, currency: "CNY", ...o });

before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.CD_NEWAPI_BASE = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  fs.rmSync(file, { force: true });
  balance = 1000; debitStatus = 200; debits = []; stripeCalls = []; stripeResult = { id: "re_1", status: "succeeded" };
});

test("a partial refund debits the matching share once", async () => {
  const orders = [order()];
  const r = await R.createRefund(orders, "o1", { amount: 10, debit: true, idempotencyKey: "k" });
  assert.equal(r.refund.status, "refunded");
  assert.equal(debits.length, 1);
  assert.equal(debits[0].value, 15 * QUOTA_PER_DEEP);
  assert.equal(R.refundedDeep(orders[0]), 15);
  assert.equal((await R.createRefund(orders, "o1", { amount: 10, idempotencyKey: "k" })).replayed, true);
  assert.equal((await R.createRefund(orders, "o1", {})).error, "refund_exists");
  assert.equal((await R.updateRefund("o1", { action: "cancel" })).error, "refund_cannot_be_cancelled");
});

test("invalid refunds are refused before anything is written", async () => {
  const orders = [order(), order({ id: "b", rail: "redeem" }), order({ id: "p", status: "pending" })];
  assert.equal((await R.createRefund(orders, "nope")).error, "order_not_found");
  assert.equal((await R.createRefund(orders, "b")).error, "not_a_payment");
  assert.equal((await R.createRefund(orders, "p")).error, "order_not_paid");
  assert.equal((await R.createRefund(orders, "o1", { amount: 21 })).error, "invalid_amount");
  assert.equal((await R.createRefund(orders, "o1", { viaStripe: true })).error, "not_stripe");
  balance = 1;
  assert.equal((await R.createRefund(orders, "o1", { debit: true })).error, "insufficient_balance");
  assert.equal(fs.existsSync(file), false);
});

test("an unreadable refunds file is never overwritten", async () => {
  fs.writeFileSync(file, "{broken");
  assert.throws(() => R.loadRefunds());
  assert.equal((await R.createRefund([order()], "o1", { debit: true })).error, "refunds_unreadable");
  assert.equal((await R.updateRefund("o1", { action: "note", note: "x" })).error, "refunds_unreadable");
  assert.equal(fs.readFileSync(file, "utf8"), "{broken");
  assert.equal(debits.length, 0);
});

test("a failed debit needs review and resolving skips later debits", async () => {
  debitStatus = 500;
  const orders = [order(), order({ id: "bonus", rail: "first_topup_bonus", relatedOrderId: "o1", deep: 10, gross: 0 })];
  const r = await R.createRefund(orders, "o1", { debit: true, reverseBonus: true });
  assert.equal(r.refund.status, "needs_review");
  const done = await R.updateRefund("o1", { action: "resolve", debitApplied: true, by: "kyle" });
  assert.deepEqual(done.refund.debits.map((d) => d.state), ["done", "skipped"]);
  assert.equal(R.fullyRefunded(orders[0], R.readRefunds()), true);
});

test("Stripe refunds use the record id and keep the provider id", async () => {
  const orders = [order({ rail: "stripe", checkoutSessionId: "cs_1" })];
  stripeResult = { id: "re_0", status: "failed" };
  const bad = await R.createRefund(orders, "o1", { viaStripe: true, debit: true });
  assert.equal(bad.refund.status, "cancelled");
  assert.equal(debits.length, 0);
  stripeResult = { id: "re_1", status: "succeeded" };
  const ok = await R.createRefund(orders, "o1", { viaStripe: true, debit: true });
  assert.equal(ok.refund.providerRefundId, "re_1");
  assert.equal(stripeCalls[1].opts.idempotencyKey, `refund_${ok.refund.id}`);
  const noted = await R.updateRefund("o1", { action: "note", note: "n", providerRefundId: "other" });
  assert.equal(noted.refund.providerRefundId, "re_1");
});

test("an uncertain Stripe failure is held for review", async () => {
  stripeResult = Object.assign(new Error("boom"), { statusCode: 500 });
  const r = await R.createRefund([order({ rail: "stripe", checkoutSessionId: "cs_1" })], "o1", { viaStripe: true, debit: true });
  assert.equal(r.refund.status, "needs_review");
  assert.equal(r.refund.debits[0].state, "pending");
});

test("a debit waits while the customer has an open pass hold", async () => {
  const holds = path.join(dir, "pass-wallet-holds.json");
  fs.writeFileSync(holds, JSON.stringify({ holds: { lease1: { apiId: "7", userId: "cd_uid_7", settled: false, request_done: false } }, users: {} }));
  try {
    assert.equal((await R.createRefund([order()], "o1", { debit: true })).error, "pass_hold");
    assert.equal(debits.length, 0);
    assert.equal(fs.existsSync(file), false);
    // Recording a refund without a debit is still allowed.
    assert.equal((await R.createRefund([order()], "o1", { debit: false })).refund.status, "refunded");
  } finally {
    fs.rmSync(holds, { force: true });
  }
});

test("a bonus reversal waits while the referrer has an open pass hold", async () => {
  const holds = path.join(dir, "pass-wallet-holds.json");
  fs.writeFileSync(holds, JSON.stringify({ holds: { lease2: { apiId: "9", userId: "cd_uid_9", settled: false, request_done: false } }, users: {} }));
  try {
    const orders = [order(), order({ id: "bonus", rail: "invitee_first_topup", userId: "cd_uid_9", deep: 5, relatedOrderId: "o1" })];
    assert.equal((await R.createRefund(orders, "o1", { debit: false, reverseBonus: true })).error, "pass_hold");
    assert.equal(debits.length, 0);
    assert.equal((await R.createRefund(orders, "o1", { debit: false, reverseBonus: false })).refund.status, "refunded");
  } finally {
    fs.rmSync(holds, { force: true });
  }
});

test("a retry of a completed refund still returns it while a hold is open", async () => {
  const orders = [order()];
  const first = await R.createRefund(orders, "o1", { debit: false, idempotencyKey: "again" });
  const holds = path.join(dir, "pass-wallet-holds.json");
  fs.writeFileSync(holds, JSON.stringify({ holds: { lease3: { apiId: "7", userId: "cd_uid_7", settled: false, request_done: false } }, users: {} }));
  try {
    const again = await R.createRefund(orders, "o1", { debit: true, idempotencyKey: "again" });
    assert.equal(again.replayed, true);
    assert.equal(again.refund.id, first.refund.id);
  } finally {
    fs.rmSync(holds, { force: true });
  }
});
