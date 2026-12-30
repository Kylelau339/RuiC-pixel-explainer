import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const FLASH = "deepseek-v4.1-flash";
const KIMI = "kimi-k3.2-flash";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-kimi-status-"));

let publicModels = [FLASH, KIMI];
let kimiDown = false;
let healthDown = false;
const calls = [];

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/health" && healthDown) return send(503, {});
    if (req.url === "/health") return send(200, { ok: true, public_model: FLASH, public_models: publicModels });
    if (req.url === "/api/status") return send(200, { data: {} });
    const body = JSON.parse(raw);
    calls.push(body);
    if (body.model === KIMI && kimiDown) return send(503, { error: { message: "down" } });
    const message = body.model === KIMI ? { content: "", reasoning: "thinking" } : { content: "pong" };
    send(200, { model: body.model, choices: [{ message }] });
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
Object.assign(process.env, {
  CD_STATUS_HISTORY_DIR: dir,
  CD_ROUTING_PROXY_URL: base,
  CD_NEWAPI_BASE: base,
  CD_STATUS_PROBE_KEY: "sk-test",
  CD_STATUS_ALERT_TO: "ops@example.com",
  RESEND_API_KEY: "re_test",
});
delete process.env.CD_STATUS_KIMI_PROBE_INTERVAL_MS;

const alerts = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://api.resend.com/")) {
    alerts.push(JSON.parse(init.body).subject);
    return new Response("{}");
  }
  return realFetch(url, init);
};

const status = await import("./status-history.js");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");

try {
  const first = await status.runAndRecordProbe("cron");
  const kimi = await status.runKimiProbeIfDue("cron");
  assert.equal(first.sample.state, "ok");
  assert.equal(kimi.model, KIMI);
  assert.equal(kimi.state, "ok");
  assert.deepEqual(calls.map((c) => c.model).sort(), [FLASH, KIMI]);
  assert.equal(calls.find((c) => c.model === KIMI).max_tokens, 64);

  const at = Date.parse(kimi.at);
  assert.equal(status.kimiProbeDue("cron", at + 60_000), false);
  assert.equal(status.kimiProbeDue("cron", at + 15 * 60_000 - 5_000), true);
  assert.equal(status.kimiProbeDue("live_check", at + 60_000), false);
  assert.equal(status.kimiProbeDue("live_check", at + 5 * 60_000), true);

  await status.runAndRecordProbe("cron");
  assert.equal(calls.filter((c) => c.model === KIMI).length, 1);

  kimiDown = true;
  kimi.at = new Date(Date.now() - 20 * 60_000).toISOString();
  const second = await status.runAndRecordProbe("cron");
  const failed = await status.runKimiProbeIfDue("cron");
  assert.equal(second.sample.state, "ok");
  assert.equal(failed.state, "down");
  assert.equal(status.kimiProbeDue("cron", Date.parse(failed.at) + 55_000), true);

  const history = status.buildHistory({ days: 7 });
  assert.equal(history.model, FLASH);
  assert.equal(history.overall, "ok");
  assert.deepEqual(history.models.map((m) => [m.model, m.overall]), [[FLASH, "ok"], [KIMI, "down"]]);
  assert.ok(!read("probes.jsonl").includes(KIMI));
  assert.ok(!fs.existsSync(path.join(dir, "alert-state.json")));
  assert.equal(alerts.length, 0);
  failed.at = new Date(Date.now() - 2 * 60_000).toISOString();
  const again = await status.runKimiProbeIfDue("cron");
  assert.equal(again.state, "down");
  assert.equal(JSON.parse(read("alert-state-kimi.json")).state, "down");
  assert.equal(alerts.length, 1);
  assert.ok(alerts[0].includes(KIMI));

  kimiDown = false;
  again.at = new Date(Date.now() - 2 * 60_000).toISOString();
  const recovered = await status.runKimiProbeIfDue("cron");
  assert.equal(recovered.state, "ok");
  assert.equal(alerts.length, 2);
  assert.equal(status.getStatusHistoryJobStatus().last_kimi_probe.state, "ok");

  healthDown = true;
  recovered.at = new Date(Date.now() - 20 * 60_000).toISOString();
  const degraded = await status.runKimiProbeIfDue("cron");
  assert.equal(degraded.state, "degraded");
  assert.equal(alerts.length, 2);
  assert.equal(status.kimiProbeDue("cron", Date.parse(degraded.at) + 60_000), false);
  healthDown = false;

  publicModels = undefined;
  calls.length = 0;
  const legacy = await status.probeModelGateway(KIMI);
  assert.equal(legacy.state, "down");
  assert.equal(calls.length, 0);
  const before = read("probes-kimi.jsonl");
  degraded.at = new Date(Date.now() - 20 * 60_000).toISOString();
  await status.runKimiProbeIfDue("cron");
  assert.equal(read("probes-kimi.jsonl"), before);
  assert.equal(alerts.length, 2);
  assert.equal(status.kimiProbeDue("cron"), false);

  const file = path.join(dir, "prune.jsonl");
  const now = Date.now();
  const row = (daysAgo, state) => {
    const t = now - daysAgo * 864e5;
    return JSON.stringify({ at: new Date(t).toISOString(), day: status.dayKey(t), model: FLASH, state, ms: 10 });
  };
  fs.writeFileSync(file, [row(400, "ok"), row(40, "down"), row(40, "ok"), row(1, "ok"), row(0, "ok")].join("\n") + "\n");
  assert.equal(status.pruneProbes(file, now), true);
  const kept = status.readProbes(100, file);
  assert.equal(kept.length, 3);
  assert.equal(kept[0].samples, 2);
  assert.equal(kept[0].ok_samples, 1);
  assert.equal(kept[0].down_samples, 1);
  assert.equal(kept[0].state, "down");
  assert.equal(status.pruneProbes(file, now), false);

  // v7-02: Kimi 45s degraded / 60s timeout + honest sample-weighted ratio classification
  assert.equal(status.KIMI_DEGRADED_MS, 45_000);
  assert.equal(status.KIMI_TIMEOUT_MS, 60_000);
  assert.equal(status.classifySample({ gatewayOk: true, statusOk: true, completionOk: true, ms: 25_000, degradedMs: status.KIMI_DEGRADED_MS }), "ok");
  assert.equal(status.classifySample({ gatewayOk: true, statusOk: true, completionOk: true, ms: 45_000, degradedMs: status.KIMI_DEGRADED_MS }), "degraded");

  const mk = (state, count = 1) => Array.from({ length: count }, () => ({ state }));
  assert.equal(status.dayStateFromSamples([...mk("ok", 86), ...mk("degraded", 1)]), "ok");
  assert.equal(status.dayStateFromSamples([...mk("down", 1), ...mk("ok", 86)]), "ok");
  assert.equal(status.dayStateFromSamples([...mk("ok", 49), ...mk("degraded", 6), ...mk("down", 3)]), "degraded");
  assert.equal(status.dayStateFromSamples([...mk("ok", 55), ...mk("down", 3)]), "ok");
  assert.equal(status.dayStateFromSamples([...mk("down", 2), ...mk("ok", 2)]), "down");
  assert.equal(status.dayStateFromSamples([{ state: "ok", ok_samples: 86, degraded_samples: 1, down_samples: 0, samples: 87 }]), "ok");
  assert.equal(status.dayStateFromSamples([{ state: "down", ok_samples: 1, degraded_samples: 0, down_samples: 1, samples: 2 }]), "down");

  // Sample-weighted uptime_pct verification (real Kimi distribution: 1 ok/1 down, 86 ok/1 deg, 49 ok/6 deg/3 down)
  // => (136 + 7 * 0.5) / 147 = 139.5 / 147 = 94.90%
  const kimiLines = [];
  const d0 = status.dayKey(now);
  const d1 = status.dayKey(now - 864e5);
  const d2 = status.dayKey(now - 2 * 864e5);
  const push = (day, state, count, ms = 2500) => {
    for (let i = 0; i < count; i++) {
      kimiLines.push(JSON.stringify({ at: new Date(now).toISOString(), day, model: KIMI, state, ms }));
    }
  };
  push(d2, "ok", 1);
  push(d2, "down", 1);
  push(d1, "ok", 86);
  push(d1, "degraded", 1, 15185);
  push(d0, "ok", 49);
  push(d0, "degraded", 6, 20000);
  push(d0, "down", 3, 30003);
  fs.writeFileSync(path.join(dir, "probes-kimi.jsonl"), kimiLines.join("\n") + "\n");
  // Force fresh history computation using a distinct days window (never cached earlier)
  const wHist = status.buildHistory({ days: 10 });
  const kHist = wHist.models.find((m) => m.model === KIMI);
  assert.equal(kHist.uptime_pct, 94.9);
  assert.equal(kHist.segments.find((s) => s.date === d2).state, "down");
  assert.equal(kHist.segments.find((s) => s.date === d1).state, "ok");
  assert.equal(kHist.segments.find((s) => s.date === d0).state, "degraded");

  assert.equal(status.readProbeIntervalMinutes(), 10);
  assert.equal(status.setProbeIntervalMinutes(60).interval_minutes, 60);
  assert.equal(status.buildHistory({ days: 7 }).interval_minutes, 60);
  assert.throws(() => status.setProbeIntervalMinutes(5), /interval_invalid/);
  assert.equal(status.setProbeIntervalMinutes(10).interval_ms, 10 * 60 * 1000);
  console.log("kimi-status ok");
} finally {
  globalThis.fetch = realFetch;
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
