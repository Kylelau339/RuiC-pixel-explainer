import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { annotateEcoLogs, routeAuthFp, routeAuthFps } from "../src/log-eco.js";
import { faceOf } from "../src/usage.js";
import { fixture } from "./fixture.js";

const KEY = "abcdefghijklmnopqrstuvwxyz";
const fp = routeAuthFp(KEY);
const probeFp = createHash("sha256").update(`Bearer ${KEY}`).digest("hex").slice(0, 12);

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

  const writeRoute = (at, upstream, routeAt = at - 4, authFp = fp, extra = {}) => {
    const file = path.join(f.root, "data/route-mix", `routes-${new Date(routeAt * 1000).toISOString().slice(0, 10)}.jsonl`);
    const row = { ts: new Date(routeAt * 1000).toISOString(), pool: extra.pool || (upstream.endsWith("-eco") ? "text_simple" : "text_full"), reason: extra.reason || "test", client_model: extra.client_model || "deepseek-v4.1-flash", upstream_model: upstream, eco_rewrite: upstream.endsWith("-eco"), status: 200, auth_fp: authFp };
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
  };

  test("fingerprint matches the routing proxy Authorization hash", () => {
    assert.equal(fp, createHash("sha256").update(`Bearer sk-${KEY}`).digest("hex").slice(0, 12));
    assert.deepEqual(routeAuthFps(KEY).sort(), [fp, probeFp].sort());
    assert.equal(probeFp, createHash("sha256").update(`Bearer ${KEY}`).digest("hex").slice(0, 12));
    assert.notEqual(fp, probeFp);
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

  test("a marked row claims its route so a neighbor stays unknown", async () => {
    const at = f.now - 160;
    const marked = insert(at, { requested: "deepseek-v4.1-flash", upstream: "deepseek-v4.1-flash-1214", prompt: 3000, use: 5 });
    const neighbor = insert(at + 1, { prompt: 4000, use: 8 });
    writeRoute(at, "deepseek-v4.1-flash");
    f.app.ledger.invalidate();
    const items = (await c("GET", `/logs?range=24h&type=2`)).json.items;
    const full = items.find((x) => x.id === marked);
    const open = items.find((x) => x.id === neighbor);
    assert.equal(full.ecoUse, "full");
    assert.equal(full.upstreamModel, "deepseek-v4.1-flash-1214");
    assert.equal(open.ecoUse, "unknown");
    assert.equal(open.upstreamModel, "");
  });

  test("a unique full-route join keeps the routing model and does not invent 1214", async () => {
    const at = f.now - 200;
    const id = insert(at, { prompt: 5000, use: 5 });
    writeRoute(at, "deepseek-v4.1-flash");
    f.app.ledger.invalidate();
    const row = (await c("GET", `/logs?range=24h&type=2`)).json.items.find((x) => x.id === id);
    assert.equal(row.ecoUse, "full");
    assert.equal(row.route, "flash");
    assert.equal(row.upstreamModel, "deepseek-v4.1-flash");
    assert.notEqual(row.upstreamModel, "deepseek-v4.1-flash-1214");
  });

  test("range=all keeps start 0 as the join window", () => {
    const calls = [];
    const ledger = {
      all(sql, ...args) {
        calls.push({ sql, args });
        if (String(sql).includes("FROM tokens")) return [{ id: 1, key: KEY }];
        return [];
      },
      one() { return { m: 5 }; },
    };
    annotateEcoLogs([{
      id: 9, type: 2, model: "deepseek-v4.1-flash", publicModel: "deepseek-v4.1-flash",
      createdAt: 1_800_000_000, upstreamModel: "", route: "",
    }], { ledger, store: { doc: () => ({ pools: [] }) }, routeMixDir: "", start: 0, end: 1_800_000_100 });
    const universe = calls.find((x) => String(x.sql).includes("FROM logs"));
    assert.ok(universe);
    assert.equal(universe.args[0] < 0, true);
    assert.equal(universe.args[1], 1_800_000_100 + 9);
  });

  test("a missing range scans only the rows on the page", () => {
    const calls = [];
    const ledger = {
      all(sql, ...args) {
        calls.push({ sql, args });
        if (String(sql).includes("FROM tokens")) return [{ id: 1, key: KEY }];
        return [];
      },
      one() { return { m: 5 }; },
    };
    annotateEcoLogs([{
      id: 9, type: 2, model: "deepseek-v4.1-flash", publicModel: "deepseek-v4.1-flash",
      createdAt: 1_800_000_000, upstreamModel: "", route: "",
    }], { ledger, store: { doc: () => ({ pools: [] }) }, routeMixDir: "" });
    const universe = calls.find((x) => String(x.sql).includes("FROM logs"));
    assert.ok(universe);
    assert.equal(universe.args[0], 1_800_000_000 - 9);
    assert.equal(universe.args[1], 1_800_000_001 + 9);
  });

  test("customer detail labels the shown row without widening the log range", async () => {
    const at = f.now - 240;
    const id = insert(at, { prompt: 9000, use: 5 });
    writeRoute(at, "deepseek-v4.1-flash-eco");
    f.app.ledger.invalidate();
    const row = (await c("GET", "/customers/2")).json.logs.find((x) => x.id === id);
    assert.equal(row.ecoUse, "eco");
    assert.equal(row.upstreamModel, "");
  });

  test("a long request outside the page window still blocks a unique join", async () => {
    const end = f.now - 400;
    const start = end - 40;
    const shortAt = end - 12;
    const longAt = end + 50;
    const shortId = insert(shortAt, { prompt: 6000, use: 5 });
    insert(longAt, { prompt: 7000, use: 90 });
    writeRoute(shortAt, "deepseek-v4.1-flash-eco", shortAt - 3);
    f.app.ledger.invalidate();
    const from = new Date(start * 1000).toISOString();
    const to = new Date(end * 1000).toISOString();
    const row = (await c("GET", `/logs?type=2&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)).json.items.find((x) => x.id === shortId);
    assert.equal(row.ecoUse, "unknown");
    assert.equal(row.planCreditSaved, null);
  });

  test("admin module imports share one ui.js URL", () => {
    const root = path.join(path.dirname(new URL(import.meta.url).pathname), "../public/assets");
    const files = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (name.endsWith(".js")) files.push(full);
      }
    };
    walk(root);
    const stamped = [];
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      if (/from\s+["'][^"']+\?v=/.test(text) || /import\(\s*[`"'][^`"']+\?v=/.test(text)) stamped.push(path.relative(root, file));
    }
    assert.deepEqual(stamped, []);
    const html = fs.readFileSync(path.join(root, "../index.html"), "utf8");
    assert.match(html, /app\.js\?v=eco-log-02/);
  });

  test("joins a status-probe route whose Authorization omitted the sk- prefix", async () => {
    const at = f.now - 280;
    const id = insert(at, { prompt: 36, completion: 14, quota: 3, use: 2 });
    writeRoute(at, "deepseek-v4.1-flash-eco", at, probeFp);
    writeRoute(at, "kimi-k3.2-flash", at + 1, probeFp, { pool: "kimi", client_model: "kimi-k3.2-flash", reason: "public_kimi" });
    f.app.ledger.invalidate();
    const row = (await c("GET", `/logs?range=24h&type=2`)).json.items.find((x) => x.id === id);
    assert.equal(row.ecoUse, "eco");
    assert.equal(row.route, "eco");
    assert.equal(row.deep, 3 / 50000);
    assert.equal(row.upstreamModel, "");
    assert.ok(row.planCreditSaved > 0);
    assert.equal(JSON.stringify(row).includes("deepseek-v4.1-flash-eco"), false);
  });

  test("leaves a status-probe row unknown when both key presentations match in the window", async () => {
    const at = f.now - 320;
    const id = insert(at, { prompt: 37, completion: 12, quota: 3, use: 2 });
    writeRoute(at, "deepseek-v4.1-flash-eco", at, probeFp);
    writeRoute(at, "deepseek-v4.1-flash", at, fp);
    f.app.ledger.invalidate();
    const row = (await c("GET", `/logs?range=24h&type=2`)).json.items.find((x) => x.id === id);
    assert.equal(row.ecoUse, "unknown");
    assert.equal(row.route, "unknown");
    assert.equal(row.planCreditSaved, null);
  });

  test("csv export names eco use and plan credit without the eco model id", async () => {
    const out = await c("GET", "/logs/export?range=24h&type=2");
    assert.equal(out.status, 200);
    assert.match(out.json.text, /Eco 使用/);
    assert.match(out.json.text, /省下計劃額度/);
    assert.equal(out.json.text.includes("deepseek-v4.1-flash-eco"), false);
  });
});
