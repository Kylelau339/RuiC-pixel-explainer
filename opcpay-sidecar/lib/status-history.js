/**
 * Public model-gateway status history (day segments + uptime %).
 * Persists probe JSONL under /opt/cachedeep/data/status-history/.
 * Public models: deepseek-v4.1-flash (never eco) and kimi-k3.2-flash.
 * Kimi has its own probe file and alert state.
 */
import fs from "node:fs";
import path from "node:path";
import { newApiBase } from "./newapi.js";

export const PUBLIC_MODEL = "deepseek-v4.1-flash";
export const KIMI_MODEL = "kimi-k3.2-flash";
export const DEFAULT_DAYS = 90;
export const KIMI_DEGRADED_MS = 45_000;
export const KIMI_TIMEOUT_MS = 60_000;
const KIMI_INTERVAL_MS = 15 * 60 * 1000;
const KIMI_RECHECK_MS = 60 * 1000;
const KIMI_LIVE_MIN_AGE_MS = 5 * 60 * 1000;
const DEGRADED_MS = 2500;
export const PROBE_INTERVALS_MS = Object.freeze({
  10: 10 * 60 * 1000,
  60: 60 * 60 * 1000,
});
const DEFAULT_INTERVAL_MS = PROBE_INTERVALS_MS[10];

let timer = null;
let bootTimer = null;
let probing = false;
let lastProbe = null;
let kimiProbing = null;
let lastKimiProbe = null;
const downStreak = new Map();
let kimiSkippedAt = 0;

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
export function classifySample({ gatewayOk, statusOk, completionOk, ms, degradedMs = DEGRADED_MS }) {
  if (completionOk === false) return "down";
  if (!gatewayOk && !statusOk) return "down";
  if (!gatewayOk || !statusOk) return "degraded";
  if (typeof ms === "number" && ms >= degradedMs) return "degraded";
  return "ok";
}

/**
 * Live probe of public model gateway (routing proxy + New API status).
 * Does not call chat completions; no secrets logged.
 */
export async function probeModelGateway(probeModel = PUBLIC_MODEL) {
  const isKimi = probeModel === KIMI_MODEL;
  const started = Date.now();
  let gatewayOk = false;
  let statusOk = false;
  let completionOk = false;
  let gatewayMs = null;
  let statusMs = null;
  let completionMs = null;
  let error = null;
  let legacyGateway = false;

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
      legacyGateway = isKimi && Boolean(json?.ok) && !(Array.isArray(json.public_models) && json.public_models.includes(KIMI_MODEL));
      gatewayOk = Boolean(
        json?.ok &&
          (isKimi
            ? Array.isArray(json.public_models) && json.public_models.includes(KIMI_MODEL)
            : !json.public_model || json.public_model === PUBLIC_MODEL)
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
  if (legacyGateway) {
    // An older proxy would route Kimi to DeepSeek and bill it as DeepSeek.
    completionOk = false;
    error = "kimi_gateway_unavailable";
  } else if (!probeKey) {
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
          model: probeModel,
          messages: [{ role: "user", content: "Reply with exactly: pong" }],
          max_tokens: 64,
          stream: false,
        }),
        signal: AbortSignal.timeout(isKimi ? KIMI_TIMEOUT_MS : 20000),
      });
      completionMs = Date.now() - cpStarted;
      const json = await res.json().catch(() => null);
      const msg = json?.choices?.[0]?.message || {};
      const content = String(
        msg.content || msg.reasoning_content || (isKimi ? msg.reasoning : "") || ""
      ).trim();
      const model = json?.model || "";
      completionOk = Boolean(
        res.ok &&
          Array.isArray(json?.choices) &&
          json.choices.length > 0 &&
          content &&
          (isKimi ? model === KIMI_MODEL : !model || model === PUBLIC_MODEL)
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
  const state = classifySample({
    gatewayOk,
    statusOk,
    completionOk,
    ms,
    degradedMs: isKimi ? KIMI_DEGRADED_MS : DEGRADED_MS,
  });
  const sample = {
    at: new Date().toISOString(),
    day: dayKey(),
    model: probeModel,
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

const DAY_MS = 24 * 60 * 60 * 1000;
const RAW_PROBE_DAYS = 32;
const MAX_HISTORY_DAYS = 365;
const prunedAt = new Map();

/** Keeps raw samples for the console's 30-day view and one summary per older day. */
export function pruneProbes(file, now = Date.now()) {
  prunedAt.set(file, now);
  const rows = readProbes(Infinity, file);
  const rawFrom = dayKey(now - RAW_PROBE_DAYS * DAY_MS);
  const keepFrom = dayKey(now - MAX_HISTORY_DAYS * DAY_MS);
  const dayOf = (p) => p.day || dayKey(Date.parse(p.at) || now);
  if (!rows.some((p) => dayOf(p) < keepFrom || (dayOf(p) < rawFrom && p.samples == null))) return false;
  const old = new Map();
  const recent = [];
  for (const p of rows) {
    const d = dayOf(p);
    if (d < keepFrom) continue;
    if (d >= rawFrom) { recent.push(p); continue; }
    const key = `${p.model || ""}|${d}`;
    const prev = old.get(key);
    const c = sampleCounts(p);
    old.set(key, prev
      ? (() => {
          const pc = sampleCounts(prev);
          const merged = {
            ...prev,
            at: p.at,
            ms: p.ms,
            samples: pc.total + c.total,
            ok_samples: pc.ok + c.ok,
            degraded_samples: pc.degraded + c.degraded,
            down_samples: pc.down + c.down,
          };
          merged.state = dayStateFromSamples([merged]);
          return merged;
        })()
      : {
          at: p.at,
          day: d,
          model: p.model,
          state: p.state,
          ms: p.ms,
          samples: c.total || 1,
          ok_samples: c.ok,
          degraded_samples: c.degraded,
          down_samples: c.down,
        });
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, [...old.values(), ...recent].map((p) => JSON.stringify(p) + "\n").join(""), "utf8");
  fs.renameSync(tmp, file);
  return true;
}

function writeProbe(file, sample) {
  ensureDir();
  fs.appendFileSync(file, JSON.stringify(sample) + "\n", "utf8");
  historyCache.clear();
  if (Date.now() - (prunedAt.get(file) || 0) > 6 * 60 * 60 * 1000) {
    try { pruneProbes(file); } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "status_history_prune_failed", error: String(e.message || e).slice(0, 120) }));
    }
  }
}

export function appendProbe(sample) {
  writeProbe(probesPath(), sample);
  lastProbe = sample;
  return sample;
}

/**
 * Read recent probe lines (tail-friendly for modest files).
 * @param {number} [maxLines]
 */
export function readProbes(maxLines = 50_000, file = probesPath()) {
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

function sampleCounts(s) {
  const n = Math.max(1, Number(s?.samples) || 1);
  if (s?.ok_samples != null || s?.degraded_samples != null || s?.down_samples != null) {
    const ok = Math.max(0, Number(s.ok_samples) || 0);
    const degraded = Math.max(0, Number(s.degraded_samples) || 0);
    const down = Math.max(0, Number(s.down_samples) || 0);
    const total = ok + degraded + down;
    return { ok, degraded, down, total };
  }
  const st = s?.state || "none";
  if (st === "ok") return { ok: n, degraded: 0, down: 0, total: n };
  if (st === "degraded") return { ok: 0, degraded: n, down: 0, total: n };
  if (st === "down") return { ok: 0, degraded: 0, down: n, total: n };
  return { ok: 0, degraded: 0, down: 0, total: 0 };
}

/**
 * Honest sample-weighted day classification:
 * - "down" if >= 50% of samples are down (real outage)
 * - "degraded" if >= 15% of samples are down or degraded (noticeable instability)
 * - "ok" otherwise
 * Handles both raw probe rows and aggregated summary rows (with `samples` / `*_samples`).
 * @param {Array<{state:string, samples?:number, ok_samples?:number, degraded_samples?:number, down_samples?:number}>} samples
 */
export function dayStateFromSamples(samples) {
  if (!samples.length) return "none";
  let degraded = 0;
  let down = 0;
  let total = 0;
  for (const s of samples) {
    const c = sampleCounts(s);
    degraded += c.degraded;
    down += c.down;
    total += c.total;
  }
  if (!total) return "none";
  if (down / total >= 0.5) return "down";
  if ((down + degraded) / total >= 0.15) return "degraded";
  return "ok";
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
const historyCache = new Map();
const HISTORY_CACHE_MS = 30_000;

export function buildHistory(opts = {}) {
  const days = Math.floor(Math.min(MAX_HISTORY_DAYS, Math.max(1, Number(opts.days) || DEFAULT_DAYS)));
  const now = Date.now();
  let hit = historyCache.get(days);
  if (!hit || now - hit.at >= HISTORY_CACHE_MS) {
    const primary = buildModelHistory(PUBLIC_MODEL, readProbes(100_000), lastProbe, days);
    const kimi = buildModelHistory(KIMI_MODEL, readProbes(100_000, kimiProbesPath()), lastKimiProbe, days);
    hit = { at: now, value: { ...primary, models: [primary, kimi] } };
    if (historyCache.size >= 16) historyCache.delete(historyCache.keys().next().value);
    historyCache.set(days, hit);
  }
  return {
    ...hit.value,
    kimi_pending: Boolean(kimiProbing),
    interval_minutes: readProbeIntervalMinutes(),
    interval_ms: readProbeIntervalMs(),
  };
}

function schedulePath() {
  return path.join(historyDir(), "probe-schedule.json");
}

export function readProbeIntervalMinutes() {
  try {
    const n = Number(JSON.parse(fs.readFileSync(schedulePath(), "utf8")).intervalMinutes);
    if (n === 10 || n === 60) return n;
  } catch {}
  return 10;
}

export function readProbeIntervalMs() {
  return PROBE_INTERVALS_MS[readProbeIntervalMinutes()];
}

export function setProbeIntervalMinutes(minutes) {
  const n = Number(minutes);
  if (n !== 10 && n !== 60) {
    const err = new Error("interval_invalid");
    err.status = 400;
    throw err;
  }
  if (n === readProbeIntervalMinutes() && timer) {
    return { interval_minutes: n, interval_ms: PROBE_INTERVALS_MS[n] };
  }
  ensureDir();
  const tmp = `${schedulePath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ intervalMinutes: n, updatedAt: new Date().toISOString() }) + "\n", "utf8");
  fs.renameSync(tmp, schedulePath());
  historyCache.clear();
  if (timer) restartStatusHistoryJob();
  return { interval_minutes: n, interval_ms: PROBE_INTERVALS_MS[n] };
}

function buildModelHistory(model, probes, last, days) {
  const byDay = new Map();
  for (const p of probes) {
    if (p.model && p.model !== model) continue;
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
      samples: samples.reduce((n, s) => n + (Number(s.samples) || 1), 0),
      last_ms:
        samples.length > 0
          ? samples[samples.length - 1].ms ?? null
          : null,
    };
  });

  const withData = segments.filter((s) => s.state !== "none");
  let uptimePct = null;
  let weightedScore = 0;
  let totalSamples = 0;
  for (const date of keys) {
    for (const s of byDay.get(date) || []) {
      const c = sampleCounts(s);
      weightedScore += c.ok + c.degraded * 0.5;
      totalSamples += c.total;
    }
  }
  if (totalSamples > 0) {
    uptimePct = Math.round((weightedScore / totalSamples) * 10000) / 100;
  }

  const today = segments[segments.length - 1];
  const latest = last || (probes.length ? probes[probes.length - 1] : null);
  let overall = "none";
  if (latest) overall = latest.state;
  else if (today && today.state !== "none") overall = today.state;

  const rangeStart = keys[0];
  const rangeEnd = keys[keys.length - 1];

  return {
    ok: true,
    model,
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
          completion_ok: typeof latest.completion_ok === "boolean" ? latest.completion_ok : null,
          gateway_ok: typeof latest.gateway_ok === "boolean" ? latest.gateway_ok : null,
          status_ok: typeof latest.status_ok === "boolean" ? latest.status_ok : null,
        }
      : null,
  };
}


function alertStatePath(model = PUBLIC_MODEL) {
  return path.join(
    historyDir(),
    model === KIMI_MODEL ? "alert-state-kimi.json" : "alert-state.json"
  );
}

async function maybeAlert(sample) {
  const to = String(process.env.CD_STATUS_ALERT_TO || "").trim();
  const key = String(process.env.RESEND_API_KEY || "").trim();
  if (!to || !sample) return;
  const model = sample.model === KIMI_MODEL ? KIMI_MODEL : PUBLIC_MODEL;
  let prev = "ok";
  try {
    prev = JSON.parse(fs.readFileSync(alertStatePath(model), "utf8")).state || "ok";
  } catch {}
  let next = "ok";
  if (sample.state === "down") {
    const streak = (downStreak.get(model) || 0) + 1;
    downStreak.set(model, streak);
    next = streak >= 2 ? "down" : prev;
  } else if (sample.state === "degraded") {
    downStreak.set(model, 0);
    next = prev;
  } else downStreak.set(model, 0);
  if (prev === next) return;
  const save = () => fs.writeFileSync(alertStatePath(model), JSON.stringify({ state: next, at: sample.at }));
  if (!key) return save();
  const down = next === "down";
  const subject = down
    ? `CacheDeep 中斷：${model} 探測失敗`
    : `CacheDeep 恢復：${model} 探測恢復`;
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
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text: body }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`resend_${res.status}`);
    save();
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "status_alert_failed", error: String(e.message || e).slice(0, 120) }));
  }
}

function kimiProbesPath() {
  return path.join(historyDir(), "probes-kimi.jsonl");
}

function latestKimiProbe() {
  if (lastKimiProbe) return lastKimiProbe;
  const probes = readProbes(1, kimiProbesPath());
  lastKimiProbe = probes[probes.length - 1] || null;
  return lastKimiProbe;
}

/**
 * Kimi probes run at most every 15 minutes while healthy, recheck after a
 * minute while failing, and a live check refreshes only after 5 minutes.
 */
export function kimiProbeDue(source, now = Date.now()) {
  if (kimiSkippedAt && now - kimiSkippedAt < KIMI_INTERVAL_MS) return false;
  const last = latestKimiProbe();
  if (!last) return true;
  // Cron ticks land a few seconds before the previous sample's age reaches a
  // whole interval, so give them some slack.
  const age = now - (Date.parse(last.at) || 0) + (source === "cron" ? 30_000 : 0);
  const interval = Math.max(
    KIMI_RECHECK_MS,
    Number(process.env.CD_STATUS_KIMI_PROBE_INTERVAL_MS || KIMI_INTERVAL_MS) || KIMI_INTERVAL_MS
  );
  if (last.state === "down") return age >= KIMI_RECHECK_MS;
  if (source === "live_check") return age >= Math.min(interval, KIMI_LIVE_MIN_AGE_MS);
  return age >= interval;
}

export function runKimiProbeIfDue(source = "sidecar") {
  if (kimiProbing) return kimiProbing;
  if (!kimiProbeDue(source)) return Promise.resolve(latestKimiProbe());
  kimiProbing = (async () => {
    const sample = await probeModelGateway(KIMI_MODEL);
    if (sample.error === "kimi_gateway_unavailable") {
      kimiSkippedAt = Date.now();
      return latestKimiProbe();
    }
    kimiSkippedAt = 0;
    sample.source = source;
    writeProbe(kimiProbesPath(), sample);
    lastKimiProbe = sample;
    await maybeAlert(sample);
    return sample;
  })().finally(() => {
    kimiProbing = null;
  });
  return kimiProbing;
}

/** Force an immediate Kimi probe for operator diagnostics (bypasses due interval). */
export function runKimiProbeNow(source = "admin") {
  if (kimiProbing) return kimiProbing;
  kimiProbing = (async () => {
    const sample = await probeModelGateway(KIMI_MODEL);
    if (sample.error === "kimi_gateway_unavailable") {
      kimiSkippedAt = Date.now();
      return { ok: false, error: sample.error, sample };
    }
    kimiSkippedAt = 0;
    sample.source = source;
    writeProbe(kimiProbesPath(), sample);
    lastKimiProbe = sample;
    await maybeAlert(sample);
    return { ok: true, sample };
  })().finally(() => {
    kimiProbing = null;
  });
  return kimiProbing;
}

export async function runAndRecordProbe(source = "sidecar") {
  if (probing) {
    return { busy: true, sample: lastProbe, history: buildHistory() };
  }
  probing = true;
  try {
    // Runs alongside DeepSeek so a slow Kimi probe never delays DeepSeek status.
    runKimiProbeIfDue(source).catch((e) => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "status_history_kimi_probe_failed",
          error: String(e.message || e).slice(0, 160),
        })
      );
    });
    const sample = await probeModelGateway();
    sample.source = source;
    appendProbe(sample);
    await maybeAlert(sample);
    // An external dead-man's switch notices when the sidecar or host stops probing.
    const beat = String(process.env.CD_STATUS_HEARTBEAT_URL || "").trim();
    if (source === "cron" && beat.startsWith("https://")) {
      fetch(beat, { signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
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

export function startStatusHistoryJob(intervalMs, { probeSoon = true } = {}) {
  if (timer) return;
  const ms = Math.max(60_000, Number(intervalMs) || readProbeIntervalMs() || DEFAULT_INTERVAL_MS);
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
  // An interval change only reschedules; it does not queue another completion.
  if (probeSoon) {
    bootTimer = setTimeout(tick, 8_000);
    if (typeof bootTimer.unref === "function") bootTimer.unref();
  }
  timer = setInterval(tick, ms);
  if (typeof timer.unref === "function") timer.unref();
}

export function restartStatusHistoryJob() {
  if (bootTimer) {
    clearTimeout(bootTimer);
    bootTimer = null;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  startStatusHistoryJob(undefined, { probeSoon: false });
}

export function getStatusHistoryJobStatus() {
  return {
    running: Boolean(timer),
    interval_minutes: readProbeIntervalMinutes(),
    interval_ms: readProbeIntervalMs(),
    last_probe: lastProbe,
    last_kimi_probe: latestKimiProbe(),
  };
}
