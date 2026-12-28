import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { applyPayloadLastUserDebugPrefix } from "../lib/debug-prefix.js";
import { tokenDb } from "./token-db.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MARKERS = ["[cd-debug]", "cdmsg_"];

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((p) => (typeof p === "string" ? p : p?.text || "")).join("\n");
}

function assertClean(label, text) {
  for (const m of MARKERS) {
    assert.ok(!text.includes(m), `${label} must not contain ${m}: ${text.slice(0, 200)}`);
  }
}

test("payload helper never adds text to messages", () => {
  const messages = [
    { role: "system", content: "sys" },
    { role: "user", content: "hello" },
    { role: "assistant", content: "hi" },
    { role: "user", content: [{ type: "text", text: "translate me" }] },
  ];
  const out = applyPayloadLastUserDebugPrefix({ messages });
  assert.equal(out.applied, false);
  assert.ok(out.msgId.startsWith("cdmsg_"));
  assert.deepEqual(out.payload.messages, messages);
});

test("payload helper strips legacy echoed headers from history", () => {
  const out = applyPayloadLastUserDebugPrefix({
    messages: [
      { role: "user", content: "[cd-debug] ts=2026-12-16T16:42:25Z msg=cdmsg_7614e748d4cd\n\nfirst" },
      {
        role: "assistant",
        content: [{ type: "text", text: "[cd-debug] ts=2026-12-16T16:42:25Z msg=cdmsg_7614e748d4cd\n\n译文" }],
      },
      { role: "user", content: "next" },
    ],
  });
  assert.equal(out.stripped, 2);
  assert.equal(out.payload.messages[0].content, "first");
  assert.equal(out.payload.messages[1].content[0].text, "译文");
  assertClean("messages", JSON.stringify(out.payload.messages));
});

let upstream;
let proxy;
let proxyPort;
const upstreamBodies = [];

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

const modeDir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-debug-leak-"));
fs.writeFileSync(path.join(modeDir, "pass-billing-modes.json"), JSON.stringify({ byKey: {} }));

before(async () => {
  // Fake model: echoes the last user turn back, like a translator would.
  upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      upstreamBodies.push(body);
      const last = [...(body.messages || [])].reverse().find((m) => m.role === "user");
      const echo = textOf(last?.content);
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const piece of [echo.slice(0, 20), echo.slice(20)]) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        }
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: echo } }] }));
    });
  });
  const upstreamPort = await listen(upstream);

  proxyPort = await new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
  proxy = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(proxyPort),
      CD_ROUTE_BIND: "127.0.0.1",
      CD_NEWAPI_BASE: `http://127.0.0.1:${upstreamPort}`,
      CD_ROUTE_MIX_DIR: "",
      CD_NEWAPI_DB_PATH: tokenDb(),
      CD_ROUTING_RUNTIME_PATH: "/nonexistent/runtime.json",
      CD_PAY_DATA_DIR: modeDir,
      CD_PASS_SIDECAR_URL: "http://127.0.0.1:1",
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

async function chat(payload) {
  const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer sk-test" },
    body: JSON.stringify({ model: "deepseek-v4.1-flash", ...payload }),
  });
  return { res, text: await res.text() };
}

test("streamed response never contains [cd-debug] and upstream got a clean prompt", async () => {
  upstreamBodies.length = 0;
  const { res, text } = await chat({
    stream: true,
    messages: [
      { role: "system", content: "Translate to Chinese." },
      { role: "user", content: "The quick brown fox jumps over the lazy dog." },
    ],
  });
  assert.equal(res.status, 200);
  assert.ok(text.includes("quick brown fox"), "echoed translation body present");
  assertClean("stream body", text);
  assert.equal(upstreamBodies.length, 1);
  assertClean("upstream request", JSON.stringify(upstreamBodies[0]));
  assert.equal(
    upstreamBodies[0].messages.at(-1).content,
    "The quick brown fox jumps over the lazy dog."
  );
});

test("non-stream response never contains [cd-debug]", async () => {
  upstreamBodies.length = 0;
  const { res, text } = await chat({
    messages: [{ role: "user", content: [{ type: "text", text: "你好 world" }] }],
  });
  assert.equal(res.status, 200);
  assert.ok(text.includes("world"));
  assertClean("body", text);
  assertClean("upstream request", JSON.stringify(upstreamBodies[0]));
});

test("embeddings is not relayed", async () => {
  upstreamBodies.length = 0;
  const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer sk-test" },
    body: JSON.stringify({ model: "text-embedding-3-small", input: "hello" }),
  });
  assert.equal(res.status, 404);
  assert.equal(upstreamBodies.length, 0);
});

test("completions leaves an unknown model for New API to refuse", async () => {
  upstreamBodies.length = 0;
  const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer sk-test" },
    body: JSON.stringify({ model: "other-chat", prompt: "hello" }),
  });
  assert.equal(res.status, 200);
  assert.equal(upstreamBodies.at(-1).model, "other-chat");
});

test("client-echoed legacy header in history is not forwarded", async () => {
  upstreamBodies.length = 0;
  const { text } = await chat({
    stream: true,
    messages: [
      { role: "user", content: "[cd-debug] ts=2026-12-16T16:42:25Z msg=cdmsg_7614e748d4cd\n\nold" },
      { role: "assistant", content: "[cd-debug] ts=2026-12-16T16:42:25Z msg=cdmsg_7614e748d4cd\n\n旧译文" },
      { role: "user", content: "[cd-debug] ts=2026-12-16T16:42:25Z msg=cdmsg_7614e748d4cd\n\nnew text" },
    ],
  });
  assertClean("stream body", text);
  assertClean("upstream request", JSON.stringify(upstreamBodies[0]));
});
