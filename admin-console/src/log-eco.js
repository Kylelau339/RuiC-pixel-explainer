import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_MULTIPLIERS, ECO_MODEL, LOCKED, PUBLIC_MODEL, UPSTREAM_1214 } from "./config.js";
import { at, multiplierFor } from "./upstream.js";
import { faceOf } from "./usage.js";

const SLACK_SEC = 2;
const DEEPSEEK_POOLS = new Set(["text_simple", "text_full", "vision"]);

function bearerFp(presented) {
  return createHash("sha256").update(`Bearer ${presented}`).digest("hex").slice(0, 12);
}

/** Same fingerprint the routing proxy writes: SHA-256 of the Authorization header, first 12 hex chars. */
export function routeAuthFp(key) {
  const raw = String(key || "");
  if (!raw) return "";
  const presented = raw.startsWith("sk-") ? raw : `sk-${raw}`;
  return bearerFp(presented);
}

/**
 * Fingerprints a stored token may have produced. Customer calls usually send
 * `Bearer sk-…`. The status probe sends the stored key with no `sk-` prefix.
 * The routing proxy hashes the header as received, so the join accepts both.
 */
export function routeAuthFps(key) {
  const raw = String(key || "");
  if (!raw) return [];
  const bare = raw.startsWith("sk-") ? raw.slice(3) : raw;
  const prefixed = raw.startsWith("sk-") ? raw : `sk-${raw}`;
  return [...new Set([bearerFp(prefixed), bearerFp(bare)])];
}

function routeIndexesFor(byFp, fps) {
  const seen = new Set();
  const out = [];
  for (const fp of fps) {
    for (const i of byFp.get(fp) || []) {
      if (seen.has(i)) continue;
      seen.add(i);
      out.push(i);
    }
  }
  return out;
}

export function isDeepSeekLog(row) {
  const model = String(row.model || row.model_name || "");
  const pub = String(row.publicModel || "");
  return pub === PUBLIC_MODEL || model === PUBLIC_MODEL || model.startsWith(`${PUBLIC_MODEL}-`);
}

function markerOf(row) {
  const up = String(row.upstreamModel || "");
  const route = String(row.route || "");
  if (up === ECO_MODEL || up.startsWith(`${ECO_MODEL}-`) || route === "eco") return "eco";
  if (up === UPSTREAM_1214 || route === "flash") return "full";
  return "";
}

function dayStamp(sec) {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function loadRoutes(dir, start, end, pad) {
  const rows = [];
  if (!dir) return rows;
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => /^routes-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)); } catch { return rows; }
  const from = start - pad;
  const to = end + pad;
  const fromDay = dayStamp(Math.max(0, from));
  const toDay = dayStamp(to);
  for (const name of names) {
    const day = name.slice(7, 17);
    if (day < fromDay || day > toDay) continue;
    let text = "";
    try { text = fs.readFileSync(path.join(dir, name), "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let r;
      try { r = JSON.parse(line); } catch { continue; }
      const t = Date.parse(r.ts || "") / 1000;
      if (!Number.isFinite(t) || t < from || t >= to) continue;
      const client = String(r.client_model || "");
      const pool = String(r.pool || "");
      if (!(client.startsWith("deepseek") || DEEPSEEK_POOLS.has(pool))) continue;
      if (Number(r.status) !== 200) continue;
      const fp = String(r.auth_fp || "");
      if (!fp) continue;
      rows.push({ t, fp, upstream: String(r.upstream_model || "") });
    }
  }
  return rows;
}

/** Keep a join only when the consume row and the routing row choose each other uniquely. */
function forcedJoins(consumes, routes) {
  const byFp = new Map();
  for (let i = 0; i < routes.length; i++) {
    const list = byFp.get(routes[i].fp) || [];
    list.push(i);
    byFp.set(routes[i].fp, list);
  }
  const assigned = new Map();
  const used = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    const claim = new Map();
    const remaining = [];
    for (const c of consumes) {
      if (assigned.has(c.id)) continue;
      const left = routeIndexesFor(byFp, c.fps || (c.fp ? [c.fp] : [])).filter((i) => !used.has(i) && routes[i].t >= c.t0 && routes[i].t <= c.t1);
      remaining.push([c, left]);
      for (const i of left) {
        const ids = claim.get(i) || [];
        ids.push(c.id);
        claim.set(i, ids);
      }
    }
    for (const [c, left] of remaining) {
      if (left.length === 1 && (claim.get(left[0]) || []).length === 1) {
        assigned.set(c.id, left[0]);
        used.add(left[0]);
        changed = true;
      }
    }
  }
  return assigned;
}

function poolOf(store) {
  const pools = store?.doc?.("upstream", {})?.pools || [];
  return pools.find((p) => p?.multipliers && (UPSTREAM_1214 in p.multipliers || ECO_MODEL in p.multipliers)) || pools[0] || { multipliers: DEFAULT_MULTIPLIERS };
}

function creditOf(row, pool) {
  const t = Number(row.createdAt) || 0;
  const live = at(pool, t) || pool;
  const eco = multiplierFor(live, ECO_MODEL);
  const full = multiplierFor(live, UPSTREAM_1214);
  if (!eco.known || !full.known) return null;
  const prompt = Number(row.prompt) || 0;
  const cache = Math.min(prompt, Number(row.cache) || 0);
  const face = faceOf(prompt - cache, cache, Number(row.completion) || 0, LOCKED.face);
  return {
    face,
    ecoPlan: eco.plan,
    fullPlan: full.plan,
    saved: face * (full.plan - eco.plan),
  };
}

/**
 * Label DeepSeek consume rows with Eco use and plan-credit savings.
 * Does not write the ledger. Unmarked rows stay unknown unless the routing join is unique.
 */
function bound(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function ecoUpstream(id) {
  const s = String(id || "");
  return s === ECO_MODEL || s.startsWith(`${ECO_MODEL}-`);
}

export function annotateEcoLogs(items, { ledger, store, routeMixDir, start, end }) {
  const deep = items.filter((row) => row.type === 2 && isDeepSeekLog(row));
  if (!deep.length) return items;

  const keys = new Map(ledger.all("SELECT id, key FROM tokens").map((t) => [t.id, t.key]));
  const pageTimes = deep.map((r) => Number(r.createdAt)).filter((t) => Number.isFinite(t));
  // range=all passes start 0. Treat only a missing bound as absent.
  const givenStart = bound(start);
  const givenEnd = bound(end);
  const windowStart = givenStart != null ? givenStart : Math.min(...pageTimes);
  const windowEnd = givenEnd != null ? givenEnd : Math.max(...pageTimes) + 1;
  // A stream can match a route use_time seconds before it finishes. Pad by the
  // longest DeepSeek consume so that row still claims the route.
  const longest = ledger.one(
    `SELECT MAX(use_time) AS m FROM logs WHERE type = 2 AND (model_name = ? OR model_name LIKE ?)`,
    PUBLIC_MODEL, `${PUBLIC_MODEL}-%`,
  );
  const pad = Math.max(SLACK_SEC + 2, (Number(longest?.m) || 0) + SLACK_SEC + 2);
  const routes = loadRoutes(routeMixDir, windowStart, windowEnd, pad);

  const universe = ledger.all(
    `SELECT id, created_at, token_id, use_time, model_name, prompt_tokens, completion_tokens, other
     FROM logs WHERE type = 2 AND created_at >= ? AND created_at < ?
       AND (model_name = ? OR model_name LIKE ?)`,
    windowStart - pad, windowEnd + pad, PUBLIC_MODEL, `${PUBLIC_MODEL}-%`,
  );

  // Marked rows keep their own label, but they still claim a unique route so an
  // unmarked neighbor cannot inherit it.
  const candidates = [];
  for (const l of universe) {
    const fps = routeAuthFps(keys.get(l.token_id));
    if (!fps.length) continue;
    const created = Number(l.created_at) || 0;
    const useTime = Number(l.use_time) || 0;
    candidates.push({ id: l.id, fps, t0: created - useTime - SLACK_SEC, t1: created + SLACK_SEC });
  }
  const joins = forcedJoins(candidates, routes);
  const pool = poolOf(store);

  for (const row of items) {
    if (row.type !== 2 || !isDeepSeekLog(row)) {
      row.ecoUse = "";
      row.planCreditSaved = null;
      continue;
    }
    let use = markerOf(row);
    let source = use ? "marker" : "";
    if (!use) {
      const hit = joins.get(row.id);
      const upstream = hit != null ? String(routes[hit].upstream || "") : "";
      if (hit != null && upstream) {
        use = ecoUpstream(upstream) ? "eco" : "full";
        source = "route";
        // Record the routing model. Do not substitute 1214 when the route did not name it.
        if (use === "full" && !row.upstreamModel && !ecoUpstream(upstream)) row.upstreamModel = upstream;
      } else {
        use = "unknown";
        source = "";
      }
    }
    row.ecoUse = use;
    row.ecoSource = source;
    if (use === "eco") {
      row.route = "eco";
      if (row.upstreamModel === ECO_MODEL || String(row.upstreamModel || "").startsWith(`${ECO_MODEL}-`)) row.upstreamModel = "";
      const credit = creditOf(row, pool);
      row.planCreditSaved = credit ? credit.saved : null;
      row.planMultipliers = credit ? { eco: credit.ecoPlan, full: credit.fullPlan, comparison: UPSTREAM_1214 } : null;
    } else if (use === "full") {
      row.route = "flash";
      row.planCreditSaved = null;
      row.planMultipliers = null;
    } else {
      row.route = "unknown";
      row.planCreditSaved = null;
      row.planMultipliers = null;
    }
  }
  return items;
}

export const ECO_USE_LABEL = { eco: "Eco 路由", full: "完整路由", unknown: "Eco 未知" };
