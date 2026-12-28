import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tokenDb } from "./token-db.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-route-"));
const file = path.join(dir, "runtime", "config.json");
const seen = [];
let upstream, proxy, base;

const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));

before(async () => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(file), "token"), "secret");
  upstream = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/models") {
        const ids = ["deepseek-v4.1-flash", "deepseek-v4.1-flash-eco", "deepseek-v4.1-flash-1214", "kimi-k3.2-flash", "next-model", "old-model"];
        return res.end(JSON.stringify({ data: ids.map((id) => ({ id })), first_id: ids[1], last_id: ids.at(-1) }));
      }
      const body = JSON.parse(b || "{}");
      seen.push(body);
      if (req.url === "/v1/responses") return res.end(JSON.stringify({ id: "resp_abc", model: body.model }));
      if (body.fail) { res.statusCode = 500; return res.end(JSON.stringify({ error: { message: "upstream deepseek-v4.1-flash-1214 failed" } })); }
      res.end(JSON.stringify({ model: body.model === "kimi-k3.2-flash" ? "kimi-k3.2-flash-eco" : body.model === "next-model" ? "next-model-eco" : body.model, choices: [{ message: { role: "assistant", content: "ok" } }] }));
    });
  });
  const up = await listen(upstream);
  const tmp = http.createServer();
  const port = await listen(tmp);
  await new Promise((r) => tmp.close(r));
  proxy = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), CD_ROUTE_BIND: "127.0.0.1", CD_NEWAPI_BASE: `http://127.0.0.1:${up}`, CD_ROUTE_MIX_DIR: dir, CD_NEWAPI_DB_PATH: tokenDb() },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    proxy.stdout.on("data", (d) => String(d).includes("listening") && resolve());
    proxy.on("exit", (c) => reject(new Error(`proxy exited ${c}`)));
  });
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  proxy?.kill();
  upstream?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const chat = (model, extra = {}) => fetch(`${base}/v1/chat/completions`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer sk-test" },
  body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], ...extra }),
});
const rtGet = () => fetch(`${base}/internal/runtime`, { headers: { authorization: "Bearer secret" } });
const models = async () => (await (await fetch(`${base}/v1/models`)).json()).data.map((m) => m.id);
const configure = async (cfg) => {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(cfg));
  fs.renameSync(`${file}.tmp`, file);
  return (await rtGet()).json();
};

test("without runtime config the public model contract is unchanged", async () => {
  const rt = await (await rtGet()).json();
  assert.equal(rt.settings.T_simple, 75);
  assert.equal((await fetch(`${base}/internal/runtime`)).status, 401);
  assert.deepEqual(rt.models, []);
  await chat("next-model");
  assert.equal(seen.at(-1).model, "deepseek-v4.1-flash-eco");
  assert.ok(!(await models()).some((m) => m.endsWith("-eco") || m.endsWith("-1214")));
  await chat("kimi-k3.2-flash");
  assert.equal(seen.at(-1).model, "kimi-k3.2-flash");
});

test("runtime settings and published models apply without restart", async () => {
  const rt = await configure({
    revision: "r1",
    settings: { T_simple: 0, max_tokens_cap: 100, max_inflight: 8, upstream_retries: 99 },
    models: [{ id: "next-model", max_tokens: 50 }, { id: "vip-model", groups: ["vip"] }, { id: "deepseek-v4.1-flash-eco" }],
    hidden_models: ["old-model"],
    catalog_only: true,
  });
  assert.equal(rt.revision, "r1");
  assert.equal(rt.settings.T_simple, 0);
  assert.equal(rt.settings.max_inflight, 8);
  assert.equal(rt.settings.upstream_retries, 2);
  assert.deepEqual(rt.models.map((m) => m.id), ["next-model", "vip-model"]);

  await chat("deepseek-v4.1-flash", { max_tokens: 500 });
  assert.equal(seen.at(-1).model, "deepseek-v4.1-flash");
  assert.equal(seen.at(-1).max_tokens, 100);

  const r = await (await chat("next-model", { max_tokens: 500 })).json();
  assert.equal(seen.at(-1).model, "next-model");
  assert.equal(seen.at(-1).max_tokens, 50);
  assert.equal(r.model, "next-model");

  assert.equal((await chat("old-model")).status, 400);
  assert.equal((await chat("vip-model")).status, 400);
  const other = await fetch(`${base}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": "sk-test" }, body: JSON.stringify({ model: "old-model" }) });
  assert.equal(other.status, 400);
  assert.deepEqual(await models(), ["deepseek-v4.1-flash", "kimi-k3.2-flash", "next-model"]);

  fs.rmSync(file);
  const reset = await (await rtGet()).json();
  assert.equal(reset.settings.T_simple, 75);
  assert.deepEqual(reset.models, []);
});

test("Kimi keeps its built-in routing whatever the runtime config says", async () => {
  const rt = await configure({ revision: "kimi", models: [{ id: "kimi-k3.2-flash", groups: ["vip"] }], hidden_models: ["kimi-k3.2-flash"], catalog_only: true });
  assert.deepEqual(rt.models, []);
  assert.deepEqual(rt.hidden_models, []);
  const res = await chat("kimi-k3.2-flash", { max_tokens: 50000, n: 2 });
  assert.equal(res.headers.get("x-cd-ignored-params"), "n");
  const r = await res.json();
  assert.equal(seen.at(-1).model, "kimi-k3.2-flash");
  assert.equal(seen.at(-1).max_tokens, 32000);
  assert.equal(r.model, "kimi-k3.2-flash");
  assert.deepEqual(await models(), ["deepseek-v4.1-flash", "kimi-k3.2-flash"]);
  const health = await (await fetch(`${base}/health`)).json();
  assert.ok(health.public_models.includes("kimi-k3.2-flash"));
  assert.equal(health.runtime_config, 1);
});

test("published models hide upstream ids, cap omitted limits, and block alternate spellings", async () => {
  await configure({
    revision: "r2",
    models: [{ id: "mapped-model", upstream: "vendor-x1", max_tokens: 40 }],
    hidden_models: ["old-model"],
  });
  const post = (p, body, type = "application/json") => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": type, authorization: "Bearer sk-test" }, body });
  await chat("mapped-model");
  assert.equal(seen.at(-1).max_tokens, 40);
  await post("/v1/responses", JSON.stringify({ model: "mapped-model", input: "hi", max_output_tokens: 900 }));
  assert.equal(seen.at(-1).max_output_tokens, 40);
  await post("/v1/responses", JSON.stringify({ model: "mapped-model", input: "hi" }));
  assert.equal(seen.at(-1).max_output_tokens, 40);
  assert.equal((await post("/v1/messages", JSON.stringify({ Model: "old-model" }), "text/plain")).status, 400);
  assert.equal((await post("/v1/messages", "model=old-model", "application/x-www-form-urlencoded")).status, 400);
  assert.equal((await post("/v1/images/edits", "model=old-model", "application/x-www-form-urlencoded")).status, 404);
  const form = '--b\r\nContent-Disposition: form-data; name="model"\r\n\r\nold-model\r\n--b--\r\n';
  assert.equal((await post("/v1/audio/transcriptions", form, "multipart/form-data; boundary=b")).status, 404);
  assert.equal((await fetch(`${base}/v1/realtime?model=old-model`)).status, 404);
  assert.equal((await post("/v1beta/models/old-model:generateContent", "{}")).status, 400);
  await post("/v1beta/models/mapped-model:generateContent", JSON.stringify({ generationConfig: { maxOutputTokens: 900 } }));
  assert.equal(seen.at(-1).generationConfig.maxOutputTokens, 40);
  const listed = await (await fetch(`${base}/v1/models/vendor-x1`)).json();
  assert.equal(listed.error.code, "model_not_found");
  fs.rmSync(file);
  await rtGet();
});

test("relay endpoints check the base model and cap the field they read", async () => {
  await configure({ revision: "r3", models: [{ id: "org/capped", max_tokens: 30 }], hidden_models: ["old-model"] });
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer sk-test" }, body: JSON.stringify(body) });
  await chat("org/capped", { max_output_tokens: 10 });
  assert.equal(seen.at(-1).max_tokens, 10);
  assert.equal(seen.at(-1).max_output_tokens, undefined);
  await chat("org/capped", { max_output_tokens: 90 });
  assert.equal(seen.at(-1).max_tokens, 30);
  const r = await (await post("/v1/responses", { model: "org/capped@thinking:off", input: "hi", max_tokens: 10 })).json();
  assert.equal(seen.at(-1).max_output_tokens, 10);
  assert.equal(seen.at(-1).max_tokens, undefined);
  await post("/v1/responses", { model: "org/capped", input: "hi", max_tokens: 90 });
  assert.equal(seen.at(-1).max_output_tokens, 30);
  await post("/v1/messages", { model: "org/capped", max_output_tokens: 10, messages: [] });
  assert.equal(seen.at(-1).max_tokens, 10);
  assert.equal(r.id, "resp_abc");
  assert.equal((await post("/v1/messages", { model: "kimi-k3.2-flash@thinking:off" })).status, 400);
  assert.equal((await post("/v1/messages", { model: "deepseek-v4.1-flash-eco@thinking:off" })).status, 400);
  assert.equal((await post("/v1/messages", { model: "old-model@thinking:off" })).status, 400);
  assert.equal((await post("/v1/messages", { model: "deepseek-v4.1-flash", metadata: { model: "old-model" } })).status, 200);
  assert.equal((await post("/v1beta/models/org/capped:generateContent", {})).status, 200);
  assert.equal(seen.at(-1).generationConfig.maxOutputTokens, 30);
  const list = await (await fetch(`${base}/v1/models`)).json();
  assert.equal(list.first_id, list.data[0].id);
  assert.equal(list.last_id, list.data.at(-1).id);
  const err = await (await post("/v1/messages", { model: "deepseek-v4.1-flash", fail: true })).text();
  assert.ok(!err.includes("-1214"), err);
  fs.rmSync(file);
  await rtGet();
});

test("the gateway resolves the same token New API uses", async () => {
  const { requestTokenKey } = await import("../lib/newapi-identity.js");
  const key = (p, headers) => requestTokenKey({ headers }, new URL(p, "http://x"));
  assert.equal(key("/v1/chat/completions", { authorization: "Bearer sk-abc-12", "x-api-key": "other" }), "abc");
  assert.equal(key("/v1/messages", { authorization: "Bearer sk-abc", "x-api-key": "sk-def" }), "def");
  assert.equal(key("/v1beta/models?key=sk-q", { authorization: "Bearer sk-abc" }), "q");
  assert.equal(key("/v1beta/models?key=sk-q", { "x-goog-api-key": "sk-g" }), "g");
  assert.equal(key("/v1/realtime", { authorization: "Bearer sk-abc", "sec-websocket-protocol": "realtime, openai-insecure-api-key.sk-ws" }), "ws");
  assert.equal(key("/v1/chat/completions", { "mj-api-secret": "sk-mj" }), "mj");
});
