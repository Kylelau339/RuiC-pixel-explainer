/**
 * End-to-end pass checks over real HTTP: the actual routing proxy and the
 * actual sidecar, with a fake New API and a stubbed OPCPay client.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const here = path.dirname(fileURLToPath(import.meta.url));
const sidecarRoot = path.resolve(here, "..");
const proxyRoot = path.resolve(here, "../../internal/routing-proxy");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-http-"));
const dataDir = path.join(tmp, "data");
fs.mkdirSync(dataDir);
process.env.CD_PAY_DATA_DIR = dataDir;
process.env.CD_PASS_ENGINE_PATH = path.join(tmp, "pass-engine.json");
process.env.CD_PAY_SESSION_SECRET = "test-session-secret";
process.env.opcpay_pass_api_key = "test-pass-placeholder";
process.env.CD_PASS_ENABLED = "1";

const { defaultPassEngineConfig, writePassEngineConfig } = await import("./pass-engine-config.js");
const store = await import("./pass-store.js");
const { mintSession } = await import("./session.js");

const cfg = defaultPassEngineConfig();
cfg.plans = cfg.plans.map((p) => (p.id === "day_std" ? { ...p, sku_id: "sku_a", published: true, tok_s: 60, soft_tok_s: 60 } : p));
writePassEngineConfig(cfg, "test");

// Fake New API database.
const dbFile = path.join(tmp, "one-api.db");
const db = new DatabaseSync(dbFile);
db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
CREATE TABLE tokens (id INTEGER PRIMARY KEY, user_id INTEGER, key TEXT, status INTEGER, remain_quota INTEGER,
  used_quota INTEGER, unlimited_quota INTEGER, expired_time INTEGER, deleted_at TEXT);`);
db.exec(`INSERT INTO users VALUES (7, 'alice'), (8, 'bob'), (9, 'carol');
INSERT INTO tokens VALUES
 (1, 7, 'alicekey', 1, 0, 0, 1, -1, NULL),
 (2, 7, 'alicelimited', 1, 100, 0, 0, -1, NULL),
 (3, 8, 'bobkey', 1, 0, 0, 1, -1, NULL),
 (4, 9, 'carolkey', 1, 0, 0, 1, -1, NULL);`);

const users = { 7: { id: 7, username: "alice", quota: 1000 }, 8: { id: 8, username: "bob", quota: 50_000_000 }, 9: { id: 9, username: "carol", quota: 50_000_000 } };
const logs = [];
const seen = [];
let logSeq = 0;
let mode = "ok";
let hold = null;
let logDelay = 0;
let logsDown = false;

function addLog(row) {
  logs.unshift({ id: ++logSeq, created_at: Math.floor(Date.now() / 1000), ...row });
}

function tokenOf(req, url) {
  let key = String(req.headers.authorization || "").replace(/^Bearer /i, "");
  if (url.pathname.includes("/v1/messages") && req.headers["x-api-key"]) key = req.headers["x-api-key"];
  if (url.pathname.startsWith("/v1beta/models")) key = req.headers["x-goog-api-key"] || url.searchParams.get("key") || key;
  if (!key || key === "midjourney-proxy") key = req.headers["mj-api-secret"] || "";
  key = key.replace(/^sk-/, "").split("-")[0];
  return db.prepare("SELECT * FROM tokens WHERE key = ?").get(key);
}

const newApi = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const url = new URL(req.url, "http://x");
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : {};
    const json = (status, data, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(data));
    };
    const m = /^\/api\/user\/(\d+)$/.exec(url.pathname);
    if (m) return json(200, { success: true, data: users[m[1]] || { id: Number(m[1]), username: "x", quota: 0 } });
    if (url.pathname === "/api/user/manage") {
      const u = users[body.id];
      const add = body.mode === "add";
      u.quota += add ? body.value : -body.value;
      addLog({ type: 3, user_id: u.id, username: u.username, other: JSON.stringify({ op: { action: add ? "user.quota_add" : "user.quota_subtract", params: { quota: body.value } } }) });
      return json(200, { success: true });
    }
    if (url.pathname === "/api/log/") {
      if (logsDown) return json(500, { success: false });
      const q = url.searchParams;
      const items = logs.filter((l) =>
        (!q.get("type") || String(l.type) === q.get("type")) &&
        (!q.get("username") || l.username === q.get("username")) &&
        (!q.get("request_id") || l.request_id === q.get("request_id")) &&
        (!q.get("start_timestamp") || l.created_at >= Number(q.get("start_timestamp"))) &&
        (!q.get("end_timestamp") || l.created_at <= Number(q.get("end_timestamp"))));
      const page = Number(q.get("p") || 1);
      const size = Number(q.get("page_size") || 100);
      return json(200, { success: true, data: { items: items.slice((page - 1) * size, page * size), total: items.length } });
    }
    if (url.pathname.startsWith("/api/")) return json(200, { success: true, data: [] });

    const token = tokenOf(req, url);
    seen.push({ path: url.pathname, body, headers: req.headers, token: token?.key });
    if (!token) return json(401, { error: { message: "invalid token" } });
    const requestId = `req${seen.length}`;
    const headers = { "x-oneapi-request-id": requestId };
    if (mode === "fail") return json(400, { error: { message: "bad request" } }, headers);
    if (hold) await hold;
    const u = users[token.user_id];
    const quota = mode === "zero" ? 0 : 500;
    u.quota -= quota;
    if (!token.unlimited_quota) db.prepare("UPDATE tokens SET remain_quota = remain_quota - ?, used_quota = used_quota + ? WHERE id = ?").run(quota, quota, token.id);
    const model = String(body.model || url.pathname.split("/")[3]?.split(":")[0] || "").replace(/-eco$/, "");
    const consume = { type: 2, user_id: u.id, username: u.username, request_id: requestId, model_name: model, prompt_tokens: 20, completion_tokens: 20, quota };
    if (logDelay) setTimeout(() => addLog(consume), logDelay);
    else addLog(consume);
    if (url.pathname === "/v1/responses" && body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", ...headers });
      res.write(`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "hello" })}\n\n`);
      res.end(`data: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 20, output_tokens: 20 } } })}\n\n`);
      return;
    }
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", ...headers });
      for (let i = 0; i < 20; i++) {
        res.write(`data: ${JSON.stringify({ id: "chatcmpl-padding-padding-padding", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta: { content: "abcd" } }] })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 20 } })}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    json(200, { model: body.model, choices: [{ message: { role: "assistant", content: "hi" } }], usage: { prompt_tokens: 20, completion_tokens: 20 } }, headers);
  });
});

const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
async function freePort() {
  const s = http.createServer();
  const port = await listen(s);
  await new Promise((r) => s.close(r));
  return port;
}

const children = [];
function start(cwd, args, env) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let out = "";
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${out}`)), 15_000);
    const on = (d) => {
      out += d;
      if (out.includes("listening")) {
        clearTimeout(t);
        resolve(child);
      }
    };
    child.stdout.on("data", on);
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (c) => reject(new Error(`exited ${c}: ${out}`)));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(40);
  }
  throw new Error(`timed out waiting for ${label}`);
}
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8"));
const holds = () => (fs.existsSync(path.join(dataDir, "pass-wallet-holds.json")) ? Object.values(readJson("pass-wallet-holds.json").holds) : []);
const openHolds = () => holds().filter((h) => !h.settled);

const stub = path.join(tmp, "opcpay-stub.mjs");
fs.writeFileSync(stub, `
import { opcpay } from ${JSON.stringify(import.meta.resolve("opcpay"))};
opcpay.prototype.capabilities = async () => ({ capabilities: { purchase_entry: true, entitlement_query: true, consumption: true, transaction_query: true } });
opcpay.prototype.product = async () => ({ capability_status: "ENABLED", billing_mode: "QUANTITY", quota_unit: "COUNT",
  charging_options: [{ sku_id: "sku_a", display_name: "OPCPay 名稱", billing_mode: "QUANTITY", quota_unit: "COUNT", quota_amount: 1, price: "9.90" }] });
opcpay.prototype.access = async () => ({ remaining: 0, quota_unit: "COUNT" });
opcpay.prototype.transactionQuery = async () => ({ status: "PENDING" });
`);

try {
  const apiPort = await listen(newApi);
  const sidePort = await freePort();
  const proxyPort = await freePort();
  const side = `http://127.0.0.1:${sidePort}`;
  const proxy = `http://127.0.0.1:${proxyPort}`;
  const common = {
    CD_PAY_DATA_DIR: dataDir,
    CD_PASS_ENGINE_PATH: process.env.CD_PASS_ENGINE_PATH,
    CD_NEWAPI_BASE: `http://127.0.0.1:${apiPort}`,
    CD_PASS_INTERNAL_SECRET: "internal-test",
  };
  const startSidecar = () => start(sidecarRoot, ["--import", pathToFileURL(stub).href, "server.js"], {
    ...common,
    PORT: String(sidePort),
    CD_PAY_BIND: "127.0.0.1",
    opcpay_api_key: "test-placeholder",
    CD_NEWAPI_ADMIN_TOKEN: "admin-test",
    CD_NEWAPI_DB_PATH: path.join(tmp, "missing.db"),
    CD_ROUTING_PROXY_URL: proxy,
    CD_CADDY_PROBE_URL: `http://127.0.0.1:${apiPort}/api/status`,
    OPCPAY_ENV_FILE: path.join(tmp, "none"),
  });
  const sidecar = await startSidecar();
  await start(proxyRoot, ["server.js"], {
    ...common,
    PORT: String(proxyPort),
    CD_ROUTE_BIND: "127.0.0.1",
    CD_NEWAPI_DB_PATH: dbFile,
    CD_PASS_TOKEN_DB_PATH: dbFile,
    CD_PASS_ENABLED: "1",
    CD_PASS_SIDECAR_URL: side,
    CD_PASS_SETTLE_RETRY_MS: "50",
    CD_PASS_BREAKER_FAILURES: "2",
    CD_PASS_BREAKER_COOLDOWN_MS: "60000",
    CD_PASS_OUTAGE_WAIT_MS: "4000",
    CD_ROUTE_MIX_DIR: "",
    CD_FREE_API_PROMO_PATH: path.join(tmp, "promo.json"),
    CD_FREE_API_USAGE_PATH: path.join(tmp, "usage.json"),
    CD_UPSTREAM_RETRIES: "0",
  });

  const cookie = `cd_pay_session=${encodeURIComponent(mintSession({ userId: "cd_uid_7", username: "alice" }))}`;
  const pay = async (p, body, auth = true) => {
    const res = await fetch(`${side}/api/pay${p}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(auth ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const relay = async (p, body, headers = { authorization: "Bearer sk-alicekey" }) => {
    const res = await fetch(`${proxy}${p}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const chat = { model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hello" }] };

  // P3: the mode file exists right after startup.
  assert.deepEqual(readJson("pass-billing-modes.json").byKey, {});

  // Session required for catalog routes; legacy redeem is gone.
  for (const p of ["/pass/plans", "/pass/product", "/pass/capabilities"]) {
    assert.equal((await pay(p, null, false)).status, 401, p);
    assert.equal((await pay(p)).status, 200, p);
  }
  assert.equal((await pay("/pass/redeem", {})).status, 404);

  // Customers see the live OPCPay name.
  assert.equal((await pay("/pass/plans")).data.plans[0].name, "OPCPay 名稱");
  assert.equal((await pay("/pass/product")).data.product.charging_options[0].display_name, "OPCPay 名稱");

  // Internal routes refuse anything a reverse proxy forwarded and anything without the secret.
  for (const target of [`${side}/internal/pass/admit`, `${proxy}/internal/pass/token-owner`]) {
    const call = (headers) => fetch(target, { method: "POST", headers, body: "{}" }).then((r) => r.status);
    assert.equal(await call({}), 403, target);
    assert.equal(await call({ "x-cd-pass-internal": "wrong" }), 403, target);
    assert.equal(await call({ "x-cd-pass-internal": "internal-test", "x-forwarded-for": "203.0.113.9" }), 403, target);
    assert.equal(await call({ "x-cd-pass-internal": "internal-test" }), 200, target);
  }

  // P1: ownership is checked through the routing proxy.
  assert.equal((await pay("/pass/billing-mode", { token_key: "sk-bobkey", mode: "payg_only" })).status, 403);
  const saved = await pay("/pass/billing-mode", { token_key: "sk-alicekey-3", mode: "auto" });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));

  // P2: admission answers over HTTP.
  const payg = await relay("/v1/chat/completions", chat, { authorization: "Bearer sk-bobkey" });
  assert.equal(payg.status, 200, payg.text);

  store.saveEntitlement({
    id: "ent_alice", userId: "cd_uid_7", redeemKey: "r_alice", cardId: "card_alice", planId: "day_std", skuId: "sku_a",
    validFrom: new Date(Date.now() - 1000).toISOString(), validUntil: new Date(Date.now() + 3600_000).toISOString(),
  });
  const admitOk = await until(async () => {
    const r = await relay("/v1/chat/completions", chat);
    return r.status === 200 ? r : null;
  }, "pass admission");
  assert.ok(admitOk);

  // P4: eco request matched by request id and refunded.
  assert.equal(seen.at(-1).body.model, "deepseek-v4.1-flash-eco");
  assert.equal(seen.at(-1).headers["x-cd-prefer-pool"], undefined);
  await until(() => openHolds().length === 0, "settle");
  const first = holds()[0];
  assert.match(first.request_id, /^req/);
  assert.equal(first.refunded_quota, 500);
  assert.equal(users[7].quota, 1000);
  const usage = fs.readFileSync(path.join(dataDir, "pass-usage.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(usage[0].planId, "day_std");

  mode = "zero";
  assert.equal((await relay("/v1/chat/completions", chat)).status, 200);
  await until(() => openHolds().length === 0, "zero-quota settle");
  assert.equal(users[7].quota, 1000);

  mode = "fail";
  assert.equal((await relay("/v1/chat/completions", chat)).status, 400);
  await until(() => openHolds().length === 0, "failed release");
  assert.equal(holds().at(-1).released, true);
  assert.equal(users[7].quota, 1000);
  mode = "ok";

  // P6: 20 tokens at 60 tok/s.
  const t0 = Date.now();
  const stream = await relay("/v1/chat/completions", { ...chat, stream: true });
  const took = Date.now() - t0;
  assert.equal(stream.status, 200);
  assert.ok(took < 2500, `stream took ${took}ms`);
  for (const block of stream.text.split("\n\n")) {
    if (block.startsWith("data: {")) JSON.parse(block.slice(6));
  }
  await until(() => openHolds().length === 0, "stream settle");

  // Responses streams carry no include_usage and are metered from response.usage.
  assert.equal((await relay("/v1/responses", { model: "deepseek-v4.1-flash", input: "hi", stream: true })).status, 200);
  assert.equal(seen.at(-1).body.stream_options, undefined);
  await until(() => openHolds().length === 0, "responses settle");
  assert.equal(holds().at(-1).usage.estimated, false);

  // Back-to-back requests are served while the previous consume log is still being written.
  for (const delay of [0, 300, 2200]) {
    logDelay = delay;
    const before = holds().length;
    for (let i = 0; i < 4; i++) {
      const r = await relay("/v1/chat/completions", { ...chat, stream: i % 2 === 1 });
      assert.equal(r.status, 200, `log delay ${delay}ms, request ${i + 1}: ${r.text}`);
    }
    await until(() => openHolds().length === 0, `settle with log delay ${delay}`, 20_000);
    assert.ok(holds().slice(before).every((h) => h.refunded_quota === 500), `refunds with log delay ${delay}`);
    assert.equal(users[7].quota, 1000, `balance with log delay ${delay}`);
  }
  logDelay = 0;

  // P5: alternate key locations and dash suffixes are admitted as pass requests.
  for (const [p, body, headers] of [
    ["/v1/messages", { model: "deepseek-v4.1-flash", messages: [] }, { "x-api-key": "sk-alicekey" }],
    ["/v1beta/models/deepseek-v4.1-flash:generateContent?key=sk-alicekey", { contents: [{ parts: [{ text: "hi" }] }] }, {}],
    ["/v1/chat/completions", chat, { authorization: "Bearer sk-alicekey-12" }],
  ]) {
    const before = holds().length;
    const r = await relay(p, body, headers);
    assert.equal(r.status, 200, `${p}: ${r.text}`);
    assert.equal(holds().length, before + 1, p);
    await until(() => openHolds().length === 0, p);
  }

  // Limited token quota is topped up and restored.
  assert.equal((await relay("/v1/chat/completions", chat, { authorization: "Bearer sk-alicelimited" })).status, 200);
  await until(() => openHolds().length === 0, "limited settle");
  const limited = db.prepare("SELECT remain_quota, used_quota FROM tokens WHERE id = 2").get();
  assert.equal(limited.remain_quota, 100);
  assert.equal(limited.used_quota, 0);
  assert.equal(users[7].quota, 1000);

  // Other relay paths are outside the gateway allowlist, so they cannot spend an open hold.
  let release;
  hold = new Promise((r) => (release = r));
  const inflight = relay("/v1/chat/completions", chat);
  await until(() => openHolds().length === 1, "open hold");
  const health = await (await fetch(`${proxy}/health`)).json();
  assert.equal(health.inflight.active, 1);
  for (const p of ["/mj/submit/imagine", "/suno/submit/music", "/kling/v1/videos/text2video", "/jimeng/", "/fast/mj/submit/imagine"]) {
    const r = await relay(p, {}, { "mj-api-secret": "sk-alicekey" });
    assert.equal(r.status, 404, `${p}: ${r.text}`);
    assert.equal(JSON.parse(r.text).error.code, "unsupported_endpoint");
  }
  hold = null;
  release();
  assert.equal((await inflight).status, 200);
  await until(() => openHolds().length === 0, "held settle");

  // P8: aborting during admission leaks nothing.
  for (let i = 0; i < 5; i++) {
    const ac = new AbortController();
    const p = fetch(`${proxy}/v1/chat/completions`, { method: "POST", signal: ac.signal, headers: { "content-type": "application/json", authorization: "Bearer sk-alicekey" }, body: JSON.stringify(chat) }).catch(() => null);
    setTimeout(() => ac.abort(), i);
    await p;
  }
  await sleep(300);
  await until(async () => (await (await fetch(`${proxy}/health`)).json()).inflight.active === 0 && openHolds().length === 0, "abort cleanup");
  assert.equal(users[7].quota, 1000);

  // P3: outage. Active pass users are protected, others fail open.
  await until(() => readJson("pass-active-users.json").users["7"], "snapshot", 15_000);
  sidecar.kill("SIGKILL");
  await sleep(100);
  const relayed = seen.length;
  const refused = await fetch(`${proxy}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer sk-alicekey" }, body: JSON.stringify(chat) });
  assert.equal(refused.status, 503);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.equal(seen.length, relayed, "nothing was sent as PAYG");
  assert.equal(users[7].quota, 1000);
  for (let i = 0; i < 3; i++) assert.equal((await relay("/v1/chat/completions", chat, { authorization: "Bearer sk-carolkey" })).status, 200);
  assert.equal((await (await fetch(`${proxy}/health`)).json()).pass.breaker.open, true);

  // A restart is a short delay: the waiting request is served as a pass, long before the cooldown,
  // and the saved pool scan is used although New API refuses to list logs.
  const scan = readJson("pass-pool-scan.json");
  assert.ok(scan.at > 0);
  logsDown = true;
  const before = holds().length;
  const restart = startSidecar();
  const waiting = relay("/v1/chat/completions", chat);
  await restart;
  const resumed = await waiting;
  assert.equal(resumed.status, 200, resumed.text);
  assert.equal(holds().length, before + 1);
  assert.equal(readJson("pass-pool-scan.json").at, scan.at);
  logsDown = false;
  assert.equal((await (await fetch(`${proxy}/health`)).json()).pass.breaker.open, false);
  await until(() => openHolds().length === 0, "settle after restart", 20_000);
  assert.equal(users[7].quota, 1000);
  console.log("pass-http ok");
} finally {
  for (const c of children) c.kill("SIGKILL");
  newApi.closeAllConnections?.();
  newApi.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
