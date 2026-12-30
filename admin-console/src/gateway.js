import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { HttpError, redact } from "./util.js";

/** Server-side clients for the New API admin API and the pay sidecar's internal admin endpoints. */
export function createGateway(cfg) {
  const headers = (extra = {}) => ({
    Authorization: `Bearer ${cfg.newApiToken}`,
    "New-Api-User": cfg.newApiUserId,
    Accept: "application/json",
    ...extra,
  });

  async function request(base, path, { method = "GET", body, query, timeout = 20000, extraHeaders, auth = true } = {}) {
    if (auth && !cfg.newApiToken) throw new HttpError(503, "gateway_token_missing", "尚未設定 New API 管理權杖");
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query || {})) if (v != null && v !== "") url.searchParams.set(k, String(v));
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: auth ? headers({ ...(body ? { "Content-Type": "application/json" } : {}), ...extraHeaders }) : { Accept: "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeout),
        redirect: "manual",
      });
    } catch (e) {
      throw new HttpError(502, "upstream_unreachable", `內部服務無法連線：${redact(e.message)}`);
    }
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
    if (!res.ok || data?.success === false || data?.ok === false) {
      const msg = redact(data?.message || data?.error?.message || data?.error || `HTTP ${res.status}`);
      const scope = /required permission:\s*([\w:]+)/.exec(msg)?.[1];
      if (scope) throw new HttpError(403, "gateway_scope_missing", `New API 管理權杖缺少 ${scope} 權限`, { scope });
      throw new HttpError(res.status >= 400 && res.status < 500 ? 422 : 502, "upstream_rejected", msg, { upstreamStatus: res.status });
    }
    return data;
  }

  const newApi = (path, opts) => request(cfg.newApiBase, path, opts);
  const tokenFile = path.join(path.dirname(cfg.routingRuntimePath), "sidecar-token");
  function consoleToken() {
    try { const t = fs.readFileSync(tokenFile, "utf8").trim(); if (t.length >= 32) return t; } catch {}
    const t = randomBytes(32).toString("hex");
    try {
      fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
      fs.writeFileSync(tokenFile, t, { mode: 0o640 });
    } catch { throw new HttpError(503, "console_token_readonly", "無法寫入付款服務的共用密鑰"); }
    return t;
  }
  const CONSOLE_TOKEN_RE = /^\/(?:api\/pay\/)?admin\/(console-ops|refunds|group-ratio|console-models|holidays|passes|tickets|community|changelog|checkin|stripe-config|email|analytics)(\/|$)/;
  const sidecar = (p, opts = {}) => {
    if (CONSOLE_TOKEN_RE.test(p)) opts = { ...opts, extraHeaders: { ...opts.extraHeaders, "X-CD-Console-Token": consoleToken() } };
    return request(cfg.sidecarBase, p, opts);
  };

  async function sidecarRaw(p, { method = "GET", query, timeout = 20000, extraHeaders } = {}) {
    if (!cfg.newApiToken) throw new HttpError(503, "gateway_token_missing", "尚未設定 New API 管理權杖");
    const url = new URL(cfg.sidecarBase + p);
    for (const [k, v] of Object.entries(query || {})) if (v != null && v !== "") url.searchParams.set(k, String(v));
    const mergedHeaders = {
      ...headers({ ...extraHeaders }),
      ...(CONSOLE_TOKEN_RE.test(p) ? { "X-CD-Console-Token": consoleToken() } : {}),
    };
    let res;
    try {
      res = await fetch(url, { method, headers: mergedHeaders, signal: AbortSignal.timeout(timeout), redirect: "manual" });
    } catch (e) {
      throw new HttpError(502, "upstream_unreachable", `內部服務無法連線：${redact(e.message)}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch {}
      const msg = redact(data?.message || data?.error || `HTTP ${res.status}`);
      throw new HttpError(res.status === 404 ? 404 : res.status >= 400 && res.status < 500 ? res.status : 502, data?.error || "upstream_rejected", msg, { upstreamStatus: res.status });
    }
    return {
      status: res.status,
      headers: res.headers,
      body: Buffer.from(await res.arrayBuffer()),
    };
  }

  async function probe(url, timeout = 4000) {
    const t = Date.now();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: "manual", headers: { Accept: "application/json" } });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}
      return { ok: res.ok, status: res.status, ms: Date.now() - t, data };
    } catch (e) {
      return { ok: false, status: 0, ms: Date.now() - t, error: redact(e.message) };
    }
  }

  async function getOption(key) {
    const res = await newApi("/api/option/");
    const row = (res.data || []).find((r) => r.key === key);
    return row ? row.value : undefined;
  }

  async function setOption(key, value) {
    await newApi("/api/option/", { method: "PUT", body: { key, value: typeof value === "string" ? value : JSON.stringify(value) } });
  }

  let queue = Promise.resolve();
  const locked = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

  let ops = { at: 0, features: [] };
  /** Only a definite answer from the sidecar is cached; an unreachable sidecar is an error. */
  async function sidecarFeatures() {
    if (Date.now() - ops.at < 60000) return ops.features;
    if (!cfg.newApiToken) return [];
    let features;
    try {
      const r = await sidecar("/api/pay/admin/console-ops", { timeout: 4000 });
      if (!Array.isArray(r.features)) throw new HttpError(502, "sidecar_unknown", "無法確認付款服務支援的功能");
      features = r.features;
    } catch (e) {
      if (e.extra?.upstreamStatus !== 404) throw new HttpError(502, "sidecar_unavailable", `無法確認付款服務狀態：${e.message}`);
      features = [];
    }
    ops = { at: Date.now(), features };
    return features;
  }
  const knownFeatures = () => sidecarFeatures().catch(() => []);

  function patchOptionMap(key, patch) {
    return locked(async () => {
      if (key === "GroupRatio" && (await sidecarFeatures()).includes("group_ratio")) {
        return (await sidecar("/api/pay/admin/group-ratio", { method: "PATCH", body: { groups: patch } })).merged;
      }
      const raw = await getOption(key);
      if (raw == null) throw new HttpError(502, "option_missing", `讀不到 New API 設定 ${key}`);
      const next = { ...JSON.parse(raw), ...patch };
      for (const [k, v] of Object.entries(patch)) if (v === null) delete next[k];
      await setOption(key, next);
      return next;
    });
  }

  async function setModelPricing(model, pricing) {
    for (let i = 0; ; i++) {
      const snap = (await newApi("/api/option/model_pricing", { query: { model } })).data || {};
      const entry = (snap.entries || []).find((e) => e.model_name === model);
      const version = entry?.version || snap.empty_version;
      try {
        await newApi("/api/option/model_pricing", { method: "PATCH", body: { changes: [{ model_name: model, expected_version: version, pricing: { ...(entry?.configured || {}), ...pricing } }] } });
        return;
      } catch (e) {
        if (e.extra?.upstreamStatus !== 409 || i >= 2) throw e;
      }
    }
  }

  const setRequestPolicy = (options) => newApi("/api/option/request_policy", { method: "PATCH", body: { options } });

  return { newApi, sidecar, sidecarRaw, probe, getOption, setOption, patchOptionMap, setModelPricing, setRequestPolicy, sidecarFeatures, knownFeatures, configured: Boolean(cfg.newApiToken) };
}
