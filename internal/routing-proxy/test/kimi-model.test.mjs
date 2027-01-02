import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { tokenDb } from "./token-db.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FLASH = "deepseek-v4.1-flash";
const KIMI = "kimi-k3.2-flash";
const KIMI_UP = "kimi-k3.2-flash-eco";
const MAPPING = {
  [FLASH]: "deepseek-v4.1-flash-1214",
  "deepseek-v4.1-flash-eco": "deepseek-v4.1-flash-1214",
  [KIMI]: KIMI_UP,
};

let upstream;
let proxy;
let base;
const seen = [];
let mode = "ok";
let errorMessage = "bad request for";
let completionId = "resp_1";

function listen(server) {
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
}

before(async () => {
  upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          object: "list",
          data: [KIMI, "deepseek-v4.1-flash-eco", KIMI_UP, "deepseek-v4.1-flash-1214", FLASH].map((id) => ({ id, owned_by: "opendesign" })),
        }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      seen.push(body);
      const model = MAPPING[body.model] || body.model;
      if (mode !== "ok") {
        res.writeHead(Number(mode), { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `${errorMessage} ${model} via open-design.ai`, type: "new_api_error" } }));
        return;
      }
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const frame = `data: ${JSON.stringify({ id: completionId, model, choices: [{ delta: { content: "pong" } }] })}\n\n`;
        res.write(frame.slice(0, 40));
        res.write(frame.slice(40));
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: completionId, model, choices: [{ message: { role: "assistant", content: "pong" } }] }));
    });
  });
  const upPort = await listen(upstream);
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  base = `http://127.0.0.1:${port}`;
  proxy = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      CD_ROUTE_BIND: "127.0.0.1",
      CD_NEWAPI_BASE: `http://127.0.0.1:${upPort}`,
      CD_ROUTE_MIX_JSONL: "0",
      CD_NEWAPI_DB_PATH: tokenDb(),
      CD_ROUTING_RUNTIME_PATH: "/nonexistent/runtime.json",
      CD_UPSTREAM_RETRIES: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("proxy did not start")), 10_000);
    proxy.stdout.on("data", (d) => {
      if (String(d).includes("listening")) {
        clearTimeout(t);
        resolve();
      }
    });
    proxy.on("exit", (c) => reject(new Error(`proxy exited ${c}`)));
  });
});

after(() => {
  proxy?.kill();
  upstream?.close();
});

async function call(model, extra = {}, pathname = "/v1/chat/completions") {
  seen.length = 0;
  const res = await fetch(base + pathname, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer sk-test" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], ...extra }),
  });
  return { res, text: await res.text() };
}

function assertNoLeak(res, text) {
  const all = text + JSON.stringify([...res.headers]);
  assert.ok(!all.includes(KIMI_UP), all);
  assert.ok(!/open-?design/i.test(all), all);
}

test("/v1/models lists DeepSeek first and Kimi second", async () => {
  const res = await fetch(`${base}/v1/models`);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text).data.map((m) => m.id), [FLASH, KIMI]);
  assertNoLeak(res, text);
});

test("Kimi completion returns the public id", async () => {
  const { res, text } = await call(KIMI);
  assert.equal(res.status, 200);
  assert.equal(seen[0].model, KIMI);
  assert.equal(JSON.parse(text).model, KIMI);
  assert.equal(res.headers.get("x-cd-upstream-model"), null);
  assertNoLeak(res, text);
});

test("Kimi stream returns the public id", async () => {
  const { res, text } = await call(KIMI, { stream: true });
  assert.ok(text.includes(`"model":"${KIMI}"`), text);
  assert.ok(text.includes("[DONE]"));
  assertNoLeak(res, text);
});

test("Kimi errors hide the upstream id", async () => {
  for (const status of ["400", "503"]) {
    mode = status;
    try {
      const { res, text } = await call(KIMI);
      assert.equal(res.status, Number(status));
      assertNoLeak(res, text);
    } finally {
      mode = "ok";
    }
  }
});

test("Kimi on completions and responses points to chat completions", async () => {
  for (const p of ["/v1/completions", "/v1/responses", "/v1/messages", `/v1beta/models/${KIMI}:generateContent`]) {
    const { res, text } = await call(KIMI, { max_output_tokens: 90000, max_tokens: 90000 }, p);
    assert.equal(res.status, 400);
    assert.equal(JSON.parse(text).error.code, "unsupported_endpoint");
    assert.equal(seen.length, 0);
  }
});

test("completions and responses pass unknown ids through and block internal ids", async () => {
  for (const p of ["/v1/completions", "/v1/responses"]) {
    for (const id of ["some-other-model", FLASH]) {
      const { res } = await call(id, {}, p);
      assert.equal(res.status, 200);
      assert.equal(seen[0].model, id === FLASH ? "deepseek-v4.1-flash-eco" : id);
    }
    for (const id of [KIMI_UP, `${KIMI_UP}-preview`, "deepseek-v4.1-flash-eco", "deepseek-v4.1-flash-1214"]) {
      const { res, text } = await call(id, {}, p);
      assert.equal(res.status, 400);
      assert.equal(seen.length, 0);
      assertNoLeak(res, text);
    }
  }
});

test("Kimi requests clamp output and drop ignored parameters", async () => {
  const tools = [{ type: "function", function: { name: "f", parameters: { type: "object" } } }];
  const { res } = await call(KIMI, {
    max_tokens: 64000,
    max_completion_tokens: 50000,
    n: 2,
    logprobs: true,
    thinking: { type: "disabled" },
    temperature: 0.2,
    tools,
  });
  assert.equal(res.status, 200);
  const sent = seen[0];
  assert.equal(sent.max_tokens, 32000);
  assert.equal(sent.max_completion_tokens, 32000);
  assert.equal(sent.n, undefined);
  assert.equal(sent.logprobs, undefined);
  assert.equal(sent.thinking, undefined);
  assert.equal(sent.temperature, 0.2);
  assert.deepEqual(sent.tools, tools);
  assert.equal(res.headers.get("x-cd-ignored-params"), "n,logprobs,thinking");
  assert.equal(res.headers.get("x-cd-max-tokens-clamped"), "1");

  const flash = await call(FLASH, { max_tokens: 64000, logprobs: true });
  assert.equal(seen[0].max_tokens, 64000);
  assert.equal(seen[0].logprobs, true);
  assert.equal(flash.res.headers.get("x-cd-ignored-params"), null);
});

test("Kimi limit and parameter errors are explained", async () => {
  mode = "400";
  try {
    for (const [message, code] of [
      ["maximum context length exceeded", "context_length_exceeded"],
      ["unsupported parameter foo", "unsupported_parameter"],
    ]) {
      errorMessage = message;
      for (const stream of [false, true]) {
        const { res, text } = await call(KIMI, { stream });
        assert.equal(res.status, 400);
        assert.equal(JSON.parse(text).error.code, code);
        assertNoLeak(res, text);
      }
    }
  } finally {
    mode = "ok";
    errorMessage = "bad request for";
  }
});

test("Kimi refuses json_schema and keeps ordinary validation errors", async () => {
  const refused = await call(KIMI, { response_format: { type: "json_schema", json_schema: { name: "r" } } });
  assert.equal(refused.res.status, 400);
  assert.equal(JSON.parse(refused.text).error.code, "unsupported_parameter");
  assert.equal(seen.length, 0);
  await call(KIMI, { response_format: { type: "json_object" } });
  assert.deepEqual(seen[0].response_format, { type: "json_object" });

  mode = "400";
  try {
    for (const message of ["invalid value for temperature", "tool name is too long"]) {
      errorMessage = message;
      const { text } = await call(KIMI);
      assert.equal(JSON.parse(text).error.code, undefined);
    }
  } finally {
    mode = "ok";
    errorMessage = "bad request for";
  }
});

test("Kimi completion ids are rewritten consistently", async () => {
  completionId = "chatcmpl-od-abc";
  try {
    const one = await call(KIMI);
    const id = JSON.parse(one.text).id;
    assert.match(id, /^chatcmpl-cd-/);
    const stream = await call(KIMI, { stream: true });
    assert.ok(stream.text.includes(id), stream.text);
    assert.ok(!stream.text.includes("chatcmpl-od-"));
  } finally {
    completionId = "resp_1";
  }
});

test("internal Kimi id is rejected", async () => {
  const { res, text } = await call(KIMI_UP);
  assert.equal(res.status, 400);
  assert.equal(seen.length, 0);
  assertNoLeak(res, text);
  const one = await fetch(`${base}/v1/models/${KIMI_UP}`);
  assertNoLeak(one, await one.text());
});

test("DeepSeek requests keep their routing and public id", async () => {
  const simple = await call(FLASH);
  assert.equal(seen[0].model, "deepseek-v4.1-flash-eco");
  assert.equal(JSON.parse(simple.text).model, FLASH);
  assert.equal(simple.res.headers.get("x-cd-route-pool"), null);
  assert.equal(simple.res.headers.get("x-cd-upstream-model"), null);

  const vision = await call(FLASH, {
    messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,xx" } }] }],
  });
  assert.equal(seen[0].model, "deepseek-v4.1-flash-eco");
  assert.equal(JSON.parse(vision.text).model, FLASH);

  const stream = await call(FLASH, { stream: true });
  assert.ok(stream.text.includes(`"model":"${FLASH}"`), stream.text);
});

test("Kimi output defaults to its limit and folds case-variant keys", async () => {
  await call(KIMI);
  assert.equal(seen[0].max_tokens, 32000);
  await call(KIMI, { Max_Tokens: 90000, N: 3 });
  assert.equal(seen[0].max_tokens, 32000);
  assert.equal(seen[0].Max_Tokens, undefined);
  assert.equal(seen[0].N, undefined);
  await call(KIMI, { max_tokens: 0 });
  assert.equal(seen[0].max_tokens, 32000);
  await call(KIMI, { max_output_tokens: 100 });
  assert.equal(seen[0].max_tokens, 100);
  assert.equal(seen[0].max_output_tokens, undefined);
  await call(KIMI, { Max_Output_Tokens: 90000 });
  assert.equal(seen[0].max_tokens, 32000);
  assert.equal(seen[0].Max_Output_Tokens, undefined);
  await call(FLASH, { max_completion_tokens: 40, max_output_tokens: 900, messages: [{ role: "user", content: `Analyze, compare, and refactor this service. Write a detailed report and implement a complete solution.\n\`\`\`js\nexport function route(req) { return {"ok": true, "path": req}; }\n\`\`\`\nTraceback (most recent call last):\n  File "app.py", line 9, in <module>\n    raise RuntimeError("boom")\n${" context".repeat(1800)}` }] });
  assert.equal(seen[0].max_completion_tokens, 40);
  assert.equal(seen[0].model, FLASH);
  assert.equal(seen[0].max_tokens, undefined);
  assert.equal(seen[0].max_output_tokens, undefined);
  await call(KIMI, { max_completion_tokens: 100, max_output_tokens: 90000 });
  assert.equal(seen[0].max_completion_tokens, 100);
  assert.equal(seen[0].max_tokens, undefined);
});
