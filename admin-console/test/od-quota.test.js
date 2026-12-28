import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { pctText, quotaSummary, tierText, windowText } from "../public/assets/quota-display.js";
import { APP_ROOT, loadConfig } from "../src/config.js";
import { OD_SCHEDULE, OdError, checkSecretDir, classifyFailure, createOdQuota, createReader, freshness, inspectProfile, parsePreflight, remainingPct } from "../src/od-quota.js";
import { openStore } from "../src/store.js";
import { fixture } from "./fixture.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures/od-preflight.json"), "utf8"));
const T0 = Date.parse("2026-12-28T10:45:00Z");
const MIN = 60e3;
const FAKE_SECRET = "vela_ctrl_fixturefixturefixture";

const preflight = (edit = () => {}, at = T0) => {
  const p = structuredClone(FIXTURE.preflight);
  p.generatedAt = p.codingPlan.generatedAt = new Date(at).toISOString();
  edit(p);
  return p;
};
const code = (c) => (e) => e instanceof OdError && e.code === c;

/** A secret directory and a stand-in for the Vela binary. */
function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "odq-test-"));
  const dir = path.join(root, "secrets");
  fs.mkdirSync(dir, { mode: 0o700 });
  const bin = path.join(root, "vela");
  const ctl = path.join(root, "ctl.json");
  const calls = path.join(root, "calls.jsonl");
  fs.writeFileSync(ctl, "{}");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("fs"), path = require("path");
const ctl = JSON.parse(fs.readFileSync(${JSON.stringify(ctl)}, "utf8"));
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, env: process.env }) + "\\n");
const home = process.env.AMR_HOME;
if (args[0] === "login") {
  process.stdout.write("Open this URL to continue:\\nhttps://open-design.ai/cloud/cli/activate?deviceId=fixture\\n\\nCode: FIXTURE\\n");
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ profiles: { prod: { controlKey: ${JSON.stringify(FAKE_SECRET)} } } }), { mode: 0o600 });
  process.stdout.write("logged in with ${FAKE_SECRET}\\n");
  process.exit(0);
}
if (args[0] === "logout") process.exit(0);
if (ctl.hang) setTimeout(() => {}, 60000);
else if (ctl.fail) { process.stderr.write(ctl.fail + " ${FAKE_SECRET}\\n"); process.exit(1); }
else if (args[0] === "team-projects") process.stdout.write(JSON.stringify({ workspaceId: "ws_fixture", projects: [] }));
else {
  const p = ${JSON.stringify(FIXTURE.preflight)};
  const now = Date.now();
  p.workspaceId = p.codingPlan.workspaceId = args[args.indexOf("--workspace-id") + 1];
  p.generatedAt = p.codingPlan.generatedAt = new Date(now).toISOString();
  p.codingPlan.windows[0].resetsAt = new Date(now + 3 * 864e5).toISOString();
  process.stdout.write(JSON.stringify(p));
}
`, { mode: 0o755 });
  const add = (name, workspaceId = "ws_fixture") => {
    const home = path.join(dir, name);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ profiles: { prod: { controlKey: FAKE_SECRET } } }), { mode: 0o600 });
    fs.writeFileSync(path.join(home, "workspace.json"), JSON.stringify({ workspaceId }), { mode: 0o600 });
    return home;
  };
  return {
    root, dir, bin, add,
    set: (v) => fs.writeFileSync(ctl, JSON.stringify(v)),
    calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    close: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

describe("OpenDesign preflight reader", () => {
  test("turns the trial reading into a percentage and keeps no raw units", () => {
    const r = parsePreflight(JSON.stringify(FIXTURE), "ws_fixture", T0);
    assert.equal(r.tier, "plus");
    assert.equal(r.remainingPct, 89.1);
    assert.equal(r.resetsAt, "2026-12-31T00:22:05.000Z");
    assert.equal(r.windows.length, 1);
    assert.equal(r.durationSeconds, 604800);
    const stored = JSON.stringify(r);
    for (const leak of ["178187", "200000", "21813", "member_fixture", "balanceUsd"]) assert.ok(!stored.includes(leak), leak);
    assert.deepEqual(parsePreflight(FIXTURE.preflight, "ws_fixture", T0), r);
  });

  test("the percentage depends only on the ratio", () => {
    assert.equal(remainingPct(178187n, 200000n), remainingPct(178187000n, 200000000n));
    assert.equal(remainingPct(0, 10), 0);
    assert.equal(remainingPct(10, 10), 100);
    assert.equal(remainingPct(1, 1000000), 0.1);
    assert.equal(remainingPct(999999, 1000000), 99.9);
  });

  test("the lowest window limits the account", () => {
    const r = parsePreflight(preflight((p) => {
      p.codingPlan.tier = "go";
      p.codingPlan.windows.push({ policyId: "5h", durationSeconds: 18000, resetMode: "activity_triggered", usedCredits: "40000", limitCredits: "50000", remainingCredits: "10000", windowStart: null, resetsAt: null });
    }), "ws_fixture", T0);
    assert.equal(r.remainingPct, 20);
    assert.equal(r.durationSeconds, 18000);
    assert.equal(r.resetsAt, null);
    assert.deepEqual(r.windows.map((w) => w.durationSeconds), [18000, 604800]);
  });

  test("accepts a newer tier name", () => {
    assert.equal(parsePreflight(preflight((p) => { p.codingPlan.tier = "ultra_400"; }), "ws_fixture", T0).tier, "ultra_400");
  });

  test("rejects malformed or foreign responses instead of reporting 0%", () => {
    const w = (p) => p.codingPlan.windows[0];
    for (const edit of [
      (p) => { p.schemaVersion = 2; },
      (p) => { p.workspaceId = "other"; },
      (p) => { p.codingPlan.workspaceId = "other"; },
      (p) => { w(p).limitCredits = "0"; },
      (p) => { w(p).remainingCredits = "200001"; },
      (p) => { w(p).remainingCredits = "-1"; },
      (p) => { delete w(p).remainingCredits; },
      (p) => { w(p).resetsAt = "soon"; },
      (p) => { p.codingPlan.windows = []; },
      (p) => { p.generatedAt = "2026-12-27T10:45:00Z"; },
    ]) assert.throws(() => parsePreflight(preflight(edit), "ws_fixture", T0), code("invalid_response"));
    assert.throws(() => parsePreflight("not json", "ws_fixture", T0), code("invalid_response"));
    assert.throws(() => parsePreflight(preflight((p) => { p.funding = "wallet"; p.codingPlan.windows = []; }), "ws_fixture", T0), code("no_plan"));
  });

  test("runs the CLI with an isolated environment and classifies failures", async () => {
    const s = sandbox();
    try {
      const home = s.add("plus-1");
      const read = createReader({ odQuotaBin: s.bin }, { timeoutMs: 1500 });
      const p = inspectProfile(s.dir, "plus-1");
      process.env.CD_ADMIN_SECRET_KEY = "console-secret";
      const r = await read(p);
      delete process.env.CD_ADMIN_SECRET_KEY;
      assert.equal(r.remainingPct, 89.1);
      const call = s.calls()[0];
      assert.deepEqual(call.args, ["billing", "funding-check", "--workspace-id", "ws_fixture", "--format", "json"]);
      assert.equal(call.env.AMR_HOME, home);
      assert.equal(call.env.CD_ADMIN_SECRET_KEY, undefined);
      assert.ok(!fs.existsSync(call.env.HOME));

      s.set({ fail: "Error: fetch billing funding-check: API request failed with status 401: unauthorized" });
      await assert.rejects(read(p), (e) => e.code === "auth" && !e.message.includes(FAKE_SECRET));
      s.set({ fail: "Error: API request failed with status 429: slow down" });
      await assert.rejects(read(p), code("rate_limited"));
      s.set({ hang: true });
      await assert.rejects(read(p), code("timeout"));
      await assert.rejects(createReader({ odQuotaBin: path.join(s.root, "missing") })(p), code("reader_missing"));
      assert.equal(classifyFailure('Error: profile "prod" is not logged in; run `vela login`'), "auth");
      assert.equal(classifyFailure("API request failed with status 500: x"), "unavailable");
    } finally { s.close(); }
  });

  test("refuses exposed or misplaced credentials", () => {
    const s = sandbox();
    try {
      const home = s.add("plus-1");
      assert.equal(inspectProfile(s.dir, "plus-1").ok, true);
      assert.equal(inspectProfile(s.dir, "../secrets").ok, false);
      fs.chmodSync(path.join(home, "config.json"), 0o644);
      assert.equal(inspectProfile(s.dir, "plus-1").error, "credential_insecure");
      fs.chmodSync(path.join(home, "config.json"), 0o600);
      fs.rmSync(path.join(home, "workspace.json"));
      assert.equal(inspectProfile(s.dir, "plus-1").error, "workspace_missing");
      assert.equal(checkSecretDir(path.join(APP_ROOT, "secrets"), "/var/lib/x"), false);
      assert.equal(checkSecretDir(path.join(s.root, "data", "s"), path.join(s.root, "data")), false);
      assert.equal(checkSecretDir(s.dir, path.join(s.root, "data")), true);
      assert.equal(loadConfig({}).odQuota, false);
    } finally { s.close(); }
  });

  test("the server CLI stores a profile without printing the credential", () => {
    const s = sandbox();
    try {
      const env = { PATH: process.env.PATH, CD_OD_QUOTA_DIR: s.dir, CD_OD_QUOTA_BIN: s.bin, CD_ADMIN_DATA_DIR: path.join(s.root, "data"), CD_OD_QUOTA_ALLOW_PIPE: "1" };
      const cli = (...args) => spawnSync(process.execPath, [path.join(APP_ROOT, "bin/od-quota.js"), ...args], { env, encoding: "utf8" });
      const r = cli("login", "plus-1");
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /Code: FIXTURE/);
      assert.match(r.stdout, /remaining 89\.1%/);
      assert.ok(!(r.stdout + r.stderr).includes(FAKE_SECRET));
      assert.equal(inspectProfile(s.dir, "plus-1").workspaceId, "ws_fixture");
      assert.equal(fs.statSync(path.join(s.dir, "plus-1")).mode & 0o777, 0o700);
      assert.deepEqual(fs.readdirSync(s.dir), ["plus-1"]);
      const list = cli("list");
      assert.ok(!list.stdout.includes(FAKE_SECRET));
      assert.equal(cli("remove", "plus-1").status, 0);
      assert.deepEqual(fs.readdirSync(s.dir), []);
    } finally { s.close(); }
  });
});

describe("OpenDesign quota schedule and staleness", () => {
  let s, store, q, now, reads, next, prints, accounts;
  const acc = (id, channelId) => ({ id, label: id, channelId, poolId: "pool_od", tier: "plus", archived: false });
  const state = () => ({ pools: [{ id: "pool_od", tiers: { plus: {}, go: {} } }], accounts });
  const make = () => createOdQuota({
    cfg: { odQuota: true, odQuotaDir: s.dir, dataDir: path.join(s.root, "data") },
    store, ledger: { channelKeyPrints: () => prints }, state, clock: () => now, random: () => 0,
    reader: async (p) => {
      reads.push(p.name);
      if (next) throw new OdError(next);
      return parsePreflight(preflight((x) => { x.workspaceId = x.codingPlan.workspaceId = p.workspaceId; }, now), p.workspaceId, now);
    },
  });
  const shown = (id, estimate = {}) => q.decorate([{ ...accounts.find((a) => a.id === id), estimate: { state: "ok", remainingPct: 40, resetsAt: null, alerts: [{ code: "low_confidence", level: "warning", text: "x" }], ...estimate } }])[0];
  const advance = async (ms) => { now += ms; return q.tick(); };

  before(() => {
    s = sandbox();
    store = openStore(path.join(s.root, "data"));
    now = T0; reads = []; next = null;
    prints = new Map([[1, "k1"], [2, "k2"]]);
    accounts = [acc("a1", 1), acc("a2", 2)];
    s.add("one", "ws_one"); s.add("two", "ws_two");
    q = make();
  });
  after(() => { store.close(); s.close(); });

  test("freshness rules", () => {
    const reading = parsePreflight(FIXTURE, "ws_fixture", T0);
    const c = { reading, okAt: T0, error: null };
    assert.equal(freshness(null, T0).state, "disconnected");
    assert.equal(freshness({ reading: null }, T0).state, "pending");
    assert.equal(freshness(c, T0 + OD_SCHEDULE.staleMs).state, "live");
    assert.deepEqual(freshness(c, T0 + OD_SCHEDULE.staleMs + 1), { state: "stale", reason: "age" });
    const reset = Date.parse(reading.resetsAt);
    assert.deepEqual(freshness({ ...c, okAt: reset - MIN }, reset), { state: "stale", reason: "reset" });
    assert.deepEqual(freshness({ ...c, error: "timeout" }, T0), { state: "error", reason: "timeout" });
  });

  test("connecting reads once and the live figure replaces the estimate", async () => {
    const v = await q.connect("a1", "one", "owner");
    assert.equal(v.state, "live");
    assert.equal(v.remainingPct, 89.1);
    assert.equal(v.lastSuccessAt, new Date(T0).toISOString());
    const a = shown("a1");
    assert.equal(a.quota.source, "live");
    assert.equal(a.quota.remainingPct, 89.1);
    assert.equal(a.estimate.remainingPct, 40);
    assert.deepEqual(a.estimate.alerts, []);
    assert.deepEqual(reads, ["one"]);
  });

  test("reads are spaced and paced per account", async () => {
    await assert.rejects(q.connect("a2", "one", "owner"), { code: "profile_taken" });
    assert.equal((await q.connect("a2", "two", "owner")).state, "pending");
    assert.equal(await advance(30e3), null);
    assert.equal(await advance(30e3), "a2");
    await assert.rejects(q.refresh("a1"), { code: "od_quota_cooldown" });
    assert.equal(await advance(20 * MIN), null);
    assert.equal(await advance(10 * MIN), "a1");
    assert.deepEqual(reads, ["one", "two", "one"]);
  });

  test("the schedule survives a restart", async () => {
    q = make();
    assert.equal(await q.tick(), null);
  });

  test("an old reading goes stale and falls back to the estimate", () => {
    const saved = now;
    now += OD_SCHEDULE.staleMs + MIN;
    const a = shown("a1");
    assert.equal(a.liveQuota.state, "stale");
    assert.equal(a.liveQuota.remainingPct, 89.1);
    assert.equal(a.quota.source, "estimate");
    assert.equal(a.quota.remainingPct, 40);
    assert.ok(a.estimate.alerts.some((x) => x.code === "od_quota"));
    now = saved;
    assert.equal(shown("a1", { state: "exhausted", remainingPct: 0 }).liveQuota.reason, "exhausted");
  });

  test("a failed read keeps the last reading as stale and backs off", async () => {
    q.disconnect("a2");
    next = "unavailable";
    assert.equal(await advance(31 * MIN), "a1");
    const a = shown("a1");
    assert.equal(a.liveQuota.state, "error");
    assert.equal(a.liveQuota.remainingPct, 89.1);
    assert.equal(a.quota.source, "estimate");
    await assert.rejects(q.refresh("a1"), { code: "od_quota_cooldown" });
    assert.equal(await advance(59 * MIN), null);
    next = null;
    assert.equal(await advance(MIN), "a1");
    assert.equal(shown("a1").quota.source, "live");
  });

  test("rate limiting pauses every account", async () => {
    next = "rate_limited";
    await advance(31 * MIN);
    next = null;
    assert.equal((await q.connect("a2", "two", "owner")).state, "pending");
    assert.equal(await advance(60 * MIN), null);
    await assert.rejects(q.refresh("a2"), { code: "od_quota_paused" });
    assert.ok(await advance(61 * MIN));
  });

  test("a rejected credential stops until it is replaced", async () => {
    q.disconnect("a2");
    next = "auth";
    await advance(40 * MIN);
    next = null;
    const v = shown("a1").liveQuota;
    assert.equal(v.paused, true);
    assert.equal(v.nextAt, null);
    const count = reads.length;
    assert.equal(await advance(12 * 60 * MIN), null);
    await assert.rejects(q.refresh("a1"), { code: "od_quota_auth" });
    assert.equal(reads.length, count);
    fs.appendFileSync(path.join(s.dir, "one", "config.json"), " ");
    assert.equal(shown("a1").liveQuota.state, "pending");
    assert.equal(await q.tick(), "a1");
    assert.equal(shown("a1").liveQuota.state, "live");
  });

  test("a changed channel key stops reads until reconnected", async () => {
    prints.set(1, "k9");
    assert.equal(shown("a1").liveQuota.error.code, "channel_changed");
    assert.equal(await advance(40 * MIN), null);
    assert.equal((await q.connect("a1", "one", "owner")).state, "live");
  });

  test("the daily cap holds", async () => {
    store.updateDoc("od_quota", {}, (d) => { d.limits.one.count = OD_SCHEDULE.dailyCap; d.limits.one.day = new Date(now + 8 * 3600e3).toISOString().slice(0, 10); });
    await assert.rejects(q.refresh("a1"), { code: "od_quota_cap" });
  });
});

describe("quota percentage display", () => {
  const estimate = { remainingPct: 42.5, resetsAt: "2026-12-30T00:00:00.000Z" };
  const reading = parsePreflight(FIXTURE, "ws_fixture", T0);

  test("formats percentages with one decimal and leaves missing values blank", () => {
    assert.equal(pctText(reading.remainingPct), "89.1%");
    assert.equal(pctText(100), "100.0%");
    assert.equal(pctText(0), "0.0%");
    assert.equal(pctText(null), "—");
    assert.equal(pctText(undefined), "—");
    assert.equal(windowText(604800), "7 天");
    assert.equal(windowText(18000), "5 小時");
    assert.equal(tierText("plus", { plus: { label: "Plus" } }), "Plus");
  });

  test("labels a live figure and keeps the estimate beside it", () => {
    const q = quotaSummary({ estimate, liveQuota: { connected: true, state: "live", ...reading }, quota: { source: "live", remainingPct: reading.remainingPct, resetsAt: reading.resetsAt, durationSeconds: reading.durationSeconds } });
    assert.equal(q.label, "即時讀數");
    assert.equal(q.text, "89.1%");
    assert.equal(q.window, "7 天");
    assert.deepEqual(q.secondary, { source: "estimate", label: "估算", text: "42.5%" });
  });

  test("labels the fallback as an estimate", () => {
    const quota = { source: "estimate", remainingPct: 42.5, resetsAt: estimate.resetsAt };
    const none = quotaSummary({ estimate, liveQuota: { connected: false, state: "disconnected" }, quota });
    assert.equal(none.label, "估算");
    assert.equal(none.text, "42.5%");
    assert.equal(none.secondary, null);
    const stale = quotaSummary({ estimate, liveQuota: { connected: true, state: "stale", reason: "age", ...reading }, quota });
    assert.equal(stale.label, "估算");
    assert.equal(stale.stateLabel, "讀數已過期");
    assert.equal(stale.secondary.text, "89.1%");
    const failed = quotaSummary({ estimate, liveQuota: { connected: true, state: "error", remainingPct: null, error: { text: "讀取 OpenDesign 逾時" } }, quota });
    assert.equal(failed.text, "42.5%");
    assert.equal(failed.problem, "讀取 OpenDesign 逾時");
    assert.equal(failed.secondary, null);
  });
});

describe("OpenDesign quota in the console API", () => {
  let s, f, c;
  before(async () => {
    s = sandbox();
    s.add("plus-1");
    f = await fixture({ CD_OD_QUOTA: "1", CD_OD_QUOTA_DIR: s.dir, CD_OD_QUOTA_BIN: s.bin });
    c = await f.operator();
  });
  after(() => { f.close(); s.close(); });

  test("connect, show, and disconnect without exposing the credential", async () => {
    const up = (await c("GET", "/upstream")).json;
    assert.deepEqual(up.odQuota.profiles.map((p) => p.name), ["plus-1"]);
    const id = up.accounts.find((a) => a.channelId === 1).id;
    assert.equal(up.accounts[0].quota.source, "estimate");

    const op = await f.operator("oper", "operator");
    assert.equal((await op("GET", "/upstream")).json.odQuota.profiles, undefined);
    assert.equal((await op("POST", `/accounts/${id}/od-quota`, { profile: "plus-1" })).status, 403);

    const r = await c("POST", `/accounts/${id}/od-quota`, { profile: "plus-1", credential: "pasted-by-mistake" });
    assert.equal(r.status, 200);
    assert.equal(r.json.remainingPct, 89.1);
    const a = (await c("GET", "/upstream")).json.accounts.find((x) => x.id === id);
    assert.equal(a.quota.source, "live");
    assert.equal(a.liveQuota.tier, "plus");
    assert.equal(a.history.length, 0);
    const o = (await c("GET", "/overview")).json.accounts.find((x) => x.id === id);
    assert.equal(o.source, "live");
    assert.equal(o.remainingPct, 89.1);
    assert.equal((await op("POST", `/accounts/${id}/od-quota/refresh`, {})).status, 429);

    const exposed = JSON.stringify([r.json, a, f.app.store.exportDocs(), f.app.store.listAudit({ limit: 50 })]);
    for (const leak of [FAKE_SECRET, "pasted-by-mistake", "178187"]) assert.ok(!exposed.includes(leak), leak);

    assert.equal((await c("DELETE", `/accounts/${id}/od-quota`, {})).status, 200);
    assert.equal((await c("GET", "/upstream")).json.accounts.find((x) => x.id === id).quota.source, "estimate");
  });

  test("stays off unless the server enables it", async () => {
    const g = await fixture();
    try {
      const gc = await g.operator();
      const up = (await gc("GET", "/upstream")).json;
      assert.equal(up.odQuota.enabled, false);
      assert.equal((await gc("POST", `/accounts/${up.accounts[0].id}/od-quota`, { profile: "plus-1" })).json.error, "od_quota_disabled");
    } finally { g.close(); }
  });
});
