/**
 * Pass admission over real HTTP against the actual routing proxy,
 * with a fake sidecar and a fake New API.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-proxy-pass-"));
const dbFile = path.join(tmp, "one-api.db");
process.env.CD_NEWAPI_DB_PATH = dbFile;
process.env.CD_PAY_DATA_DIR = tmp;

const db = new DatabaseSync(dbFile);
db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
CREATE TABLE tokens (id INTEGER PRIMARY KEY, user_id INTEGER, key TEXT, status INTEGER, remain_quota INTEGER, unlimited_quota INTEGER, expired_time INTEGER, deleted_at TEXT);
INSERT INTO users VALUES (5, 'u');
INSERT INTO tokens VALUES (1, 5, 'limited', 1, 10, 0, -1, NULL), (2, 5, 'unlimited', 1, 0, 1, -1, NULL);`);
db.close();

const { requestTokenKey } = await import("../lib/newapi-identity.js");
const { sseContentChars, createPacer, createSseFramer } = await import("../lib/sse-pace.js");
const { usageFromSseText } = await import("../lib/pass-bridge.js");

const key = (p, headers) => requestTokenKey({ headers }, new URL(`http://x${p}`));
assert.equal(key("/v1/chat/completions", { authorization: "Bearer sk-abc-9" }), "abc");
assert.equal(key("/v1/messages", { "x-api-key": "sk-ant" }), "ant");
assert.equal(key("/v1beta/models/m:generateContent?key=sk-gem", {}), "gem");
assert.equal(key("/v1beta/models/m:generateContent?key=sk-gem", { "x-goog-api-key": "sk-goog" }), "goog");
assert.equal(key("/mj/submit/imagine", { authorization: "Bearer midjourney-proxy", "mj-api-secret": "sk-mj" }), "mj");
assert.equal(key("/v1/realtime", { "sec-websocket-protocol": "realtime, openai-insecure-api-key.sk-ws" }), "ws");

const event = `data: ${JSON.stringify({ id: "x".repeat(200), choices: [{ delta: { content: "abcd" } }] })}\n\n`;
assert.equal(sseContentChars(event), 4);
assert.equal(sseContentChars(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant" } }] })}\n\n`), 0);
const pacer = createPacer(60, () => 0);
let delay = 0;
for (let i = 0; i < 20; i++) delay = pacer.delayFor(4);
assert.ok(delay > 300 && delay < 360, String(delay));
const framer = createSseFramer();
assert.deepEqual(framer.push(event.slice(0, 10)), []);
assert.deepEqual(framer.push(event.slice(10)), [event]);
assert.deepEqual(framer.push("data: a\r\n\r\ndata: b\r\n"), ["data: a\r\n\r\n"]);
assert.equal(framer.flush(), "data: b\r\n");

const responses = usageFromSseText(`data: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 30, output_tokens: 7, input_tokens_details: { cached_tokens: 10 } } } })}\n\n`);
assert.deepEqual([responses.prompt_tokens, responses.completion_tokens, responses.cache_tokens, responses.estimated], [30, 7, 10, false]);
const reasoning = usageFromSseText(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "r".repeat(40), tool_calls: [{ function: { arguments: "a".repeat(40) } }] } }] })}\n\n`);
assert.equal(reasoning.completion_tokens, 20);
const anthropic = usageFromSseText([
  `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 12, output_tokens: 1 } } })}`,
  `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 9 } })}`,
].join("\n\n"));
assert.deepEqual([anthropic.prompt_tokens, anthropic.completion_tokens], [12, 9]);

const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label) {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await sleep(25);
  }
  throw new Error(`timed out: ${label}`);
}
function body(req) {
  return new Promise((r) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => r(raw ? JSON.parse(raw) : {}));
  });
}

const calls = [];
let admitDelay = 0;
let settleFails = 0;
let billing = "pass";
let planModel = "deepseek-v4.1-flash-eco";
let n = 0;
const sidecar = http.createServer(async (req, res) => {
  const b = await body(req);
  calls.push({ path: req.url, ...b });
  res.setHeader("content-type", "application/json");
  if (req.url === "/internal/pass/admit") {
    if (admitDelay) await sleep(admitDelay);
    n++;
    const out = billing === "pass" && !b.payg_only
      ? { ok: true, billing: "pass", lease_id: b.lease_id, plan_id: "day_std", model: planModel, route: "eco", tok_s: 1000 }
      : { ok: true, billing: "payg", payg_lease_id: b.payg_lease_id };
    return res.end(JSON.stringify(out));
  }
  if (req.url === "/internal/pass/settle" && settleFails > 0) {
    settleFails--;
    return res.end(JSON.stringify({ ok: false }));
  }
  res.end(JSON.stringify({ ok: true }));
});

const upstreamCalls = [];
let upstreamGate = null;
const upstream = http.createServer(async (req, res) => {
  const b = await body(req);
  upstreamCalls.push({ path: req.url, headers: req.headers, body: b });
  if (upstreamGate) await upstreamGate;
  res.writeHead(200, { "content-type": "application/json", "x-oneapi-request-id": `up${upstreamCalls.length}` });
  res.end(JSON.stringify({ model: b.model, choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
});

const children = [];
async function startProxy(env) {
  const s = http.createServer();
  const port = await listen(s);
  await new Promise((r) => s.close(r));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      CD_ROUTE_BIND: "127.0.0.1",
      CD_NEWAPI_BASE: `http://127.0.0.1:${upstream.address().port}`,
      CD_PASS_SIDECAR_URL: `http://127.0.0.1:${sidecar.address().port}`,
      CD_ROUTE_MIX_DIR: "",
      CD_FREE_API_PROMO_PATH: path.join(tmp, "promo.json"),
      CD_FREE_API_USAGE_PATH: path.join(tmp, "usage.json"),
      CD_PASS_ENGINE_PATH: path.join(tmp, "engine.json"),
      CD_PASS_SETTLE_RETRY_MS: "30",
      CD_PASS_TOKEN_DB_PATH: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => String(d).includes("listening") && resolve());
    child.on("exit", (c) => reject(new Error(`proxy exited ${c}`)));
  });
  return `http://127.0.0.1:${port}`;
}

const chat = JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] });
const send = (base, p = "/v1/chat/completions", extra = {}) =>
  fetch(base + p, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer sk-unlimited" }, body: chat, ...extra });
const of = (p) => calls.filter((c) => c.path === p);

try {
  await listen(sidecar);
  await listen(upstream);

  // Off by default: the sidecar is never called.
  const off = await startProxy({ CD_PASS_ENABLED: "" });
  assert.equal((await send(off)).status, 200);
  assert.equal(calls.length, 0);

  const on = await startProxy({ CD_PASS_ENABLED: "1", CD_MAX_INFLIGHT: "2", CD_PAYG_RESERVED_SLOTS: "0" });
  const health = async () => (await fetch(`${on}/health`)).json();

  // Settle carries the request id and is retried after a failure.
  settleFails = 2;
  assert.equal((await send(on)).status, 200);
  await until(() => of("/internal/pass/settle").length === 3, "settle retries");
  assert.match(of("/internal/pass/settle")[0].request_id, /^up/);
  assert.equal(of("/internal/pass/settle")[0].plan_id, "day_std");

  // The requesting key is always the one sent upstream, even when its quota cannot be raised.
  for (const [p, headers] of [
    ["/v1/chat/completions", { authorization: "Bearer sk-limited" }],
    ["/v1/responses", { authorization: "Bearer sk-limited-7" }],
    ["/v1/messages", { "x-api-key": "sk-limited" }],
    ["/v1beta/models/deepseek-v4.1-flash:generateContent", { "x-goog-api-key": "sk-limited" }],
    ["/v1beta/models/deepseek-v4.1-flash:generateContent?key=sk-limited", {}],
  ]) {
    assert.equal((await send(on, p, { headers: { "content-type": "application/json", ...headers } })).status, 200, p);
    const admit = of("/internal/pass/admit").at(-1);
    assert.equal(admit.token_key, "limited", p);
    assert.equal(admit.token, undefined, p);
    const up = upstreamCalls.at(-1);
    assert.equal(up.path, p);
    for (const [name, value] of Object.entries(headers)) assert.equal(up.headers[name], value, `${p} ${name}`);
    assert.ok(!JSON.stringify(up).includes("unlimited"), p);
  }

  // Abort during admission releases the lease and never reaches upstream.
  for (const kind of ["pass", "payg"]) {
    for (const p of ["/v1/chat/completions", "/v1/responses"]) {
      billing = kind;
      admitDelay = 150;
      const before = upstreamCalls.length;
      const admits = of("/internal/pass/admit").length;
      const ac = new AbortController();
      const req = send(on, p, { signal: ac.signal }).catch(() => null);
      await until(() => of("/internal/pass/admit").length > admits, "admit");
      ac.abort();
      await req;
      const admit = of("/internal/pass/admit").at(-1);
      const lease = kind === "pass" ? admit.lease_id : admit.payg_lease_id;
      await until(() => of("/internal/pass/release").some((c) => c.lease_id === lease), `${kind} ${p} release`);
      assert.equal(upstreamCalls.length, before);
      assert.equal((await health()).inflight.active, 0);
    }
  }
  admitDelay = 0;
  billing = "payg";

  // Abort while queued for a slot releases the slot once granted.
  let open;
  upstreamGate = new Promise((r) => (open = r));
  const busy = [send(on), send(on)];
  await until(async () => (await health()).inflight.active === 2, "busy");
  const ac = new AbortController();
  const queued = send(on, "/v1/chat/completions", { signal: ac.signal }).catch(() => null);
  await until(async () => (await health()).inflight.waiting === 1, "queued");
  const lease = of("/internal/pass/admit").at(-1).payg_lease_id;
  ac.abort();
  await queued;
  await until(() => of("/internal/pass/release").some((c) => c.lease_id === lease), "queued release");
  upstreamGate = null;
  open();
  await Promise.all(busy.map(async (b) => (await b).text()));
  await until(async () => (await health()).inflight.active === 0, "drained");

  // Unknown paths are refused before admission, so none can skip the pass check.
  let admits = of("/internal/pass/admit").length;
  let sent = upstreamCalls.length;
  for (const p of ["/suno/submit/music", "/v1/embeddings", "/v1/chat/completions/", "/chat/completions"]) {
    assert.equal((await send(on, p)).status, 404, p);
  }
  assert.equal((await send(on, undefined, { headers: { authorization: "Bearer sk-nobody" } })).status, 401);
  assert.equal(of("/internal/pass/admit").length, admits);
  assert.equal(upstreamCalls.length, sent);

  // Kimi is billed to Deep even while the user has a pass, and stays off the other endpoints.
  billing = "pass";
  const kimi = JSON.stringify({ model: "kimi-k3.2-flash", messages: [{ role: "user", content: "hi" }] });
  const kimiRes = await send(on, undefined, { body: kimi });
  assert.equal(kimiRes.status, 200);
  assert.equal(of("/internal/pass/admit").at(-1).payg_only, true);
  assert.equal(upstreamCalls.at(-1).body.model, "kimi-k3.2-flash");
  admits = of("/internal/pass/admit").length;
  sent = upstreamCalls.length;
  for (const p of ["/v1/responses", "/v1/messages"]) assert.equal((await send(on, p, { body: kimi })).status, 400, p);
  assert.equal(of("/internal/pass/admit").length, admits);
  assert.equal(upstreamCalls.length, sent);

  // The pass plan's internal model id is not shown to the client.
  for (const p of ["/v1/chat/completions", "/v1/responses"]) {
    const text = await (await send(on, p)).text();
    assert.equal(upstreamCalls.at(-1).body.model, "deepseek-v4.1-flash-eco", p);
    assert.ok(!text.includes("eco"), p);
  }

  // Settlement follows the model that was sent, not the pass plan model.
  planModel = "deepseek-v4.1-flash";
  const settledBefore = of("/internal/pass/settle").length;
  assert.equal((await send(on)).status, 200);
  await until(() => of("/internal/pass/settle").length > settledBefore, "served-model settle");
  assert.equal(upstreamCalls.at(-1).body.model, "deepseek-v4.1-flash-eco");
  assert.equal(of("/internal/pass/settle").at(-1).model, "deepseek-v4.1-flash-eco");
  planModel = "deepseek-v4.1-flash-eco";

  // Internal calls need the shared secret when one is set, and are refused through the public proxy.
  const locked = await startProxy({ CD_PASS_ENABLED: "1", CD_PASS_INTERNAL_SECRET: "s3" });
  const internal = (headers) =>
    fetch(`${locked}/internal/pass/token-owner`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ token_key: "limited" }) });
  assert.equal((await internal({})).status, 403);
  assert.equal((await internal({ "x-cd-pass-internal": "s3", "x-cd-client-ip": "203.0.113.1" })).status, 403);
  assert.deepEqual(await (await internal({ "x-cd-pass-internal": "s3" })).json(), { ok: true, known: true, user_id: 5 });
  console.log("pass-http ok");
} finally {
  for (const c of children) c.kill("SIGKILL");
  sidecar.closeAllConnections();
  upstream.closeAllConnections();
  sidecar.close();
  upstream.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
