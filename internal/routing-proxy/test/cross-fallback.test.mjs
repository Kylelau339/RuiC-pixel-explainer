import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { tokenDb } from "./token-db.mjs";
import { canFallbackToDeepSeek, canFallbackToKimi, createCrossBreaker } from "../lib/cross-fallback.js";

test("canFallbackToKimi enforces compatibility guards", () => {
  const base = { messages: [{ role: "user", content: "hello" }] };
  assert.deepEqual(canFallbackToKimi(base, { enabled: false }), { ok: false, reason: "disabled" });
  assert.deepEqual(canFallbackToKimi(base, { enabled: true, passActive: true }), { ok: false, reason: "pass_only" });
  assert.deepEqual(canFallbackToKimi(base, { enabled: true, targetOpen: true }), { ok: false, reason: "target_open" });
  assert.deepEqual(
    canFallbackToKimi({ ...base, response_format: { type: "json_schema", json_schema: { name: "x" } } }, { enabled: true }),
    { ok: false, reason: "json_schema" }
  );
  assert.deepEqual(
    canFallbackToKimi({ ...base, max_tokens: 40_000 }, { enabled: true, clampMaxTokens: false }),
    { ok: false, reason: "max_tokens" }
  );
  assert.deepEqual(
    canFallbackToKimi({ ...base, max_tokens: 40_000 }, { enabled: true, clampMaxTokens: true }),
    { ok: true }
  );
  assert.deepEqual(
    canFallbackToKimi({ messages: [{ role: "user", content: "a".repeat(232_001 * 4) }] }, { enabled: true }),
    { ok: false, reason: "context_limit" }
  );
  assert.deepEqual(canFallbackToKimi(base, { enabled: true }), { ok: true });
});

test("createCrossBreaker trips, cools down, and resets independently", () => {
  let now = 1_000_000;
  const b = createCrossBreaker({ failureThreshold: 2, cooldownMs: 10_000, now: () => now });
  assert.equal(b.isOpen("deepseek"), false);
  b.recordFailure("deepseek", "http_503");
  assert.equal(b.snapshot().deepseek.state, "degraded");
  assert.equal(b.isOpen("deepseek"), false);
  b.recordFailure("deepseek", "http_503");
  assert.equal(b.isOpen("deepseek"), true);
  assert.equal(b.isOpen("kimi"), false);
  now += 10_001;
  assert.equal(b.isOpen("deepseek"), false);
  assert.equal(b.snapshot().deepseek.state, "closed");
  b.recordFailure("kimi", "http_402");
  b.recordFailure("kimi", "http_402");
  assert.equal(b.isOpen("kimi"), true);
  b.reset("kimi");
  assert.equal(b.isOpen("kimi"), false);
  assert.deepEqual(canFallbackToDeepSeek({ enabled: true, targetOpen: false }), { ok: true });
});

async function startFixture(upstreamHandler) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-cross-fb-"));
  const runtimeDir = path.join(tmp, "runtime");
  fs.mkdirSync(runtimeDir, { recursive: true });
  const token = "test-runtime-token-1234";
  fs.writeFileSync(path.join(runtimeDir, "token"), token, "utf8");
  fs.writeFileSync(path.join(runtimeDir, "config.json"), JSON.stringify({
    version: 1,
    revision: "init",
    settings: {
      upstream_retries: 0,
      cross_model_fallback_enabled: true,
      cross_model_breaker_failures: 2,
      cross_model_breaker_cooldown_ms: 60_000,
    },
  }));

  const upstream = http.createServer(upstreamHandler);
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upPort = upstream.address().port;

  const probe = http.createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const proxyPort = probe.address().port;
  await new Promise((r) => probe.close(r));

  const proc = spawn(process.execPath, [path.resolve("server.js")], {
    env: {
      ...process.env,
      PORT: String(proxyPort),
      CD_ROUTE_BIND: "127.0.0.1",
      CD_NEWAPI_BASE: `http://127.0.0.1:${upPort}`,
      CD_NEWAPI_DB_PATH: tokenDb(),
      CD_ROUTE_MIX_DIR: tmp,
      CD_ROUTE_MIX_JSONL: "1",
      CD_ROUTING_RUNTIME_PATH: path.join(runtimeDir, "config.json"),
      CD_UPSTREAM_RETRIES: "0",
      CD_PASS_ENABLED: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const base = `http://127.0.0.1:${proxyPort}`;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) break;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  return {
    base,
    token,
    close: async () => {
      proc.kill();
      await new Promise((r) => upstream.close(r));
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows EPERM ignore */ }
    },
  };
}

test("DeepSeek <-> Kimi last-resort failover, scrubbing, breaker, and reset work end-to-end", async () => {
  const seen = [];
  let mode = "ds_down";
  const fx = await startFixture((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      seen.push({ model: body.model, max_tokens: body.max_tokens });
      if (mode === "ds_down" && body.model?.startsWith("deepseek-")) {
        res.writeHead(503, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "No available channel", type: "new_api_error" } }));
      }
      if (mode === "kimi_down" && body.model?.startsWith("kimi-")) {
        res.writeHead(503, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "No available channel", type: "new_api_error" } }));
      }
      if (mode === "all_down") {
        res.writeHead(503, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "No available channel", type: "new_api_error" } }));
      }
      if (mode === "cust_quota") {
        res.writeHead(403, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "insufficient user quota", code: "insufficient_user_quota" } }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "chatcmpl-1",
        object: "chat.completion",
        model: body.model === "kimi-k3.2-flash" ? "kimi-k3.2-flash-eco" : "deepseek-v4.1-flash-1214",
        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      }));
    });
  });

  try {
    const chat = (body) =>
      fetch(`${fx.base}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: "Bearer sk-test" },
        body: JSON.stringify(body),
      });

    // 1. DeepSeek down -> Kimi fallback, model scrubbed back to deepseek-v4.1-flash
    seen.length = 0;
    const r1 = await chat({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    assert.equal(j1.model, "deepseek-v4.1-flash");
    assert.ok(seen.some((x) => x.model === "kimi-k3.2-flash"), "expected fallback to kimi-k3.2-flash");

    // 2. Kimi down -> DeepSeek 1214 fallback, restores original max_tokens > 32k, model scrubbed back to kimi-k3.2-flash
    mode = "kimi_down";
    seen.length = 0;
    const r2 = await chat({ model: "kimi-k3.2-flash", max_tokens: 40_000, messages: [{ role: "user", content: "hi" }] });
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    assert.equal(j2.model, "kimi-k3.2-flash");
    const dsCall = seen.find((x) => x.model === "deepseek-v4.1-flash");
    assert.ok(dsCall, "expected fallback to deepseek-v4.1-flash");
    assert.equal(dsCall.max_tokens, 40_000, "expected original max_tokens restored on Kimi -> DeepSeek");

    // 3. Customer insufficient_quota never triggers cross-model fallback
    mode = "cust_quota";
    seen.length = 0;
    const r3 = await chat({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r3.status, 403);
    assert.equal(seen.some((x) => x.model === "kimi-k3.2-flash"), false);

    // 4. Both down -> single cross-model hop (no infinite bounce) + breaker opens
    mode = "all_down";
    seen.length = 0;
    const r4 = await chat({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r4.status, 503);
    const kimiTries = seen.filter((x) => x.model === "kimi-k3.2-flash").length;
    assert.equal(kimiTries, 1, "must attempt Kimi at most once");

    // 5. Route-mix records fallback reasons properly
    const mix = await (await fetch(`${fx.base}/route-mix?range=24h`)).json();
    assert.ok(Object.keys(mix.by_reason).some((k) => k.includes("cross_fallback_kimi")));
    assert.ok(Object.keys(mix.by_reason).some((k) => k.includes("cross_fallback_deepseek")));

    // 6. Health exposes breaker state and reset clears it
    const healthBefore = await (await fetch(`${fx.base}/health`)).json();
    assert.equal(healthBefore.cross_fallback.counts.deepseek_to_kimi_ok, 1);
    assert.equal(healthBefore.cross_fallback.counts.kimi_to_deepseek_ok, 1);
    const resetRes = await fetch(`${fx.base}/internal/cross-fallback/reset`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fx.token}`, "content-type": "application/json" },
      body: JSON.stringify({ family: "all" }),
    });
    assert.equal(resetRes.status, 200);
    const resetJson = await resetRes.json();
    assert.equal(resetJson.cross_fallback.deepseek.state, "closed");
    assert.equal(resetJson.cross_fallback.kimi.state, "closed");
  } finally {
    await fx.close();
  }
});
