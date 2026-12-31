import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tokenDb } from "./token-db.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-admit-"));
const runtime = path.join(dir, "runtime.json");
const seen = [];
const held = [];
let hold = false;
let upstream;
const procs = [];
let gw;

const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(up, env = {}) {
  const tmp = http.createServer();
  const port = await listen(tmp);
  await new Promise((r) => tmp.close(r));
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), CD_ROUTE_BIND: "127.0.0.1", CD_NEWAPI_BASE: `http://127.0.0.1:${up}`,
      CD_ROUTE_MIX_JSONL: "0", CD_ROUTING_RUNTIME_PATH: runtime, CD_NEWAPI_DB_PATH: tokenDb(),
      CD_MAX_INFLIGHT: "1", CD_INFLIGHT_WAIT_MS: "5000", CD_CHAT_BODY_LIMIT: "2048", CD_RELAY_BODY_LIMIT: "1024",
      CD_BODY_TIMEOUT_MS: "300", CD_IP_CONCURRENCY: "2", CD_UPSTREAM_RETRIES: "0", ...env,
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  procs.push(proc);
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => String(d).includes("listening") && resolve());
    proc.on("exit", (c) => reject(new Error(`proxy exited ${c}`)));
  });
  return { port, base: `http://127.0.0.1:${port}` };
}

before(async () => {
  upstream = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      seen.push(b);
      const done = () => {
        res.writeHead(200, { "content-type": "application/json", "x-cd-route-pool": "text_simple" });
        res.end(JSON.stringify({ model: "deepseek-v4.1-flash", choices: [{ message: { role: "assistant", content: "ok" } }] }));
      };
      if (hold) held.push(done);
      else done();
    });
  });
  gw = await start(await listen(upstream));
});

after(() => {
  for (const p of procs) p.kill();
  upstream.closeAllConnections();
  upstream.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const body = JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] });
const post = (p, { key = "sk-test", data = body, headers = {}, signal, base = gw.base } = {}) =>
  fetch(base + p, { method: "POST", signal, body: data, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers } });
const health = async () => (await fetch(`${gw.base}/health`)).json();
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await sleep(20);
  }
  assert.fail("condition not reached");
}

test("requests without a known key are refused before admission", async () => {
  seen.length = 0;
  assert.equal((await post("/v1/chat/completions", { key: "" })).status, 401);
  assert.equal((await post("/v1/chat/completions", { key: "sk-unknown" })).status, 401);
  assert.equal((await post("/v1/messages", { key: "sk-unknown" })).status, 401);
  assert.equal(seen.length, 0);
  assert.equal((await post("/v1/chat/completions")).status, 200);
});

test("oversized bodies are refused", async () => {
  const big = JSON.stringify({ model: "deepseek-v4.1-flash", input: "x".repeat(1500) });
  assert.equal((await post("/v1/responses", { data: big })).status, 413);
  assert.equal((await post("/v1/chat/completions", { data: JSON.stringify({ input: "x".repeat(3000) }) })).status, 413);
  const chunked = await new Promise((resolve, reject) => {
    const req = http.request(`${gw.base}/v1/chat/completions`, { method: "POST", headers: { authorization: "Bearer sk-test" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.write("x".repeat(3000));
    req.end();
  });
  assert.equal(chunked, 413);
});

test("a declared oversized chat body is refused before the body arrives", async () => {
  const started = Date.now();
  const status = await new Promise((resolve, reject) => {
    const req = http.request(`${gw.base}/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer sk-test", "content-type": "application/json", "content-length": "999999" },
    }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.flushHeaders();
    setTimeout(() => reject(new Error("oversized Content-Length was not rejected early")), 1000);
  });
  assert.equal(status, 413);
  assert.ok(Date.now() - started < 1000);
  assert.equal((await post("/v1/chat/completions")).status, 200);
});

test("slow bodies time out without holding a slot", async () => {
  const sock = net.connect(gw.port, "127.0.0.1");
  let out = "";
  sock.on("data", (d) => (out += d));
  sock.write("POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer sk-test\r\nContent-Length: 100\r\n\r\n{");
  await sleep(100);
  assert.equal((await health()).inflight.active, 0);
  await until(() => out.includes("408"));
  sock.destroy();
  assert.ok((await health()).headers_timeout_ms > 0);
});

test("a queued request that disconnects does not leak its slot", async () => {
  hold = true;
  const first = post("/v1/chat/completions");
  await until(() => held.length === 1);
  const ac = new AbortController();
  const queued = post("/v1/chat/completions", { signal: ac.signal }).catch(() => null);
  await until(async () => (await health()).inflight.waiting === 1);
  ac.abort();
  await queued;
  await until(async () => (await health()).inflight.waiting === 0);
  hold = false;
  held.shift()();
  assert.equal((await first).status, 200);
  await until(async () => (await health()).inflight.active === 0);
});

test("each client IP has a concurrency limit", async () => {
  hold = true;
  const ip = { "x-cd-client-ip": "203.0.113.9" };
  const a = post("/v1/chat/completions", { headers: ip });
  const b = post("/v1/chat/completions", { headers: ip });
  await until(async () => (await health()).inflight.waiting === 1);
  assert.equal((await post("/v1/chat/completions", { headers: ip })).status, 429);
  hold = false;
  while (held.length) held.shift()();
  assert.equal((await a).status, 200);
  assert.equal((await b).status, 200);
  assert.equal((await post("/v1/chat/completions", { headers: ip })).status, 200);
});

test("only supported relay endpoints are served and all are gated", async () => {
  seen.length = 0;
  for (const p of ["/v1/embeddings", "/v1/responses/compact", "/v1/models/deepseek-v4.1-flash:generateContent", "/chat/completions"]) {
    assert.equal((await post(p)).status, 404, p);
  }
  assert.equal((await post("/v1/chat/completions", { headers: { "content-encoding": "gzip" } })).status, 415);
  assert.equal((await post("/v1/messages", { data: JSON.stringify({ Model: "deepseek-v4.1-flash-eco" }) })).status, 400);
  assert.equal((await post("/v1/chat/completions", { data: JSON.stringify({ MODEL: "deepseek-v4.1-flash-eco" }) })).status, 400);
  assert.equal((await post("/v1beta/models/deepseek-v4.1-flash-eco:generateContent", { data: "{}" })).status, 400);
  assert.equal(seen.length, 0);

  const res = await post("/v1/messages", { data: JSON.stringify({ Model: "deepseek-v4.1-flash", max_tokens: 10 }) });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-cd-route-pool"), null);
  assert.deepEqual(JSON.parse(seen.at(-1)), { max_tokens: 1024, model: "deepseek-v4.1-flash-eco" });
  assert.equal((await post("/v1beta/models/deepseek-v4.1-flash:generateContent", { data: "{}" })).status, 200);
});

test("the deny list fails closed when tokens cannot be read", async () => {
  fs.writeFileSync(runtime, JSON.stringify({ revision: "d", denied_tokens: [2] }));
  const up = upstream.address().port;
  const live = await start(up);
  assert.equal((await post("/v1/chat/completions", { base: live.base, key: "sk-denied" })).status, 403);
  assert.equal((await post("/v1/chat/completions", { base: live.base })).status, 200);
  const broken = await start(up, { CD_NEWAPI_DB_PATH: path.join(dir, "missing.db") });
  assert.equal((await post("/v1/chat/completions", { base: broken.base })).status, 503);
  fs.rmSync(runtime);
});
