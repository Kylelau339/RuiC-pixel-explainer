import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { routeAuthFp } from "../src/log-eco.js";
import { faceOf } from "../src/usage.js";
import { fixture } from "./fixture.js";

const KEY = "abcdefghijklmnopqrstuvwxyz";
const fp = routeAuthFp(KEY);

describe("admin request log eco labels", () => {
  let f, c;
  before(async () => {
    f = await fixture();
    c = await f.operator();
    f.app.store.putDoc("upstream", {
      seeded: true,
      version: 5,
      pools: [{ id: "pool_od", name: "OpenDesign", multipliers: {
        "deepseek-v4.1-flash": { plan: 0.5, wallet: 0.2 },
        "deepseek-v4.1-flash-1214": { plan: 0.42, wallet: 0.2 },
        "deepseek-v4.1-flash-eco": { plan: 0.27, wallet: 0.35 },
      } }],
      accounts: [],
    });
  });
  after(() => f.close());

  const insert = (at, { requested = "", upstream = "", prompt = 1e6, completion = 0, cache = 0, quota = 75000, use = 5 } = {}) => {
    const other = { cache_tokens: cache, cache_ratio: 0.02, group_ratio: 0.5, model_ratio: 0.15, completion_ratio: 4 };
    if (requested || upstream) other.admin_info = { cd_requested_model: requested, cd_upstream_model: upstream };
    f.db.prepare(`INSERT INTO logs (user_id, created_at, type, content, username, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, is_stream, channel_id, "group", request_id, other, token_id)
      VALUES (2, ?, 2, '', 'alice', 'k', 'deepseek-v4.1-flash', ?, ?, ?, ?, 0, 1, 'default', ?, ?, 1)`)
      .run(at, quota, prompt, completion, use, `req-${at}-${prompt}`, JSON.stringify(other));
    return f.db.prepare("SELECT id FROM logs ORDER BY id DESC LIMIT 1").get().id;
  };

  const writeRoute = (at, upstream) => {
    const file = path.join(f.root, "data/route-mix", `routes-${new Date(at * 1000).toISOString().slice(0, 10)}.jsonl`);
    const row = { ts: new Date((at - 4) * 1000).toISOString(), pool: upstream.endsWith("-eco") ? "text_simple" : "text_full", reason: "test", client_model: "deepseek-v4.1-flash", upstream_model: upstream, eco_rewrite: upstream.endsWith("-eco"), status: 200, auth_fp: fp };
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
  };

  test("fingerprint matches the routing proxy Authorization hash", () => {
    assert.equal(fp, createHash("sha256").update(`Bearer sk-${KEY}`).digest("hex").slice(0, 12));
  });

  test("labels a uniquely joined eco row and keeps Deep as the customer charge", async () => {
    const at = f.now - 40;
    const id = insert(at, { prompt: 1_000_000, completion: 0, cache: 0, quota: 75000 });
    writeRoute(at, "deepseek-v4.1-flash-eco");
    f.app.ledger.invalidate();
    const row = (await c("GET", `/logs?range=24h&type=2`)).json.items.find((x) => x.id === id);
    assert.equal(row.ecoUse, "eco");
    assert.equal(row.route, "eco");
    assert.equal(row.deep, 1.5);
    assert.equal(row.upstreamModel, "");
    const face = faceOf(1_000_000, 0, 0);
    assert.ok(Math.abs(row.planCreditSaved - face * (0.42 - 0.27)) < 1e-12);
    assert.equal(row.planMultipliers.full, 0.42);
    assert.equal(row.planMultipliers.eco, 0.27);
    assert.equal(JSON.stringify(row).includes("deepseek-v4.1-flash-eco"), false);
  });

  test("keeps a marked full-route row on 1214", async () => {
    const at = f.now - 80;
    const id = insert(at, { requested: "deepseek-v4.1-flash", upstream: "deepseek-v4.1-flash-1214" });
    f.app.ledger.invalidate();
    const row = (await c("GET", `/logs?range=24h&type=2`)).json.items.find((x) => x.id === id);
    assert.equal(row.ecoUse, "full");
    assert.equal(row.route, "flash");
    assert.equal(row.upstreamModel, "deepseek-v4.1-flash-1214");
    assert.equal(row.planCreditSaved, null);
  });

  test("leaves an ambiguous unmarked row unknown", async () => {
    const at = f.now - 120;
    const a = insert(at, { prompt: 1000, use: 5 });
    const b = insert(at + 1, { prompt: 2000, use: 5 });
    writeRoute(at, "deepseek-v4.1-flash-eco");
    writeRoute(at + 1, "deepseek-v4.1-flash-eco");
    f.app.ledger.invalidate();
    const items = (await c("GET", `/logs?range=24h&type=2`)).json.items;
    for (const id of [a, b]) {
      const row = items.find((x) => x.id === id);
      assert.equal(row.ecoUse, "unknown");
      assert.equal(row.route, "unknown");
      assert.equal(row.planCreditSaved, null);
    }
  });

  test("csv export names eco use and plan credit without the eco model id", async () => {
    const out = await c("GET", "/logs/export?range=24h&type=2");
    assert.equal(out.status, 200);
    assert.match(out.json.text, /Eco 使用/);
    assert.match(out.json.text, /省下計劃額度/);
    assert.equal(out.json.text.includes("deepseek-v4.1-flash-eco"), false);
  });
});
