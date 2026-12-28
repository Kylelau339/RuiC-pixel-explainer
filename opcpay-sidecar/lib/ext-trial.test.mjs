import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-ext-trial-test-"));
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_EXT_TRIAL_PATH = path.join(tmp, "ext-devices.json");
process.env.CD_EXT_DEVICE_SALT = "unit-test-salt";
process.env.CD_EXT_TRIAL_KEY = "unit-test-upstream-key-not-real";
process.env.CD_EXT_TRIAL_FIRST_CHUNK_TIMEOUT_MS = "400";
process.env.CD_EXT_TRIAL_UPSTREAM_TIMEOUT_MS = "300";
process.env.CD_EXT_TRIAL_ERROR_BODY_TIMEOUT_MS = "200";

let mode = "ok";
const upstream = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const wantStream = JSON.parse(raw || "{}").stream;
    if (mode === "401") {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({ error: { message: "Invalid token (secret-detail)", type: "api_error" } })
      );
    }
    if (mode === "stalled-error-body") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.write("{");
      return; // never finishes
    }
    if (mode === "balance402") {
      res.writeHead(402, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "insufficient balance" } }));
    }
    if (mode === "200-error-event") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write('data: {"error":{"message":"upstream exploded"}}\n\n');
      return res.end();
    }
    if (mode === "200-empty") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("data: [DONE]\n\n");
      return res.end();
    }
    if (mode === "200-hang") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": keepalive\n\n");
      return; // never sends content
    }
    if (mode === "slow-stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
      setTimeout(() => {
        res.write('data: {"choices":[{"delta":{"content":"b"}}]}\n\n');
        res.end();
      }, 700);
      return;
    }
    if (mode === "slow-json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write("{");
      return setTimeout(
        () =>
          res.end(
            '"choices":[{"message":{"content":"x"}}],"usage":{"prompt_tokens":1,"completion_tokens":1}}'
          ),
        600
      );
    }
    if (wantStream) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(': ping\n\ndata: {"choices":[{"delta":{"role":"assistant"}}]}\n\n');
      setTimeout(() => {
        res.write('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n');
        res.write("data: [DONE]\n\n");
        res.end();
      }, 20);
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: "hello" } }],
        usage: { prompt_tokens: 100, completion_tokens: 10 },
      })
    );
  });
});
await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
process.env.CD_ROUTING_PROXY_URL = `http://127.0.0.1:${upstream.address().port}`;

const { trialChat, settleTrialStream, refundTrialCharge, hashDeviceId, TRIAL_QUOTA } =
  await import("./ext-trial.js");
const { upstreamBusyBody, classifyBufferedStream } = await import(
  "./ext-trial-stream.js"
);

let ipCounter = 0;
function input(deviceId, extra = {}) {
  ipCounter += 1;
  return {
    device_id: deviceId,
    ip: `203.0.113.${ipCounter}`,
    soft_fp: `fp-${ipCounter}-${randomBytes(4).toString("hex")}`,
    headers: {
      "user-agent": `ua-${ipCounter}-${randomBytes(4).toString("hex")}`,
      "x-cd-remote-ip": `203.0.113.${ipCounter}`,
    },
    messages: [{ role: "user", content: "hello" }],
    ...extra,
  };
}
const newDevice = () => randomBytes(32).toString("base64url");

function ledger(deviceId) {
  const store = JSON.parse(fs.readFileSync(process.env.CD_EXT_TRIAL_PATH, "utf8"));
  const hash = hashDeviceId(deviceId);
  const grant = store.device_aliases?.[hash] || hash;
  return { store, hash: grant, row: store.devices[grant] };
}

function assertCleanBusy(result) {
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.equal(result.error, "upstream_busy");
  assert.equal(result.need_login, false);
  const wire = JSON.stringify(upstreamBusyBody({ request_id: result.request_id }));
  assert.ok(!/secret-detail|Invalid token|insufficient|exploded/i.test(wire));
  assert.ok(!/secret-detail|Invalid token|insufficient/i.test(JSON.stringify(result)));
}

// busy body shape
{
  const b = upstreamBusyBody({ request_id: "req_x" });
  assert.equal(b.ok, false);
  assert.equal(b.error.code, "upstream_busy");
  assert.equal(b.need_login, false);
  assert.notEqual(b.error.code, "trial_exhausted");
}

// classifier
assert.equal(classifyBufferedStream(': ping\n\n'), "pending");
assert.equal(classifyBufferedStream('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n'), "pending");
assert.equal(classifyBufferedStream('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'), "content");
assert.equal(classifyBufferedStream('data: {"error":{"message":"x"}}\n\n'), "error");
assert.equal(classifyBufferedStream("data: [DONE]\n\n"), "error");
assert.equal(classifyBufferedStream("Invalid token", { ended: true }), "error");

// non-stream: upstream 401 -> busy, no deduction, no raw body
{
  mode = "401";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: false }));
  assertCleanBusy(r);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA);
}

// stream: upstream 401 -> busy, quota fully restored, refunded
{
  mode = "401";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: true }));
  assertCleanBusy(r);
  assert.equal(r.refunded, true);
  const { row } = ledger(d);
  assert.equal(row.remaining_quota, TRIAL_QUOTA);
  assert.equal(row.used_quota, 0);
  assert.equal(Object.values(row.charges)[0].refunded, true);
}

// upstream balance errors must NOT become trial_exhausted / need_login
for (const stream of [false, true]) {
  mode = "balance402";
  const d = newDevice();
  const r = await trialChat(input(d, { stream }));
  assertCleanBusy(r);
  assert.notEqual(r.error, "trial_exhausted");
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA);
}

// stream: 200 but error event / empty / hang before first content -> refund
for (const m of ["200-error-event", "200-empty", "200-hang"]) {
  mode = m;
  const d = newDevice();
  const r = await trialChat(input(d, { stream: true }));
  assert.equal(r.ok, true, m);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA - 500, `${m} pre-deducted`);
  const settled = await settleTrialStream(r);
  assert.equal(settled.ok, false, m);
  assert.equal(settled.status, 503);
  assert.equal(settled.body.error.code, "upstream_busy");
  assert.equal(settled.body.need_login, false);
  assert.equal(settled.refunded, true);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA, `${m} refunded`);
  // idempotent
  assert.equal(refundTrialCharge(r.device_hash, r.request_id).refunded, false);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA, `${m} no double refund`);
}

// stream success: content flows, charge kept, refund is a no-op only after refunded flag
{
  mode = "ok";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: true }));
  assert.equal(r.ok, true);
  const settled = await settleTrialStream(r);
  assert.equal(settled.ok, true);
  const text = Buffer.concat(settled.initial.map((c) => Buffer.from(c))).toString();
  assert.match(text, /"content":"hi"|"role":"assistant"/);
  if (settled.reader) await settled.reader.cancel();
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA - 500);
}

// non-stream success still deducts by usage
{
  mode = "ok";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: false }));
  assert.equal(r.ok, true);
  assert.ok(ledger(d).row.remaining_quota < TRIAL_QUOTA);
  assert.equal(ledger(d).row.request_count, 1);
}

// refund of unknown request id is a no-op
{
  const d = newDevice();
  mode = "ok";
  await trialChat(input(d, { stream: false }));
  const { hash, row } = ledger(d);
  const before = row.remaining_quota;
  assert.equal(refundTrialCharge(hash, "req_does_not_exist").refunded, false);
  assert.equal(ledger(d).row.remaining_quota, before);
}

// missing upstream key -> busy (not 503 trial_upstream_unset / not paywall)
{
  const saved = process.env.CD_EXT_TRIAL_KEY;
  delete process.env.CD_EXT_TRIAL_KEY;
  const r = await trialChat(input(newDevice(), { stream: true }));
  assertCleanBusy(r);
  process.env.CD_EXT_TRIAL_KEY = saved;
}

// header timeout must not kill a stream/body that arrives after headers
{
  mode = "slow-stream";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: true }));
  assert.equal(r.ok, true);
  const settled = await settleTrialStream(r);
  assert.equal(settled.ok, true);
  let all = Buffer.concat(settled.initial.map((c) => Buffer.from(c))).toString();
  while (true) {
    const { done, value } = await settled.reader.read();
    if (done) break;
    all += Buffer.from(value).toString();
  }
  assert.match(all, /"content":"b"/);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA - 500);

  mode = "slow-json";
  const d2 = newDevice();
  const r2 = await trialChat(input(d2, { stream: false }));
  assert.equal(r2.ok, true);
}

// client disconnect while priming -> refund
{
  mode = "200-hang";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: true }));
  assert.equal(r.ok, true);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA - 500);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 80);
  const settled = await settleTrialStream(r, { signal: ac.signal, timeoutMs: 5000 });
  assert.equal(settled.ok, false);
  assert.equal(settled.refunded, true);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA);
  const dayA = new Date().toISOString().slice(0, 10);
  assert.equal(ledger(d).row.chats_by_day[dayA], 1, "abort keeps daily counter");
}

// upstream-caused refunds also keep the daily counter (caps bound upstream load)
{
  mode = "401";
  const d = newDevice();
  const r = await trialChat(input(d, { stream: true }));
  assert.equal(r.refunded, true);
  const dayB = new Date().toISOString().slice(0, 10);
  assert.equal(ledger(d).row.chats_by_day[dayB], 1);
}

// stalled upstream error body must not hold the request or the refund
{
  mode = "stalled-error-body";
  const d = newDevice();
  const t0 = Date.now();
  const r = await trialChat(input(d, { stream: true }));
  assertCleanBusy(r);
  assert.equal(r.refunded, true);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA);
}

// client already gone before/while upstream request -> refunded, nothing held
{
  mode = "200-hang";
  const d = newDevice();
  const ac = new AbortController();
  ac.abort();
  const r = await trialChat(input(d, { stream: true, signal: ac.signal }));
  assert.equal(r.ok, false);
  assert.equal(r.refunded, true);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA);
  const day0 = new Date().toISOString().slice(0, 10);
  assert.equal(ledger(d).row.chats_by_day[day0], 1, "pre-aborted keeps counter");
}

// looping failing stream requests cannot bypass the daily device cap
{
  mode = "401";
  const d = newDevice();
  let limited = null;
  for (let i = 0; i < 45 && !limited; i++) {
    const r = await trialChat(input(d, { stream: true }));
    if (r.error === "device_chat_rate_limited") limited = i;
    else assert.equal(r.error, "upstream_busy");
  }
  assert.equal(limited, 40);
  assert.equal(ledger(d).row.remaining_quota, TRIAL_QUOTA);
}

{
  mode = "ok";
  const d = newDevice();
  const base = input(d);
  assert.equal((await trialChat(base)).ok, true);
  const total = () => Object.values(ledger(d).store.ip_chats).reduce((a, b) => a + b, 0);
  const before = total();
  const both = await Promise.all([trialChat(base), trialChat(base)]);
  assert.ok(both.every((r) => r.ok));
  assert.equal(total(), before + 2);
  const { store, hash } = ledger(d);
  store.devices[hash].remaining_quota = 0;
  fs.writeFileSync(process.env.CD_EXT_TRIAL_PATH, JSON.stringify(store));
  const out = await trialChat(base);
  assert.equal(out.ok, false);
  assert.equal(out.status, 402);
  assert.equal(out.error, "trial_exhausted");
  const bound = await trialChat(input(newDevice(), { access_token: "tok" }));
  assert.equal(bound.ok, false);
  assert.equal(bound.error, "prefer_account");
}

upstream.closeAllConnections?.();
upstream.close();
console.log("ext-trial.test.mjs ok");
process.exit(0);
