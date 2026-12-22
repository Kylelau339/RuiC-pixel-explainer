import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

let upstream;
let proxy;
let proxyPort;
const upstreamBodies = [];

function listen(server) {
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server.address().port))
  );
}

before(async () => {
  upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (req.method === "GET" && String(req.url || "").includes("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              { id: "deepseek-v4.1-flash" },
              { id: "deepseek-v4.1-flash-eco" },
              { id: "deepseek-v4.1-flash-1214" },
              { id: "deepseek-v4.1-flash-eco-1214" },
            ],
          })
        );
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      upstreamBodies.push(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          model: body.model,
          choices: [{ message: { role: "assistant", content: "ok" } }],
        })
      );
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

async function chat(model, content) {
  const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer sk-test",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content }],
    }),
  });
  return { res, json: await res.json() };
}

test("easy text still goes to New API eco ability name", async () => {
  upstreamBodies.length = 0;
  const { res, json } = await chat("deepseek-v4.1-flash", "你好");
  assert.equal(res.status, 200);
  assert.equal(upstreamBodies[0].model, "deepseek-v4.1-flash-eco");
  assert.equal(json.model, "deepseek-v4.1-flash");
});

test("incoming OpenDesign flash-1214 rewrites and stays public", async () => {
  upstreamBodies.length = 0;
  const { res, json } = await chat("deepseek-v4.1-flash-1214", "你好");
  assert.equal(res.status, 200);
  assert.equal(json.model, "deepseek-v4.1-flash");
  assert.ok(
    ["deepseek-v4.1-flash", "deepseek-v4.1-flash-eco"].includes(
      upstreamBodies[0].model
    )
  );
});

test("direct eco client ids stay rejected", async () => {
  const a = await chat("deepseek-v4.1-flash-eco", "你好");
  const b = await chat("deepseek-v4.1-flash-eco-1214", "你好");
  assert.equal(a.res.status, 400);
  assert.equal(b.res.status, 400);
});

test("models list hides eco and 1214 aliases", async () => {
  const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/models`);
  const json = await res.json();
  const ids = (json.data || []).map((m) => m.id);
  assert.deepEqual(ids, ["deepseek-v4.1-flash"]);
});
