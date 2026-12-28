import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { resetFrom, windowStart } from "../src/quota.js";
import { fixture } from "./fixture.js";

const UP = "deepseek-v4.1-flash-1214";

describe("cost and quota accounting", () => {
  let f, c;
  const account = (cid) => f.app.upstream.view().accounts.find((a) => a.channelId === cid);
  const refresh = () => { f.app.ledger.invalidate(); f.app.upstream.quota.scan(true); };
  before(async () => { f = await fixture(); c = await f.operator(); });
  after(() => f.close());

  test("an eco-routed request sent to 1214 is priced as 1214", async () => {
    f.log(f.now - 40, { eco: true, upstream: UP });
    refresh();
    const r = (await c("GET", "/finance?range=24h")).json;
    assert.equal(r.customer.credits, 0.126);
    assert.equal(r.customer.ecoFaceUsd, 0.3);
    assert.equal(r.models[0].multiplier, 0.42);
  });

  test("internal accounts are kept out of customer usage", async () => {
    f.log(f.now - 30, { user: 1, upstream: UP });
    refresh();
    const r = (await c("GET", "/finance?range=24h")).json;
    assert.equal(r.customer.requests, 1);
    assert.equal(r.internal.requests, 1);
    assert.equal(r.internal.credits, 0.126);
  });

  test("usage is split across funding lots in order", async () => {
    f.write("opcpay-sidecar/data/credits.json", { creditedKeys: { "welcome:2": { userId: "cd_uid_2", deep: 3, at: new Date((f.now - 3000) * 1000).toISOString() } } });
    // 4 Deep: 3 from the welcome grant and 1 from the paid top-up.
    f.log(f.now - 20, { upstream: UP, quota: 200000 });
    refresh();
    const r = (await c("GET", "/finance?range=24h")).json;
    const welcome = r.grants.find((g) => g.source === "welcome");
    assert.ok(welcome && welcome.costUsd > 0);
    assert.ok(r.customer.recognizedUsd > 0 && r.customer.recognizedUsd < r.customer.sellUsd);
    assert.ok(r.customer.paidCostUsd < r.customer.costUsd);
  });

  test("quota windows roll over from their anchor", () => {
    const len = 7 * 86400;
    assert.equal(windowStart(1000, 1000 + len + 5, len), 1000 + len);
    assert.equal(windowStart(1000 + len, 1005, len), 1000);
    const acc = account(2);
    f.app.upstream.saveAccount({ resetAnchor: new Date((f.now - 3600) * 1000).toISOString() }, acc.id);
    f.log(f.now - 7200, { channel: 2, upstream: UP, prompt: 10e6 });
    f.log(f.now - 600, { channel: 2, upstream: UP, prompt: 10e6 });
    refresh();
    const e = account(2).estimate;
    assert.equal(e.usedCredits, 1.26);
    assert.equal(Date.parse(e.resetsAt) / 1000, f.now - 3600 + len);
  });

  test("exhaustion is detected from error logs and retries, and calibrates the estimate", () => {
    const reset = new Date((f.now + 2 * 86400) * 1000).toISOString();
    assert.equal(resetFrom(`quota resets at ${reset}`), f.now + 2 * 86400);
    f.log(f.now - 500, { channel: 1, upstream: UP, prompt: 100e6 });
    f.db.prepare("INSERT INTO logs (user_id, created_at, type, content, channel_id, other) VALUES (2, ?, 5, ?, 1, ?)").run(f.now - 10, `quota resets at ${reset}`, JSON.stringify({ status_code: 402 }));
    f.db.prepare("INSERT INTO logs (user_id, created_at, type, content, channel_id, model_name, quota, prompt_tokens, completion_tokens, use_time, other) VALUES (2, ?, 2, '', 9, 'deepseek-v4.1-flash', 0, 0, 0, 1, ?)")
      .run(f.now - 5, JSON.stringify({ admin_info: { request_policy: [{ channel_id: 2, status: 402 }] } }));
    refresh();
    const one = account(1).estimate;
    assert.equal(one.state, "exhausted");
    assert.equal(one.events[0].source, "log");
    assert.equal(one.samples[0].kind, "exhaustion");
    assert.notEqual(one.k, 1);
    const two = account(2).estimate;
    assert.equal(two.state, "exhausted");
    assert.equal(two.events[0].source, "retry");
  });
});

describe("cost history and access", () => {
  let f, c;
  before(async () => { f = await fixture(); c = await f.operator(); });
  after(() => f.close());

  test("a later multiplier change keeps earlier costs", async () => {
    f.log(f.now - 40, { upstream: UP });
    f.app.ledger.invalidate();
    const pool = f.app.upstream.state().pools[0];
    f.app.upstream.savePool({ multipliers: { ...pool.multipliers, [UP]: { ...pool.multipliers[UP], plan: 0.8 } } }, pool.id);
    assert.equal(f.app.upstream.state().pools[0].multipliers[UP].plan, 0.8);
    assert.equal((await c("GET", "/finance?range=24h")).json.customer.credits, 0.126);
  });

  test("operators cannot change billing groups, cost inputs or channel overrides", async () => {
    const o = await f.operator("oper3", "operator");
    const a = f.app.upstream.state().accounts[0];
    assert.equal((await o("PUT", "/customers/2", { group: "vip" })).status, 403);
    assert.equal((await o("PUT", `/accounts/${a.id}`, { monthlyUsd: 1 })).status, 403);
    assert.equal((await o("PUT", `/accounts/${a.id}`, { notes: "ok" })).status, 200);
    assert.equal((await o("PUT", "/channels/1", { mapping: {} })).status, 403);
    assert.equal((await o("PUT", "/channels/1", { setting: "" })).status, 403);
    assert.equal((await o("POST", "/pools", { name: "x" })).status, 403);
  });
});

describe("refunded funding lots", () => {
  const D = 50000;
  async function scenario(used, debited) {
    const f = await fixture();
    try {
      const c = await f.operator();
      const rec = async () => { f.app.ledger.invalidate(); return (await c("GET", "/finance?range=24h")).json.customer.recognizedUsd; };
      f.log(f.now - 40, { upstream: UP, quota: used * D });
      const full = await rec();
      f.app.store.putDoc("refunds", { o1: { orderId: "o1", status: "refunded", amount: 33.5, createdAt: new Date((f.now - 20) * 1000).toISOString(), debits: [{ orderId: "o1", userId: 2, deep: 50, state: debited ? "done" : "unknown" }] } });
      if (debited) f.db.prepare("INSERT INTO logs (user_id, created_at, type, content, other) VALUES (2, ?, 1, '', ?)").run(f.now - 20, JSON.stringify({ op: { action: "user.quota_subtract", params: { target_user_id: 2, quota: 50 * D } } }));
      return { full, after: await rec() };
    } finally { f.close(); }
  }

  test("a debit from the order's own lot keeps that lot's value", async () => {
    const r = await scenario(40, true);
    assert.ok(Math.abs(r.after - r.full) < 1e-3);
  });

  test("recognized revenue never exceeds the cash kept", async () => {
    for (const debited of [true, false]) {
      const r = await scenario(100, debited);
      assert.ok(Math.abs(r.after - r.full / 2) < 1e-3);
    }
  });
});
