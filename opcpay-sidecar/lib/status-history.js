/**
 * Public model-gateway status history (day segments + uptime %).
 * Persists probe JSONL under /opt/cachedeep/data/status-history/.
 * Public model only: deepseek-v4.1-flash (never eco).
 */
import fs from "node:fs";
import path from "node:path";
import { newApiBase } from "./newapi.js";

export const PUBLIC_MODEL = "deepseek-v4.1-flash";
export const DEFAULT_DAYS = 90;
const DEGRADED_MS = 2500;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

let timer = null;
let probing = false;
let lastProbe = null;

export function historyDir() {
  return (
    process.env.CD_STATUS_HISTORY_DIR ||
    "/opt/cachedeep/data/status-history"
  );
}

function probesPath() {
  return path.join(historyDir(), "probes.jsonl");
}

function ensureDir() {
  fs.mkdirSync(historyDir(), { recursive: true });
}

/** Calendar day in Asia/Hong_Kong (matches sidecar TZ). */
export function dayKey(ms = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

function routingBase() {
  return (
    process.env.CD_ROUTING_PROXY_URL ||
    process.env.CD_ROUTE_URL ||
    "http://127.0.0.1:8788"
  ).replace(/\/$/, "");
}

/**
 * Classify a single probe sample.
 * @returns {'ok'|'degraded'|'down'}
 */
export function classifySample({ gatewayOk, statusOk, completionOk, ms }) {
  if (completionOk === false) return "down";
  if (!gatewayOk && !statusOk) return "down";
  if (!gatewayOk || !statusOk) return "degraded";
  if (typeof ms === "number" && ms >= DEGRADED_MS) return "degraded";
  return "ok";
}

/**
 * Live probe of public model gateway (routing proxy + New API status).
 * Does not call chat completions; no secrets logged.
 */
export async function probeModelGateway() {
  const started = Date.now();
  let gatewayOk = false;
  let statusOk = false;
  let completionOk = false;
  let gatewayMs = null;
  let statusMs = null;
  let completionMs = null;
  let error = null;

  const gwStarted = Date.now();
  try {
    const res = await fetch(`${routingBase()}/health`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    gatewayMs = Date.now() - gwStarted;
    if (res.ok) {
      const json = await res.json().catch(() => null);
      gatewayOk = Boolean(
        json?.ok &&
          (!json.public_model || json.public_model === PUBLIC_MODEL)
      );
    }
  } catch (e) {
    gatewayMs = Date.now() - gwStarted;
    error = String(e.message || e);
  }

  const stStarted = Date.now();
  try {
    const res = await fetch(`${newApiBase()}/api/status`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    statusMs = Date.now() - stStarted;
    if (res.ok) {
      const json = await res.json().catch(() => null);
      statusOk = Boolean(json && json.data);
    }
  } catch (e) {
    statusMs = Date.now() - stStarted;
    error = error || String(e.message || e);
  }

  const probeKey = String(process.env.CD_STATUS_PROBE_KEY || "").trim();
  const cpStarted = Date.now();
  if (!probeKey) {
    completionOk = false;
    error = error || "probe_key_missing";
  } else {
    try {
      const res = await fetch(`${routingBase()}/v1/chat/completions`, {
        method: "POST",
        cache: "no-store",
        headers: {
          Authorization: "Bearer " + probeKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: PUBLIC_MODEL,
          messages: [{ role: "user", content: "Reply with exactly: pong" }],
          max_tokens: 64,
          stream: false,
        }),
        signal: AbortSignal.timeout(20000),
      });
      completionMs = Date.now() - cpStarted;
      const json = await res.json().catch(() => null);
      const msg = json?.choices?.[0]?.message || {};
      const content = String(msg.content || msg.reasoning_content || "").trim();
      const model = json?.model || "";
      completionOk = Boolean(
        res.ok &&
          Array.isArray(json?.choices) &&
          json.choices.length > 0 &&
          content &&
          (!model || model === PUBLIC_MODEL)
      );
      if (!completionOk) {
        error = error || ("completion_http_" + res.status);
      }
    } catch (e) {
      completionMs = Date.now() - cpStarted;
      completionOk = false;
      error = error || String(e.message || e);
    }
  }

  const ms = completionMs || Math.max(gatewayMs || 0, statusMs || 0) || Date.now() - started;
  const state = classifySample({ gatewayOk, statusOk, completionOk, ms });
  const sample = {
    at: new Date().toISOString(),
    day: dayKey(),
    model: PUBLIC_MODEL,
    state,
    ms,
    gateway_ok: gatewayOk,
    status_ok: statusOk,
    completion_ok: completionOk,
    source: "sidecar",
    ...(error ? { error: String(error).slice(0, 120) } : {}),
  };
  return sample;
}

export function appendProbe(sample) {
  ensureDir();
  const line = JSON.stringify(sample) + "\n";
  fs.appendFileSync(probesPath(), line, "utf8");
  lastProbe = sample;
  return sample;
}

/**
 * Read recent probe lines (tail-friendly for modest files).
 * @param {number} [maxLines]
 */
export function readProbes(maxLines = 50_000) {
  const file = probesPath();
  if (!fs.existsSync(file)) return [];
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const lines = text.split("\n").filter(Boolean);
  const slice = lines.length > maxLines ? lines.slice(-maxLines) : lines;
  const out = [];
  for (const line of slice) {
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip corrupt */
    }
  }
  return out;
}

const STATE_RANK = { none: 0, ok: 1, degraded: 2, down: 3 };

/**
 * Worst state wins for a calendar day (DeepSeek-style day cell).
 * @param {Array<{state:string}>} samples
 */
export function dayStateFromSamples(samples) {
  if (!samples.length) return "none";
  let worst = "ok";
  for (const s of samples) {
    const st = s.state || "none";
    if ((STATE_RANK[st] || 0) > (STATE_RANK[worst] || 0)) worst = st;
  }
  return worst;
}

function listDayKeys(days, endMs = Date.now()) {
  const keys = [];
  // Walk calendar days in HK by noon UTC offsets is fragile; step 24h from end day.
  const endDay = dayKey(endMs);
  let cursor = new Date(`${endDay}T12:00:00+08:00`).getTime();
  for (let i = 0; i < days; i++) {
    keys.unshift(dayKey(cursor));
    cursor -= 24 * 60 * 60 * 1000;
  }
  return keys;
}

/**
 * Build public history payload for the status page.
 * @param {{ days?: number }} [opts]
 */
export function buildHistory(opts = {}) {
  const days = Math.min(
    365,
    Math.max(1, Number(opts.days) || DEFAULT_DAYS)
  );
  const probes = readProbes();
  const byDay = new Map();
  for (const p of probes) {
    if (p.model && p.model !== PUBLIC_MODEL) continue;
    const d = p.day || dayKey(Date.parse(p.at) || Date.now());
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(p);
  }

  const keys = listDayKeys(days);
  const segments = keys.map((date) => {
    const samples = byDay.get(date) || [];
    const state = dayStateFromSamples(samples);
    return {
      date,
      state,
      samples: samples.length,
      last_ms:
        samples.length > 0
          ? samples[samples.length - 1].ms ?? null
          : null,
    };
  });

  const withData = segments.filter((s) => s.state !== "none");
  let uptimePct = null;
  if (withData.length) {
    let score = 0;
    for (const s of withData) {
      if (s.state === "ok") score += 1;
      else if (s.state === "degraded") score += 0.5;
    }
    uptimePct = Math.round((score / withData.length) * 10000) / 100;
  }

  const today = segments[segments.length - 1];
  const latest = lastProbe || (probes.length ? probes[probes.length - 1] : null);
  let overall = "none";
  if (latest) overall = latest.state;
  else if (today && today.state !== "none") overall = today.state;

  const rangeStart = keys[0];
  const rangeEnd = keys[keys.length - 1];

  return {
    ok: true,
    model: PUBLIC_MODEL,
    meta: "模型服務",
    days,
    range: { start: rangeStart, end: rangeEnd },
    overall,
    uptime_pct: uptimePct,
    has_history: withData.length > 0,
    segments,
    latest: latest
      ? {
          at: latest.at,
          state: latest.state,
          ms: latest.ms,
          source: latest.source || "sidecar",
        }
      : null,
  };
}


function alertStatePath() {
  return path.join(historyDir(), "alert-state.json");
}

async function maybeAlert(sample) {
  const to = String(process.env.CD_STATUS_ALERT_TO || "").trim();
  const key = String(process.env.RESEND_API_KEY || "").trim();
  if (!to || !sample) return;
  let prev = "ok";
  try {
    prev = JSON.parse(fs.readFileSync(alertStatePath(), "utf8")).state || "ok";
  } catch {}
  const next = sample.state === "ok" ? "ok" : "down";
  if (prev === next) return;
  fs.writeFileSync(alertStatePath(), JSON.stringify({ state: next, at: sample.at }));
  if (!key) return;
  const down = next === "down";
  const subject = down
    ? "CacheDeep 中斷：deepseek-v4.1-flash 探測失敗"
    : "CacheDeep 恢復：deepseek-v4.1-flash 探測恢復";
  const body = [
    down ? "公開模型即時探測失敗。" : "公開模型即時探測已恢復。",
    "時間：" + sample.at,
    "狀態：" + sample.state,
    "耗時：" + sample.ms + "ms",
    sample.error ? "原因：" + sample.error : "",
    "狀態頁：https://cachedeep.com/status/",
  ].filter(Boolean).join("\n");
  const from = process.env.RESEND_FROM || "CacheDeep <noreply@cachedeep.com>";
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text: body }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "status_alert_failed", error: String(e.message || e).slice(0, 120) }));
  }
}

export async function runAndRecordProbe(source = "sidecar") {
  if (probing) {
    return { busy: true, sample: lastProbe, history: buildHistory() };
  }
  probing = true;
  try {
    const sample = await probeModelGateway();
    sample.source = source;
    appendProbe(sample);
    await maybeAlert(sample);
    return { busy: false, sample, history: buildHistory() };
  } finally {
    probing = false;
  }
}

/** Cache live_check probes so anonymous status-page spam does not hammer upstream. */
const LIVE_PROBE_CACHE_MS = Math.max(
  5_000,
  Number(process.env.CD_STATUS_PROBE_CACHE_MS || 30_000)
);
let liveProbeCacheAt = 0;
let liveProbeCacheResult = null;

/**
 * Rate-limit callers separately; this only caches the upstream work.
 * Cron probes still use runAndRecordProbe directly (always fresh).
 */
export async function runCachedLiveProbe(source = "live_check") {
  const now = Date.now();
  if (
    liveProbeCacheResult &&
    now - liveProbeCacheAt < LIVE_PROBE_CACHE_MS &&
    liveProbeCacheResult.sample
  ) {
    return {
      busy: false,
      cached: true,
      cache_age_ms: now - liveProbeCacheAt,
      sample: liveProbeCacheResult.sample,
      history: buildHistory(),
    };
  }
  const result = await runAndRecordProbe(source);
  if (!result.busy && result.sample) {
    liveProbeCacheAt = Date.now();
    liveProbeCacheResult = result;
  }
  return { ...result, cached: false, cache_age_ms: 0 };
}

export function getLastProbe() {
  return lastProbe;
}

export function startStatusHistoryJob(intervalMs = DEFAULT_INTERVAL_MS) {
  if (timer) return;
  const ms = Math.max(60_000, Number(intervalMs) || DEFAULT_INTERVAL_MS);
  const tick = () => {
    runAndRecordProbe("cron").catch((e) => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "status_history_probe_failed",
          error: String(e.message || e).slice(0, 160),
        })
      );
    });
  };
  // First probe shortly after boot so empty history fills quickly.
  setTimeout(tick, 8_000);
  timer = setInterval(tick, ms);
  if (typeof timer.unref === "function") timer.unref();
}

export function getStatusHistoryJobStatus() {
  return {
    running: Boolean(timer),
    last_probe: lastProbe,
  };
}
