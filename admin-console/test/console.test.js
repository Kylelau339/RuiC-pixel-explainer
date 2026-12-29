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

describe("admin email login", () => {
  const allowed = "minecarftbasketball@gmail.com";
  const mailCode = (f) => {
    const mail = [...f.calls].reverse().find((x) => x.path === "/emails" && Array.isArray(x.body?.to) && x.body.to[0] === allowed);
    const m = /(\d{6})/.exec(mail?.body?.text || "");
    return m ? m[1] : "";
  };

  test("only the authorised email can request a code, and other addresses send nothing", async () => {
    const f = await fixture();
    try {
      await f.app.auth.createOperator({ username: "kyle", role: "owner", password: "correct-horse-battery" });
      const c = f.client();
      const denied = await c("POST", "/login/email/start", { email: "other@gmail.com" });
      assert.equal(denied.status, 400);
      assert.equal(denied.json.error, "invalid_email");
      assert.equal(f.calls.filter((x) => x.path === "/emails").length, 0);
      const started = await c("POST", "/login/email/start", { email: allowed });
      assert.equal(started.status, 200);
      assert.equal(started.json.ok, true);
      assert.equal(started.json.code, undefined);
      assert.equal(JSON.stringify(started.json).includes("password"), false);
      const mail = f.calls.find((x) => x.path === "/emails");
      assert.equal(mail.body.to[0], allowed);
      assert.match(mail.body.subject, /驗證碼/);
      assert.doesNotMatch(mail.body.text, /correct-horse-battery|密碼是/);
      assert.match(mail.body.text, /\d{6}/);
    } finally { f.close(); }
  });

  test("email proof, password setup, and later TOTP login keep username login working", async () => {
    const f = await fixture({ CD_ADMIN_REQUIRE_TOTP: "1" });
    try {
      await f.app.auth.createOperator({ username: "kyle", role: "owner", password: "correct-horse-battery" });
      const signed = await f.client()("POST", "/login", { username: "kyle", password: "correct-horse-battery" });
      assert.equal(signed.status, 200);
      const c = f.client();
      const begin = await c("POST", "/login", { username: "kyle", password: "correct-horse-battery" });
      assert.equal(begin.status, 200);
      const totp = await c("POST", "/me/totp/begin", { password: "correct-horse-battery" });
      const step = Math.floor(Date.now() / 30000);
      assert.equal((await c("POST", "/me/totp/enable", { code: totpCode(totp.json.secret, step) })).status, 200);

      const guest = f.client();
      assert.equal((await guest("POST", "/login/email/start", { email: allowed })).status, 200);
      const code = mailCode(f);
      assert.equal(code.length, 6);
      assert.equal((await guest("POST", "/login/email/verify", { email: allowed, code: "000000" })).json.error, "invalid_code");
      const verified = await guest("POST", "/login/email/verify", { email: allowed, code });
      assert.equal(verified.status, 200);
      assert.equal(verified.json.username, "kyle");
      assert.equal(verified.json.setup, undefined);
      assert.match(verified.headers.get("set-cookie") || "", /cd_ops_email_setup=/);
      assert.equal((await guest("GET", "/overview")).status, 401);
      const saved = await guest("POST", "/login/email/password", { password: "new-owner-password" });
      assert.equal(saved.status, 200);
      assert.equal(saved.json.totpRequired, true);
      assert.equal(saved.json.totpEnroll, false);
      assert.equal((await guest("POST", "/login", { username: "kyle", password: "correct-horse-battery", totp: totpCode(totp.json.secret, step + 1) })).status, 401);
      assert.equal((await guest("POST", "/login", { username: "kyle", password: "new-owner-password" })).json.error, "totp_required");
      assert.equal((await guest("POST", "/login", { username: "kyle", password: "new-owner-password", totp: totpCode(totp.json.secret, step + 1) })).status, 200);
      assert.equal((await guest("GET", "/session")).status, 200);
      const audit = JSON.stringify(f.app.store.listAudit({ q: "auth.email" }));
      assert.equal(audit.includes(code), false);
      assert.equal(audit.includes("new-owner-password"), false);
    } finally { f.close(); }
  });

  test("email codes still send when console writes are off", async () => {
    const f = await fixture({ CD_ADMIN_WRITES: "" });
    try {
      await f.app.auth.createOperator({ username: "kyle", role: "owner", password: "correct-horse-battery" });
      const c = f.client();
      assert.equal((await c("POST", "/login/email/start", { email: allowed })).status, 200);
      assert.equal(f.calls.filter((x) => x.path === "/emails").length, 1);
    } finally { f.close(); }
  });

  test("email setup shows authenticator enrollment when the owner has no authenticator", async () => {
    const f = await fixture({ CD_ADMIN_REQUIRE_TOTP: "1" });
    try {
      await f.app.auth.createOperator({ username: "kyle", role: "owner", password: "correct-horse-battery" });
      const guest = f.client();
      assert.equal((await guest("POST", "/login/email/start", { email: allowed })).status, 200);
      const verified = await guest("POST", "/login/email/verify", { email: allowed, code: mailCode(f) });
      assert.equal(verified.json.totpEnroll, true);
      assert.equal(verified.json.totpRequired, false);
      f.app.store.db.prepare("UPDATE email_challenges SET expires_at = ? WHERE email = ?").run(Date.now() + 30000, allowed);
      const saved = await guest("POST", "/login/email/password", { password: "new-owner-password" });
      assert.equal(saved.status, 200);
      assert.equal(saved.json.totpEnroll, true);
      const left = f.app.store.db.prepare("SELECT expires_at FROM email_challenges WHERE email = ? AND used_at IS NULL").get(allowed);
      assert.ok(left.expires_at > Date.now() + 9 * 60 * 1000);
      const mismatch = await guest("POST", "/login/email/password", { password: "another-owner-password" });
      assert.equal(mismatch.status, 401);
      assert.equal(mismatch.json.error, "password_mismatch");
      const again = await guest("POST", "/login/email/password", { password: "new-owner-password" });
      assert.equal(again.status, 200);
      assert.equal(again.json.totpEnroll, true);
      const still = f.app.store.db.prepare("SELECT expires_at FROM email_challenges WHERE email = ? AND used_at IS NULL").get(allowed);
      assert.equal(still.expires_at, left.expires_at);
      assert.equal(saved.json.setup, undefined);
      assert.equal((await guest("GET", "/session")).status, 401);
      const begun = await guest("POST", "/login/email/totp/begin", {});
      assert.equal(begun.status, 200);
      assert.match(begun.json.secret, /^[A-Z2-7]+$/);
      assert.match(begun.json.uri, /^otpauth:\/\/totp\//);
      assert.equal((await guest("POST", "/login/email/totp/enable", { code: "000000" })).json.error, "invalid_totp");
      const enabled = await guest("POST", "/login/email/totp/enable", { code: totpCode(begun.json.secret, Math.floor(Date.now() / 30000)) });
      assert.equal(enabled.status, 200);
      assert.equal((await guest("GET", "/session")).status, 200);
      assert.equal((await guest("GET", "/session")).json.needsTotp, false);
      const later = f.client();
      assert.equal((await later("POST", "/login", { username: "kyle", password: "new-owner-password" })).json.error, "totp_required");
      assert.equal((await later("POST", "/login", { username: "kyle", password: "new-owner-password", totp: totpCode(begun.json.secret, Math.floor(Date.now() / 30000) + 1) })).status, 200);
      const audit = JSON.stringify(f.app.store.listAudit({ q: "auth." }));
      assert.equal(audit.includes(begun.json.secret), false);
      assert.equal(audit.includes("new-owner-password"), false);
    } finally { f.close(); }
  });

  test("email login cannot replace an authenticator that is already enabled", async () => {
    const f = await fixture({ CD_ADMIN_REQUIRE_TOTP: "1" });
    try {
      await f.app.auth.createOperator({ username: "kyle", role: "owner", password: "correct-horse-battery" });
      const signed = f.client();
      assert.equal((await signed("POST", "/login", { username: "kyle", password: "correct-horse-battery" })).status, 200);
      const totp = await signed("POST", "/me/totp/begin", { password: "correct-horse-battery" });
      const step = Math.floor(Date.now() / 30000);
      assert.equal((await signed("POST", "/me/totp/enable", { code: totpCode(totp.json.secret, step) })).status, 200);
      f.app.store.db.prepare("UPDATE operators SET totp_bound = 0 WHERE username = 'kyle'").run();
      const guest = f.client();
      assert.equal((await guest("POST", "/login/email/start", { email: allowed })).status, 200);
      const verified = await guest("POST", "/login/email/verify", { email: allowed, code: mailCode(f) });
      assert.equal(verified.json.totpRequired, true);
      assert.equal(verified.json.totpEnroll, false);
      const saved = await guest("POST", "/login/email/password", { password: "new-owner-password" });
      assert.equal(saved.json.totpRequired, true);
      assert.equal(saved.json.totpEnroll, false);
      assert.equal((await guest("POST", "/login/email/totp/begin", {})).status, 401);
      assert.equal(f.app.store.db.prepare("SELECT totp_secret IS NOT NULL AS kept FROM operators WHERE username = 'kyle'").get().kept, 1);
    } finally { f.close(); }
  });

  test("a failed resend keeps the previous unused code", async () => {
    const f = await fixture();
    try {
      await f.app.auth.createOperator({ username: "kyle", role: "owner", password: "correct-horse-battery" });
      const c = f.client();
      assert.equal((await c("POST", "/login/email/start", { email: allowed })).status, 200);
      const first = mailCode(f);
      f.app.store.db.prepare("UPDATE email_challenges SET created_at = ?").run(Date.now() - 61000);
      f.fake.failMail = true;
      assert.equal((await c("POST", "/login/email/start", { email: allowed })).status, 503);
      f.fake.failMail = false;
      const verified = await c("POST", "/login/email/verify", { email: allowed, code: first });
      assert.equal(verified.status, 200);
    } finally { f.close(); }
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
    const before = (await c("GET", "/network?range=24h")).json.routing;
    assert.equal(before.settings.weights.input_tokens, 25);
    assert.equal(before.settings.weights.trivial, -20);
    const r = (await c("PUT", "/routing", { T_simple: 60, max_inflight: 16 })).json;
    assert.deepEqual(r.overrides, { T_simple: 60 });
    assert.equal((await c("PUT", "/routing", { max_inflight: 500 })).status, 400);
  });

  test("customer tokens can be created, disabled and denied", async () => {
    assert.equal((await c("POST", "/tokens", { userId: 2, name: "new" })).json.error, "step_up_required");
    const t = (await c("POST", "/tokens", { userId: 2, name: "new", ...pw })).json;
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
    fs.utimesSync(manual, new Date(0), new Date(0));
    assert.equal(f.app.store.backups()[0], daily.split("/").at(-1));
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
  const pw = { confirmPassword: "correct-horse-battery" };
  const chan = (id) => f.db.prepare("SELECT * FROM channels WHERE id = ?").get(id);
  const kimiLog = (at, channel, extra = {}) => f.db.prepare(`INSERT INTO logs (user_id, created_at, type, content, username, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, is_stream, channel_id, "group", request_id, other)
    VALUES (2, ?, 2, '', 'alice', 'k', 'kimi-k3.2-flash', 75000, 1000000, 0, 5, 1, ?, 'default', 'req', ?)`).run(at, channel, JSON.stringify({ cache_tokens: 0, cache_ratio: 0, group_ratio: 0.5, model_ratio: 0.15, admin_info: { cd_upstream_model: "kimi-k3.2-flash-eco" }, ...extra }));
  before(async () => { f = await fixture(); c = await f.operator(); f.fake.syncAbilities = true; });
  after(() => f.close());

  test("follows the DeepSeek peak price and the cache-hit-free promo", async () => {
    const m = (await c("GET", "/models")).json;
    const k = m.registry.find((x) => x.preset === "kimi");
    assert.equal(k.name, "kimi-k3.2-flash");
    assert.equal(k.upstreamModel, "kimi-k3.2-flash-eco");
    assert.equal(k.status, "pending");
    assert.equal(k.managed, true);
    assert.equal(k.cacheFree, true);
    assert.equal(k.cacheFreeNow, false);
    assert.deepEqual(k.sellUsd.peak, { input: 0.15, cache: 0.003, output: 0.6 });
    assert.deepEqual(k.sellUsd.offPeak, k.sellUsd.peak);
    assert.equal(k.cost.plan, 0.42);
    assert.ok(!m.internal.some((x) => x.model.startsWith("kimi")));
    f.write("config/pricing.json", { ...f.pricing, standard: { ...f.pricing.standard, peak: { group_ratio: 0.4 } } });
    const p = (await c("GET", "/pricing")).json.models.find((x) => x.name === k.name);
    assert.equal(p.sellUsd.peak.input, 0.12);
    f.write("config/pricing.json", f.pricing);
  });

  test("mirrors the clone rollout from any earlier state without managing it", async () => {
    const [k] = f.app.models.list();
    f.app.store.putDoc("models", [{ ...k, status: "retired", cacheFree: false, sell: { input: 1, cache: 0, output: 1 } }]);
    assert.equal((await c("PUT", "/routing", { T_simple: 60 })).status, 200);
    f.write("data/route-mix/runtime/config.json", { settings: {}, models: [], hidden_models: ["kimi-k3.2-flash"], denied_tokens: [] });
    f.clone(1, 11); f.clone(2, 12);
    const m = (await c("GET", "/models")).json;
    const now = m.registry.find((x) => x.preset === "kimi");
    assert.equal(now.id, k.id);
    assert.equal(now.status, "external");
    assert.equal(now.cacheFree, true);
    assert.equal(now.cacheFreeNow, true);
    assert.equal(now.sell, null);
    assert.deepEqual(now.channelIds, [1, 2]);
    assert.deepEqual(m.channels.map((x) => x.id).sort(), [1, 2]);
    for (const [method, path] of [["PUT", ""], ["POST", "/test"], ["POST", "/publish"], ["DELETE", ""]]) {
      assert.equal((await c(method, `/models/${k.id}${path}`, {})).json.error, "external_model", path);
    }
    await f.app.models.reconcile();
    assert.equal(f.calls.filter((x) => x.path === "/api/option/model_pricing" && x.method === "PATCH").length, 0);
    assert.ok(!chan(1).models.includes("kimi"));
    assert.deepEqual(JSON.parse(fs.readFileSync(`${f.root}/data/route-mix/runtime/config.json`, "utf8")).hidden_models, []);
  });

  test("counts clone usage and exhaustion on the source account", async () => {
    f.log(f.now - 30);
    kimiLog(f.now - 20, 12);
    f.app.ledger.invalidate();
    const fin = (await c("GET", "/finance?range=24h")).json;
    const ds = fin.publicModels.find((r) => r.model === "deepseek-v4.1-flash");
    const k = fin.publicModels.find((r) => r.model === "kimi-k3.2-flash");
    assert.equal(ds.requests, 1);
    assert.equal(k.requests, 1);
    assert.equal(k.sellUsd, 0.15);
    assert.equal(k.credits, 0.126);
    assert.deepEqual(k.upstreams, ["kimi-k3.2-flash-eco"]);
    assert.ok(fin.channels.some((x) => x.channel === 2) && !fin.channels.some((x) => x.channel === 12));
    const up = (await c("GET", "/upstream")).json;
    assert.equal(up.accounts.length, 2);
    const two = up.accounts.find((a) => a.channelId === 2);
    assert.equal(two.kimiChannel.id, 12);
    assert.equal(two.estimate.week.requests, 1);
    assert.equal(f.app.upstream.resolver()(12).acc.channelId, 2);
    assert.ok(!(up.unlinkedChannels || []).includes(11));
    assert.equal((await c("POST", "/accounts", { label: "x", channelId: 11 })).status, 400);
    const reset = new Date((f.now + 2 * 86400) * 1000).toISOString();
    f.db.prepare("INSERT INTO logs (user_id, created_at, type, content, channel_id, other) VALUES (2, ?, 5, ?, 12, ?)").run(f.now - 5, `quota resets at ${reset}`, JSON.stringify({ status_code: 402 }));
    f.app.upstream.quota.scan(true);
    assert.equal((await c("GET", "/upstream")).json.accounts.find((a) => a.channelId === 2).estimate.state, "exhausted");
  });

  test("values free off-peak Kimi cache hits from the billed model ratio", () => {
    kimiLog(f.now - 4, 11, { cache_tokens: 1000000, group_ratio: 0.25, model_ratio: 0.3 });
    const rows = f.app.ledger.usage.refresh(true);
    assert.ok(Math.abs(f.app.ledger.usage.forgone(rows.at(-1)) - 0.003) < 1e-9);
  });

  test("channel operations act on the pair from the source", async () => {
    assert.equal((await c("POST", "/channels/1/status", { enabled: false })).status, 200);
    assert.equal(chan(11).status, 2);
    assert.equal((await c("POST", "/channels/11/status", { enabled: true })).json.error, "source_disabled");
    assert.equal((await c("POST", "/channels/1/status", { enabled: true })).status, 200);
    assert.equal(chan(11).status, 1);
    assert.equal((await c("POST", "/channels/11/status", { enabled: false })).status, 200);
    assert.equal(chan(1).status, 1);
    assert.equal((await c("POST", "/channels/11/status", { enabled: true })).status, 200);
    assert.equal((await c("PUT", "/channels/1", { key: "rotated", groups: ["default", "vip"] })).status, 200);
    assert.equal(chan(11).key, "rotated");
    assert.equal(chan(11).group, "default,vip");
    assert.equal(chan(11).models, "kimi-k3.2-flash");
    assert.equal((await c("PUT", "/channels/11", { priority: 3 })).json.error, "clone_channel");
    assert.equal((await c("POST", "/channels/11/copy", {})).json.error, "clone_channel");
    assert.equal((await c("POST", "/channels/order", { tiers: [{ priority: 0, ids: [11] }] })).status, 400);
    assert.equal((await c("POST", "/channels/order", { tiers: [{ priority: 0, ids: [1, 2] }] })).status, 200);
    for (const id of [1, 2, 11, 12]) assert.equal(chan(id).priority, 0);
    assert.equal((await c("POST", "/channels/batch", { ids: [2], action: "delete", force: true })).json.error, "step_up_required");
    assert.equal((await c("POST", "/channels/batch", { ids: [2], action: "delete", force: true, ...pw })).status, 200);
    assert.equal(chan(12), undefined);
    assert.equal(f.app.ledger.sourceOf(12), 2);
  });

  test("migrates clone accounts seeded earlier", () => {
    const s = f.app.store.doc("upstream");
    f.app.store.putDoc("upstream", { ...s, version: 3, accounts: [...s.accounts, { ...s.accounts[0], id: "acc_ch11", channelId: 11 }] });
    assert.ok(!f.app.upstream.state().accounts.some((a) => a.channelId === 11));
  });
});

describe("additional models", () => {
  let f, c;
  const chan = (id) => f.db.prepare("SELECT * FROM channels WHERE id = ?").get(id);
  before(async () => {
    f = await fixture();
    c = await f.operator();
    f.fake.ops = () => ({ ok: true, features: ["model_pricing"] });
    f.fake.routes = {
      "/api/pay/admin/console-models": (b) => {
        f.write("config/console-models.json", { models: b.models });
        const opt = (k) => JSON.parse(f.db.prepare("SELECT value FROM options WHERE key = ?").get(k).value);
        const mr = opt("ModelRatio"), kr = opt("CacheRatio");
        const off = f.app.ledger.conf("billing-override.json", {})?.active_window === "off_peak";
        const g = (off ? f.pricing.standard.off_peak : f.pricing.standard.peak).group_ratio;
        const free = Boolean(f.site.promo?.cacheHitFree);
        for (const [n, r] of Object.entries(b.models)) {
          if (r.flat_input) mr[n] = Math.round((r.flat_input / g / 2) * 1e6) / 1e6;
          kr[n] = free && r.cache_free ? 0 : r.cache_ratio;
        }
        f.db.prepare("UPDATE options SET value = ? WHERE key = 'ModelRatio'").run(JSON.stringify(mr));
        f.db.prepare("UPDATE options SET value = ? WHERE key = 'CacheRatio'").run(JSON.stringify(kr));
        return { ok: true, models: b.models };
      },
      "/api/channel/": (b, method) => {
        if (method !== "POST") return undefined;
        const x = b.channel;
        const r = f.db.prepare('INSERT INTO channels (type, status, name, key, base_url, models, "group", model_mapping, priority, weight, tag, auto_ban) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)')
          .run(x.type, x.status, x.name, x.key, x.base_url, x.models, x.group, x.model_mapping, x.priority, x.weight, x.tag);
        return { success: true, data: { ids: [Number(r.lastInsertRowid)] } };
      },
    };
  });
  after(() => f.close());

  test("publish through the gateway and keep a flat price off-peak", async () => {
    const m = (await c("POST", "/models", { name: "next-model", upstreamModel: "next-up", channelIds: [1], sell: { input: 0.15, cache: 0.003, output: 0.6 } })).json;
    assert.equal((await c("POST", `/models/${m.id}/publish`, {})).json.error, "test_required");
    assert.equal((await c("POST", `/models/${m.id}/test`, {})).json.test.ok, true);
    assert.ok(!chan(1).models.includes("next-model"));
    assert.equal((await c("POST", `/models/${m.id}/publish`, {})).json.status, "published");
    assert.equal(JSON.parse(chan(1).model_mapping)["next-model"], "next-up");
    assert.deepEqual((await c("GET", "/models")).json.gateway.models.map((x) => x.id), ["next-model"]);
    const ratio = () => JSON.parse(f.db.prepare("SELECT value FROM options WHERE key='ModelRatio'").get().value)["next-model"];
    assert.equal(ratio(), 0.15);
    f.write("config/billing-override.json", { active_window: "off_peak" });
    await f.app.models.reconcile();
    assert.equal(ratio(), 0.3);
    assert.equal((await c("POST", `/models/${m.id}/unpublish`, {})).json.status, "retired");
  });

  test("refuse to take over a model attached outside the console", async () => {
    f.db.exec("UPDATE channels SET models = models || ',outside' WHERE id = 2");
    f.app.ledger.invalidate();
    const m = (await c("POST", "/models", { name: "outside", channelIds: [2] })).json;
    assert.equal((await c("POST", `/models/${m.id}/test`, {})).json.error, "model_attached");
  });

  test("a new channel can stage a draft model and starts when it is published", async () => {
    const m = (await c("POST", "/models", { name: "fresh", upstreamModel: "fresh-up", sell: { input: 0.2, cache: 0.004, output: 0.8 } })).json;
    const r = (await c("POST", "/channels", { name: "fresh-ch", key: "k", baseUrl: "https://up.example", models: ["fresh"], account: { tier: "go" } })).json;
    assert.equal(r.staged, true);
    assert.equal(chan(r.id).status, 2);
    assert.equal(JSON.parse(chan(r.id).model_mapping).fresh, "fresh-up");
    assert.ok(JSON.parse(fs.readFileSync(`${f.root}/data/route-mix/runtime/config.json`, "utf8")).hidden_models.includes("fresh"));
    assert.equal((await c("POST", `/models/${m.id}/test`, {})).json.test.ok, true);
    assert.equal(chan(r.id).status, 2);
    assert.equal((await c("POST", `/models/${m.id}/publish`, {})).json.status, "published");
    assert.equal(chan(r.id).status, 1);
    assert.equal((await c("POST", `/models/${m.id}/unpublish`, {})).json.status, "retired");
    assert.equal(chan(r.id).status, 2);
  });

  test("a dedicated channel keeps its mapping when the model is withdrawn", async () => {
    f.db.exec(`UPDATE channels SET models = 'solo', model_mapping = '{"solo":"solo-up"}' WHERE id = 2`);
    f.app.store.putDoc("model_staged", { 2: "solo" });
    f.app.ledger.invalidate();
    const m = (await c("POST", "/models", { name: "solo", upstreamModel: "solo-up", channelIds: [2] })).json;
    assert.equal((await c("POST", `/models/${m.id}/test`, {})).json.test.ok, true);
    assert.equal(chan(2).status, 1);
    assert.ok(JSON.parse(fs.readFileSync(`${f.root}/data/route-mix/runtime/config.json`, "utf8")).hidden_models.includes("solo"));
    assert.equal((await c("POST", `/models/${m.id}/publish`, {})).json.status, "published");
    assert.equal((await c("POST", `/models/${m.id}/unpublish`, {})).json.status, "retired");
    assert.equal(chan(2).status, 2);
    assert.equal(JSON.parse(chan(2).model_mapping).solo, "solo-up");
    assert.equal((await c("POST", `/models/${m.id}/publish`, {})).json.status, "published");
    assert.equal(chan(2).status, 1);
    assert.equal((await c("POST", "/membership/enabled", { enabled: true })).status, 200);
    assert.ok(chan(2).group.includes("tier_silver"));
  });

  test("hand flat pricing and cache alignment to the sidecar", async () => {
    const g = await fixture();
    try {
      const o = await g.operator();
      g.fake.ops = () => ({ ok: true, features: ["model_pricing"] });
      const sent = [];
      g.fake.routes = { "/api/pay/admin/console-models": (b) => { sent.push(b.models); g.write("config/console-models.json", { models: b.models }); return { ok: true, models: b.models }; } };
      const m = (await o("POST", "/models", { name: "flat-model", channelIds: [1], sell: { input: 0.2, cache: 0.004, output: 0.8 } })).json;
      await o("POST", `/models/${m.id}/test`, {});
      assert.equal((await o("POST", `/models/${m.id}/publish`, {})).json.status, "published");
      assert.deepEqual(sent.at(-1), { "flat-model": { flat_input: 0.2, cache_ratio: 0.02, cache_free: true } });
      await o("POST", `/models/${m.id}/unpublish`, {});
      assert.deepEqual(sent.at(-1), {});
    } finally { g.close(); }
  });
});

describe("safety checks", () => {
  test("an edited scheduled campaign returns to draft", async () => {
    const f = await fixture();
    try {
      const c = await f.operator();
      const now = Date.now();
      const camp = (await c("POST", "/campaigns", { name: "Sale", startsAt: new Date(now + 60000).toISOString(), endsAt: new Date(now + 120000).toISOString(), effects: { peakRatio: 0.4 } })).json;
      assert.equal((await c("POST", `/campaigns/${camp.id}/schedule`, { on: true, confirmUnlocked: true })).json.status, "scheduled");
      assert.equal((await c("PUT", `/campaigns/${camp.id}`, { effects: { peakRatio: 0.1 } })).json.status, "draft");
      await f.app.campaigns.tick(now + 70000);
      assert.equal(f.pricing.standard.peak.group_ratio, 0.5);
    } finally { f.close(); }
  });

  test("refunds stop when the sidecar is unreachable or already holds one", async () => {
    const f = await fixture();
    try {
      const c = await f.operator();
      const body = { note: "x", confirmPassword: "correct-horse-battery" };
      f.fake.ops = () => ({ ok: false, error: "down" });
      assert.equal((await c("POST", "/orders/o2/refund", body)).json.error, "sidecar_unavailable");
      assert.equal((await c("PUT", "/groups/vip", { ratio: 0.8 })).json.error, "sidecar_unavailable");
      f.fake.ops = null;
      f.write("opcpay-sidecar/data/refunds.json", { refunds: { o2: { orderId: "o2", status: "refunded" } } });
      assert.equal((await c("POST", "/orders/o2/refund", body)).json.error, "refund_exists");
    } finally { f.close(); }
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

describe("prelaunch hardening", () => {
  let f, c, o;
  const pw = { confirmPassword: "correct-horse-battery" };
  before(async () => { f = await fixture(); c = await f.operator(); o = await f.operator("helper", "operator"); });
  after(() => f.close());

  test("changing an upstream URL needs step-up and an allowlisted https host", async () => {
    assert.equal((await c("PUT", "/channels/1", { baseUrl: "https://up.example/v2" })).json.error, "step_up_required");
    assert.equal((await c("PUT", "/channels/1", { baseUrl: "http://up.example", ...pw })).json.error, "invalid_url");
    assert.equal((await c("PUT", "/channels/1", { baseUrl: "https://other.example", ...pw })).json.error, "upstream_host_not_allowed");
    assert.equal((await c("PUT", "/channels/1", { baseUrl: "https://up.example/v2", ...pw })).status, 200);
    assert.equal((await c("POST", "/channels", { name: "x", key: "k", baseUrl: "https://other.example" })).json.error, "upstream_host_not_allowed");
  });

  test("only owners change the service account's tokens", async () => {
    f.db.prepare(`INSERT INTO tokens (id, user_id, name, status, created_time, accessed_time, expired_time, remain_quota, unlimited_quota, used_quota, "group", key, deleted_at) VALUES (50, 1, 'svc', 1, 0, 0, -1, 0, 1, 0, '', 'servicekeyservicekey', NULL)`).run();
    assert.equal((await o("PUT", "/tokens/50", { name: "renamed" })).status, 403);
    assert.equal((await o("POST", "/tokens/50/status", { enabled: false })).status, 403);
    assert.equal((await o("POST", "/tokens/50/deny", { denied: true })).status, 403);
    assert.equal((await o("POST", "/tokens/1/status", { enabled: true })).status, 200);
    assert.equal((await c("POST", "/tokens/50/status", { enabled: false })).status, 200);
  });

  test("redemption codes are not kept in idempotency results", async () => {
    f.fake.routes = { "/api/redemption/": () => ({ success: true, data: ["fresh-code-value"] }) };
    const body = { name: "r", deep: 1, count: 1, idempotencyKey: "once" };
    assert.deepEqual((await c("POST", "/redemptions", body)).json.codes, ["fresh-code-value"]);
    const again = (await c("POST", "/redemptions", body)).json;
    assert.deepEqual(again, { codes: [], count: 1, replayed: true });
    assert.ok(!JSON.stringify(f.app.store.db.prepare("SELECT result FROM idempotency").all()).includes("fresh-code-value"));
    f.fake.routes = null;
  });

  test("viewers never see promo or redeem codes on orders and customers", async () => {
    const v = await f.operator("looker", "viewer");
    const at = new Date().toISOString();
    f.write("opcpay-sidecar/data/orders.json", { orders: [
      { id: "o1", rail: "opcpay", status: "paid", currency: "CNY", gross: 67, deep: 100, userId: "cd_uid_2", createdAt: at },
      { id: "o3", rail: "redeem", status: "paid", deep: 10, userId: "cd_uid_2", createdAt: at, redeemCode: "SECRETCODE", note: "兌換碼 SECRETCODE", idempotencyKey: "redeem:cd_uid_2:SECRETCODE" },
    ] });
    f.write("opcpay-sidecar/data/credits.json", { creditedKeys: { "promo:PROMOCODE:2": { userId: "cd_uid_2", deep: 5, at }, "redeem:cd_uid_2:OTHERCODE": { userId: "cd_uid_2", deep: 5, at } } });
    f.app.ledger.invalidate();
    const seen = JSON.stringify([(await v("GET", "/customers/2")).json, (await v("GET", "/orders?status=all")).json]);
    for (const code of ["SECRETCODE", "PROMOCODE", "OTHERCODE"]) assert.ok(!seen.includes(code), code);
    assert.equal((await v("GET", "/orders?status=all&q=secretcode")).json.total, 0);
    assert.ok(JSON.stringify((await c("GET", "/customers/2")).json).includes("PROMOCODE"));
  });

  test("owner-only operations and refund step-up", async () => {
    for (const body of [{ priority: 5 }, { weight: 2 }, { groups: ["default"] }]) assert.equal((await o("PUT", "/channels/1", body)).status, 403);
    assert.equal((await o("DELETE", "/signup-invites/ABC")).status, 403);
    const m = (await o("POST", "/models", { name: "draft-model", upstreamModel: "draft-up", channelIds: [1], sell: { input: 0.15, cache: 0.003, output: 0.6 } })).json;
    assert.equal((await o("POST", `/models/${m.id}/test`, {})).status, 403);
    assert.equal((await c("PUT", "/orders/o1/refund", { action: "note", note: "x" })).json.error, "step_up_required");
    fs.writeFileSync(`${f.cfg.payDataDir}/refunds.json`, "{broken");
    f.app.ledger.invalidate();
    assert.equal((await c("POST", "/orders/o1/refund", { note: "x", ...pw })).json.error, "refunds_unreadable");
    fs.rmSync(`${f.cfg.payDataDir}/refunds.json`);
  });

  test("login attempts are counted up front and throttled per username and address", async () => {
    const d = f.client();
    const from = (ip) => ({ "x-cd-client-ip": ip });
    const burst = await Promise.all(Array.from({ length: 8 }, () => d("POST", "/login", { username: "owner", password: "wrong" }, from("8.8.4.4"))));
    assert.ok(burst.filter((r) => r.status === 401).length <= 4);
    assert.ok(burst.some((r) => r.status === 429));
    for (let i = 0; i < 5; i++) await d("POST", "/login", { username: "owner", password: "wrong" }, from("8.8.4.4"));
    assert.equal((await d("POST", "/login", { username: "owner", password: "correct-horse-battery" }, from("8.8.4.4"))).status, 429);
    assert.equal((await d("POST", "/login", { username: "owner", password: "correct-horse-battery" }, from("8.8.8.8"))).status, 200);
  });
});

describe("pass card wallet", () => {
  const pw = { confirmPassword: "correct-horse-battery" };
  const iso = (ms) => new Date(ms).toISOString();

  /** A sidecar that serves the pass admin routes and records what the console sends. */
  function passSidecar(f, cards) {
    const sent = [];
    f.fake.ops = () => ({ ok: true, features: ["refunds"] });
    f.fake.routes = {
      "/api/pay/admin/passes/summary": () => ({ ok: true, configured: false, key_present: true, switched_on: false, today: { count: 0 }, month: { count: 0, by_sku: [] }, failures: {} }),
      "/api/pay/admin/passes": () => ({ ok: true, passes: [] }),
      "/api/pay/admin/passes/engine": () => ({ ok: true, config: { plans: [], pool: { channels: {} }, multipliers: {} }, pool: { window_7d: {}, window_5h: {} }, live_options: [{ sku_id: "S1", display_name: "A 性价比 - 日卡", price: 9.9 }] }),
      "/api/pay/admin/passes/order-card/ord_pass_1": () => ({ ok: true, user_id: "cd_uid_2", card: cards.one }),
      "/api/pay/admin/passes/order-card/ord_pass_2": () => ({ ok: true, user_id: "cd_uid_2", card: cards.two }),
      "/api/pay/admin/passes/refund-card": (b) => { sent.push(b); return { ok: true, already: false }; },
      "/api/pay/admin/refunds/ord_pass_1": () => ({ ok: true, refund: { orderId: "ord_pass_1", status: "refunded", amount: 9.9, debits: [] } }),
      "/api/pay/admin/refunds/ord_pass_2": () => ({ ok: true, refund: { orderId: "ord_pass_2", status: "refunded", amount: 19.9, debits: [] } }),
    };
    return sent;
  }

  test("the card wallet shows every state and actions target the sidecar's entitlement", async () => {
    const f = await fixture();
    try {
      const c = await f.operator();
      const now = Date.now();
      passSidecar(f, {});
      f.write("opcpay-sidecar/data/pass-cards.json", { cards: [
        { id: "card_unused", userId: "cd_uid_2", passId: "p1", planId: "day_std", displayName: "A 性价比 - 日卡", kind: "day", paidAt: iso(now - 3600e3), state: "unused" },
        { id: "card_active", userId: "cd_uid_2", passId: "p2", planId: "day_std", displayName: "A 性价比 - 日卡", kind: "day", paidAt: iso(now - 7200e3), state: "activated" },
        { id: "card_queued", userId: "cd_uid_2", passId: "p3", planId: "day_fast", displayName: "B 开发者高速 - 日卡", kind: "day", paidAt: iso(now - 600e3), state: "activated" },
        { id: "card_expired", userId: "cd_uid_2", passId: "p4", planId: "day_std", kind: "day", paidAt: iso(now - 3 * 86400e3), state: "activated" },
        { id: "card_refunded", userId: "cd_uid_2", passId: "p5", planId: "day_std", kind: "day", paidAt: iso(now - 86400e3), state: "refunded", refundReason: "客戶要求" },
      ] });
      f.write("opcpay-sidecar/data/pass-entitlements.json", { byUser: { cd_uid_2: [
        { id: "e_active", cardId: "card_active", planId: "day_std", validFrom: iso(now - 3600e3), validUntil: iso(now + 3600e3) },
        { id: "e_queued", cardId: "card_queued", planId: "day_fast", queued: true, validFrom: iso(now + 3600e3), validUntil: iso(now + 27 * 3600e3) },
        { id: "e_expired", cardId: "card_expired", planId: "day_std", validFrom: iso(now - 2 * 86400e3), validUntil: iso(now - 86400e3) },
      ] } });
      const v = (await c("GET", "/passes")).json;
      assert.equal(v.available, true);
      assert.equal(v.summary.switched_on, false);
      assert.deepEqual(Object.fromEntries(v.cards.map((x) => [x.id, x.status])), { card_active: "active", card_queued: "queued", card_unused: "unused", card_refunded: "refunded", card_expired: "expired" });
      assert.equal(v.cards.find((x) => x.id === "card_unused").refundable, true);
      assert.equal(v.cards.find((x) => x.id === "card_active").refundable, false);
      assert.deepEqual(v.entitlements.filter((e) => e.current).map((e) => e.id), ["e_active"]);
      assert.equal(v.entitlements.find((e) => e.id === "e_queued").status, "queued");
      assert.equal(v.engine.liveOptions[0].display_name, "A 性价比 - 日卡");
      assert.deepEqual((await c("GET", "/customers/2")).json.passes.map((e) => e.status).sort(), ["active", "expired", "queued"]);
    } finally { f.close(); }
  });

  test("card refunds need the owner and verification, and pass order refunds void only that order's unused card", async () => {
    const f = await fixture();
    try {
      const c = await f.operator();
      const op = await f.operator("helper", "operator");
      const sent = passSidecar(f, {
        one: { id: "card_one", status: "unused", refundable: true },
        two: { id: "card_two", status: "active", refundable: false },
      });
      f.write("opcpay-sidecar/data/pass-cards.json", { cards: [{ id: "card_one", userId: "cd_uid_2", passId: "p1", state: "unused", paidAt: new Date().toISOString() }] });
      const at = new Date().toISOString();
      f.write("opcpay-sidecar/data/orders.json", { orders: [
        { id: "ord_pass_1", rail: "opcpay", product: "pass", status: "paid", currency: "CNY", gross: 9.9, deep: 0, userId: "cd_uid_2", idempotencyKey: "pass:cd_uid_2:k1", purchaseKey: "k1", createdAt: at },
        { id: "ord_pass_2", rail: "opcpay", product: "pass", status: "paid", currency: "CNY", gross: 19.9, deep: 0, userId: "cd_uid_2", idempotencyKey: "pass:cd_uid_2:k2", purchaseKey: "k2", createdAt: at },
      ] });
      f.app.ledger.invalidate();
      const body = { userId: 2, cardId: "card_one", reason: "客戶要求" };
      assert.equal((await op("POST", "/passes/refund-card", { ...body, ...pw })).status, 403);
      assert.equal((await c("POST", "/passes/refund-card", body)).json.error, "step_up_required");
      assert.equal((await c("POST", "/passes/refund-card", { ...body, reason: "", ...pw })).json.error, "reason_required");
      assert.equal((await c("POST", "/passes/refund-card", { ...body, ...pw })).status, 200);
      assert.deepEqual(sent.at(-1), { user_id: "cd_uid_2", card_id: "card_one", reason: "客戶要求", by: "owner" });
      const passCall = f.calls.find((x) => x.path === "/api/pay/admin/passes/refund-card");
      assert.ok(String(passCall.headers["x-cd-console-token"] || "").length >= 32, "pass admin calls carry the console token");

      const one = (await c("POST", "/orders/ord_pass_1/refund", { note: "重複購買", ...pw })).json;
      assert.equal(one.refund.status, "refunded");
      assert.deepEqual(one.cardRefund, { refunded: true, cardId: "card_one", status: "refunded" });
      assert.equal(sent.at(-1).card_id, "card_one");
      const before = sent.length;
      const two = (await c("POST", "/orders/ord_pass_2/refund", { note: "重複購買", ...pw })).json;
      assert.equal(two.refund.status, "refunded");
      assert.equal(two.cardRefund.refunded, false);
      assert.equal(two.cardRefund.reason, "card_not_refundable");
      assert.equal(sent.length, before, "an activated card is never voided and no pass is revoked");
      assert.ok(!f.calls.some((x) => x.path === "/api/pay/admin/passes/revoke"));
    } finally { f.close(); }
  });

  test("upstream account tiers sync into the pass pool channel map only when they change", async () => {
    const f = await fixture();
    try {
      const c = await f.operator();
      passSidecar(f, {});
      const saved = [];
      f.fake.routes["/api/pay/admin/passes/engine"] = (b, method) => { if (method === "PUT") saved.push(b); return { ok: true, config: { plans: [], pool: { channels: {} }, multipliers: {} }, pool: {} }; };
      f.write("opcpay-sidecar/data/pass-engine.json", { plans: [], multipliers: { flash_1214: 0.42, eco: 0.27 }, pool: { channels: { 1: { tier: "plus", credits_7d: 20, credits_5h: null } } } });
      assert.equal((await c("POST", "/passes/sync")).status, 200);
      const last = saved.at(-1);
      assert.deepEqual(last.config.pool.channels["1"], { tier: "plus", credits_7d: 20, credits_5h: null });
      assert.deepEqual(last.config.pool.channels["2"], { tier: "plus", credits_7d: 20, credits_5h: null });
      assert.equal(last.by, "console-sync");
      // The fake sidecar does not persist writes, so store what it was sent.
      f.write("opcpay-sidecar/data/pass-engine.json", last.config);
      const n = saved.length;
      assert.equal((await c("POST", "/passes/sync")).status, 200);
      assert.equal(saved.length, n, "nothing changed, nothing written");
    } finally { f.close(); }
  });
});
