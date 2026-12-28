import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-functional-"));
const env = {
  CD_PAY_DATA_DIR: dir,
  CD_PAY_SESSION_SECRET: "test-session-secret-test-session-secret",
  opcpay_api_key: "test",
  OPCPAY_ENV_FILE: path.join(dir, "none"),
  OPCPAY_SESSION_ENV_FILE: path.join(dir, "none"),
  STRIPE_ENV_FILE: path.join(dir, "none"),
  CD_INVITE_PROGRAM_PATH: path.join(dir, "invite-program.json"),
  CD_INVITE_LADDER_PATH: path.join(dir, "invite-ladder.json"),
  CD_INVITE_OUTBOX_PATH: path.join(dir, "invite-outbox.json"),
  CD_STATUS_HISTORY_DIR: path.join(dir, "status"),
  CD_ROUTE_MIX_DIR: path.join(dir, "mix"),
  CD_SITE_CONFIG_PATH: path.join(dir, "site.json"),
  CD_PRICING_PATH: path.join(dir, "pricing.json"),
  CD_PROVIDERS_PATH: path.join(dir, "providers.json"),
  CD_BILLING_OVERRIDE_PATH: path.join(dir, "billing.json"),
  CD_FREE_API_PROMO_PATH: path.join(dir, "free.json"),
  CD_EXT_TRIAL_PATH: path.join(dir, "ext.json"),
  CD_NEWAPI_ADMIN_TOKEN: "test",
  CD_STATUS_PROBE_KEY: "sk-test",
  CD_STATUS_ALERT_TO: "ops@example.com",
  RESEND_API_KEY: "re_test",
  TURNSTILE_SECRET_KEY: "",
  FAKE_RAILS_LOG: path.join(dir, "rails.jsonl"),
};
fs.writeFileSync(env.CD_FREE_API_PROMO_PATH, JSON.stringify({ enabled: false }));

let credits = 0, creditStatus = 200, registered = null, probeDown = false;
let options = { GroupRatio: JSON.stringify({ default: 0.25, standard: 0.25, promo: 0.2, pentest: 0.25, vip: 1 }), ModelRatio: JSON.stringify({ "deepseek-v4.1-flash": 0.15 }) };
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  const send = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/health") return send(200, { ok: true, public_model: "deepseek-v4.1-flash", public_models: ["deepseek-v4.1-flash"] });
  if (url.pathname === "/v1/chat/completions") {
    if (probeDown) return send(503, { error: { message: "down" } });
    return send(200, { model: body.model, choices: [{ message: { content: "pong" } }] });
  }
  if (url.pathname === "/api/user/manage") {
    credits += 1;
    await new Promise((r) => setTimeout(r, 20));
    return send(creditStatus, { success: creditStatus === 200, message: "x" });
  }
  if (url.pathname === "/api/user/register") { registered = body; return send(200, { success: true }); }
  if (url.pathname === "/api/user/search") return send(200, { success: true, data: [{ id: 42, username: url.searchParams.get("keyword") }] });
  if (/^\/api\/user\/\d+$/.test(url.pathname)) return send(200, { success: true, data: { id: Number(url.pathname.split("/").pop()), created_at: Math.floor(Date.now() / 1000), quota: 0 } });
  if (url.pathname === "/api/option/") {
    if (req.method === "PUT") { options[body.key] = body.value; return send(200, { success: true }); }
    return send(200, { success: true, data: Object.entries(options).map(([key, value]) => ({ key, value })) });
  }
  send(200, { success: true, data: {} });
});

let proc, base;
before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const fake = `http://127.0.0.1:${server.address().port}`;
  Object.assign(env, { CD_NEWAPI_BASE: fake, CD_ROUTING_PROXY_URL: fake });
  Object.assign(process.env, env);
  const tmp = http.createServer();
  await new Promise((r) => tmp.listen(0, "127.0.0.1", r));
  const port = tmp.address().port;
  await new Promise((r) => tmp.close(r));
  proc = spawn(process.execPath, ["--import", "./test/fake-rails.mjs", "server.js"], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, ...env, PORT: String(port), CD_PAY_BIND: "127.0.0.1", CD_STATUS_HISTORY_DIR: path.join(dir, "status-srv"), RESEND_API_KEY: "" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => String(d).includes('"listening"') && resolve());
    proc.on("exit", (c) => reject(new Error(`sidecar exited ${c}`)));
  });
  base = `http://127.0.0.1:${port}`;
});
after(() => { proc?.kill(); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("registering with an invite link binds the inviter", async () => {
  const ladder = await import("../lib/invite-ladder.js");
  const code = ladder.ensureInviteCodeForUser(9).code.code;
  const res = await fetch(`${base}/api/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "newbie", password: "Passw0rd!", email: "newbie@example.org", verification_code: "abc123", aff_code: code }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(registered.aff_code, undefined);
  assert.equal(String(ladder.getRelation(42)?.inviter_id), "9");
  assert.equal(fs.statSync(path.join(dir, "credits.json")).mode & 0o777, 0o640);
  const long = await (await fetch(`${base}/api/auth/check-username?username=${"a".repeat(21)}`)).json();
  assert.equal(long.reason, "invalid");
});

test("concurrent promo and welcome grants credit once", async () => {
  const promo = await import("../lib/promo.js");
  const welcome = await import("../lib/welcome.js");
  assert.equal(promo.createPromo({ code: "bad code!", deep: 1, max_uses: 1 }).error, "invalid_code");
  assert.equal(promo.createPromo({ code: "ONCE", deep: 1, max_uses: 1 }).ok, true);
  credits = 0;
  const both = await Promise.all([promo.grantPromoRedeem(50, "ONCE"), promo.grantPromoRedeem(51, "ONCE")]);
  assert.equal(both.filter((r) => r.ok).length, 1);
  assert.equal(credits, 1);
  credits = 0;
  await Promise.all([welcome.grantWelcomeDeep(60), welcome.grantWelcomeDeep(60)]);
  assert.equal(credits, 1);
  promo.createPromo({ code: "MAYBE", deep: 1, max_uses: 5 });
  creditStatus = 500;
  assert.equal((await promo.grantPromoRedeem(70, "MAYBE")).ok, false);
  creditStatus = 200;
  assert.equal((await promo.grantPromoRedeem(70, "MAYBE")).ok, false);
});

test("pricing sync follows the pentest group and refuses a partial map", async () => {
  const pricing = await import("../lib/pricing.js");
  const r = await pricing.syncNewApiGroupRatio(pricing.readPricing());
  assert.equal(r.ok, true, r.detail);
  const g = JSON.parse(options.GroupRatio);
  assert.equal(g.pentest, g.default);
  assert.equal(g.vip, 1);
  options.GroupRatio = "";
  assert.equal((await pricing.syncNewApiGroupRatio(pricing.readPricing())).detail, "group_ratio_unreadable");
  const cur = pricing.readPricing().standard.off_peak;
  const next = pricing.mergePricing({ standard: { off_peak: { input_miss: cur.input_miss * 2 } } });
  assert.ok(next.standard.off_peak.group_ratio > cur.group_ratio);
});

test("reports use the scrubbed requested model and label invite rewards", async () => {
  const mix = await import("../lib/route-mix.js");
  const store = await import("../lib/store.js");
  const log = { type: 2, model_name: "deepseek-v4.1-flash", prompt_tokens: 10, completion_tokens: 5, quota: 1, other: JSON.stringify({ admin_info: { cd_requested_model: "deepseek-v4.1-flash-eco" } }) };
  assert.equal(mix.requestedModelFromLog(log), "deepseek-v4.1-flash-eco");
  assert.equal(store.toConsoleOrder({ id: "x", rail: "invite_success_inviter", status: "paid" }).method, "invite_reward");
});

test("status alerts wait for a second failure and retry a failed send", async () => {
  const status = await import("../lib/status-history.js");
  const real = globalThis.fetch;
  let mail = 500, sent = 0;
  globalThis.fetch = async (u, init) => {
    if (String(u).startsWith("https://api.resend.com/")) { sent += 1; return new Response("{}", { status: mail }); }
    return real(u, init);
  };
  const state = path.join(env.CD_STATUS_HISTORY_DIR, "alert-state.json");
  try {
    probeDown = true;
    await status.runAndRecordProbe("cron");
    assert.equal(sent, 0);
    await status.runAndRecordProbe("cron");
    assert.equal(sent, 1);
    assert.equal(fs.existsSync(state), false);
    mail = 200;
    await status.runAndRecordProbe("cron");
    assert.equal(JSON.parse(fs.readFileSync(state, "utf8")).state, "down");
    probeDown = false;
    await status.runAndRecordProbe("cron");
    assert.equal(JSON.parse(fs.readFileSync(state, "utf8")).state, "ok");
  } finally { globalThis.fetch = real; }
});
