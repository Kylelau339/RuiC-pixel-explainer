import test from "node:test";
import assert from "node:assert/strict";
import { openCommunityDb } from "./community-db.js";
import { createCommunitySsr, renderMarkdownHtml } from "./community-ssr.js";

function makeStore(t) {
  const store = openCommunityDb({ dbPath: ":memory:" });
  t.after(() => {
    try { store.db.close(); } catch {}
  });
  const now = Date.now();
  store.db
    .prepare(
      `INSERT INTO forum_profiles(user_id, public_id, handle, bio, badge, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run("cd_uid_1001", "u_official01", "CacheDeepOfficial", "Official", "staff", now, now);
  store.db
    .prepare(
      `INSERT INTO forum_profiles(user_id, public_id, handle, bio, badge, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run("cd_uid_2002", "u_member02", "alice_dev", "", "", now, now);
  return store;
}

function invoke(ssr, method, rawUrl, headers = {}) {
  const url = new URL(rawUrl, "https://cachedeep.com");
  const req = { method, url: rawUrl, headers: { host: "cachedeep.com", ...headers } };
  const res = {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, h = {}) {
      this.status = status;
      this.headers = h;
    },
    end(payload = "") {
      this.body = String(payload);
    },
  };
  const handled = ssr.handleSsr(req, res, url.pathname, url);
  return { handled, status: res.status, headers: res.headers, text: res.body };
}

test("renderMarkdownHtml escapes XSS, blocks unsafe URLs, enforces ugc nofollow, and renders GFM tables", () => {
  const md = [
    "## 價格對照",
    "",
    "| 模型 | 離峰 | 高峰 |",
    "| :--- | ---: | ---: |",
    "| `deepseek-v4.1-flash` | **`$0`（永久免費）** | $0.15 |",
    "",
    '<script>alert("xss")</script> ![img](https://evil.test/a.png)',
    "[SafeDoc](/docs/#cache) [Ext](https://github.com/org/repo) [Bad](javascript:alert(1))",
  ].join("\n");

  const html = renderMarkdownHtml(md);
  assert.match(html, /<table class="cd-md-table">/);
  assert.match(html, /<th scope="col" style="text-align:right">離峰<\/th>/);
  assert.match(html, /<code class="cd-md-code">deepseek-v4\.1-flash<\/code>/);
  assert.match(html, /<strong><code class="cd-md-code">\$0<\/code>（永久免費）<\/strong>/);
  assert.doesNotMatch(html, /<script>/i);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img\b/i);
  assert.match(html, /href="\/docs\/#cache"/);
  assert.doesNotMatch(html, /href="\/docs\/#cache"[^>]*nofollow/);
  assert.match(html, /href="https:\/\/github\.com\/org\/repo"[^>]*rel="ugc nofollow noopener noreferrer"/);
  assert.doesNotMatch(html, /href="javascript:/i);
});

test("community SSR serves indexable list, DiscussionForumPosting, sitemap, RSS, noindex filters, 404/405 guards", (t) => {
  const store = makeStore(t);
  const now = Date.now();
  const insT = store.db.prepare(
    `INSERT INTO forum_threads(slug, author_id, category_slug, tags_json, title, body_md, status, pinned, reply_count, upvote_count, last_activity_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const t1 = Number(
    insT.run(
      "model-compare",
      "cd_uid_1001",
      "models",
      JSON.stringify(["deepseek", "pricing"]),
      "deepseek-v4.1-flash 與 kimi-k3.2-flash 比較",
      "完整測試說明與價格對照：\n\n| 模型 | 離峰 |\n| --- | --- |\n| deepseek-v4.1-flash | $0.075 |\n\n快取命中輸入永久 $0 不計費，詳見 [文件](/docs/)。",
      "published",
      1,
      1,
      5,
      now,
      now,
      now
    ).lastInsertRowid
  );
  const tPending = Number(
    insT.run(
      "spam-pending",
      "cd_uid_2002",
      "general",
      "[]",
      "待審垃圾貼文",
      "這是一篇應該不可公開被搜尋引擎看到的待審核內容長度超過四十個字元測試測試測試。",
      "pending_review",
      0,
      0,
      0,
      now,
      now,
      now
    ).lastInsertRowid
  );
  const tShort = Number(
    insT.run("thin-post", "cd_uid_2002", "general", "[]", "簡短帖", "短內文", "published", 0, 0, 0, now, now, now).lastInsertRowid
  );

  store.db
    .prepare(
      `INSERT INTO forum_posts(thread_id, author_id, body_md, status, upvote_count, is_helpful, created_at, updated_at)
       VALUES (?, ?, ?, 'published', 2, 1, ?, ?)`
    )
    .run(t1, "cd_uid_2002", "實測 <img src=x onerror=alert(1)> 快取命中率 82%。", now, now);

  const ssr = createCommunitySsr({ db: store, publicOrigin: "https://cachedeep.com" });

  // 1. /community -> 301 /community/
  const redir = invoke(ssr, "GET", "/community");
  assert.equal(redir.handled, true);
  assert.equal(redir.status, 301);
  assert.equal(redir.headers.Location, "/community/");

  // 2. Non-GET -> 405
  const postRes = invoke(ssr, "POST", "/community/");
  assert.equal(postRes.status, 405);

  // 3. Clean list -> 200, index, follow, no Set-Cookie, hides pending_review, zero internal IDs
  const list = invoke(ssr, "GET", "/community/", { cookie: "cd_pay_session=secret" });
  assert.equal(list.status, 200);
  assert.equal(list.headers["Set-Cookie"], undefined);
  assert.match(list.headers["Cache-Control"], /public, max-age=/);
  assert.match(list.text, /<meta name="robots" content="index, follow" \/>/);
  assert.match(list.text, /<link rel="canonical" href="https:\/\/cachedeep\.com\/community\/" \/>/);
  assert.match(list.text, /CollectionPage/);
  assert.match(list.text, new RegExp(`/community/t/${t1}`));
  assert.doesNotMatch(list.text, /待審垃圾貼文/);
  assert.doesNotMatch(list.text, /cd_uid_1001|cd_uid_2002|secret/);
  assert.doesNotMatch(list.text, /\|\s*deepseek-v4\.1-flash/);

  // 4. Filtered / searched -> noindex, follow + clean canonical
  const filtered = invoke(ssr, "GET", "/community/?q=deepseek");
  assert.equal(filtered.status, 200);
  assert.match(filtered.text, /<meta name="robots" content="noindex, follow" \/>/);
  assert.match(filtered.text, /<link rel="canonical" href="https:\/\/cachedeep\.com\/community\/" \/>/);

  // 5. Thread detail -> 200, DiscussionForumPosting JSON-LD, table, escaped reply
  const detail = invoke(ssr, "GET", `/community/t/${t1}`);
  assert.equal(detail.status, 200);
  assert.match(detail.text, /"@type":"DiscussionForumPosting"/);
  assert.match(detail.text, /<table class="cd-md-table">/);
  assert.match(detail.text, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(detail.text, /<img src=x/i);
  assert.match(detail.text, /href="\/console\/#community\/t\/1"/);
  assert.match(detail.text, /UTC\+8/);
  assert.doesNotMatch(detail.text, /\bHKT\b/);
  assert.doesNotMatch(detail.text, /cd_uid_1001|cd_uid_2002/);

  // 6. Pending review -> 404 + noindex
  const pendingRes = invoke(ssr, "GET", `/community/t/${tPending}`);
  assert.equal(pendingRes.status, 404);
  assert.match(pendingRes.text, /noindex, nofollow/);

  // 7. Short/thin thread -> 200 noindex, follow
  const thinRes = invoke(ssr, "GET", `/community/t/${tShort}`);
  assert.equal(thinRes.status, 200);
  assert.match(thinRes.text, /noindex, follow/);

  // 8. Sitemap includes t1, excludes pending & thin
  const sm = invoke(ssr, "GET", "/sitemap-community.xml");
  assert.equal(sm.status, 200);
  assert.match(sm.headers["Content-Type"], /xml/);
  assert.match(sm.text, new RegExp(`https://cachedeep\\.com/community/t/${t1}</loc>`));
  assert.doesNotMatch(sm.text, new RegExp(`/community/t/${tPending}</loc>`));
  assert.doesNotMatch(sm.text, new RegExp(`/community/t/${tShort}</loc>`));

  // 9. RSS 2.0 feed
  const rss = invoke(ssr, "GET", "/community/rss.xml");
  assert.equal(rss.status, 200);
  assert.match(rss.headers["Content-Type"], /rss\+xml/);
  assert.match(rss.text, /<rss version="2.0"/);
  assert.match(rss.text, new RegExp(`<link>https://cachedeep\\.com/community/t/${t1}</link>`));
});
