import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-console-models-"));
process.env.CD_PRICING_PATH = path.join(dir, "pricing.json");
process.env.CD_BILLING_OVERRIDE_PATH = path.join(dir, "billing-override.json");
process.env.CD_SITE_CONFIG_PATH = path.join(dir, "site.json");
process.env.CD_FREE_API_PROMO_PATH = path.join(dir, "free-api-promo.json");
delete process.env.CD_FREE_API_NOW;

const options = {
  GroupRatio: { default: 0.5, standard: 0.5, promo: 0.225 },
  ModelRatio: { "deepseek-v4.1-flash": 0.15, flat: 0.1, tiered: 0.2 },
  CacheRatio: { "deepseek-v4.1-flash": 0.02 },
};
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.method === "PUT") {
      const { key, value } = JSON.parse(Buffer.concat(chunks).toString());
      options[key] = JSON.parse(value);
      res.end('{"success":true}');
      return;
    }
    res.end(JSON.stringify({ success: true, data: Object.entries(options).map(([key, v]) => ({ key, value: JSON.stringify(v) })) }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.CD_NEWAPI_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.CD_NEWAPI_ADMIN_TOKEN = "test";

const pricing = await import("./pricing.js");
const { syncNewApiCacheRatio } = await import("./site-config.js");
const { normalizeConsoleModels, writeConsoleModels, normalizeConsoleTiers, writeConsoleTiers } = await import("./console-models.js");

try {
  assert.equal(normalizeConsoleModels({ "kimi-k3.2-flash": { cache_ratio: 0.02 } }), null);
  assert.equal(normalizeConsoleModels({ "deepseek-v4.1-flash": { cache_ratio: 0.02 } }), null);
  writeConsoleModels(normalizeConsoleModels({
    flat: { flat_input: 0.2, cache_ratio: 0.05, cache_free: true },
    tiered: { flat_input: null, cache_ratio: 0.1, cache_free: false },
  }));
  assert.equal(normalizeConsoleTiers({ default: 5 }), null);
  assert.equal(normalizeConsoleTiers({ tier_gold: 95 }), null);
  writeConsoleTiers(normalizeConsoleTiers({ tier_gold: 10 }));
  for (const now of [new Date("2026-12-28T07:00:00Z"), new Date("2026-12-28T12:00:00Z")]) {
    const sync = await pricing.syncNewApiGroupRatio(pricing.defaultPricing(now), now);
    assert.equal(sync.ok, true, sync.detail);
    assert.ok(Math.abs(2 * options.ModelRatio.flat * options.GroupRatio.default - 0.2) < 1e-9);
    assert.equal(options.GroupRatio.tier_gold, Math.round(options.GroupRatio.default * 0.9 * 1e4) / 1e4);
    assert.equal(options.ModelRatio.tiered, 0.2);
    assert.equal(options.ModelRatio["deepseek-v4.1-flash"], 0.15);
  }
  assert.equal((await syncNewApiCacheRatio(true)).ok, true);
  assert.equal(options.CacheRatio.flat, 0);
  assert.equal(options.CacheRatio.tiered, 0.1);
  assert.equal((await syncNewApiCacheRatio(false)).ok, true);
  assert.equal(options.CacheRatio.flat, 0.05);
  const { consoleAuthorized, isConsoleRoute } = await import("./console-auth.js");
  process.env.CD_CONSOLE_TOKEN_PATH = path.join(dir, "sidecar-token");
  const secret = "a".repeat(64);
  assert.ok(isConsoleRoute("/admin/refunds/o1") && isConsoleRoute("/admin/group-ratio") && !isConsoleRoute("/admin/promos"));
  assert.equal(consoleAuthorized({ "x-cd-console-token": secret }), false);
  fs.writeFileSync(process.env.CD_CONSOLE_TOKEN_PATH, secret);
  assert.equal(consoleAuthorized({ "x-cd-console-token": secret }), true);
  assert.equal(consoleAuthorized({ "x-cd-console-token": "b".repeat(64) }), false);
  assert.equal(consoleAuthorized({ "x-cd-console-token": secret, "x-forwarded-for": "1.2.3.4" }), false);
  console.log("console-models ok");
} finally {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
