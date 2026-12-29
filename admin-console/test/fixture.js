import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

const SCHEMA = `
CREATE TABLE options (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE channels (id INTEGER PRIMARY KEY, type INT, status INT, name TEXT, weight INT, created_time INT, test_time INT, response_time INT,
  base_url TEXT, models TEXT, "group" TEXT, used_quota INT, model_mapping TEXT, priority INT, auto_ban INT, other_info TEXT, tag TEXT, remark TEXT, key TEXT);
CREATE TABLE abilities (channel_id INT, enabled INT, priority INT, weight INT);
CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, display_name TEXT, email TEXT, role INT, status INT, "group" TEXT, remark TEXT,
  quota INT, used_quota INT, request_count INT, inviter_id INT, aff_count INT, created_at INT, last_login_at INT, deleted_at TEXT, password TEXT);
CREATE TABLE tokens (id INTEGER PRIMARY KEY, user_id INT, name TEXT, status INT, created_time INT, accessed_time INT, expired_time INT,
  remain_quota INT, unlimited_quota INT, used_quota INT, "group" TEXT, key TEXT, deleted_at TEXT);
CREATE TABLE redemptions (id INTEGER PRIMARY KEY, key TEXT, status INT, name TEXT, quota INT, created_time INT, redeemed_time INT,
  used_user_id INT, expired_time INT, deleted_at TEXT);
CREATE TABLE logs (id INTEGER PRIMARY KEY, user_id INT, created_at INT, type INT, content TEXT, username TEXT, token_name TEXT, model_name TEXT,
  quota INT, prompt_tokens INT, completion_tokens INT, use_time INT, is_stream INT, channel_id INT, "group" TEXT, request_id TEXT, other TEXT);
`;

export async function fixture(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cd-admin-"));
  const dir = (p) => { const d = path.join(root, p); fs.mkdirSync(d, { recursive: true }); return d; };
  const write = (p, v) => fs.writeFileSync(path.join(root, p), typeof v === "string" ? v : JSON.stringify(v));
  dir("new-api/data"); dir("opcpay-sidecar/data"); dir("config"); dir("data/route-mix"); dir("data/status-history");

  const now = Math.floor(Date.now() / 1000);
  const db = new DatabaseSync(path.join(root, "new-api/data/one-api.db"));
  db.exec(SCHEMA);
  db.exec(`
    ALTER TABLE channels ADD COLUMN test_model TEXT DEFAULT ''; ALTER TABLE channels ADD COLUMN setting TEXT DEFAULT ''; ALTER TABLE channels ADD COLUMN settings TEXT DEFAULT '';
    ALTER TABLE channels ADD COLUMN param_override TEXT DEFAULT ''; ALTER TABLE channels ADD COLUMN header_override TEXT DEFAULT '';
    ALTER TABLE abilities ADD COLUMN "group" TEXT DEFAULT 'default'; ALTER TABLE abilities ADD COLUMN model TEXT DEFAULT 'deepseek-v4.1-flash';
    ALTER TABLE users ADD COLUMN auth_version INT DEFAULT 1;
    ALTER TABLE tokens ADD COLUMN model_limits_enabled INT DEFAULT 0; ALTER TABLE tokens ADD COLUMN model_limits TEXT DEFAULT ''; ALTER TABLE tokens ADD COLUMN allow_ips TEXT DEFAULT '';
    ALTER TABLE tokens ADD COLUMN cross_group_retry INT DEFAULT 0; ALTER TABLE tokens ADD COLUMN auto_groups TEXT DEFAULT ''; ALTER TABLE tokens ADD COLUMN allow_user_quota_query INT DEFAULT 1;
    ALTER TABLE logs ADD COLUMN token_id INT DEFAULT 1; ALTER TABLE logs ADD COLUMN ip TEXT DEFAULT ''; ALTER TABLE logs ADD COLUMN upstream_request_id TEXT DEFAULT '';
  `);
  const opt = db.prepare("INSERT INTO options VALUES (?, ?)");
  const both = (v) => JSON.stringify({ "deepseek-v4.1-flash": v, "deepseek-v4.1-flash-eco": v });
  opt.run("GroupRatio", JSON.stringify({ default: 0.5, standard: 0.5, promo: 0.225, vip: 1 }));
  opt.run("ModelRatio", both(0.15)); opt.run("CompletionRatio", both(4)); opt.run("CacheRatio", both(0)); opt.run("RetryTimes", "4");
  const ch = db.prepare(`INSERT INTO channels (id, type, status, name, weight, created_time, test_time, response_time, base_url, models, "group", used_quota, model_mapping, priority, auto_ban, other_info, tag, remark, key) VALUES (?, 58, 1, ?, 0, ?, 0, 0, 'https://up.example', 'deepseek-v4.1-flash,deepseek-v4.1-flash-eco', 'default', 0, '{"deepseek-v4.1-flash":"deepseek-v4.1-flash-1214"}', ?, 1, '{}', ?, '', 'upstream-secret')`);
  ch.run(1, "One", now - 86400, 10, ""); ch.run(2, "Two", now - 86400, 1, "od-plus-2");
  db.exec("INSERT INTO abilities (channel_id, enabled, priority, weight) VALUES (1, 1, 10, 0), (2, 1, 1, 0)");
  const user = db.prepare(`INSERT INTO users (id, username, display_name, email, role, status, "group", remark, quota, used_quota, request_count, inviter_id, aff_count, created_at, last_login_at, deleted_at, password) VALUES (?, ?, ?, ?, ?, 1, 'default', '', ?, 0, 0, 0, 0, ?, ?, NULL, 'hash')`);
  user.run(1, "root", "root", "r@x", 100, 0, now - 86400, now);
  user.run(2, "alice", "alice", "a@x", 1, 500000, now - 3600, now);
  db.prepare(`INSERT INTO tokens (id, user_id, name, status, created_time, accessed_time, expired_time, remain_quota, unlimited_quota, used_quota, "group", key, deleted_at) VALUES (1, 2, 'k', 1, ?, ?, -1, 0, 1, 0, '', 'abcdefghijklmnopqrstuvwxyz', NULL)`).run(now, now);
  db.prepare(`INSERT INTO redemptions VALUES (1, 'redeemsecretcode', 1, 'r', 50000, ?, 0, 0, 0, NULL)`).run(now);
  const log = (at, { user = 2, channel = 1, eco = false, model = "deepseek-v4.1-flash", requested, upstream, prompt = 1e6, completion = 0, cache = 0, quota = 75000 } = {}) =>
    db.prepare(`INSERT INTO logs (user_id, created_at, type, content, username, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, is_stream, channel_id, "group", request_id, other)
      VALUES (?, ?, 2, '', 'alice', 'k', ?, ?, ?, ?, 5, 1, ?, 'default', 'req', ?)`)
      .run(user, at, model, quota, prompt, completion, channel, JSON.stringify({ cache_tokens: cache, cache_ratio: 0, group_ratio: 0.5, frt: 800, ...(upstream ? { upstream_model_name: upstream } : {}), response_model: { requested_model: requested || (eco ? "deepseek-v4.1-flash-eco" : model) } }));

  const at = new Date((now - 60) * 1000).toISOString();
  write("opcpay-sidecar/data/orders.json", { orders: [
    { id: "o1", rail: "opcpay", status: "paid", currency: "CNY", gross: 67, deep: 100, userId: "cd_uid_2", createdAt: at },
    { id: "o2", rail: "stripe", status: "paid", currency: "HKD", gross: 78, deep: 100, userId: "cd_uid_2", createdAt: at },
    { id: "o3", rail: "redeem", status: "paid", deep: 10, userId: "cd_uid_2", createdAt: at },
  ] });
  write("opcpay-sidecar/data/intents.json", { intents: { i1: { userId: "cd_uid_2", idempotencyKey: "i1", rail: "stripe", deep: 30, gross: 24.1, status: "STRIPE_CHECKOUT", createdAt: at } } });
  const pricing = { model: "deepseek-v4.1-flash", active_window: "peak", standard: { peak: { group_ratio: 0.5 }, off_peak: { group_ratio: 0.25 }, group_ratio: 0.5 }, promo: { group_ratio: 0.225 }, active_campaign: null };
  const site = { announcement: { enabled: true, text_zh: "原公告", text_en: "orig", link: "", severity: "info" }, promo: { cacheHitFree: true }, welcome_deep: 3 };
  write("config/pricing.json", pricing);
  write("config/site.json", site);
  write("data/status-history/probes.jsonl", JSON.stringify({ at, state: "ok", ms: 900, completion_ok: true }) + "\n");
  write(`data/route-mix/routes-${new Date().toISOString().slice(0, 10)}.jsonl`, JSON.stringify({ ts: at, pool: "text_simple", upstream_model: "deepseek-v4.1-flash-eco", status: 200, reason: "score 10 < T_simple 75" }) + "\n");

  const calls = [];
  const fake = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const body = b ? JSON.parse(b) : null;
      const u = new URL(req.url, "http://x");
      calls.push({ method: req.method, path: u.pathname, body, headers: req.headers });
      let out = { success: true, ok: true, data: {} };
      if (u.pathname === "/emails" && fake.failMail) { res.statusCode = 500; out = { error: "mail_failed" }; }
      if (u.pathname === "/api/option/" && req.method === "GET") out.data = db.prepare("SELECT key, value FROM options").all();
      if (u.pathname === "/api/option/" && req.method === "PUT") db.prepare("INSERT OR REPLACE INTO options VALUES (?, ?)").run(body.key, body.value);
      if (u.pathname === "/api/pricing" && req.method === "PUT") {
        if (body.standard?.peak) pricing.standard.peak = body.standard.peak;
        if (body.standard?.off_peak) pricing.standard.off_peak = body.standard.off_peak;
        if (body.promo) pricing.promo = body.promo;
        if ("active_campaign" in body) pricing.active_campaign = body.active_campaign;
        write("config/pricing.json", pricing);
        out = { ok: true, pricing, billing_sync: { ok: true } };
      }
      if (u.pathname === "/api/site-config" && req.method === "PUT") {
        if (body.announcement) site.announcement = body.announcement;
        if (body.promo) Object.assign(site.promo, body.promo);
        if (body.welcome_deep != null) site.welcome_deep = body.welcome_deep;
        write("config/site.json", site);
        out = { ok: true, billing_sync: { ok: true } };
      }
      const option = (k) => JSON.parse(db.prepare("SELECT value FROM options WHERE key = ?").get(k).value);
      const setOption = (k, v) => db.prepare("INSERT OR REPLACE INTO options VALUES (?, ?)").run(k, typeof v === "string" ? v : JSON.stringify(v));
      if (u.pathname === "/api/option/model_pricing/issues") out.data = [];
      if (u.pathname === "/api/option/model_pricing" && req.method === "GET") out.data = { entries: [], empty_version: "v0" };
      if (u.pathname === "/api/option/model_pricing" && req.method === "PATCH") for (const ch of body.changes) for (const [k, v] of Object.entries(ch.pricing)) setOption(k, { ...option(k), [ch.model_name]: v });
      if (u.pathname === "/api/option/request_policy") for (const [k, v] of Object.entries(body.options)) setOption(k, v);
      const one = /^\/api\/channel\/(\d+)$/.exec(u.pathname);
      if (one) out.data = db.prepare("SELECT * FROM channels WHERE id = ?").get(Number(one[1]));
      if (u.pathname === "/api/channel/" && req.method === "PUT") {
        db.prepare('UPDATE channels SET models = ?, "group" = ?, model_mapping = ?, priority = ? WHERE id = ?').run(body.models, body.group, body.model_mapping, body.priority, body.id);
        if (body.key) db.prepare("UPDATE channels SET key = ? WHERE id = ?").run(body.key, body.id);
        if (fake.syncAbilities) db.prepare("UPDATE abilities SET priority = ? WHERE channel_id = ?").run(body.priority, body.id);
      }
      const st = /^\/api\/channel\/(\d+)\/status$/.exec(u.pathname);
      if (st) db.prepare("UPDATE channels SET status = ? WHERE id = ?").run(body.status, Number(st[1]));
      if (u.pathname === "/api/channel/status/batch") for (const i of body.ids) db.prepare("UPDATE channels SET status = ? WHERE id = ?").run(body.status, i);
      if (u.pathname === "/api/channel/batch") for (const i of body.ids) db.prepare("DELETE FROM channels WHERE id = ?").run(i);
      if (u.pathname === "/api/user/manage" && body.action === "add_quota") db.prepare("UPDATE users SET quota = quota + ? WHERE id = ?").run(body.mode === "subtract" ? -body.value : body.value, body.id);
      if (u.pathname === "/api/user/" && req.method === "PUT") db.prepare('UPDATE users SET "group" = ?, display_name = ?, remark = ? WHERE id = ?').run(body.group, body.display_name, body.remark, body.id);
      if (u.pathname === "/internal/runtime") {
        const file = path.join(root, "data/route-mix/runtime/config.json");
        const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
        const defaults = { enable_heuristic: true, T_simple: 75, weights: { input_tokens: 25, output_demand: 15, structure: 20, multi_turn: 15, cognitive_verbs: 15, trivial: -20, tools: 10 }, max_inflight: 16 };
        out = { ok: true, revision: doc.revision || "", defaults, settings: { ...defaults, ...doc.settings }, models: doc.models || [], hidden_models: doc.hidden_models || [], denied_tokens: doc.denied_tokens || [] };
      }
      if (u.pathname === "/api/pay/admin/console-ops") {
        if (fake.ops) out = fake.ops();
        else { res.statusCode = 404; out = { error: "not_found" }; }
      }
      if (fake.routes?.[u.pathname]) out = fake.routes[u.pathname](body, req.method) ?? out;
      if (u.pathname === "/edge") { res.statusCode = 401; out = {}; }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const fakeUrl = `http://127.0.0.1:${fake.address().port}`;

  const cfg = loadConfig({
    CD_ROOT: root, CD_ADMIN_DATA_DIR: path.join(root, "admin"), CD_SELF_HEAL_LOG: path.join(root, "none"), CD_REAPER_LOG: path.join(root, "none"),
    CD_NEWAPI_BASE: fakeUrl, CD_SIDECAR_BASE: fakeUrl, CD_ROUTING_PROXY_URL: fakeUrl, CD_EDGE_PROBE_URL: `${fakeUrl}/edge`, CD_SITE_PROBE_URL: fakeUrl,
    CD_ADMIN_NEWAPI_TOKEN: "test-token", CD_ADMIN_NEWAPI_USER_ID: "1", RESEND_API_KEY: "rk", CD_RESEND_URL: `${fakeUrl}/emails`,
    CD_ADMIN_WRITES: "1", CD_ADMIN_JOBS: "0", CD_ADMIN_REQUIRE_TOTP: "0", CD_ADMIN_UPSTREAM_HOSTS: "up.example,amr-link.open-design.ai", ...env,
  });
  const app = createApp(cfg);
  app.startJobs();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const client = () => {
    let cookie = "", csrf = "";
    return async (method, p, body, headers = {}) => {
      const r = await fetch(`${base}/admin/api${p}`, { method, headers: { cookie, "x-csrf-token": csrf, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      const text = await r.text();
      let json; try { json = JSON.parse(text); } catch { json = { text }; }
      if (json.csrf) csrf = json.csrf;
      return { status: r.status, json, headers: r.headers };
    };
  };
  const operator = async (username = "owner", role = "owner") => {
    await app.auth.createOperator({ username, role, password: "correct-horse-battery" });
    const c = client();
    const r = await c("POST", "/login", { username, password: "correct-horse-battery" });
    if (r.status !== 200) throw new Error("login failed");
    return c;
  };
  const clone = (src, kid) => {
    db.prepare(`INSERT INTO channels (id, type, status, name, weight, created_time, test_time, response_time, base_url, models, "group", used_quota, model_mapping, priority, auto_ban, other_info, tag, remark, key)
      SELECT ?, type, status, ?, weight, created_time, 0, 0, base_url, 'kimi-k3.2-flash', "group", 0, '{"kimi-k3.2-flash":"kimi-k3.2-flash-eco"}', priority, 1, '{}', ?, '', key FROM channels WHERE id = ?`).run(kid, `Kimi #${src}`, `cd-kimi-${src}`, src);
    db.prepare("INSERT INTO abilities (channel_id, enabled, priority, weight) SELECT ?, enabled, priority, weight FROM abilities WHERE channel_id = ?").run(kid, src);
    app.ledger.invalidate();
  };
  return {
    app, cfg, clone, db, fake, base, root, write, calls, client, operator, log, now, pricing, site,
    close() { app.close(); fake.close(); db.close(); fs.rmSync(root, { recursive: true, force: true }); },
  };
}
