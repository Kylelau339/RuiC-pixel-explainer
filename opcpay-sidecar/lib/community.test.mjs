import test from "node:test";
import assert from "node:assert/strict";
import { openCommunityDb } from "./community-db.js";
import { createCommunityService } from "./community-routes.js";
import { createChangelogService } from "./changelog-routes.js";
import {
  analyzeSpamAndLinks,
  detectSecretLeak,
  escapeXml,
  safeLink,
  validateChartJson,
  validateHandle,
} from "./safe-content.js";

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = headers;
    },
    end(payload = "") {
      this.body = String(payload);
    },
    json() {
      return this.body ? JSON.parse(this.body) : null;
    },
  };
}

function mockReq({ method = "GET", url = "/", body = null, headers = {} } = {}) {
  const raw = body == null ? "" : JSON.stringify(body);
  return {
    method,
    url,
    headers: {
      host: "cachedeep.com",
      "x-cd-client-ip": "203.0.113.10",
      ...headers,
    },
    socket: { remoteAddress: "127.0.0.1" },
    async *[Symbol.asyncIterator]() {
      if (raw) yield Buffer.from(raw, "utf8");
    },
  };
}

async function call(handler, opts, helpers = {}) {
  const url = new URL(opts.url || "/", "https://cachedeep.com");
  const req = mockReq(opts);
  const res = mockRes();
  const matched = await handler(req, res, url.pathname, url, helpers);
  assert.equal(matched, true, `Expected route to match ${opts.method} ${url.pathname}`);
  return { status: res.status, headers: res.headers, text: res.body, json: () => res.json() };
}

test("safe-content validators block secrets, bad handles, unsafe links, and invalid chart_json", () => {
  assert.equal(validateHandle("dev_alice").ok, true);
  assert.equal(validateHandle("極客開發者").ok, true);
  assert.equal(validateHandle("a@b.com").ok, false);
  assert.equal(validateHandle("admin").ok, false);
  assert.equal(validateHandle("sk-123456").ok, false);
  assert.equal(validateHandle("opendesign_fan").ok, false);
  assert.equal(validateHandle("cd_uid_42").ok, false);

  assert.equal(safeLink("https://cachedeep.com/pricing/"), "https://cachedeep.com/pricing/");
  assert.equal(safeLink("/changelog/"), "/changelog/");
  assert.equal(safeLink("javascript:alert(1)"), "");
  assert.equal(safeLink("data:text/html,<script>"), "");
  assert.equal(safeLink("//evil.example.com"), "");

  assert.equal(detectSecretLeak("my key sk-abcdef1234567890abcdef").blocked, true);
  assert.equal(detectSecretLeak("mail me at alice@example.com").blocked, true);
  assert.equal(detectSecretLeak("Bearer abcdefghijklmnopqrstuvwxyz1234").blocked, true);
  assert.equal(detectSecretLeak("normal deepseek-v4.1-flash benchmark 620ms").blocked, false);

  const spam1 = analyzeSpamAndLinks("加V 代充 返佣", { spam_terms: ["加v", "代充"], link_allowlist: [], domain_blocklist: [] });
  assert.equal(spam1.action, "pending_review");
  const spam2 = analyzeSpamAndLinks("check https://bit.ly/free", { spam_terms: [], link_allowlist: [], domain_blocklist: ["bit.ly"] });
  assert.equal(spam2.action, "pending_review");
  const spam3 = analyzeSpamAndLinks("https://foo.example https://bar.example", { spam_terms: [], link_allowlist: ["github.com"], domain_blocklist: [] }, { trusted: false });
  assert.equal(spam3.action, "pending_review");
  const okLink = analyzeSpamAndLinks("https://github.com/org/repo and https://cachedeep.com/docs/", { spam_terms: [], link_allowlist: ["github.com", "cachedeep.com"], domain_blocklist: [] }, { trusted: false });
  assert.equal(okLink.action, "allow");

  const validChart = validateChartJson({
    schema: 1,
    type: "bar_compare",
    title_zh: "價格對照",
    unit: "USD",
    direction: "lower_better",
    series: [
      { key: "before", label_zh: "官方", tone: "muted" },
      { key: "after", label_zh: "CacheDeep", tone: "accent" },
    ],
    items: [{ label_zh: "輸入", values: { before: 0.3, after: 0.15 } }],
  });
  assert.equal(validChart.ok, true);

  // Rejects unknown HTML injection keys, NaN/negative values, and bad schema
  assert.equal(validateChartJson({ schema: 1, type: "bar_compare", title_zh: "x", html: "<script>1</script>", series: [], items: [] }).ok, false);
  assert.equal(validateChartJson({ schema: 2, type: "bar_compare", title_zh: "x", series: [{ key: "a", label_zh: "a" }], items: [{ label_zh: "i", values: { a: 1 } }] }).ok, false);
  assert.equal(validateChartJson({ schema: 1, type: "bar_compare", title_zh: "x", series: [{ key: "a", label_zh: "a" }], items: [{ label_zh: "i", values: { a: -5 } }] }).ok, false);
  assert.equal(validateChartJson({ schema: 1, type: "bar_compare", title_zh: "x", series: [{ key: "a", label_zh: "a" }], items: [{ label_zh: "i", values: { unknown: 1 } }] }).ok, false);

  assert.equal(escapeXml(`<tag attr="x">&'`), "&lt;tag attr=&quot;x&quot;&gt;&amp;&apos;");
});

test("community forum enforces privacy allowlist, secret block, spam quarantine, 3-report auto-hide", async () => {
  const db = openCommunityDb({ dbPath: ":memory:" });
  try {
    const svc = createCommunityService({
      db,
      getUserInfo: async (uid) => ({
        createdAtMs: uid === "cd_uid_99" ? Date.now() - 1000 : Date.now() - 30 * 86400e3,
        paidDeep: uid === "cd_uid_10" ? 50 : 0,
        emailVerified: true,
      }),
    });
    const asUser = (uid) => ({ readSession: () => ({ userId: uid, username: "secret@email.example" }), clientIp: () => `198.51.100.${uid.split("_").pop()}` });

    // Create profiles for 4 users
    for (const [uid, handle] of [["cd_uid_10", "builder_ten"], ["cd_uid_11", "reader_one"], ["cd_uid_12", "reader_two"], ["cd_uid_13", "reader_three"], ["cd_uid_99", "newbie_99"]]) {
      const r = await call(svc.handlePublic, { method: "PUT", url: "/api/community/me/profile", body: { handle, bio: "testing" } }, asUser(uid));
      assert.equal(r.status, 200);
      assert.equal(r.json().profile.handle, handle);
      assert.equal("user_id" in r.json().profile, false);
      assert.equal("email" in r.json().profile, false);
    }

    // Reject secret leak in post body
    const leak = await call(svc.handlePublic, {
      method: "POST",
      url: "/api/community/threads",
      body: { category: "tips", title: "My key help", body_md: "Here is sk-1234567890abcdef1234567890" },
    }, asUser("cd_uid_10"));
    assert.equal(leak.status, 400);
    assert.equal(leak.json().error, "secret_detected");

    // Publish valid benchmark thread
    const pub = await call(svc.handlePublic, {
      method: "POST",
      url: "/api/community/threads",
      body: {
        category: "benchmarks",
        title: "DeepSeek TTFT Benchmark HKT",
        body_md: "Measured across 50 requests via Cursor with https://github.com/cachedeep/demo.",
        tags: ["cursor", "ttft"],
        bench: { model: "deepseek-v4.1-flash", tool: "Cursor", ttft_ms: 620, tps: 91, cache_hit_pct: 74, window: "off_peak" },
      },
    }, asUser("cd_uid_10"));
    assert.equal(pub.status, 201);
    assert.equal(pub.json().status, "published");
    const tid = pub.json().thread.id;

    // Public list MUST NEVER contain user_id, email, or cd_uid_
    const list = await call(svc.handlePublic, { method: "GET", url: "/api/community/threads" });
    assert.equal(list.status, 200);
    assert.equal(list.text.includes("cd_uid_"), false);
    assert.equal(list.text.includes("secret@email.example"), false);
    assert.equal(list.text.includes("author_id"), false);
    assert.equal(list.json().items[0].author.handle, "builder_ten");

    // New account in cooldown -> quarantined as pending_review
    const held = await call(svc.handlePublic, {
      method: "POST",
      url: "/api/community/threads",
      body: { category: "general", title: "Hello from brand new account", body_md: "Just joined today, testing cache hits!" },
    }, asUser("cd_uid_99"));
    assert.equal(held.status, 201);
    assert.equal(held.json().status, "pending_review");
    assert.ok(held.json().hold_reasons.includes("new_account_cooldown"));

    // Spam link -> quarantined as pending_review
    const spam = await call(svc.handlePublic, {
      method: "POST",
      url: "/api/community/threads",
      body: { category: "general", title: "Cheap relay deal!", body_md: "Join https://t.me/spamgroup for 代充 返佣 now" },
    }, asUser("cd_uid_11"));
    assert.equal(spam.status, 201);
    assert.equal(spam.json().status, "pending_review");

    // 3 distinct reporters auto-hide published thread
    for (const uid of ["cd_uid_11", "cd_uid_12", "cd_uid_13"]) {
      const rep = await call(svc.handlePublic, {
        method: "POST",
        url: "/api/community/reports",
        body: { target_type: "thread", target_id: tid, reason: "ad_spam", note: "looks promo" },
      }, asUser(uid));
      assert.equal(rep.status, 201);
      if (uid === "cd_uid_13") assert.equal(rep.json().autoHidden, true);
    }
    const listAfter = await call(svc.handlePublic, { method: "GET", url: "/api/community/threads" });
    assert.equal(listAfter.json().total, 0);

    // Admin restores thread & verifies overview
    const restored = await call(svc.handleAdmin, {
      method: "POST",
      url: `/api/pay/admin/community/threads/${tid}/moderate`,
      body: { action: "restore", reason: "false positive" },
    }, { actor: "kyle" });
    assert.equal(restored.status, 200);
    const listRestored = await call(svc.handlePublic, { method: "GET", url: "/api/community/threads" });
    assert.equal(listRestored.json().total, 1);

    // Configurable settings roundtrip
    const sRes = await call(svc.handleAdmin, {
      method: "PUT",
      url: "/api/pay/admin/community/settings",
      body: { auto_hide_reports: 4, rewards_enabled: true, points_daily_cap: 50 },
    }, { actor: "kyle" });
    assert.equal(sRes.status, 200);
    assert.equal(sRes.json().settings.auto_hide_reports, 4);
    assert.equal(sRes.json().settings.rewards_enabled, true);
  } finally {
    db.close();
  }
});

test("phase 2 points enforce daily cap, atomic redeem rollback, and admin clawback", async () => {
  const db = openCommunityDb({ dbPath: ":memory:" });
  try {
    let grantShouldFail = true;
    const svc = createCommunityService({
      db,
      getUserInfo: async () => ({ createdAtMs: Date.now() - 30 * 86400e3, paidDeep: 50, emailVerified: true }),
      grantBonusDeep: async () => (grantShouldFail ? { ok: false, preflight: true, error: "offline" } : { ok: true }),
    });
    const asUser = (uid) => ({ readSession: () => ({ userId: uid }), clientIp: () => "203.0.113.20" });

    await call(svc.handlePublic, { method: "PUT", url: "/api/community/me/profile", body: { handle: "helper_pro" } }, asUser("cd_uid_20"));
    await call(svc.handleAdmin, {
      method: "PUT",
      url: "/api/pay/admin/community/settings",
      body: { rewards_enabled: true, points_per_deep: 100, points_daily_cap: 120, points_monthly_cap: 500 },
    }, { actor: "kyle" });

    // Award 100 pts (within 120 daily cap)
    const a1 = svc.awardPoints({ userId: "cd_uid_20", delta: 100, reason: "verified_bench", refType: "thread", refId: "1", idemKey: "b1", actor: "kyle" });
    assert.equal(a1.ok, true);
    assert.equal(a1.points_balance, 100);

    // Next 30 pts exceeds daily cap 120
    const a2 = svc.awardPoints({ userId: "cd_uid_20", delta: 30, reason: "staff_helpful", refType: "post", refId: "2", idemKey: "h1", actor: "kyle" });
    assert.equal(a2.ok, false);
    assert.equal(a2.error, "daily_points_cap");

    // Failed grant rolls back points atomically
    const rFail = await call(svc.handlePublic, {
      method: "POST",
      url: "/api/community/points/redeem",
      body: { deep: 1 },
      headers: { "idempotency-key": "idem_fail_0001" },
    }, asUser("cd_uid_20"));
    assert.equal(rFail.status, 502);
    const me1 = await call(svc.handlePublic, { method: "GET", url: "/api/community/me" }, asUser("cd_uid_20"));
    assert.equal(me1.json().points_balance, 100);

    // Successful grant deducts points
    grantShouldFail = false;
    const rOk = await call(svc.handlePublic, {
      method: "POST",
      url: "/api/community/points/redeem",
      body: { deep: 1 },
      headers: { "idempotency-key": "idem_ok_0002" },
    }, asUser("cd_uid_20"));
    assert.equal(rOk.status, 200);
    assert.equal(rOk.json().points_balance, 0);

    // Admin clawback works and clamps at 0
    const pubId = me1.json().profile.public_id;
    const claw = await call(svc.handleAdmin, {
      method: "POST",
      url: "/api/pay/admin/community/points/adjust",
      body: { publicId: pubId, delta: -50, reason: "abuse_clawback" },
    }, { actor: "kyle" });
    assert.equal(claw.status, 200);
    assert.equal(claw.json().points_balance, 0);
  } finally {
    db.close();
  }
});

test("changelog hides drafts, escapes RSS XML, serves JSON Feed 1.1, and fails closed on notify", async () => {
  const db = openCommunityDb({ dbPath: ":memory:" });
  try {
    const cl = createChangelogService({ db }); // NO notifyOptIn callback -> must fail closed!

    const draft = await call(cl.handleAdmin, {
      method: "POST",
      url: "/api/pay/admin/changelog",
      body: {
        slug: "2026-12-half-price",
        category: "pricing",
        version_tag: "v6.1",
        title_zh: "雙時段半價上線 <script>alert(1)</script> & 快取獨立計費",
        summary_zh: "deepseek-v4.1-flash 尖峰與離峰皆為官方半價。",
        body_md_zh: "詳情請見 [定價表](https://cachedeep.com/pricing/)。",
        highlights: [{ label: "離峰輸出", value: "$0.30/1M", tone: "accent" }],
        chart: {
          schema: 1,
          type: "bar_compare",
          title_zh: "deepseek-v4.1-flash 價格對照",
          unit: "USD",
          direction: "lower_better",
          series: [
            { key: "official", label_zh: "官方原價", tone: "muted" },
            { key: "cd", label_zh: "CacheDeep", tone: "accent" },
          ],
          items: [{ label_zh: "輸出", values: { official: 1.2, cd: 0.6 } }],
        },
        cta_label: "查看定價",
        cta_url: "/pricing/",
      },
    }, { actor: "kyle" });
    assert.equal(draft.status, 201);
    const id = draft.json().entry.id;

    // Draft MUST NOT appear publicly or in RSS/JSON feeds
    assert.equal((await call(cl.handlePublic, { method: "GET", url: "/api/changelog" })).json().total, 0);
    assert.equal((await call(cl.handlePublic, { method: "GET", url: "/api/changelog/2026-12-half-price" })).status, 404);
    assert.equal((await call(cl.handlePublic, { method: "GET", url: "/api/changelog/rss.xml" })).text.includes("2026-12-half-price"), false);

    // Publish
    const pub = await call(cl.handleAdmin, {
      method: "POST",
      url: `/api/pay/admin/changelog/${id}/status`,
      body: { status: "published", pinned: true },
    }, { actor: "kyle" });
    assert.equal(pub.status, 200);
    assert.equal(pub.json().entry.status, "published");

    // Cannot delete published entry
    const delFail = await call(cl.handleAdmin, { method: "DELETE", url: `/api/pay/admin/changelog/${id}` }, { actor: "kyle" });
    assert.equal(delFail.status, 409);

    // RSS escapes XML special chars strictly
    const rss = await call(cl.handlePublic, { method: "GET", url: "/api/changelog/rss.xml" });
    assert.equal(rss.status, 200);
    assert.equal(rss.headers["Content-Type"], "application/rss+xml; charset=utf-8");
    assert.equal(rss.text.includes("<script>"), false);
    assert.equal(rss.text.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; 快取獨立計費"), true);

    // JSON Feed 1.1 valid
    const jf = await call(cl.handlePublic, { method: "GET", url: "/api/changelog/feed.json" });
    assert.equal(jf.status, 200);
    assert.equal(jf.json().version, "https://jsonfeed.org/version/1.1");
    assert.equal(jf.json().items.length, 1);
    assert.equal(jf.json().items[0]._cachedeep.chart.items[0].values.cd, 0.6);

    // Notify MUST fail closed without opt-in callback
    const nf = await call(cl.handleAdmin, {
      method: "POST",
      url: `/api/pay/admin/changelog/${id}/notify`,
      body: { preview: false },
    }, { actor: "kyle" });
    assert.equal(nf.status, 409);
    assert.equal(nf.json().error, "optin_table_missing");

    // Audit trail recorded
    const aud = await call(cl.handleAdmin, { method: "GET", url: `/api/pay/admin/changelog/${id}` }, { actor: "kyle" });
    assert.ok(aud.json().audit.some((a) => a.action === "create"));
    assert.ok(aud.json().audit.some((a) => a.action === "publish"));
  } finally {
    db.close();
  }
});
