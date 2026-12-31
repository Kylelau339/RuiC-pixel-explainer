import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import Stripe from "stripe";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-prelaunch-"));
const railsLog = path.join(dir, "rails.jsonl");
const WEBHOOK = "whsec_test";
const env = {
  CD_PAY_DATA_DIR: dir,
  CD_PAY_SESSION_SECRET: "test-session-secret-test-session-secret",
  opcpay_api_key: "test",
  OPCPAY_ENV_FILE: path.join(dir, "none"),
  OPCPAY_SESSION_ENV_FILE: path.join(dir, "none"),
  STRIPE_ENV_FILE: path.join(dir, "none"),
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_WEBHOOK_SECRET: WEBHOOK,
  CD_INVITE_SMOKE_MOCK_CREDIT: "1",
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
  CD_EXT_CLAIMS_PER_DAY: "2",
  CD_PUBLIC_READ_IP_MAX: "5",
  TURNSTILE_SECRET_KEY: "",
  FAKE_RAILS_LOG: railsLog,
};
Object.assign(process.env, env);

let newApi, proc, base, cookie;

before(async () => {
  newApi = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: req.url.startsWith("/api/user/self") ? { username: "x" } : {} }));
  });
  await new Promise((r) => newApi.listen(0, "127.0.0.1", r));
  const fake = `http://127.0.0.1:${newApi.address().port}`;
  const tmp = http.createServer();
  await new Promise((r) => tmp.listen(0, "127.0.0.1", r));
  const port = tmp.address().port;
  await new Promise((r) => tmp.close(r));
  proc = spawn(process.execPath, ["--import", "./test/fake-rails.mjs", "server.js"], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, ...env, PORT: String(port), CD_PAY_BIND: "127.0.0.1", CD_NEWAPI_BASE: fake, CD_ROUTING_PROXY_URL: fake },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => String(d).includes('"listening"') && resolve());
    proc.on("exit", (c) => reject(new Error(`sidecar exited ${c}`)));
  });
  base = `http://127.0.0.1:${port}`;
  const { mintSession, setSessionCookieHeader } = await import("../lib/session.js");
  cookie = (id) => setSessionCookieHeader(mintSession({ userId: `cd_uid_${id}`, username: `u${id}` })).split(";")[0];
});

after(async () => {
  if (proc && proc.exitCode === null) {
    const exited = new Promise((r) => proc.once("exit", r));
    proc.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
  }
  newApi.closeAllConnections();
  newApi.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function call(p, { body, user = 7, headers = {}, method } = {}) {
  const res = await fetch(base + p, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", cookie: cookie(user), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const rails = (name) => (fs.existsSync(railsLog) ? fs.readFileSync(railsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.call === name) : []);
const intent = (id, key) => JSON.parse(fs.readFileSync(path.join(dir, "intents.json"), "utf8")).intents[`cd_uid_${id}::${key}`];
const credits = () => JSON.parse(fs.readFileSync(path.join(dir, "credits.json"), "utf8"));

test("a purchase key keeps its rail, SKU, and owner", async () => {
  const buy = (o, user) => call("/api/pay/purchase", { body: { idempotency_key: "paid1", sku_id: "sku10", ...o }, user });
  assert.equal((await buy({})).status, 200);
  assert.equal((await buy({})).status, 200);
  const other = await buy({ sku_id: "sku100" });
  assert.equal(other.status, 409);
  assert.equal(other.json.error, "sku_mismatch");
  assert.equal((await call("/api/pay/stripe/checkout", { body: { idempotency_key: "paid1", deep: 500 } })).status, 409);
  assert.equal((await buy({}, 8)).status, 409);
  assert.equal((await call("/api/pay/consume", { body: { idempotency_key: "paid1", reason: "x" } })).status, 404);
  assert.equal(intent(7, "paid1").deep, 10);

  const q = await call("/api/pay/transaction/query", { body: { idempotency_key: "paid1" } });
  assert.equal(q.json.cachedeep.settlement.ok, true);
  assert.equal(credits().users.cd_uid_7.deep, 10);
  const ladder = JSON.parse(fs.readFileSync(env.CD_INVITE_LADDER_PATH, "utf8"));
  assert.equal(ladder.credited_keys["opcpay:7:paid1"].status, "done");
});

test("transaction queries settle only OPCPay purchases and are throttled", async () => {
  const allow10 = await call("/api/pay/stripe/checkout", { body: { idempotency_key: "allow10", deep: 10 } });
  assert.equal(allow10.status, 200);
  assert.equal(intent(7, "allow10").deep, 10);

  assert.equal((await call("/api/pay/stripe/checkout", { body: { idempotency_key: "paidS", deep: 30 } })).status, 200);
  assert.equal((await call("/api/pay/transaction/query", { body: { idempotency_key: "paidS" } })).status, 409);
  assert.equal((await call("/api/pay/transaction/query", { body: { idempotency_key: "missing" } })).status, 404);
  assert.equal((await call("/api/pay/purchase", { body: { idempotency_key: "paidS", sku_id: "sku10" } })).status, 409);

  await call("/api/pay/purchase", { body: { idempotency_key: "wait1", sku_id: "sku10" } });
  for (let i = 0; i < 3; i++) await call("/api/pay/transaction/query", { body: { idempotency_key: "wait1" } });
  assert.equal(rails("query").filter((e) => e.idempotency_key === "wait1").length, 1);
});

test("callbacks must return to the site", async () => {
  const r = await call("/api/pay/purchase", { body: { idempotency_key: "cb1", sku_id: "sku10", callback_url: "https://example.com/" } });
  assert.equal(r.status, 400);
  assert.equal(intent(7, "cb1"), undefined);
  const ok = await call("/api/pay/purchase", { body: { idempotency_key: "cb1", sku_id: "sku10", callback_url: "https://www.cachedeep.com/console?tab=credits" } });
  assert.equal(ok.status, 200);
});

test("Stripe settles asynchronous payments", async () => {
  const payload = JSON.stringify({
    id: "evt_1", object: "event", type: "checkout.session.async_payment_succeeded",
    data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: 2691, metadata: { userId: "cd_uid_7", deep: "30", packId: intent(7, "paidS").packId, idempotencyKey: "paidS" } } },
  });
  const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK });
  const r = await call("/api/stripe/webhook", { body: payload, headers: { "stripe-signature": sig } });
  assert.equal(r.json.settled, true);
  assert.equal(intent(7, "paidS").settled, true);
});

test("request bodies are capped", async () => {
  const big = JSON.stringify({ pad: "x".repeat(70 << 10) });
  assert.equal((await call("/api/pay/purchase", { body: big })).status, 413);
  assert.equal((await call("/api/stripe/webhook", { body: "x".repeat((1 << 20) + 1), headers: { "stripe-signature": "t" } })).status, 413);
  assert.notEqual((await call("/api/ext/trial/chat", { body: big })).status, 413);
});

test("public reads are cached and rate limited", async () => {
  const before = rails("product").length;
  const h = { "x-cd-client-ip": "198.51.100.1" };
  for (let i = 0; i < 5; i++) assert.equal((await call("/api/pay/product", { headers: h })).status, 200);
  assert.equal((await call("/api/pay/product", { headers: h })).status, 429);
  assert.equal(rails("product").length - before, 1);
  await call("/api/pay/capabilities", { headers: h });
  await call("/api/pay/capabilities", { headers: h });
  assert.equal(rails("capabilities").length, 1);
  for (let i = 0; i < 5; i++) assert.equal((await call("/api/status-history?days=7", { headers: h })).status, 200);
  assert.equal((await call("/api/status-history?days=7", { headers: h })).status, 429);
  assert.equal((await call("/api/status-history/job")).status, 401);
});

test("the server chooses the captcha", async () => {
  const spoofed = await call("/api/auth/config", { headers: { "cf-ipcountry": "CN", "x-cd-country": "CN", "x-cd-remote-ip": "203.0.113.5" } });
  // Spoofed headers still cannot fake country/mainlandChina; both methods remain selectable globally.
  assert.equal(spoofed.json.mainlandChina, false);
  assert.deepEqual(spoofed.json.captchaKinds, ["puzzle", "turnstile"]);
  assert.equal(spoofed.json.defaultCaptchaKind, "puzzle");
  assert.equal(spoofed.json.slideAvailable, true);
  assert.equal((await call("/api/auth/slide/challenge", { body: {} })).status, 200);
  const cn = await call("/api/auth/config", { headers: { "cf-ipcountry": "CN", "x-cd-remote-ip": "173.245.48.1" } });
  assert.equal(cn.json.mainlandChina, true);
  assert.deepEqual(cn.json.captchaKinds, ["puzzle", "turnstile"]);
});

test("malformed cookies and missing identities are handled", async () => {
  const r = await call("/api/pay/session", { headers: { cookie: `bad=%E0%A4%A; ${cookie(7)}` } });
  assert.equal(r.status, 200);
  const w = await call("/api/auth/welcome-credit", { body: {}, headers: { cookie: "", authorization: "Bearer t", "new-api-user": "9" } });
  assert.equal(w.status, 401);
});

test("trial grants have a global daily cap", async () => {
  const claim = (i) => call("/api/ext/trial/claim", {
    body: { device_id: `device${i}`.padEnd(40, "x") },
    headers: { "x-cd-client-ip": `192.0.2.${i}`, "user-agent": `ua-${i}` },
  });
  assert.equal((await claim(1)).status, 200);
  assert.equal((await claim(2)).status, 200);
  const third = await claim(3);
  assert.equal(third.status, 429);
  assert.equal(third.json.error, "global_claim_rate_limited");
  assert.equal((await claim(1)).json.already, true);
});

test("earlier credit tags are still honored", async () => {
  const store = await import("../lib/store.js");
  const { fencedPaidSkuNewApiCredit } = await import("../lib/invite-qualify.js");
  await fencedPaidSkuNewApiCredit({ userId: "cd_uid_20", deep: 10, creditTag: "opcpay:legacy1", applyLocalCredit: () => store.creditDeep("cd_uid_20", 10, "legacy1") });
  store.saveIntent({ userId: "cd_uid_20", idempotencyKey: "legacy1", skuId: "sku10", deep: 10, gross: 7 });
  const r = await store.settlePaid({ userId: "cd_uid_20", idempotencyKey: "legacy1", rail: "opcpay" });
  assert.equal(r.ok, true);
  assert.equal(r.newApiCredit.already, true);
  assert.equal(store.getCreditBalance("cd_uid_20").deep, 10);
  assert.throws(() => store.saveIntent({ userId: "cd_uid_20", idempotencyKey: "legacy1", skuId: "sku100" }), /sku_mismatch/);
  store.saveIntent({ userId: "cd_uid_20", idempotencyKey: "legacy1", skuId: "sku10", deep: 500, settled: false });
  assert.equal(store.getIntent("cd_uid_20", "legacy1").deep, 10);
  assert.equal(store.getIntent("cd_uid_20", "legacy1").settled, true);
});
