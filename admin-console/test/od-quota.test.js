import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { countdownText, pctText, quotaSummary, tierText, windowText } from "../public/assets/quota-display.js";
import { APP_ROOT, loadConfig } from "../src/config.js";
import { OD_SCHEDULE, OdError, checkSecretDir, classifyFailure, createOdQuota, createReader, freshness, inspectProfile, parseActivation, parsePreflight, remainingPct } from "../src/od-quota.js";
import { SEALED, createVault, fetchWorkspaces, parseWorkspaces, readVelaConfig } from "../src/od-vault.js";
import { openStore } from "../src/store.js";
import { fixture } from "./fixture.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures/od-preflight.json"), "utf8"));
const T0 = Date.parse("2026-12-28T10:45:00Z");
const MIN = 60e3;
const FAKE_SECRET = "vela_ctrl_fixturefixturefixture";
const KEY = "fixture-console-key";
const wsItem = (id, type = "personal", extra = {}) => ({ workspaceId: id, workspaceName: `WS ${id}`, workspaceMemberId: "m1", workspaceType: type, role: "owner", memberStatus: "active", lifecycleState: "active", ...extra });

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
  const finish = () => {
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ profiles: { prod: { controlKey: ${JSON.stringify(FAKE_SECRET)}, user: { id: "u1", email: "owner@example.com" } } } }), { mode: 0o600 });
    process.stdout.write("logged in with ${FAKE_SECRET}\\n");
    process.exit(0);
  };
  if (ctl.approve) setInterval(() => { if (fs.existsSync(ctl.approve)) finish(); }, 20);
  else finish();
}
else if (args[0] === "logout") process.exit(0);
else if (ctl.hang) setTimeout(() => {}, 60000);
else if (ctl.fail) { process.stderr.write(ctl.fail + " ${FAKE_SECRET}\\n"); process.exit(1); }
else if (!fs.existsSync(path.join(home, "config.json"))) { process.stderr.write("Error: profile prod is not logged in"); process.exit(1); }
else {
  const p = ${JSON.stringify(FIXTURE.preflight)};
  const now = Date.now();
  p.workspaceId = p.codingPlan.workspaceId = args[args.indexOf("--workspace-id") + 1];
  p.generatedAt = p.codingPlan.generatedAt = new Date(now).toISOString();
  p.codingPlan.windows[0].resetsAt = new Date(now + 3 * 864e5).toISOString();
  process.stdout.write(JSON.stringify(p));
}
`, { mode: 0o755 });
  const cfg = { odQuota: true, odQuotaDir: dir, odQuotaBin: bin, dataDir: path.join(root, "data"), secretKey: KEY };
  const vault = createVault(cfg);
  const add = (name, workspaceId = "ws_fixture") => {
    vault.save(name, Buffer.from(JSON.stringify({ profiles: { prod: { controlKey: FAKE_SECRET } } })), { workspaceId });
    return path.join(dir, name);
  };
  return {
    root, dir, bin, add, cfg, vault,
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
      const read = createReader(s.cfg, { timeoutMs: 1500 });
      const p = inspectProfile(s.dir, "plus-1");
      process.env.CD_ADMIN_SECRET_KEY = "console-secret";
      const r = await read(p);
      delete process.env.CD_ADMIN_SECRET_KEY;
      assert.equal(r.remainingPct, 89.1);
      const call = s.calls()[0];
      assert.deepEqual(call.args, ["billing", "funding-check", "--workspace-id", "ws_fixture", "--format", "json"]);
      assert.notEqual(call.env.AMR_HOME, home);
      assert.ok(!fs.existsSync(call.env.AMR_HOME));
      assert.equal(call.env.CD_ADMIN_SECRET_KEY, undefined);
      assert.equal(call.env.SSL_CERT_FILE, "/etc/ssl/certs/ca-certificates.crt");
      assert.equal(call.env.SSL_CERT_DIR, "/etc/ssl/certs");
      assert.ok(!fs.existsSync(call.env.HOME));

      s.set({ fail: "Error: fetch billing funding-check: API request failed with status 401: unauthorized" });
      await assert.rejects(read(p), (e) => e.code === "auth" && !e.message.includes(FAKE_SECRET));
      s.set({ fail: "Error: API request failed with status 429: slow down" });
      await assert.rejects(read(p), code("rate_limited"));
      s.set({ hang: true });
      await assert.rejects(read(p), code("timeout"));
      await assert.rejects(createReader({ ...s.cfg, odQuotaBin: path.join(s.root, "missing") })(p), code("reader_missing"));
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
      fs.chmodSync(path.join(home, SEALED), 0o644);
      assert.equal(inspectProfile(s.dir, "plus-1").error, "credential_insecure");
      fs.chmodSync(path.join(home, SEALED), 0o600);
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
      const env = { PATH: process.env.PATH, CD_OD_QUOTA_DIR: s.dir, CD_OD_QUOTA_BIN: s.bin, CD_ADMIN_DATA_DIR: path.join(s.root, "data"), CD_OD_QUOTA_ALLOW_PIPE: "1", CD_ADMIN_SECRET_KEY: KEY };
      const cli = (...args) => spawnSync(process.execPath, [path.join(APP_ROOT, "bin/od-quota.js"), ...args], { env, encoding: "utf8" });
      const r = cli("login", "plus-1", "--workspace", "ws_fixture");
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /Code: FIXTURE/);
      assert.match(r.stdout, /remaining 89\.1%/);
      assert.ok(!(r.stdout + r.stderr).includes(FAKE_SECRET));
      assert.equal(inspectProfile(s.dir, "plus-1").workspaceId, "ws_fixture");
      assert.equal(fs.statSync(path.join(s.dir, "plus-1")).mode & 0o777, 0o700);
      assert.deepEqual(fs.readdirSync(s.dir), ["plus-1"]);
      assert.ok(!fs.readFileSync(path.join(s.dir, "plus-1", SEALED), "utf8").includes(FAKE_SECRET));
      assert.equal(cli("check", "plus-1").status, 0);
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
    cfg: s.cfg,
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
    await q.disconnect("a2");
    assert.equal(inspectProfile(s.dir, "two").error, "credential_missing");
    s.add("two", "ws_two");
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
    await q.disconnect("a2");
    assert.equal(inspectProfile(s.dir, "two").error, "credential_missing");
    s.add("two", "ws_two");
    next = "auth";
    await advance(40 * MIN);
    next = null;
    const v = shown("a1").liveQuota;
    assert.equal(v.paused, true);
    assert.ok(shown("a1").estimate.alerts.some((x) => x.code === "od_credential"));
    assert.equal(v.nextAt, null);
    const count = reads.length;
    assert.equal(await advance(12 * 60 * MIN), null);
    await assert.rejects(q.refresh("a1"), { code: "od_quota_auth" });
    assert.equal(reads.length, count);
    s.add("one", "ws_one");
    assert.equal(shown("a1").liveQuota.state, "pending");
    assert.equal(await q.tick(), "a1");
    assert.equal(shown("a1").liveQuota.state, "live");
  });

  test("a shared workspace keeps another credential's rejection", async () => {
    next = "auth";
    await advance(40 * MIN);
    next = null;
    assert.equal(shown("a1").liveQuota.paused, true);
    s.add("twin", "ws_one");
    now += 11 * MIN;
    assert.equal((await q.connect("a2", "twin", "owner", { force: true })).state, "live");
    const v = shown("a1").liveQuota;
    assert.equal(v.paused, true);
    assert.equal(v.state, "error");
    await assert.rejects(q.refresh("a1"), { code: "od_quota_auth" });
    assert.equal(await advance(31 * MIN), "a2");
    await q.disconnect("a2");
    s.add("one", "ws_one");
    now += MIN;
    assert.equal(await q.tick(), "a1");
  });

  test("a changed channel key stops reads until reconnected", async () => {
    prints.set(1, "k9");
    assert.equal(shown("a1").liveQuota.error.code, "channel_changed");
    assert.equal(await advance(40 * MIN), null);
    assert.equal((await q.connect("a1", "one", "owner")).state, "live");
  });

  test("turning the feature off raises no failure", () => {
    const off = createOdQuota({ cfg: { ...s.cfg, odQuota: false }, store, ledger: { channelKeyPrints: () => prints }, state, clock: () => now });
    const [a] = off.decorate([{ ...accounts[0], estimate: { state: "ok", remainingPct: 40, alerts: [] } }]);
    assert.equal(a.liveQuota.state, "off");
    assert.equal(a.quota.source, "estimate");
    assert.deepEqual(a.estimate.alerts, []);
  });

  test("the daily cap holds", async () => {
    store.updateDoc("od_quota", {}, (d) => { const l = d.limits["ws:ws_one"]; l.count = OD_SCHEDULE.dailyCap; l.day = new Date(now + 8 * 3600e3).toISOString().slice(0, 10); });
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
    f = await fixture({ CD_OD_QUOTA: "1", CD_OD_QUOTA_DIR: s.dir, CD_OD_QUOTA_BIN: s.bin, CD_ADMIN_SECRET_KEY: KEY });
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
    assert.equal((await op("POST", `/accounts/${id}/od-quota`, { odProfile: "plus-1" })).status, 403);

    assert.equal((await c("POST", `/accounts/${id}/od-quota`, { odProfile: "plus-1" })).json.error, "step_up_required");
    const r = await c("POST", `/accounts/${id}/od-quota`, { odProfile: "plus-1", credential: "pasted-by-mistake", confirmPassword: "correct-horse-battery" });
    assert.equal(r.status, 200);
    assert.equal(r.json.remainingPct, 89.1);
    const a = (await c("GET", "/upstream")).json.accounts.find((x) => x.id === id);
    assert.equal(a.quota.source, "live");
    assert.equal(a.liveQuota.tier, "plus");
    assert.equal(a.history.length, 0);
    assert.equal(a.estimate.baseline.source, "live");
    assert.equal(a.estimate.baseline.pct, 89.1);
    assert.equal(a.estimate.anchorSource, "live");
    const o = (await c("GET", "/overview")).json.accounts.find((x) => x.id === id);
    assert.equal(o.source, "live");
    assert.equal(o.remainingPct, 89.1);
    assert.equal((await op("POST", `/accounts/${id}/od-quota/refresh`, {})).status, 429);

    const exposed = JSON.stringify([r.json, a, f.app.store.exportDocs(), f.app.store.listAudit({ limit: 50 })]);
    for (const leak of [FAKE_SECRET, "pasted-by-mistake", "178187"]) assert.ok(!exposed.includes(leak), leak);

    assert.equal((await c("DELETE", `/accounts/${id}/od-quota`, { confirmPassword: "correct-horse-battery" })).status, 200);
    assert.deepEqual(fs.readdirSync(s.dir), []);
    assert.equal((await c("GET", "/upstream")).json.accounts.find((x) => x.id === id).quota.source, "estimate");
  });

  test("stays off unless the server enables it", async () => {
    const g = await fixture();
    try {
      const gc = await g.operator();
      const up = (await gc("GET", "/upstream")).json;
      assert.equal(up.odQuota.enabled, false);
      assert.equal((await gc("POST", `/accounts/${up.accounts[0].id}/od-quota`, { odProfile: "plus-1", confirmPassword: "correct-horse-battery" })).json.error, "od_quota_disabled");
    } finally { g.close(); }
  });
});

describe("OpenDesign credential vault and workspaces", () => {
  test("credentials are encrypted and bound to their profile", async () => {
    const s = sandbox();
    try {
      const home = s.add("one");
      const sealed = fs.readFileSync(path.join(home, SEALED), "utf8");
      assert.ok(sealed.startsWith("odq1:"));
      assert.ok(!sealed.includes(FAKE_SECRET));
      assert.ok(s.vault.open("one").toString().includes(FAKE_SECRET));
      fs.cpSync(home, path.join(s.dir, "two"), { recursive: true });
      fs.chmodSync(path.join(s.dir, "two"), 0o700);
      assert.throws(() => s.vault.open("two"));
      const other = createReader({ ...s.cfg, secretKey: "another-key" });
      await assert.rejects(other(inspectProfile(s.dir, "one")), code("credential_unreadable"));
      assert.equal(createVault({ ...s.cfg, secretKey: "" }).ready, false);
    } finally { s.close(); }
  });

  test("lists usable workspaces with the personal one first", async () => {
    const items = parseWorkspaces({ items: [wsItem("t1", "team"), wsItem("p1"), wsItem("gone", "team", { memberStatus: "removed" }), wsItem("dead", "team", { lifecycleState: "deleted" })] });
    assert.deepEqual(items.map((w) => w.id), ["p1", "t1"]);
    assert.deepEqual(parseWorkspaces({ items: [] }), []);
    assert.equal(parseWorkspaces({}), null);
    let seen;
    const ok = await fetchWorkspaces(FAKE_SECRET, { fetchImpl: async (u, o) => { seen = [String(u), o.headers.authorization]; return new Response(JSON.stringify({ items: [wsItem("p1")] })); } });
    assert.deepEqual(seen, ["https://amr-api.open-design.ai/api/v1/workspaces", `Bearer ${FAKE_SECRET}`]);
    assert.equal(ok.items.length, 1);
    assert.equal((await fetchWorkspaces("x", { fetchImpl: async () => new Response("", { status: 401 }) })).error, "auth");
    assert.equal((await fetchWorkspaces("x", { fetchImpl: async () => { throw new Error("down"); } })).error, "unavailable");
  });

  test("accepts only a complete https activation", () => {
    assert.deepEqual(parseActivation("Open this URL to continue:\nhttps://open-design.ai/device?user_code=AB12-CD34\n\nCode: AB12-CD34\n"), { url: "https://open-design.ai/device?user_code=AB12-CD34", code: "AB12-CD34" });
    assert.equal(parseActivation("Open this URL to continue:\nhttps://x.example/d\n\nCode: AB12"), null);
    assert.equal(parseActivation("Open this URL to continue:\njavascript:alert(1)\n\nCode: AB12\n"), null);
    assert.equal(parseActivation("Open this URL to continue:\nhttps://x.example/d\n\nCode: AB12\n"), null);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "vela-cfg-"));
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ profiles: { prod: { controlKey: "c", runtimeKey: "r" }, dev: { controlKey: "d" } } }));
    assert.deepEqual(JSON.parse(readVelaConfig(home).raw.toString()), { profiles: { prod: { controlKey: "c" } } });
    fs.rmSync(home, { recursive: true, force: true });
    assert.equal(countdownText(new Date(T0 + 15 * MIN).toISOString(), T0), "15:00");
    assert.equal(countdownText(new Date(T0).toISOString(), T0 + 1000), "00:00");
  });
});

describe("OpenDesign login inside the console", () => {
  let s, store, q, now, listing, accounts, observed, hold;
  const until = async (id, login, states) => {
    for (let i = 0; i < 200; i++) {
      const v = q.loginStatus(id, login, "owner");
      if (states.includes(v.state)) return v;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`login stuck in ${q.loginStatus(id, login, "owner").state}`);
  };
  const begin = async (id, items) => {
    now += MIN;
    listing = items;
    const v = await q.startLogin(id, "owner");
    return until(id, v.loginId, ["choose", "done", "failed", "expired"]);
  };
  const ws = (id, type = "personal") => parseWorkspaces({ items: [wsItem(id, type)] })[0];

  before(() => {
    s = sandbox();
    store = openStore(s.cfg.dataDir);
    now = Date.now();
    observed = [];
    accounts = ["a1", "a2", "a3"].map((id, i) => ({ id, label: id, channelId: i + 1, poolId: "p", tier: "plus", archived: false }));
    q = createOdQuota({
      cfg: s.cfg, store, ledger: { channelKeyPrints: () => new Map() }, state: () => ({ pools: [], accounts }), clock: () => now,
      quota: { observeLive: (acc, r) => observed.push([acc.id, r.remainingPct]), forgetLive: () => {} },
      workspaces: async (k) => { assert.equal(k, FAKE_SECRET); return listing.error ? { ok: false, error: listing.error } : { ok: true, items: listing }; },
      reader: async (p) => (hold && await hold(p), parsePreflight(preflight((x) => { x.workspaceId = x.codingPlan.workspaceId = p.workspaceId; }, now), p.workspaceId, now)),
    });
  });
  after(() => { q.close(); store.close(); s.close(); });

  test("shows the link and code until approval, then saves the only workspace", async () => {
    const flag = path.join(s.root, "approve");
    s.set({ approve: flag });
    listing = [ws("ws_one")];
    const v = await q.startLogin("a1", "owner");
    assert.equal(v.state, "waiting");
    assert.equal(v.code, "FIXTURE");
    assert.match(v.url, /^https:/);
    assert.equal(Date.parse(v.expiresAt) - now, 15 * MIN);
    assert.throws(() => q.loginStatus("a1", v.loginId, "someone"), { code: "od_login_missing" });
    await assert.rejects(q.startLogin("a2", "owner"), { code: "od_login_busy" });
    fs.writeFileSync(flag, "");
    const done = await until("a1", v.loginId, ["done"]);
    s.set({});
    assert.equal(done.quota.remainingPct, 89.1);
    assert.equal(done.quota.account, "owner@example.com");
    assert.equal(done.quota.workspace, "WS ws_one");
    assert.equal(done.code, null);
    assert.deepEqual(observed, [["a1", 89.1]]);
    const [name] = fs.readdirSync(s.dir);
    assert.ok(!fs.readFileSync(path.join(s.dir, name, SEALED), "utf8").includes(FAKE_SECRET));
    assert.ok(!JSON.stringify([done, store.exportDocs(), store.listAudit({ limit: 20 })]).includes(FAKE_SECRET));
    await assert.rejects(q.startLogin("a2", "owner"), { code: "od_login_cooldown" });
  });

  test("no workspace ends the login without saving", async () => {
    const v = await begin("a2", []);
    assert.equal(v.state, "failed");
    assert.equal(v.error.code, "no_workspace");
    assert.equal(fs.readdirSync(s.dir).length, 1);
  });

  test("several workspaces wait for a choice and warn about a shared one", async () => {
    const v = await begin("a2", [ws("ws_one"), ws("ws_team", "team")]);
    assert.equal(v.state, "choose");
    assert.deepEqual(v.workspaces[0].sharedWith, ["a1"]);
    await assert.rejects(q.finishLogin("a2", v.loginId, "owner", { workspaceId: "ws_other" }), { code: "invalid_workspace" });
    await assert.rejects(q.finishLogin("a2", v.loginId, "owner", { workspaceId: "ws_one" }), { code: "workspace_shared" });
    const done = await q.finishLogin("a2", v.loginId, "owner", { workspaceId: "ws_one", force: true });
    assert.equal(done.state, "done");
    const [a] = q.decorate([{ ...accounts[0], estimate: { state: "ok", remainingPct: 50, alerts: [] } }]);
    assert.ok(a.estimate.alerts.some((x) => x.code === "od_shared"));
    await q.disconnect("a2");
  });

  test("a failed workspace listing can be retried or cancelled", async () => {
    const v = await begin("a3", { error: "unavailable" });
    assert.equal(v.state, "choose");
    assert.ok(v.listError);
    listing = [ws("ws_x"), ws("ws_y", "team")];
    const again = await q.relistLogin("a3", v.loginId, "owner");
    assert.equal(again.workspaces.length, 2);
    assert.equal(q.cancelLogin("a3", v.loginId, "owner").state, "cancelled");
    assert.equal(q.view("a3").connected, false);
  });

  test("disconnecting while a login saves discards it", async () => {
    for (const fail of [false, true]) {
      const v = await begin("a3", [ws("ws_x"), ws("ws_y", "team")]);
      let go, home;
      hold = (p) => { home = p.plainHome; return new Promise((r, j) => { go = () => (fail ? j(new OdError("timeout")) : r()); }); };
      const saving = q.finishLogin("a3", v.loginId, "owner", { workspaceId: "ws_x" });
      await q.disconnect("a3");
      go();
      assert.equal((await saving).state, "cancelled");
      hold = null;
      assert.equal(q.view("a3").connected, false);
      assert.equal(fs.readdirSync(s.dir).length, 1);
      for (let i = 0; i < 100 && fs.existsSync(home); i++) await new Promise((r) => setTimeout(r, 20));
      assert.ok(!fs.existsSync(home));
    }
  });
});

describe("OpenDesign login API and estimate calibration", () => {
  let s, f, c, dir;
  before(async () => {
    s = sandbox();
    dir = http.createServer((req, res) => {
      res.writeHead(req.url === "/api/v1/workspaces" && req.headers.authorization === `Bearer ${FAKE_SECRET}` ? 200 : 401, { "content-type": "application/json" });
      res.end(JSON.stringify({ items: [wsItem("ws_a"), wsItem("ws_b", "team")] }));
    });
    await new Promise((r) => dir.listen(0, "127.0.0.1", r));
    f = await fixture({ CD_OD_QUOTA: "1", CD_OD_QUOTA_DIR: s.dir, CD_OD_QUOTA_BIN: s.bin, CD_ADMIN_SECRET_KEY: KEY, CD_OD_QUOTA_TEST_API: `http://127.0.0.1:${dir.address().port}` });
    c = await f.operator();
  });
  after(() => { f.close(); dir.close(); s.close(); });

  test("only a verified owner can run the login", async () => {
    const id = (await c("GET", "/upstream")).json.accounts.find((a) => a.channelId === 1).id;
    const base = `/accounts/${id}/od-quota/login`;
    const op = await f.operator("oper", "operator");
    assert.equal((await op("POST", base, { confirmPassword: "correct-horse-battery" })).status, 403);
    assert.equal((await c("POST", base, {})).json.error, "step_up_required");
    const r = await c("POST", base, { confirmPassword: "correct-horse-battery" });
    assert.equal(r.status, 200);
    const at = `${base}/${r.json.loginId}`;
    let v = r.json;
    for (let i = 0; i < 100 && v.state !== "choose"; i++) { await new Promise((x) => setTimeout(x, 20)); v = (await c("GET", at)).json; }
    assert.equal(v.state, "choose");
    assert.equal((await op("GET", at)).status, 403);
    const done = await c("POST", `${at}/finish`, { workspaceId: "ws_b" });
    assert.equal(done.json.state, "done");
    assert.equal(done.json.quota.workspaceType, "team");
    const audit = f.app.store.listAudit({ limit: 50 });
    const actions = JSON.stringify(audit);
    assert.ok(actions.includes("account.od_login") && actions.includes("account.od_connect"));
    assert.ok(!actions.includes(FAKE_SECRET) && !actions.includes("FIXTURE"));
  });

  test("live readings calibrate the estimate without touching snapshots", () => {
    const up = f.app.upstream;
    const acc = up.state().accounts.find((a) => a.channelId === 2);
    const pool = up.state().pools.find((p) => p.id === acc.poolId);
    const now = Date.now();
    const reset = new Date(now + 3 * 864e5).toISOString();
    const reading = (pct) => ({ windows: [{ durationSeconds: 604800, remainingPct: pct, resetsAt: reset }] });
    up.quota.observeLive(acc, reading(80), now - 2 * 3600e3);
    const credits = acc.weeklyCredits * 0.2;
    f.log(Math.floor((now - 3600e3) / 1000), { channel: 2, prompt: (credits / 0.5 / 0.3) * 1e6 * 0.8 });
    f.app.ledger.usage.refresh(true);
    up.quota.observeLive(acc, reading(60), now - 1000);
    const e = up.quota.estimate(acc, pool, { state: "active" }, now);
    assert.equal(e.baseline.source, "live");
    assert.equal(e.baseline.pct, 60);
    assert.equal(e.weeklyPct, 60);
    assert.equal(e.anchorSource, "live");
    assert.equal(e.samples[0].kind, "live");
    assert.ok(e.k > 1);
    assert.equal((acc.history || []).length, 0);
    up.quota.forgetLive(acc);
    assert.equal(up.quota.estimate(acc, pool, { state: "active" }, now).baseline, null);
  });

  test("bonus spend follows live readings of earlier windows", () => {
    const up = f.app.upstream;
    const base = up.state().accounts.find((a) => a.channelId === 2);
    const pool = up.state().pools.find((p) => p.id === base.poolId);
    const now = Date.now();
    const acc = { ...base, bonusCredits: base.weeklyCredits, bonusAt: new Date(now - 6 * 3600e3).toISOString() };
    const reset = new Date(now + 3600e3).toISOString();
    const reading = (pct) => ({ windows: [{ durationSeconds: 604800, remainingPct: pct, resetsAt: reset }] });
    up.quota.observeLive(acc, reading(0), now - 2 * 3600e3);
    const during = up.quota.estimate(acc, pool, { state: "active" }, now);
    assert.ok(during.bonusCredits < acc.bonusCredits);
    const later = up.quota.estimate(acc, pool, { state: "active" }, now + 2 * 3600e3);
    assert.equal(later.bonusCredits, during.bonusCredits);
    up.quota.forgetLive(acc);
  });
});
