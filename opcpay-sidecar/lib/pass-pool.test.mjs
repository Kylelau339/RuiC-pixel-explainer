/**
 * Pass-pool log scan stays paged and still counts every consume row.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-pool-"));
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_ENGINE_PATH = path.join(tmp, "pass-engine.json");
process.env.CD_NEWAPI_DB_PATH = path.join(tmp, "none.db");

const pool = await import("./pass-pool.js");
const config = await import("./pass-engine-config.js");

const cfg = config.readPassEngineConfig();
const t = Date.now();
const created = Math.floor(t / 1000) - 30;

function makeLogs(n, at = created) {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    created_at: at,
    model_name: "deepseek-v4.1-flash",
    prompt_tokens: 1_000_000,
    completion_tokens: 0,
    channel: 1,
  }));
}

function pagedList(items) {
  const calls = [];
  const listLogs = async ({ startTimestamp, endTimestamp, pageSize = 100, maxPages = 50 }) => {
    calls.push({ startTimestamp, endTimestamp, pageSize, maxPages });
    const matched = items.filter((l) => l.created_at >= startTimestamp && l.created_at <= endTimestamp);
    const cap = Math.max(1, pageSize) * Math.max(1, maxPages);
    return {
      ok: true,
      items: matched.slice(0, cap),
      truncated: matched.length > cap,
    };
  };
  return { listLogs, calls };
}

try {
  const modest = makeLogs(25);
  const modestScan = pagedList(modest);
  await pool.refreshPoolLogs(cfg, t, { listLogs: modestScan.listLogs });
  assert.ok(modestScan.calls.every((c) => c.maxPages === 20 && c.pageSize === 100), "ordinary slices use the smaller page window");
  const modestState = await pool.sharedPoolState(cfg, t, [], { logBurn: { ok: true, at: t, burn7: 0, burn5: 0 } });
  assert.equal(modestState.burn_source, "consume_logs");
  const modestBurn = [...(await pool.refreshPoolLogs(cfg, t, { listLogs: modestScan.listLogs })).buckets.values()].reduce((a, b) => a + b, 0);
  assert.ok(modestBurn > 0);

  pool.resetPoolCache();
  fs.rmSync(pool.poolScanPath(), { force: true });

  const dense = makeLogs(2500);
  const denseScan = pagedList(dense);
  const denseState = await pool.refreshPoolLogs(cfg, t, { listLogs: denseScan.listLogs });
  assert.equal(denseState.ok, true);
  assert.ok(denseScan.calls.some((c) => c.maxPages === 20), "first pass stays on the smaller window");
  assert.ok(denseScan.calls.some((c) => c.maxPages === 200), "a dense 60s slice pages further instead of dropping rows");
  const denseBurn = [...denseState.buckets.values()].reduce((a, b) => a + b, 0);
  const one = [...(await (async () => {
    pool.resetPoolCache();
    fs.rmSync(pool.poolScanPath(), { force: true });
    return pool.refreshPoolLogs(cfg, t, { listLogs: async () => ({ ok: true, items: [dense[0]], truncated: false }) });
  })()).buckets.values()].reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(denseBurn - one * 2500) < 1e-6, `dense burn ${denseBurn} should equal 2500 logs`);

  console.log("pass-pool.test ok");
} finally {
  pool.resetPoolCache();
  fs.rmSync(tmp, { recursive: true, force: true });
}
