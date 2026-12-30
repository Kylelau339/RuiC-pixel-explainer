import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  SEEDED_TEMPLATES,
  addSuppression,
  getUserPrefs,
  isSuppressed,
  openEmailDb,
  saveEmailSettings,
  upsertUserPrefs,
} from "./email-db.js";
import {
  handleUnsubscribeRequest,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from "./email-unsub.js";
import { processResendWebhook, signSvixForTests } from "./email-webhooks.js";
import { assertNoForbiddenContent, renderEmailContent } from "./email-templates.js";
import { createEmailEngine } from "./email-worker.js";

const UNSUB_SECRET = "test_unsub_secret_at_least_32_bytes_long!";
const WEBHOOK_SECRET = `whsec_${Buffer.from("super_secret_svix_key_for_tests!").toString("base64")}`;

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-email-test-"));
  const dbPath = path.join(dir, "email.db");
  const handle = openEmailDb({ dbPath });
  return { ...handle, dir, cleanup: () => { handle.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function mockRes() {
  return {
    status: 200,
    headers: {},
    body: "",
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers || {};
    },
    end(chunk) {
      this.body = chunk ? String(chunk) : "";
    },
  };
}

function mockReq({ method, url, headers = {}, body = "" }) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.method = method;
  req.url = url;
  req.headers = headers;
  return req;
}

const readRaw = async (req) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
};

test("RFC 8058 unsubscribe: GET never mutates, POST opts out, bad/expired token -> 401", async () => {
  const t = makeTempDb();
  try {
    upsertUserPrefs(t.db, 10, "alice@gmail.com", { product_news: 1, promos: 1, lifecycle_nudges: 1 });
    const nowSec = 1_760_000_000;
    const token = signUnsubscribeToken({ userId: 10, email: "a.lice+tag@gmail.com", category: "marketing", nowSec }, UNSUB_SECRET);

    // Tampered token rejected
    const badCheck = verifyUnsubscribeToken(`${token.slice(0, -2)}xx`, UNSUB_SECRET, { nowSec });
    assert.equal(badCheck.ok, false);
    const badRes = mockRes();
    await handleUnsubscribeRequest({
      req: mockReq({ method: "POST", url: `/api/email/unsubscribe?t=bad`, headers: { accept: "application/json" } }),
      res: badRes,
      url: new URL(`https://cachedeep.com/api/email/unsubscribe?t=bad`),
      db: t.db,
      secret: UNSUB_SECRET,
      readRawBody: readRaw,
      nowSec,
    });
    assert.equal(badRes.status, 401);

    // Expired token rejected
    const expToken = signUnsubscribeToken({ userId: 10, email: "alice@gmail.com", category: "marketing", ttlSec: 60, nowSec: nowSec - 120 }, UNSUB_SECRET);
    assert.equal(verifyUnsubscribeToken(expToken, UNSUB_SECRET, { nowSec }).error, "token_expired");

    // GET renders confirmation HTML without mutating DB
    const getRes = mockRes();
    await handleUnsubscribeRequest({
      req: mockReq({ method: "GET", url: `/api/email/unsubscribe?t=${encodeURIComponent(token)}` }),
      res: getRes,
      url: new URL(`https://cachedeep.com/api/email/unsubscribe?t=${encodeURIComponent(token)}`),
      db: t.db,
      secret: UNSUB_SECRET,
      readRawBody: readRaw,
      nowSec,
    });
    assert.equal(getRes.status, 200);
    assert.match(getRes.body, /確認退訂通知/);
    assert.equal(getUserPrefs(t.db, 10, "alice@gmail.com").product_news, 1);
    assert.equal(getUserPrefs(t.db, 10, "alice@gmail.com").promos, 1);

    // POST List-Unsubscribe=One-Click mutates immediately
    const postRes = mockRes();
    await handleUnsubscribeRequest({
      req: mockReq({
        method: "POST",
        url: `/api/email/unsubscribe?t=${encodeURIComponent(token)}`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
      res: postRes,
      url: new URL(`https://cachedeep.com/api/email/unsubscribe?t=${encodeURIComponent(token)}`),
      db: t.db,
      secret: UNSUB_SECRET,
      readRawBody: readRaw,
      nowSec,
    });
    assert.equal(postRes.status, 200);
    const prefsAfter = getUserPrefs(t.db, 10, "alice@gmail.com");
    assert.equal(prefsAfter.product_news, 0);
    assert.equal(prefsAfter.promos, 0);
    assert.equal(prefsAfter.lifecycle_nudges, 1);
  } finally {
    t.cleanup();
  }
});

test("Svix webhook: bounce/complaint suppression, idempotency, bad sig & replay rejection", () => {
  const t = makeTempDb();
  try {
    const nowSec = 1_760_000_000;
    upsertUserPrefs(t.db, 20, "bob@example.com", { product_news: 1, promos: 1, lifecycle_nudges: 1 });
    t.db.prepare(
      "INSERT INTO email_send_log(user_id, email_canonical, category, dedupe_key, provider_msg_id, status, created_at, sent_at) VALUES (20, 'bob@example.com', 'marketing', 'k1', 're_msg_1', 'sent', ?, ?)"
    ).run(nowSec * 1000, nowSec * 1000);

    const bounceBody = JSON.stringify({
      type: "email.bounced",
      data: { email_id: "re_msg_1", to: ["bob@example.com"], bounce: { type: "Permanent", message: "No such user" } },
    });

    // Bad signature rejected
    const bad = processResendWebhook({
      db: t.db,
      rawBody: bounceBody,
      headers: { "svix-id": "msg_bad", "svix-timestamp": String(nowSec), "svix-signature": "v1,AAAA" },
      secret: WEBHOOK_SECRET,
      nowSec,
    });
    assert.equal(bad.status, 401);

    // Replay >5min rejected
    const staleHeaders = signSvixForTests({ eventId: "msg_stale", timestamp: nowSec - 600, rawBody: bounceBody, secret: WEBHOOK_SECRET });
    const stale = processResendWebhook({ db: t.db, rawBody: bounceBody, headers: staleHeaders, secret: WEBHOOK_SECRET, nowSec });
    assert.equal(stale.status, 401);
    assert.equal(stale.error, "timestamp_out_of_range");

    // Valid bounce accepted
    const goodHeaders = signSvixForTests({ eventId: "msg_1", timestamp: nowSec, rawBody: bounceBody, secret: WEBHOOK_SECRET });
    const ok1 = processResendWebhook({ db: t.db, rawBody: bounceBody, headers: goodHeaders, secret: WEBHOOK_SECRET, nowSec });
    assert.equal(ok1.ok, true);
    assert.equal(ok1.duplicate, false);
    assert.equal(isSuppressed(t.db, "bob@example.com"), "hard_bounce");
    assert.equal(t.db.prepare("SELECT status FROM email_send_log WHERE provider_msg_id = 're_msg_1'").get().status, "bounced");

    // Duplicate event_id is idempotent no-op
    const ok2 = processResendWebhook({ db: t.db, rawBody: bounceBody, headers: goodHeaders, secret: WEBHOOK_SECRET, nowSec });
    assert.equal(ok2.duplicate, true);

    // Complaint suppresses + disables preferences
    const compBody = JSON.stringify({ type: "email.complained", data: { email_id: "re_msg_2", to: ["Bob@example.com"] } });
    const compHeaders = signSvixForTests({ eventId: "msg_2", timestamp: nowSec, rawBody: compBody, secret: WEBHOOK_SECRET });
    const ok3 = processResendWebhook({ db: t.db, rawBody: compBody, headers: compHeaders, secret: WEBHOOK_SECRET, nowSec });
    assert.equal(ok3.ok, true);
    assert.equal(isSuppressed(t.db, "bob@example.com"), "complaint");
    assert.equal(getUserPrefs(t.db, 20, "bob@example.com").lifecycle_nudges, 0);
  } finally {
    t.cleanup();
  }
});

test("cursor_user_id resume across engine restart sends zero duplicates", async () => {
  const t = makeTempDb();
  try {
    const users = [1, 2, 3, 4, 5].map((id) => ({
      id,
      username: `dev${id}`,
      email: `dev${id}@example.org`,
      status: "active",
      role: 1,
      balanceDeep: 10,
      usedDeep: 1,
    }));
    for (const u of users) upsertUserPrefs(t.db, u.id, u.email, { product_news: 1 });
    saveEmailSettings(t.db, { batchSize: 2, dailyCap: 90, otpReserve: 10 });

    const sentPayloads = [];
    const fakeFetch = async (url, init) => {
      const batch = JSON.parse(init.body);
      sentPayloads.push(...batch.map((p) => p.to[0]));
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        json: async () => ({ data: batch.map((_, i) => ({ id: `re_${sentPayloads.length}_${i}` })) }),
      };
    };

    const e1 = createEmailEngine({
      db: t.db,
      env: {},
      resendKey: "re_test_key",
      unsubSecret: UNSUB_SECRET,
      fetchImpl: fakeFetch,
      listUsers: async () => users,
      getOrders: async () => [],
    });
    const camp = e1.queueChangelogBroadcast({
      entryId: "chg_1",
      title: "Kimi 更新",
      summary: "支援 232K 上下文",
      url: "https://cachedeep.com/changelog/",
    });

    // First drain processes batch of 2 (users 1 & 2)
    const r1 = await e1.drainCampaigns();
    assert.equal(r1.sent, 2);
    assert.equal(t.db.prepare("SELECT cursor_user_id FROM email_campaigns WHERE id = ?").get(camp.id).cursor_user_id, 2);

    // Simulate process restart with fresh engine instance
    const e2 = createEmailEngine({
      db: t.db,
      env: {},
      resendKey: "re_test_key",
      unsubSecret: UNSUB_SECRET,
      fetchImpl: fakeFetch,
      listUsers: async () => users,
      getOrders: async () => [],
    });
    const r2 = await e2.drainCampaigns();
    assert.equal(r2.sent, 2);
    const r3 = await e2.drainCampaigns();
    assert.equal(r3.sent, 1);

    assert.equal(sentPayloads.length, 5);
    assert.equal(new Set(sentPayloads).size, 5);
    assert.equal(t.db.prepare("SELECT status FROM email_campaigns WHERE id = ?").get(camp.id).status, "completed");
    assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM email_send_log WHERE status = 'sent'").get().n, 5);
  } finally {
    t.cleanup();
  }
});

test("dailyCap halts marketing before otpReserve while transactional ticket reply still sends", async () => {
  const t = makeTempDb();
  try {
    const users = [1, 2, 3, 4, 5].map((id) => ({
      id,
      username: `u${id}`,
      email: `u${id}@example.org`,
      status: "active",
      role: 1,
      balanceDeep: 5,
    }));
    for (const u of users) upsertUserPrefs(t.db, u.id, u.email, { product_news: 1 });
    saveEmailSettings(t.db, { dailyCap: 5, otpReserve: 2, batchSize: 10 });

    const eng = createEmailEngine({
      db: t.db,
      env: {},
      resendKey: "",
      unsubSecret: UNSUB_SECRET,
      listUsers: async () => users,
      getOrders: async () => [],
    });
    const camp = eng.queueChangelogBroadcast({ entryId: "c2", title: "Updates", summary: "New release", url: "https://cachedeep.com/changelog/" });
    const drain = await eng.drainCampaigns();
    assert.equal(drain.sent, 3);
    assert.equal(drain.haltedByCap, true);
    assert.equal(t.db.prepare("SELECT status FROM email_campaigns WHERE id = ?").get(camp.id).status, "sending");

    // Transactional ticket reply still succeeds using the reserved quota!
    const tx = await eng.sendTicketReplyEmail({
      userId: 1,
      email: "u1@example.org",
      username: "u1",
      ticketPublicId: "tkt_1",
      subject: "Billing check",
      replyPreview: "All settled!",
      messageId: "m1",
    });
    assert.equal(tx.ok, true);
    assert.equal(eng.budgetSnapshot().totalSentToday, 4);
    assert.equal(eng.budgetSnapshot().marketingRemaining, 0);
  } finally {
    t.cleanup();
  }
});

test("winback_30d_2deep targets ONLY prior-paid idle >=30d opted-in users & fires once/quarter", async () => {
  const t = makeTempDb();
  try {
    const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
    const d40 = nowMs - 40 * 86_400_000;
    const d5 = nowMs - 5 * 86_400_000;

    const users = [
      { id: 1, username: "paid_idle", email: "paid@example.org", status: "active", role: 1, balanceDeep: 0.5, usedDeep: 30, requests: 200, lastActiveAt: new Date(d40).toISOString() },
      { id: 2, username: "unpaid_idle", email: "free@example.org", status: "active", role: 1, balanceDeep: 1, usedDeep: 0, requests: 0, lastActiveAt: new Date(d40).toISOString() },
      { id: 3, username: "paid_active", email: "act@example.org", status: "active", role: 1, balanceDeep: 20, usedDeep: 10, requests: 50, lastActiveAt: new Date(d5).toISOString() },
      { id: 4, username: "paid_unsub", email: "unsub@example.org", status: "active", role: 1, balanceDeep: 0, usedDeep: 30, requests: 100, lastActiveAt: new Date(d40).toISOString() },
      { id: 5, username: "paid_bounced", email: "bnc@example.org", status: "active", role: 1, balanceDeep: 0, usedDeep: 30, requests: 100, lastActiveAt: new Date(d40).toISOString() },
    ];
    const orders = [
      { uid: 1, rail: "opcpay", status: "paid", deep: 30, createdAt: new Date(d40 - 86_400_000).toISOString() },
      { uid: 3, rail: "stripe", status: "paid", deep: 50, createdAt: new Date(d5 - 86_400_000).toISOString() },
      { uid: 4, rail: "opcpay", status: "paid", deep: 30, createdAt: new Date(d40 - 86_400_000).toISOString() },
      { uid: 5, rail: "opcpay", status: "paid", deep: 30, createdAt: new Date(d40 - 86_400_000).toISOString() },
    ];
    upsertUserPrefs(t.db, 4, "unsub@example.org", { lifecycle_nudges: 0 });
    addSuppression(t.db, { emailCanonical: "bnc@example.org", reason: "hard_bounce" });

    const granted = [];
    const eng = createEmailEngine({
      db: t.db,
      env: {},
      unsubSecret: UNSUB_SECRET,
      clock: () => nowMs,
      listUsers: async () => users,
      getOrders: async () => orders,
      grantBonusDeep: async (args) => {
        granted.push(args);
        return { ok: true, balanceDeep: 2.5 };
      },
    });

    const r1 = await eng.evaluateAutomatedTriggers({ nowMs });
    assert.equal(r1.triggered, 1);
    assert.equal(granted.length, 1);
    assert.equal(granted[0].newApiUserId, 1);
    assert.equal(granted[0].deep, 2);
    assert.equal(granted[0].source, "winback_30d");

    // Second run in the same quarter sends 0 duplicates and grants 0 extra bonus
    const r2 = await eng.evaluateAutomatedTriggers({ nowMs });
    assert.equal(r2.triggered, 0);
    assert.equal(granted.length, 1);
  } finally {
    t.cleanup();
  }
});

test("templates escape XSS, drop unknown vars, zero pixels, zero forbidden internal IDs", () => {
  for (const tpl of SEEDED_TEMPLATES) {
    const check = assertNoForbiddenContent(`${tpl.subject_tpl}\n${tpl.text_tpl}\n${tpl.html_tpl}`);
    assert.equal(check.ok, true, `Seeded template ${tpl.id} violated: ${check.violations.join(",")}`);
  }

  assert.equal(assertNoForbiddenContent("Model deepseek-v4.1-flash-eco leaked").ok, false);
  assert.equal(assertNoForbiddenContent("Route deepseek-v4.1-flash-1214").ok, false);
  assert.equal(assertNoForbiddenContent("Upstream amr-link.open-design.ai").ok, false);
  assert.equal(assertNoForbiddenContent("Key sk-1234567890abcdefghijklmnop").ok, false);

  const rendered = renderEmailContent({
    template: {
      subject_tpl: "Hello {{username}} {{unknown_var}}",
      text_tpl: "Hi {{username}}, {{unknown_var}}",
      html_tpl: "<p>Hi {{username}} {{unknown_var}}</p>",
    },
    vars: { username: "<script>alert(1)</script>" },
    unsubUrl: "https://cachedeep.com/api/email/unsubscribe?t=abc",
  });
  assert.doesNotMatch(rendered.html, /<script>/i);
  assert.match(rendered.html, /&lt;script&gt;/);
  assert.doesNotMatch(rendered.html, /unknown_var/);
  assert.doesNotMatch(rendered.html, /<img[^>]+width=["']?1/i);
});
