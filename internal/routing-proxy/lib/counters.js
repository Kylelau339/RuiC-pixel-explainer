/**
 * In-process route-mix counters + optional append-only JSONL.
 * Data dir default: /opt/cachedeep/data/route-mix/
 */
import fs from "node:fs";
import path from "node:path";

const startedAt = new Date().toISOString();

/** @type {{ byPool: Record<string, number>, byReason: Record<string, number>, byUpstream: Record<string, number>, total: number }} */
const state = {
  byPool: Object.create(null),
  byReason: Object.create(null),
  byUpstream: Object.create(null),
  total: 0,
};

function dataDir() {
  return (
    process.env.CD_ROUTE_MIX_DIR ||
    "/opt/cachedeep/data/route-mix"
  );
}

function bump(map, key) {
  const k = String(key || "unknown").slice(0, 160);
  map[k] = (map[k] || 0) + 1;
}

function ensureDir() {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
  } catch {
    /* ignore */
  }
}

function dayStamp(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

/**
 * Record one routed chat completion.
 * Eco rewrite must stay visible to Admin even though the public model id is flash.
 * @param {{
 *   pool: string,
 *   reason?: string,
 *   client_model?: string,
 *   upstream_model?: string,
 *   status?: number,
 *   auth_fp?: string|null,
 *   debug_ts?: string|null,
 *   debug_msg?: string|null,
 * }} meta
 */
export function recordRoute(meta = {}) {
  const pool = meta.pool || "unknown";
  const reason = meta.reason || "unknown";
  const upstream = meta.upstream_model || "unknown";
  const clientModel = meta.client_model || "unknown";
  bump(state.byPool, pool);
  bump(state.byReason, reason);
  bump(state.byUpstream, upstream);
  state.total += 1;

  const row = {
    ts: new Date().toISOString(),
    pool,
    reason: String(reason).slice(0, 160),
    client_model: String(clientModel).slice(0, 80),
    upstream_model: upstream,
    /** true when public flash was rewritten to internal eco */
    eco_rewrite: String(upstream || "").includes("-eco"),
    status: meta.status ?? null,
    /** Short non-secret fingerprint of Authorization (never the raw key). */
    auth_fp: meta.auth_fp || null,
    /** API-232: same timeslot + msg id as outbound last-user debug header. */
    debug_ts: meta.debug_ts || null,
    debug_msg: meta.debug_msg || null,
  };

  if (process.env.CD_ROUTE_MIX_JSONL === "0") return row;

  try {
    ensureDir();
    const file = path.join(dataDir(), `routes-${dayStamp()}.jsonl`);
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`, "utf8");
  } catch {
    /* disk optional — counters still live in memory */
  }
  return row;
}

/** Snapshot for /route-mix and sidecar scrape. */
export function snapshot() {
  return {
    ok: true,
    service: "routing-proxy",
    started_at: startedAt,
    at: new Date().toISOString(),
    total: state.total,
    by_pool: { ...state.byPool },
    by_reason: { ...state.byReason },
    by_upstream: { ...state.byUpstream },
    data_dir: dataDir(),
    jsonl_enabled: process.env.CD_ROUTE_MIX_JSONL !== "0",
  };
}

/**
 * Aggregate JSONL files in range (best-effort; for process restarts).
 * @param {number} sinceMs epoch ms
 */
export function aggregateJsonlSince(sinceMs) {
  const byPool = Object.create(null);
  const byReason = Object.create(null);
  const byUpstream = Object.create(null);
  let total = 0;
  let files = 0;
  try {
    ensureDir();
    const dir = dataDir();
    if (!fs.existsSync(dir)) {
      return { total, by_pool: byPool, by_reason: byReason, by_upstream: byUpstream, files };
    }
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith("routes-") || !name.endsWith(".jsonl")) continue;
      files += 1;
      const full = path.join(dir, name);
      let text = "";
      try {
        text = fs.readFileSync(full, "utf8");
      } catch {
        continue;
      }
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        const t = Date.parse(row.ts || "");
        if (Number.isFinite(sinceMs) && Number.isFinite(t) && t < sinceMs) continue;
        bump(byPool, row.pool);
        bump(byReason, row.reason);
        bump(byUpstream, row.upstream_model);
        total += 1;
      }
    }
  } catch {
    /* ignore */
  }
  return { total, by_pool: byPool, by_reason: byReason, by_upstream: byUpstream, files };
}
