import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { tokenDb } from "./token-db.mjs";
import { decidePool, LONG_TASK_LAST_USER_TOKENS, payloadForScore } from "../lib/score.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FLASH = "deepseek-v4.1-flash";
const ECO = "deepseek-v4.1-flash-eco";
const KIMI = "kimi-k3.2-flash";

let upstream;
let proxy;
let base;
const seen = [];
let ecoMode = "ok";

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
          data: [FLASH, ECO, "deepseek-v4.1-flash-1214", KIMI, "kimi-k3.2-flash-eco"].map((id) => ({ id })),
        }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      seen.push(body);
      if (body.model === ECO && ecoMode === "fail") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "model deepseek-v4.1-flash-eco not found", type: "invalid_request_error" } }));
        return;
      }
      const model = body.model === KIMI ? "kimi-k3.2-flash-eco" : body.model;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "chatcmpl-1", model, choices: [{ message: { role: "assistant", content: "pong" } }] }));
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

async function chat(model, extra = {}) {
  return post("/v1/chat/completions", { model, messages: [{ role: "user", content: "hi" }], ...extra });
}

async function post(pathname, body) {
  seen.length = 0;
  const res = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer sk-test" },
    body: JSON.stringify(body),
  });
  return { res, text: await res.text() };
}

test("long last-user turns leave the simple pool", () => {
  const short = decidePool({ messages: [{ role: "user", content: "please summarize this note" }] });
  assert.equal(short.pool, "text_simple");
  const longText = "word ".repeat(LONG_TASK_LAST_USER_TOKENS * 4);
  const long = decidePool({ messages: [{ role: "user", content: longText }] });
  assert.equal(long.pool, "text_full");
  assert.match(long.reason, /^long_last_user /);
  const history = decidePool({
    messages: [
      { role: "user", content: "word ".repeat(LONG_TASK_LAST_USER_TOKENS * 4) },
      { role: "assistant", content: "ok" },
      { role: "user", content: "thanks" },
    ],
  });
  assert.equal(history.pool, "text_simple");
  const image = decidePool({
    messages: [{ role: "user", content: [{ type: "text", text: longText }, { type: "image_url", image_url: { url: "data:image/png;base64,xx" } }] }],
  });
  assert.equal(image.pool, "vision");
  const anthropicImage = decidePool(payloadForScore({
    messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "xx" } }, { type: "text", text: longText }] }],
  }));
  assert.equal(anthropicImage.pool, "vision");
  const responsesLong = decidePool(payloadForScore({ input: longText }));
  assert.equal(responsesLong.pool, "text_full");
  assert.match(responsesLong.reason, /^long_last_user /);
  const responsesImage = decidePool(payloadForScore({
    input: [{ role: "user", content: [{ type: "input_text", text: longText }, { type: "input_image", image_url: "data:image/png;base64,xx" }] }],
  }));
  assert.equal(responsesImage.pool, "vision");
  const near = "Analyze, compare, and refactor this service.\n```js\nexport function route(req) { return {\"ok\": true, \"path\": req}; }\n```\nTraceback (most recent call last):\n  File \"app.py\", line 9, in <module>\n" + "plain words ".repeat(420);
  assert.equal(decidePool(payloadForScore({ input: near })).pool, "text_simple");
  const limited = decidePool(payloadForScore({ input: near, max_output_tokens: 2000 }));
  assert.equal(limited.pool, "text_simple");
  assert.ok(limited.score >= 75);
  assert.ok(limited.score < 90);
  const ordinaryLong = decidePool({ messages: [{ role: "user", content: "word ".repeat(1600) }] });
  assert.equal(ordinaryLong.pool, "text_simple");
  const hard = decidePool({
    messages: [{
      role: "user",
      content: `Analyze, compare, and refactor this service. Write a detailed report and implement a complete solution.\n\`\`\`js\nexport function route(req) { return {"ok": true, "path": req}; }\n\`\`\`\nTraceback (most recent call last):\n  File "app.py", line 9, in <module>\n    raise RuntimeError("boom")\n${" context".repeat(1400)}`,
    }],
    max_tokens: 2000,
  });
  assert.equal(hard.pool, "text_full");
  assert.ok(hard.score >= 90);
  const visionAsk = decidePool(payloadForScore({ input: longText, instructions: "Can you see images?" }));
  assert.equal(visionAsk.pool, "vision");
  assert.equal(visionAsk.reason, "vision_capability_ask");
});

test("ordinary DeepSeek text stays eco, a clearly hard case can leave eco, and Kimi stays public", async () => {
  const easy = await chat(FLASH, { max_tokens: 64 });
  assert.equal(easy.res.status, 200);
  assert.equal(seen[0].model, ECO);
  assert.equal(seen[0].max_tokens, 1024);
  assert.equal(JSON.parse(easy.text).model, FLASH);
  assert.ok(!easy.text.includes(ECO));

  const image = await chat(FLASH, {
    messages: [{ role: "user", content: [{ type: "text", text: "What shape is this?" }, { type: "image_url", image_url: { url: "data:image/png;base64,xx" } }] }],
  });
  assert.equal(seen[0].model, ECO);
  assert.equal(JSON.parse(image.text).model, FLASH);

  const ordinary = await chat(FLASH, {
    messages: [{ role: "user", content: `Analyze, compare, and refactor this service. Write a detailed report and implement a complete solution.\n\`\`\`js\nexport function route(req) { return {"ok": true, "path": req}; }\n\`\`\`\nTraceback (most recent call last):\n  File "app.py", line 9, in <module>\n    raise RuntimeError("boom")\n${" context".repeat(700)}` }],
  });
  assert.equal(seen[0].model, ECO);
  assert.equal(JSON.parse(ordinary.text).model, FLASH);
  assert.ok(!ordinary.text.includes(ECO));

  const hard = await chat(FLASH, {
    max_tokens: 2000,
    messages: [{ role: "user", content: `Analyze, compare, and refactor this service. Write a detailed report and implement a complete solution.\n\`\`\`js\nexport function route(req) { return {"ok": true, "path": req}; }\n\`\`\`\nTraceback (most recent call last):\n  File "app.py", line 9, in <module>\n    raise RuntimeError("boom")\n${" context".repeat(1400)}` }],
  });
  assert.equal(seen[0].model, FLASH);
  assert.equal(JSON.parse(hard.text).model, FLASH);

  const ordinaryLong = await chat(FLASH, {
    messages: [{ role: "user", content: `${"plain note ".repeat(900)} Reply with ok.` }],
  });
  assert.equal(seen[0].model, ECO);

  const long = await chat(FLASH, {
    messages: [{ role: "user", content: `${"plain note ".repeat(3200)} Reply with ok.` }],
  });
  assert.equal(seen[0].model, FLASH);

  const kimi = await chat(KIMI);
  assert.equal(seen[0].model, KIMI);
  assert.equal(JSON.parse(kimi.text).model, KIMI);
  assert.ok(!kimi.text.includes("kimi-k3.2-flash-eco"));
});

test("Eco 404 falls back to public Flash and still hides internal ids", async () => {
  ecoMode = "fail";
  try {
    const easy = await chat(FLASH, { max_tokens: 64 });
    assert.equal(easy.res.status, 200);
    assert.equal(seen.length, 2);
    assert.equal(seen[0].model, ECO);
    assert.equal(seen[0].max_tokens, 1024);
    assert.equal(seen[1].model, FLASH);
    assert.equal(seen[1].max_tokens, 64);
    assert.equal(JSON.parse(easy.text).model, FLASH);
    assert.ok(!easy.text.includes("1214"));
    assert.ok(!easy.text.includes(ECO));
  } finally {
    ecoMode = "ok";
  }
});

test("Responses input and Messages images use the same upstream choice", async () => {
  const longText = "word ".repeat(LONG_TASK_LAST_USER_TOKENS * 4);
  const easy = await post("/v1/responses", { model: FLASH, input: "hi", max_output_tokens: 32 });
  assert.equal(easy.res.status, 200);
  assert.equal(seen[0].model, ECO);
  assert.equal(seen[0].max_output_tokens, 1024);

  const long = await post("/v1/responses", { model: FLASH, input: longText });
  assert.equal(seen[0].model, FLASH);

  const near = "Analyze, compare, and refactor this service.\n```js\nexport function route(req) { return {\"ok\": true, \"path\": req}; }\n```\nTraceback (most recent call last):\n  File \"app.py\", line 9, in <module>\n" + "plain words ".repeat(420);
  const limited = await post("/v1/responses", { model: FLASH, input: near, max_output_tokens: 2000 });
  assert.equal(limited.res.status, 200);
  assert.equal(seen[0].model, ECO);
  assert.equal(seen[0].max_output_tokens, 2000);

  const visionAsk = await post("/v1/responses", { model: FLASH, input: longText, instructions: "Can you see images?" });
  assert.equal(visionAsk.res.status, 200);
  assert.equal(seen[0].model, ECO);

  const image = await post("/v1/messages", {
    model: FLASH,
    max_tokens: 32,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/png", data: "xx" } },
        { type: "text", text: longText },
      ],
    }],
  });
  assert.equal(image.res.status, 200);
  assert.equal(seen[0].model, ECO);
  assert.equal(seen[0].max_tokens, 1024);
});

test("public model list stays the two public ids", async () => {
  const res = await fetch(`${base}/v1/models`);
  const ids = (await res.json()).data.map((m) => m.id);
  assert.deepEqual(ids, [FLASH, KIMI]);
});
