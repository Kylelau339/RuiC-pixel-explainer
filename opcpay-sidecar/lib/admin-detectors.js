/**
 * Admin detectors (API-230 + API-235):
 * 1) Concurrent usage vs OpenDesign shared-account concurrency (1 OD account = 20)
 * 2) Server state — routing / new-api / opcpay / caddy
 * 3) Upstream channels active / exhausted (key-free snapshot)
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { newApiBase } from "./newapi.js";

/**
 * OD account shared concurrency cap (Kyle: 1 OD account = 20 concurrent).
 * All CacheDeep users share this pool on the active OD channel.
 */
export const OD_ACCOUNT_CONCURRENCY_LIMIT = Number(
  process.env.CD_OD_ACCOUNT_CONCURRENCY_LIMIT ||
    process.env.CD_OD_PLAN_CONCURRENCY_HINT ||
    20
);

/** @deprecated use OD_ACCOUNT_CONCURRENCY_LIMIT */
export const OD_PLAN_CONCURRENCY_HINT = OD_ACCOUNT_CONCURRENCY_LIMIT;

function routingBase() {
  return (
    process.env.CD_ROUTING_PROXY_URL ||
    process.env.CD_ROUTE_URL ||
    "http://127.0.0.1:8788"
  ).replace(/\/$/, "");
}

function caddyProbeUrl() {
  return (
    process.env.CD_CADDY_PROBE_URL ||
    // Docker bridge gateway on new-api network (host-published :80)
    "http://172.18.0.1:80/"
  );
}

function caddyProbeHost() {
  return process.env.CD_CADDY_PROBE_HOST || "cachedeep.com";
}

/**
 * Classify load against the OD shared-account concurrency cap (default 20).
 * @param {number} active
 * @param {number} limit
 * @param {{ softWaiting?: number }} [opts]
 */
export function classifyConcurrency(active, limit, opts = {}) {
  const m = Number(limit) || 0;
  const softWaiting = Number(opts.softWaiting) || 0;
  if (m <= 0) {
    return { level: "unknown", label: "未設定 OD 並行上限", ratio: null };
  }
  const ratio = active / m;
  if (active >= m) {
    return {
      level: "at_cap",
      label: "已達 OD 帳號並行上限（共享 20）",
      ratio,
    };
  }
  // Soft-admit queue means we are already shedding before OD 20 — still flag near/at pressure
  if (softWaiting > 0 && ratio >= 0.75) {
    return {
      level: "at_cap",
      label: "接近 OD 上限（閘道已排隊）",
      ratio,
    };
  }
  if (softWaiting > 0 || ratio >= 0.75) {
    return {
      level: "near",
      label: softWaiting > 0 ? "接近上限（閘道排隊中）" : "接近 OD 並行上限",
      ratio,
    };
  }
  return { level: "ok", label: "正常", ratio };
}

async function timedFetch(url, { timeoutMs = 5000, headers = {} } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });
    return {
      ok: res.status >= 200 && res.status < 400,
      status: res.status,
      ms: Date.now() - started,
      res,
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error: String(e?.message || e).slice(0, 160),
      res: null,
    };
  }
}

/**
 * Probe one service → { name, ok, state, ms, detail? }
 */
async function probeRouting() {
  const hit = await timedFetch(`${routingBase()}/health`);
  if (!hit.ok || !hit.res) {
    return {
      name: "routing",
      label: "routing-proxy",
      ok: false,
      state: "down",
      ms: hit.ms,
      detail: hit.error || `http_${hit.status}`,
      inflight: null,
      health: null,
    };
  }
  const json = await hit.res.json().catch(() => null);
  const healthy = Boolean(json?.ok && json?.service === "routing-proxy");
  return {
    name: "routing",
    label: "routing-proxy",
    ok: healthy,
    state: healthy ? "ok" : "degraded",
    ms: hit.ms,
    detail: healthy ? null : "unexpected_health_shape",
    inflight: json?.inflight || null,
    health: json
      ? {
          public_model: json.public_model,
          soft_map_cf_edge: json.soft_map_cf_edge,
          upstream: json.upstream,
        }
      : null,
  };
}

async function probeNewApi() {
  const hit = await timedFetch(`${newApiBase()}/api/status`);
  if (!hit.ok || !hit.res) {
    return {
      name: "new_api",
      label: "new-api",
      ok: false,
      state: "down",
      ms: hit.ms,
      detail: hit.error || `http_${hit.status}`,
    };
  }
  const json = await hit.res.json().catch(() => null);
  const healthy = Boolean(json && json.data);
  return {
    name: "new_api",
    label: "new-api",
    ok: healthy,
    state: healthy ? (hit.ms >= 2500 ? "degraded" : "ok") : "degraded",
    ms: hit.ms,
    detail: healthy ? null : "missing_data",
  };
}

/**
 * Probe Caddy with an explicit Host header.
 * Node fetch/undici forbids overriding Host — use http.request so vhost matches.
 */
function probeCaddyHttp({ timeoutMs = 5000 } = {}) {
  const raw = caddyProbeUrl();
  let u;
  try {
    u = new URL(raw);
  } catch {
    return Promise.resolve({
      ok: false,
      status: 0,
      ms: 0,
      error: "bad_caddy_probe_url",
    });
  }
  const hostHeader = caddyProbeHost();
  const lib = u.protocol === "https:" ? https : http;
  const started = Date.now();
  return new Promise((resolve) => {
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: "GET",
        headers: {
          Host: hostHeader,
          Accept: "*/*",
          Connection: "close",
        },
        timeout: timeoutMs,
        // Don't follow redirects — 308/301 still means Caddy answered.
      },
      (res) => {
        res.resume();
        const status = res.statusCode || 0;
        resolve({
          ok: status >= 200 && status < 400,
          status,
          ms: Date.now() - started,
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({
        ok: false,
        status: 0,
        ms: Date.now() - started,
        error: "timeout",
      });
    });
    req.on("error", (e) => {
      resolve({
        ok: false,
        status: 0,
        ms: Date.now() - started,
        error: String(e?.message || e).slice(0, 160),
      });
    });
    req.end();
  });
}

async function probeCaddy() {
  const hit = await probeCaddyHttp();
  return {
    name: "caddy",
    label: "caddy",
    ok: hit.ok,
    state: hit.ok ? "ok" : "down",
    ms: hit.ms,
    detail: hit.ok
      ? `http_${hit.status}`
      : hit.error || `http_${hit.status}`,
  };
}

function probeOpcpaySelf() {
  return {
    name: "opcpay",
    label: "opcpay-sidecar",
    ok: true,
    state: "ok",
    ms: 0,
    detail: "self",
  };
}

function upstreamChannelsStatusPath() {
  return (
    process.env.CD_UPSTREAM_CHANNELS_STATUS ||
    "/opt/cachedeep/config/upstream-channels-status.json"
  );
}

/**
 * Key-free upstream channel snapshot (API-235). Written by od-channels-status.json.sh.
 * Provider-agnostic shape for future non-OD channels.
 */
/** Explicit bad state/level wins over New API status=1 (enabled-but-exhausted). */
export function channelIsBad(c) {
  return (
    c?.state === "exhausted" ||
    c?.state === "disabled" ||
    c?.level === "down" ||
    Number(c?.status) === 2 ||
    Number(c?.status) === 3
  );
}

/** Active only when not bad; status=1 alone counts only with no contradictory state. */
export function channelIsActive(c) {
  if (!c || channelIsBad(c)) return false;
  if (c.state === "active" || c.level === "ok") return true;
  return c.state == null && c.level == null && Number(c.status) === 1;
}

/**
 * Derive upstream level without treating "missing summary" as down.
 * Incomplete snapshots → unknown; only known zero-active inventories → down.
 */
export function deriveUpstreamLevel(j) {
  if (!j || typeof j !== "object") return "unknown";
  if (j.level) return String(j.level);
  const channels = Array.isArray(j.channels) ? j.channels : [];
  if (channels.length) {
    const activeN = channels.filter(channelIsActive).length;
    if (activeN > 0) return "ok";
    const knownBad = channels.every(channelIsBad);
    return knownBad ? "down" : "unknown";
  }
  // Missing active must stay unknown — do not coerce undefined → 0 → down.
  if (!Object.prototype.hasOwnProperty.call(j, "active") || j.active == null) {
    return "unknown";
  }
  const active = Number(j.active);
  const total = Number(j.total);
  if (Number.isFinite(active) && active > 0) return "ok";
  if (Number.isFinite(total) && total > 0 && Number.isFinite(active) && active === 0) {
    return "down";
  }
  return "unknown";
}

export function readUpstreamChannelsStatus() {
  const path = upstreamChannelsStatusPath();
  try {
    const raw = fs.readFileSync(path, "utf8");
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object") {
      return {
        ok: false,
        level: "unknown",
        label: "通道狀態檔格式錯誤",
        channels: [],
        source: path,
      };
    }
    const channels = Array.isArray(j.channels) ? j.channels : [];
    const activeFromChannels = channels.filter(channelIsActive).length;
    const hasActiveField =
      Object.prototype.hasOwnProperty.call(j, "active") &&
      j.active != null &&
      Number.isFinite(Number(j.active));
    // Keep missing active as undefined for level derivation (not coerced 0).
    const activeForLevel = hasActiveField
      ? Number(j.active)
      : channels.length
        ? activeFromChannels
        : undefined;
    const total =
      j.total != null && Number.isFinite(Number(j.total))
        ? Number(j.total)
        : channels.length || 0;
    const levelPayload = { ...j, total, channels };
    if (activeForLevel !== undefined) levelPayload.active = activeForLevel;
    else delete levelPayload.active;
    return {
      ok: Boolean(j.ok !== false),
      at: j.at || null,
      active: activeForLevel ?? 0,
      exhausted: Number(j.exhausted) || 0,
      total,
      level: deriveUpstreamLevel(levelPayload),
      label: j.label || "—",
      note: j.note || null,
      channels,
      source: j.source || path,
    };
  } catch (e) {
    return {
      ok: false,
      level: "unknown",
      label: "尚未產生通道狀態快照",
      note: String(e?.message || e).slice(0, 120),
      channels: [],
      source: path,
    };
  }
}

/**
 * Build admin detectors payload (admin-auth required by caller).
 */
export async function buildAdminDetectors() {
  const at = new Date().toISOString();
  const [routing, newApi, caddy] = await Promise.all([
    probeRouting(),
    probeNewApi(),
    probeCaddy(),
  ]);
  const opcpay = probeOpcpaySelf();
  const upstream_channels = readUpstreamChannelsStatus();

  const inflight = routing.inflight;
  const hasInflight =
    Boolean(inflight) &&
    inflight.active != null &&
    Number.isFinite(Number(inflight.active));
  const active = hasInflight ? Number(inflight.active) : null;
  const softMax = hasInflight ? Number(inflight.max) || 0 : null;
  const waiting = hasInflight ? Number(inflight.waiting) || 0 : null;
  // Primary cap: OD 1-account shared concurrency = 20 (not soft-admit 16).
  const limit = OD_ACCOUNT_CONCURRENCY_LIMIT;
  const classified = hasInflight
    ? classifyConcurrency(active, limit, { softWaiting: waiting })
    : {
        level: "unknown",
        label: routing.ok
          ? "routing 未回報 inflight"
          : "routing 不可達 — 並行未知",
        ratio: null,
      };

  const services = [routing, newApi, opcpay, caddy].map(
    ({ name, label, ok, state, ms, detail }) => ({
      name,
      label,
      ok,
      state,
      ms,
      ...(detail ? { detail } : {}),
    })
  );

  const down = services.filter((s) => s.state === "down").length;
  const degraded = services.filter((s) => s.state === "degraded").length;
  let overall = "ok";
  // Only known upstream-down (not unknown / missing snapshot) can mark overall down.
  if (down > 0 || upstream_channels.level === "down") overall = "down";
  else if (degraded > 0) overall = "degraded";

  return {
    ok: true,
    at,
    concurrency: {
      active,
      waiting,
      /** OD shared-account cap (primary). */
      max: limit,
      limit,
      soft_admit_max: softMax,
      wait_ms: hasInflight ? inflight.wait_ms ?? null : null,
      queue_max: hasInflight ? inflight.queue_max ?? null : null,
      ratio: classified.ratio,
      level: classified.level,
      label: classified.label,
      od_plan_hint: limit,
      od_account_limit: limit,
      source: hasInflight
        ? "routing-proxy.inflight.active vs OD account limit 20"
        : "unavailable",
      note: hasInflight
        ? "上限 = OD 單帳號共享並行 20（全站用戶共用）。閘道軟門檻 CD_MAX_INFLIGHT 僅作保護，不取代 OD 上限。"
        : "無法讀取 routing inflight — 不以 0/20 假裝正常。",
    },
    /** API-235: which upstream accounts/channels are active vs exhausted */
    upstream_channels,
    server: {
      overall,
      services,
    },
  };
}
