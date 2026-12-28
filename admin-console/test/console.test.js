import fs from "node:fs";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { totpCode } from "../src/auth.js";
import { orderMoney } from "../src/finance.js";
import { multiplierFor, parseCountdown } from "../src/upstream.js";
import { qrMatrix } from "../public/assets/qr.js";
import { fixture } from "./fixture.js";

describe("admin login", () => {
  let f;
  before(async () => { f = await fixture(); });
  after(() => f.close());

  test("serves its own login page at /admin/", async () => {
    const r = await fetch(`${f.base}/admin`, { redirect: "manual" });
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "/admin/");
    const html = await (await fetch(`${f.base}/admin/`)).text();
    assert.match(html, /\/admin\/assets\/app\.js/);
    assert.doesNotMatch(html, /console/);
  });

  test("customer credentials and cookies do not grant access", async () => {
    const c = f.client();
    assert.equal((await c("GET", "/overview")).status, 401);
    assert.equal((await c("GET", "/overview", undefined, { cookie: "session=abc; cd_pay=xyz", authorization: "Bearer test-token", "new-api-user": "1" })).status, 401);
    assert.equal((await c("POST", "/login", { username: "root", password: "hash" })).status, 401);
  });

  test("session cookie is scoped and mutations need CSRF and same origin", async () => {
    await f.app.auth.createOperator({ username: "ops", role: "owner", password: "correct-horse-battery" });
    const c = f.client();
    const r = await c("POST", "/login", { username: "ops", password: "correct-horse-battery" });
    const cookie = r.headers.get("set-cookie");
    for (const part of ["cd_ops_session=", "Path=/admin", "HttpOnly", "SameSite=Strict", "Secure"]) assert.ok(cookie.includes(part), part);
    assert.equal((await c("POST", "/notifications/read", {}, { "x-csrf-token": "nope" })).status, 403);
    assert.equal((await c("POST", "/notifications/read", {}, { origin: "https://evil.example" })).status, 403);
    assert.equal((await c("POST", "/logout", {})).status, 200);
    assert.equal((await c("GET", "/session")).status, 401);
  });

  test("roles are enforced and viewers cannot see unused redeem codes", async () => {
    const v = await f.operator("viewer1", "viewer");
    assert.equal((await v("POST", "/pools", { name: "x" })).status, 403);
    assert.equal((await v("GET", "/operators")).status, 403);
    assert.equal((await v("GET", "/pricing")).json.redemptions[0].code, "red•••");
    const o = await f.operator("oper1", "operator");
    assert.equal((await o("PUT", "/pricing", { peak: 0.4 })).status, 403);
    const now = Date.now();
    const camp = { name: "c", startsAt: new Date(now).toISOString(), endsAt: new Date(now + 6e4).toISOString(), effects: { peakRatio: 0.1 } };
    assert.equal((await o("POST", "/campaigns", camp)).status, 403);
  });

  test("TOTP is required once enabled", async () => {
    const c = await f.operator("totp1", "viewer");
    const { json } = await c("POST", "/me/totp/begin", { password: "correct-horse-battery" });
    const step = Math.floor(Date.now() / 30000);
    assert.equal((await c("POST", "/me/totp/enable", { code: totpCode(json.secret, step) })).status, 200);
    const d = f.client();
    assert.equal((await d("POST", "/login", { username: "totp1", password: "correct-horse-battery" })).json.error, "totp_required");
    assert.equal((await d("POST", "/login", { username: "totp1", password: "correct-horse-battery", totp: totpCode(json.secret, step + 1) })).status, 200);
  });

  test("repeated failures are throttled and audited", async () => {
    const c = f.client();
    for (let i = 0; i < 5; i++) await c("POST", "/login", { username: "ghost", password: "x" }, { "x-cd-client-ip": "9.9.9.9" });
    assert.equal((await c("POST", "/login", { username: "ghost", password: "x" }, { "x-cd-client-ip": "9.9.9.9" })).status, 429);
    assert.ok(f.app.store.listAudit({ q: "ghost" }).total >= 5);
  });
});

describe("console data and actions", () => {
  let f, c;
  const pw = { confirmPassword: "correct-horse-battery" };
  const opt = (k) => JSON.parse(f.db.prepare("SELECT value FROM options WHERE key = ?").get(k).value);
  before(async () => { f = await fixture(); c = await f.operator(); });
  after(() => f.close());

  test("every section loads without leaking secrets", async () => {
    f.log(f.now - 30, { upstream: "deepseek-v4.1-flash-1214" });
    f.app.ledger.invalidate();
    for (const p of ["/overview", "/upstream", "/finance", "/customers", "/customers/2", "/membership", "/orders", "/passes", "/models", "/network", "/logs", "/tokens", "/pricing", "/notifications", "/audit", "/audit/newapi", "/system", "/me/sessions"]) {
      const r = await c("GET", p);
      assert.equal(r.status, 200, p);
      const s = JSON.stringify(r.json);
      for (const secret of ["upstream-secret", "abcdefghijklmnopqrstuvwxyz", "test-token", '"hash"']) assert.ok(!s.includes(secret), `${p} leaked ${secret}`);
    }
    const m = (await c("GET", "/models")).json;
    assert.equal(m.publicModel, "deepseek-v4.1-flash");
    assert.equal(m.routing.threshold, 75);
    assert.equal((await c("GET", "/passes")).json.available, false);
  });

  test("finance applies the locked fee and cost rules", async () => {
    const { json: r } = await c("GET", "/finance?range=24h");
    assert.equal(r.revenueUsd, 20);
    assert.equal(r.feesUsd, 0.44);
    assert.equal(r.customer.credits, 0.126);
    assert.ok(Math.abs(r.profitUsd - (20 - 0.44 - r.costUsd)) < 0.001);
    assert.equal(orderMoney({ rail: "stripe", gross: 100 }).fee.toFixed(2), "3.40");
  });

  test("cost multipliers follow the actual upstream model", () => {
    assert.deepEqual(multiplierFor(null, "kimi-k3.2-flash-eco"), { plan: 0.42, wallet: 1, known: true });
    assert.equal(multiplierFor(null, "deepseek-v4.1-flash-eco").plan, 0.27);
    const other = multiplierFor(null, "another-model-eco");
    assert.equal(other.known, false);
    assert.notEqual(other.plan, 0.27);
  });

  test("quota estimates start from a snapshot and drain with usage", async () => {
    const acc = (await c("GET", "/upstream")).json.accounts.find((a) => a.channelId === 2);
    assert.equal((await c("POST", `/accounts/${acc.id}/snapshot`, { remainingPct: 50, countdown: "2d 3h" })).status, 200);
    f.log(Math.floor(Date.now() / 1000), { channel: 2, prompt: 0, completion: 1e6, eco: true, quota: 3e5 });
    f.app.ledger.invalidate();
    const e = (await c("GET", "/upstream")).json.accounts.find((a) => a.id === acc.id).estimate;
    assert.ok(e.remainingPct < 50 && e.remainingPct > 40, String(e.remainingPct));
    assert.ok(parseCountdown("6d 1h"));
  });

  test("future pools reuse the same fields", async () => {
    const pool = (await c("POST", "/pools", { name: "Next", tiers: { big: { label: "Big", weekly: 100 } }, defaultTier: "big", multipliers: { "next-model": { plan: 0.4, wallet: 0.2 } } })).json;
    const acc = (await c("POST", "/accounts", { label: "n1", poolId: pool.id })).json;
    assert.equal(acc.weeklyCredits, 100);
    assert.equal((await c("DELETE", `/pools/${pool.id}`)).status, 400);
  });

  test("low quota raises an alert email once", async () => {
    const acc = (await c("GET", "/upstream")).json.accounts.find((a) => a.channelId === 1);
    await c("POST", `/accounts/${acc.id}/snapshot`, { remainingPct: 5, countdown: "2d" });
    assert.ok((await f.app.scan()) >= 1);
    const mail = f.calls.find((x) => x.path === "/emails");
    assert.deepEqual(mail.body.to, ["CacheDeep@outlook.com"]);
    assert.equal(await f.app.scan(), 0);
  });

  test("channel, ratio and policy guards", async () => {
    assert.equal((await c("PUT", "/network/policy", { retryTimes: 1 })).status, 400);
    assert.equal((await c("PUT", "/network/policy", { retryTimes: 3 })).status, 200);
    assert.equal(f.db.prepare("SELECT value FROM options WHERE key='RetryTimes'").get().value, "3");
    assert.equal((await c("PUT", "/groups/default", { ratio: 0.1 })).status, 400);
    assert.equal((await c("PUT", "/groups/vip", { ratio: 0.8 })).status, 200);
    assert.equal(opt("GroupRatio").vip, 0.8);
    assert.equal((await c("PUT", "/customers/2", { group: "vip" })).json.error, "group_unserved");
    assert.equal((await c("PUT", "/pricing", { peak: 0.4 })).json.error, "unlocked_ratio");
    assert.equal((await c("POST", "/channels/batch", { ids: [1, 2], action: "disable" })).json.error, "last_channel");
    assert.equal((await c("POST", "/models", { name: "deepseek-v4.1-flash" })).status, 400);
  });

  test("routing settings persist only changes", async () => {
    const r = (await c("PUT", "/routing", { T_simple: 60, max_inflight: 16 })).json;
    assert.deepEqual(r.overrides, { T_simple: 60 });
    assert.equal((await c("PUT", "/routing", { max_inflight: 500 })).status, 400);
  });

  test("customer tokens can be created, disabled and denied", async () => {
    const t = (await c("POST", "/tokens", { userId: 2, name: "new" })).json;
    assert.ok(t.key);
    assert.equal((await c("POST", "/tokens/1/status", { enabled: false })).status, 200);
    assert.equal(f.db.prepare("SELECT status FROM tokens WHERE id = 1").get().status, 2);
    assert.equal((await c("POST", "/tokens/1/deny", { denied: true })).status, 200);
    assert.ok(!JSON.stringify(f.app.store.listAudit({ limit: 500 })).includes(t.key));
  });

  test("campaigns wait as drafts, then apply and restore live settings", async () => {
    const now = Date.now();
    const camp = (await c("POST", "/campaigns", { name: "Sale", startsAt: new Date(now + 1000).toISOString(), endsAt: new Date(now + 60000).toISOString(), effects: { peakRatio: 0.3, welcomeDeep: 5, cacheHitFree: false, announcementZh: "促銷", showBadge: true } })).json;
    assert.equal(camp.status, "draft");
    await f.app.campaigns.tick(now + 2000);
    assert.equal(f.pricing.standard.peak.group_ratio, 0.5);
    assert.equal((await c("POST", `/campaigns/${camp.id}/schedule`, { on: true, confirmUnlocked: true })).status, 200);
    await f.app.campaigns.tick(now + 2000);
    assert.equal(f.pricing.standard.peak.group_ratio, 0.3);
    assert.equal(f.pricing.active_campaign.name, "Sale");
    assert.equal(f.site.welcome_deep, 5);
    assert.equal(f.site.promo.cacheHitFree, false);
    await f.app.campaigns.tick(now + 61000);
    assert.equal(f.pricing.standard.peak.group_ratio, 0.5);
    assert.equal(f.pricing.active_campaign, null);
    assert.equal(f.site.welcome_deep, 3);
    assert.equal(f.site.announcement.text_zh, "原公告");
    assert.equal(f.app.campaigns.list().find((x) => x.id === camp.id).status, "ended");
  });

  test("membership tiers move qualifying customers", async () => {
    assert.equal((await c("POST", "/membership/enabled", { enabled: true })).status, 200);
    assert.equal(f.db.prepare('SELECT "group" AS g FROM users WHERE id = 2').get().g, "tier_silver");
    assert.equal(opt("GroupRatio").tier_silver, 0.475);
    assert.equal((await c("POST", "/membership/enabled", { enabled: false })).status, 200);
    assert.equal(f.db.prepare('SELECT "group" AS g FROM users WHERE id = 2').get().g, "default");
  });

  test("refunds need verification and reduce revenue", async () => {
    f.db.exec("UPDATE users SET quota = 10000000 WHERE id = 2");
    f.app.ledger.invalidate();
    assert.equal((await c("POST", "/orders/o2/refund", { note: "done", debit: true })).json.error, "step_up_required");
    const r = (await c("POST", "/orders/o2/refund", { note: "done", debit: true, ...pw })).json;
    assert.equal(r.refund.status, "refunded");
    assert.equal(r.refund.debits[0].deep, 100);
    assert.equal((await c("GET", "/finance?range=24h")).json.revenueUsd, 10);
    const orders = (await c("GET", "/orders?status=all")).json;
    assert.equal(orders.counts.pending, 1);
    assert.equal(orders.counts.refunded, 1);
    assert.match((await c("GET", "/orders/export")).json.text, /o1/);
  });

  test("manual backups capture the current state", () => {
    const daily = f.app.store.backup();
    assert.equal(f.app.store.backup(), daily);
    const manual = f.app.store.backup({ manual: true });
    assert.notEqual(manual, daily);
    assert.ok(fs.existsSync(manual) && fs.existsSync(daily));
  });

  test("only owners can edit administrator accounts", async () => {
    const o = await f.operator("oper2", "operator");
    assert.equal((await o("POST", "/customers/1/balance", { deep: 1, note: "x" })).status, 403);
    assert.equal((await o("PUT", "/customers/1", { remark: "x" })).status, 403);
  });

  test("customer status changes are verified and audited without secrets", async () => {
    assert.equal((await c("POST", "/customers/2/status", { enabled: false, ...pw })).status, 200);
    assert.equal(f.db.prepare("SELECT status FROM users WHERE id = 2").get().status, 2);
    const audit = JSON.stringify(f.app.store.listAudit({ limit: 500 }));
    assert.ok(!audit.includes("correct-horse-battery"));
    assert.ok(audit.includes('"before"'));
  });
});

describe("Kimi as a second public model", () => {
  let f, c;
  before(async () => { f = await fixture(); c = await f.operator(); });
  after(() => f.close());

  test("is listed on its own with a flat price and 0.42x cost", async () => {
    const m = (await c("GET", "/models")).json;
    const k = m.registry.find((x) => x.preset === "kimi");
    assert.equal(k.name, "kimi-k3.2-flash");
    assert.equal(k.upstreamModel, "kimi-k3.2-flash-eco");
    assert.equal(k.status, "draft");
    assert.deepEqual(k.sellUsd.peak, { input: 0.15, cache: 0.003, output: 0.6 });
    assert.deepEqual(k.sellUsd.offPeak, k.sellUsd.peak);
    assert.equal(k.cost.plan, 0.42);
    assert.ok(!m.internal.some((x) => x.model.startsWith("kimi")));
    assert.ok((await c("GET", "/pricing")).json.models.some((x) => x.name === k.name));
  });

  test("publishes through the gateway and keeps its price off-peak", async () => {
    const k = f.app.models.list()[0];
    assert.equal((await c("POST", `/models/${k.id}/publish`, {})).json.error, "test_required");
    assert.equal((await c("POST", `/models/${k.id}/test`, {})).json.test.ok, true);
    assert.equal((await c("POST", `/models/${k.id}/publish`, {})).json.status, "published");
    const ch = f.db.prepare("SELECT models, model_mapping FROM channels WHERE id = 1").get();
    assert.ok(ch.models.includes("kimi-k3.2-flash"));
    assert.equal(JSON.parse(ch.model_mapping)["kimi-k3.2-flash"], "kimi-k3.2-flash-eco");
    assert.deepEqual((await c("GET", "/models")).json.gateway.models.map((x) => x.id), ["kimi-k3.2-flash"]);
    const ratio = () => JSON.parse(f.db.prepare("SELECT value FROM options WHERE key='ModelRatio'").get().value)["kimi-k3.2-flash"];
    assert.equal(ratio(), 0.15);
    f.write("config/billing-override.json", { active_window: "off_peak" });
    await f.app.models.reconcile();
    assert.equal(ratio(), 0.3);
  });

  test("reports revenue and cost separately from DeepSeek", async () => {
    f.log(f.now - 20);
    f.log(f.now - 10, { model: "kimi-k3.2-flash", upstream: "kimi-k3.2-flash-eco" });
    f.app.ledger.invalidate();
    const rows = (await c("GET", "/finance?range=24h")).json.publicModels;
    const ds = rows.find((r) => r.model === "deepseek-v4.1-flash");
    const k = rows.find((r) => r.model === "kimi-k3.2-flash");
    assert.equal(ds.requests, 1);
    assert.equal(k.requests, 1);
    assert.equal(k.sellUsd, 0.15);
    assert.equal(k.credits, 0.126);
    assert.deepEqual(k.upstreams, ["kimi-k3.2-flash-eco"]);
  });

  test("adopts a Kimi model deployed elsewhere", async () => {
    const g = await fixture();
    try {
      g.db.exec(`UPDATE channels SET models = models || ',kimi-flash', model_mapping = '{"kimi-flash":"kimi-k3.2-flash-eco"}' WHERE id = 2`);
      g.app.ledger.invalidate();
      const [k] = g.app.models.view();
      assert.equal(k.status, "external");
      assert.equal(k.name, "kimi-flash");
      await g.app.models.reconcile();
      const o = await g.operator();
      assert.deepEqual((await o("GET", "/models")).json.gateway.models.map((x) => x.id), ["kimi-flash"]);
    } finally { g.close(); }
  });
});

describe("hardening", () => {
  test("owners must set up two-factor login when required", async () => {
    const f = await fixture({ CD_ADMIN_REQUIRE_TOTP: "1" });
    try {
      const c = await f.operator();
      assert.equal((await c("GET", "/session")).json.needsTotp, true);
      assert.equal((await c("GET", "/overview")).json.error, "totp_setup_required");
      const { json } = await c("POST", "/me/totp/begin", { password: "correct-horse-battery" });
      assert.ok(qrMatrix(json.uri));
      assert.equal((await c("POST", "/me/totp/enable", { code: totpCode(json.secret, Math.floor(Date.now() / 30000)) })).status, 200);
      assert.equal((await c("GET", "/overview")).status, 200);
      assert.ok(!JSON.stringify(f.app.store.db.prepare("SELECT * FROM operators").all()).includes(json.secret));
    } finally { f.close(); }
  });
});

describe("read-only default", () => {
  test("live mutations are refused and no email is sent", async () => {
    const f = await fixture({ CD_ADMIN_WRITES: "" });
    try {
      const c = await f.operator();
      assert.equal((await c("POST", "/channels/1/status", { enabled: false })).status, 423);
      assert.equal((await c("POST", "/notifications/test", {})).json.delivery, "held_readonly");
      assert.equal(f.calls.filter((x) => x.method !== "GET").length, 0);
    } finally { f.close(); }
  });
});
