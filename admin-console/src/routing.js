import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { amount } from "./actions.js";
import { HttpError, bad, id, readJsonFile } from "./util.js";

export const GATEWAY_FIELDS = Object.freeze({
  max_tokens_cap: [0, 1_000_000_000, "max_tokens 上限"],
  upstream_retries: [0, 2, "上游重試"],
  upstream_retry_ms: [50, 2000, "重試間隔"],
  no_channel_retry_ms: [100, 3000, "無渠道重試間隔"],
  stream_bootstrap_retries: [0, 2, "串流啟動重試"],
  max_inflight: [0, 64, "同時請求上限"],
  inflight_wait_ms: [0, 60_000, "排隊等待"],
  inflight_queue_max: [0, 200, "排隊長度"],
  sse_keepalive_ms: [0, 120_000, "SSE 保活"],
  client_keepalive_ms: [5_000, 600_000, "客戶端保活"],
  upstream_keepalive_ms: [1_000, 600_000, "上游保活"],
  upstream_max_sockets: [4, 256, "上游連線數"],
  cross_model_breaker_failures: [1, 20, "熔斷連續失敗門檻"],
  cross_model_breaker_cooldown_ms: [10_000, 600_000, "熔斷冷卻毫秒"],
});
export const WEIGHT_KEYS = ["input_tokens", "output_demand", "structure", "multi_turn", "cognitive_verbs", "trivial", "tools"];

/** Persists routing settings and published models for the routing proxy to load. */
export function createRouting({ cfg, gateway }) {
  const file = cfg.routingRuntimePath;
  const read = () => structuredClone(readJsonFile(file, {}) || {});

  const tokenFile = path.join(path.dirname(file), "token");
  function secret(create) {
    try { const t = fs.readFileSync(tokenFile, "utf8").trim(); if (t) return t; } catch {}
    if (!create) return "";
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const t = randomBytes(32).toString("hex");
      fs.writeFileSync(tokenFile, t, { mode: 0o640 });
      return t;
    } catch { return ""; }
  }

  async function live() {
    const token = secret(false);
    if (!token) return null;
    try {
      const r = await fetch(`${cfg.routingBase}/internal/runtime`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4000), redirect: "manual" });
      const d = r.ok ? await r.json() : null;
      return d?.settings ? d : null;
    } catch { return null; }
  }

  async function requireSupport() {
    const rt = await live();
    if (!rt) throw new HttpError(409, "routing_unsupported", "目前的路由閘道版本不支援線上設定，請先更新路由閘道");
    return rt;
  }

  async function write(mutate) {
    let doc = {};
    try {
      doc = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("invalid");
    } catch (e) {
      if (e.code !== "ENOENT") throw new HttpError(503, "routing_config_unreadable", "無法讀取路由閘道設定檔，已停止寫入以免覆蓋現有設定");
    }
    doc.settings ||= {};
    doc.models ||= [];
    doc.hidden_models ||= [];
    doc.denied_tokens ||= [];
    mutate(doc);
    doc.version = 1;
    doc.revision = id("rt");
    doc.updated_at = new Date().toISOString();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 2));
      fs.renameSync(tmp, file);
    } catch {
      throw new HttpError(503, "routing_config_readonly", "無法寫入路由閘道設定檔");
    }
    const rt = await live();
    if (!rt || rt.revision !== doc.revision) throw new HttpError(502, "routing_not_applied", `設定已儲存，但路由閘道尚未套用${rt?.error ? `：${rt.error}` : ""}`);
    return rt;
  }

  async function view() {
    const rt = await live();
    const doc = read();
    const tokenPresent = Boolean(secret(false));
    const healthProbe = await gateway.probe(`${cfg.routingBase}/health`);
    const capable = rt ? true : healthProbe.data?.runtime_config === 1;
    const reason = rt ? null : !tokenPresent ? "missing_token" : capable ? "runtime_unreachable" : "unsupported_gateway";
    return {
      supported: Boolean(rt),
      capable,
      tokenPresent,
      reason,
      settings: rt?.settings || null,
      defaults: rt?.defaults || null,
      overrides: doc.settings || {},
      models: rt?.models || [],
      deniedTokens: rt?.denied_tokens || [],
      crossFallback: rt?.cross_fallback || healthProbe.data?.cross_fallback || null,
      updatedAt: doc.updated_at || null,
      error: rt?.error || null,
    };
  }

  async function routeMixLive(range = "24h") {
    const r = await gateway.probe(`${cfg.routingBase}/route-mix?range=${encodeURIComponent(range)}`, 4000);
    if (!r.ok || !r.data?.ok) return { ok: false, error: r.error || `http_${r.status}`, data: null };
    return { ok: true, error: null, data: r.data };
  }

  async function resetCrossBreaker(family = "all") {
    const token = secret(false);
    if (!token) throw new HttpError(409, "routing_missing_token", "尚未建立路由閘道 runtime/token（唯讀模式）");
    const targetFamily = family === "deepseek" || family === "kimi" ? family : "all";
    const r = await fetch(`${cfg.routingBase}/internal/cross-fallback/reset`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ family: targetFamily }),
      signal: AbortSignal.timeout(4000),
      redirect: "manual",
    });
    if (!r.ok) throw new HttpError(502, "routing_reset_failed", `重置熔斷失敗（HTTP ${r.status}）`);
    return r.json();
  }

  async function save(input) {
    const rt = await requireSupport();
    if (input.reset) return write((d) => { d.settings = {}; });
    const next = {};
    if (input.enable_heuristic != null) next.enable_heuristic = Boolean(input.enable_heuristic);
    if (input.cross_model_fallback_enabled != null) next.cross_model_fallback_enabled = Boolean(input.cross_model_fallback_enabled);
    if (input.cross_model_clamp_max_tokens != null) next.cross_model_clamp_max_tokens = Boolean(input.cross_model_clamp_max_tokens);
    if (input.T_simple != null && input.T_simple !== "") next.T_simple = amount(input.T_simple, { min: 0, max: 100, label: "T_simple" });
    if (input.weights && typeof input.weights === "object") {
      next.weights = {};
      for (const k of WEIGHT_KEYS) if (input.weights[k] != null && input.weights[k] !== "") next.weights[k] = amount(input.weights[k], { min: -100, max: 100, label: k });
    }
    for (const [k, [min, max, label]] of Object.entries(GATEWAY_FIELDS)) {
      if (input[k] == null || input[k] === "") continue;
      next[k] = Math.trunc(amount(input[k], { min, max, label }));
    }
    if (next.sse_keepalive_ms > 0 && next.sse_keepalive_ms < 5000) throw bad("invalid_amount", "SSE 保活需為 0 或至少 5000 毫秒");
    return write((d) => {
      const merged = { ...d.settings, ...next, weights: { ...d.settings.weights, ...next.weights } };
      // Keep only differences so untouched values keep following the deployment defaults.
      const out = {};
      for (const [k, v] of Object.entries(merged)) {
        if (k === "weights") {
          const w = Object.fromEntries(Object.entries(v).filter(([wk, wv]) => rt.defaults.weights?.[wk] !== wv));
          if (Object.keys(w).length) out.weights = w;
        } else if (rt.defaults[k] !== v) out[k] = v;
      }
      d.settings = out;
    });
  }

  const init = () => { if (cfg.writes) secret(true); };
  return { view, save, write, read, requireSupport, live, routeMixLive, resetCrossBreaker, init };
}
