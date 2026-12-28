/**
 * Operator-managed runtime configuration written by the admin console.
 * Absent file = built-in defaults and the built-in public models.
 */
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";

export const GATEWAY_LIMITS = Object.freeze({
  max_tokens_cap: [0, 1_000_000_000],
  upstream_retries: [0, 2],
  upstream_retry_ms: [50, 2000],
  no_channel_retry_ms: [100, 3000],
  stream_bootstrap_retries: [0, 2],
  max_inflight: [0, 64],
  inflight_wait_ms: [0, 60_000],
  inflight_queue_max: [0, 200],
  sse_keepalive_ms: [0, 120_000],
  client_keepalive_ms: [5_000, 600_000],
  upstream_keepalive_ms: [1_000, 600_000],
  upstream_max_sockets: [4, 256],
});

export function runtimePath() {
  return process.env.CD_ROUTING_RUNTIME_PATH ||
    path.join(process.env.CD_ROUTE_MIX_DIR || "/opt/cachedeep/data/route-mix", "runtime", "config.json");
}

const MODEL_ID = /^[\w.:/-]{2,100}$/;
export const reservedModel = (id) => id === "deepseek-v4.1-flash" || id.startsWith("deepseek-v4.1-flash-") || id === "kimi-k3.2-flash" || id.includes("-eco") || id.endsWith("-1214");
const reserved = reservedModel;

export function normalizeRuntime(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const s = src.settings && typeof src.settings === "object" ? src.settings : {};
  const settings = {};
  if (typeof s.enable_heuristic === "boolean") settings.enable_heuristic = s.enable_heuristic;
  const t = Number(s.T_simple);
  if (s.T_simple != null && Number.isFinite(t) && t >= 0 && t <= 100) settings.T_simple = t;
  if (s.weights && typeof s.weights === "object") {
    const w = {};
    for (const [k, v] of Object.entries(s.weights)) {
      const n = Number(v);
      if (Number.isFinite(n) && Math.abs(n) <= 100) w[k] = n;
    }
    settings.weights = w;
  }
  for (const [k, [min, max]] of Object.entries(GATEWAY_LIMITS)) {
    if (s[k] == null || s[k] === "") continue;
    const n = Number(s[k]);
    if (Number.isFinite(n) && n >= min && n <= max) settings[k] = Math.floor(n);
  }
  if (settings.sse_keepalive_ms > 0 && settings.sse_keepalive_ms < 5_000) settings.sse_keepalive_ms = 5_000;

  const models = new Map();
  for (const m of Array.isArray(src.models) ? src.models : []) {
    const id = String(m?.id || "");
    if (!MODEL_ID.test(id) || reserved(id)) continue;
    const groups = Array.isArray(m.groups) ? m.groups.map(String).filter(Boolean) : [];
    const upstream = String(m.upstream || "");
    models.set(id, { id, groups, maxTokens: Number(m.max_tokens) > 0 ? Math.floor(Number(m.max_tokens)) : null, upstream: /^[\w.:/-]{1,120}$/.test(upstream) && upstream !== id ? upstream : null });
  }
  const hidden = new Set((Array.isArray(src.hidden_models) ? src.hidden_models : []).map(String).filter((id) => MODEL_ID.test(id) && !reserved(id) && !models.has(id)));
  const denied = new Set((Array.isArray(src.denied_tokens) ? src.denied_tokens : []).map(Number).filter((n) => Number.isInteger(n) && n > 0));
  return { revision: String(src.revision || ""), settings, models, hidden, catalogOnly: src.catalog_only === true, denied };
}

/** Watches the runtime file and calls apply whenever it changes. */
export function watchRuntime(apply, intervalMs = 1000) {
  const file = runtimePath();
  let seen = null;
  let current = normalizeRuntime(null);
  let error = null;
  const check = () => {
    let key = "missing";
    try {
      const st = fs.statSync(file);
      key = `${st.ino}:${st.mtimeMs}:${st.size}`;
    } catch {}
    if (key === seen) return current;
    try {
      const next = normalizeRuntime(key === "missing" ? null : JSON.parse(fs.readFileSync(file, "utf8")));
      apply(next);
      current = next;
      error = null;
      seen = key;
    } catch (e) {
      error = String(e?.message || e).slice(0, 160);
      seen = key;
    }
    return current;
  };
  check();
  const timer = setInterval(check, intervalMs);
  timer.unref();
  return { check, get: () => current, error: () => error, file };
}

/** The console writes a shared secret beside the runtime file. */
export function runtimeAuthorized(header) {
  let secret = "";
  try { secret = fs.readFileSync(path.join(path.dirname(runtimePath()), "token"), "utf8").trim(); } catch { return false; }
  const given = String(header || "").replace(/^Bearer\s+/i, "");
  if (!secret || !given) return false;
  const h = (v) => createHash("sha256").update(v).digest();
  return timingSafeEqual(h(secret), h(given));
}

export const isModelKey = (k) => k.length === 5 && k.toLowerCase() === "model";

/** Every value a JSON body could give New API as its model, including case variants and duplicates. */
export function jsonModels(text, payload) {
  const out = [];
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return out;
  for (const [k, v] of Object.entries(payload)) if (isModelKey(k) && typeof v === "string") out.push(v);
  const re = /"((?:[^"\\]|\\.){1,32})"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  for (let m; (m = re.exec(text));) {
    if (m[1].length !== 5 && !m[1].includes("\\")) continue;
    try {
      if (isModelKey(JSON.parse(`"${m[1]}"`))) out.push(JSON.parse(`"${m[2]}"`));
    } catch { /* not a valid key */ }
  }
  return out;
}

export function decodeBody(buf, encoding) {
  const opts = { maxOutputLength: 128 << 20 };
  try {
    if (encoding === "gzip") return zlib.gunzipSync(buf, opts);
    if (encoding === "br") return zlib.brotliDecompressSync(buf, opts);
    if (encoding === "zstd") return zlib.zstdDecompressSync ? zlib.zstdDecompressSync(buf, opts) : null;
  } catch { return null; }
  return buf;
}

/** Model ids New API may read from a request body of any supported encoding. */
export function bodyModels(buf, contentType = "") {
  if (!buf?.length) return [];
  const type = String(contentType).toLowerCase();
  if (type.includes("multipart/")) {
    const out = [];
    const text = buf.toString("latin1");
    const re = /content-disposition:[^\r\n]*name\s*=\s*"?model"?(?=[;\s]|$)[^\r\n]*(?:\r?\n[^\r\n]+)*\r?\n\r?\n([\s\S]*?)\r?\n--/gi;
    for (let m; (m = re.exec(text));) out.push(Buffer.from(m[1], "latin1").toString("utf8"));
    return out;
  }
  const text = buf.toString("utf8");
  let payload = null;
  try { payload = JSON.parse(text); } catch { /* form or other */ }
  if (payload) return jsonModels(text, payload);
  const out = [];
  for (const [k, v] of new URLSearchParams(text)) if (isModelKey(k)) out.push(v);
  return out;
}

/** Model ids named in the request path or query. */
export function urlModels(url) {
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  const out = [];
  const i = path.indexOf("/models/");
  if (i >= 0) {
    const rest = path.slice(i + 8);
    const colon = rest.indexOf(":");
    out.push(colon < 0 ? rest : rest.slice(0, colon));
  }
  const engine = /\/engines\/([^/]+)\//.exec(path)?.[1];
  if (engine) out.push(engine);
  out.push(...url.searchParams.getAll("model"));
  return out.filter(Boolean);
}
