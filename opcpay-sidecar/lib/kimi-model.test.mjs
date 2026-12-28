import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-kimi-"));
process.env.CD_PRICING_PATH = path.join(dir, "pricing.json");
process.env.CD_BILLING_OVERRIDE_PATH = path.join(dir, "billing-override.json");
process.env.CD_SITE_CONFIG_PATH = path.join(dir, "site.json");
process.env.CD_FREE_API_PROMO_PATH = path.join(dir, "free-api-promo.json");
delete process.env.CD_FREE_API_NOW;

const FLASH = "deepseek-v4.1-flash";
const ECO = "deepseek-v4.1-flash-eco";
const KIMI = "kimi-k3.2-flash";
const KIMI_UP = "kimi-k3.2-flash-eco";

const options = {
  GroupRatio: { default: 0.5, standard: 0.5, promo: 0.225, vip: 1 },
  ModelRatio: { [FLASH]: 0.15, [ECO]: 0.15, [KIMI]: 0.15 },
  CompletionRatio: { [FLASH]: 4, [ECO]: 4, [KIMI]: 4 },
  CacheRatio: { [FLASH]: 0.02, [ECO]: 0.02 },
};
let hideModelRatio = false;
let rejectKey = null;
const puts = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.method === "PUT") {
      const { key, value } = JSON.parse(Buffer.concat(chunks).toString());
      if (key === rejectKey) {
        res.end('{"success":false}');
        return;
      }
      options[key] = JSON.parse(value);
      puts.push(key);
      res.end('{"success":true}');
      return;
    }
    const data = Object.entries(options)
      .filter(([key]) => !(hideModelRatio && key === "ModelRatio"))
      .map(([key, v]) => ({ key, value: JSON.stringify(v) }));
    res.end(JSON.stringify({ success: true, data }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.CD_NEWAPI_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.CD_NEWAPI_ADMIN_TOKEN = "test";

const pricing = await import("./pricing.js");
const { syncNewApiCacheRatio } = await import("./site-config.js");
const { codingBurnFromLog, defaultCostModel, normalizeCostModel } = await import("./providers.js");
const { aggregateConsumeLogs } = await import("./route-mix.js");
const { mapUsageRow } = await import("./user-usage.js");
const { mapAdminUsageRow } = await import("./admin-usage-board.js");

// New API: 1 ratio unit = $2 per 1M tokens.
function billed(model) {
  const miss = 2 * options.ModelRatio[model] * options.GroupRatio.default;
  const r = (n) => Math.round(n * 1e6) / 1e6;
  return [r(miss), r(miss * options.CacheRatio[model]), r(miss * options.CompletionRatio[model])];
}

try {
  assert.equal((await syncNewApiCacheRatio(false)).ok, true);
  const peak = new Date("2026-12-28T07:00:00Z");
  const offPeak = new Date("2026-12-28T12:00:00Z");

  for (const [now, window, flash] of [
    [peak, "peak", [0.15, 0.003, 0.6]],
    [offPeak, "off_peak", [0.075, 0.0015, 0.3]],
    [peak, "peak", [0.15, 0.003, 0.6]],
  ]) {
    const cfg = pricing.defaultPricing(now);
    assert.equal(cfg.active_window, window);
    const sync = await pricing.syncNewApiGroupRatio(cfg, now);
    assert.equal(sync.ok, true, sync.detail);
    assert.deepEqual(billed(KIMI), [0.15, 0.003, 0.6]);
    assert.deepEqual(billed(FLASH), flash);
    assert.deepEqual(billed(ECO), flash);
    assert.equal(options.ModelRatio[FLASH], 0.15);
    assert.equal(options.GroupRatio.vip, 1);

    const pub = pricing.publicPricingPayload(cfg, now);
    assert.deepEqual(pub.models.map((m) => m.model), [FLASH, KIMI]);
    const k = pub.models[1];
    assert.deepEqual([k.input_miss, k.input_cache_hit, k.output], [0.15, 0.003, 0.6]);
  }

  for (const [now, key] of [[offPeak, "ModelRatio"], [peak, "GroupRatio"]]) {
    rejectKey = key;
    const partial = await pricing.syncNewApiGroupRatio(pricing.defaultPricing(now), now);
    assert.equal(partial.ok, false);
    assert.ok(billed(KIMI)[0] <= 0.15, "a failed write never overcharges Kimi");
    rejectKey = null;
    assert.equal((await pricing.syncNewApiGroupRatio(pricing.defaultPricing(now), now)).ok, true);
    assert.deepEqual(billed(KIMI), [0.15, 0.003, 0.6]);
  }

  rejectKey = "GroupRatio";
  assert.equal((await pricing.runPricingWindowSyncOnce({ force: true })).sync.ok, false);
  rejectKey = null;
  const retried = await pricing.runPricingWindowSyncOnce();
  assert.equal(retried.sync?.ok, true, "failed sync is retried");
  assert.equal((await pricing.runPricingWindowSyncOnce()).flipped, false);
  assert.deepEqual(billed(KIMI), [0.15, 0.003, 0.6]);

  hideModelRatio = true;
  puts.length = 0;
  const failed = await pricing.syncNewApiGroupRatio(pricing.defaultPricing(offPeak), offPeak);
  assert.equal(failed.ok, false);
  assert.ok(!puts.includes("ModelRatio"), "never writes a partial ModelRatio map");
  hideModelRatio = false;

  const log = (model_name, other = {}) => ({
    id: 1, type: 2, model_name, prompt_tokens: 1_000_000, completion_tokens: 0,
    quota: 0, created_at: 1_700_000_000, other: JSON.stringify(other),
  });
  const kimiLogs = [
    log(KIMI_UP),
    log(KIMI, { admin_info: { cd_upstream_model: KIMI_UP } }),
    log(KIMI, { upstream_model_name: KIMI_UP }),
    log(KIMI),
  ];
  for (const l of kimiLogs) {
    const burn = codingBurnFromLog(l, normalizeCostModel({ flashMultiplier: 0.5, ecoMultiplier: 0.27 }));
    assert.equal(burn.multiplier, 0.42);
    assert.ok(Math.abs(burn.codingUsd - 0.126) < 1e-9);
    assert.equal(mapUsageRow(l).route, "kimi");
    assert.equal(mapAdminUsageRow(l).route, "kimi");
  }
  // Without a saved provider cost model, the pass engine's multipliers apply, and eco served by 1214 costs the 1214 rate.
  assert.equal(codingBurnFromLog(log(ECO), defaultCostModel()).multiplier, 0.42);
  assert.equal(codingBurnFromLog(log(FLASH), defaultCostModel()).multiplier, 0.42);

  const agg = aggregateConsumeLogs([log(FLASH), log(ECO), kimiLogs[1]]);
  assert.deepEqual(agg.models.map((m) => [m.id, m.requests]), [[FLASH, 1], [ECO, 1], [KIMI, 1]]);
  assert.equal(agg.totals.requests, 3);
  const freeHit = { cache_tokens: 1_000_000, cache_ratio: 0 };
  const forgone = aggregateConsumeLogs([log(FLASH, freeHit), log(KIMI, freeHit)]).forgone_global;
  assert.equal(forgone.hit_tokens, 2_000_000);
  assert.equal(forgone.forgone_usd, 0.0045);
  console.log("kimi-model ok");
} finally {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
