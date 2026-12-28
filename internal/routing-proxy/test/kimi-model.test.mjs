import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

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
        res.end(JSON.stringify({ error: { message: `bad request for ${model} via open-design.ai`, type: "new_api_error" } }));
        return;
      }
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const frame = `data: ${JSON.stringify({ id: "resp_1", model, choices: [{ delta: { content: "pong" } }] })}\n\n`;
        res.write(frame.slice(0, 40));
        res.write(frame.slice(40));
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "resp_1", model, choices: [{ message: { role: "assistant", content: "pong" } }] }));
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
  assert.equal(res.headers.get("x-cd-upstream-model"), KIMI);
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

test("other relay paths keep the public Kimi id", async () => {
  for (const p of ["/v1/completions", "/v1/messages"]) {
    const { res, text } = await call(KIMI, {}, p);
    assert.equal(seen[0].model, KIMI);
    assert.equal(JSON.parse(text).model, KIMI);
    assertNoLeak(res, text);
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
  assert.equal(simple.res.headers.get("x-cd-route-pool"), "text_simple");

  const vision = await call(FLASH, {
    messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,xx" } }] }],
  });
  assert.equal(seen[0].model, FLASH);
  assert.equal(JSON.parse(vision.text).model, FLASH);

  const stream = await call(FLASH, { stream: true });
  assert.ok(stream.text.includes(`"model":"${FLASH}"`), stream.text);
});
