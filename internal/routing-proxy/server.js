/**
 * Thin reverse proxy in front of New API /v1.
 *
 * - Public model id only: deepseek-v4.1-flash
 * - text_simple → deepseek-v4.1-flash-eco (internal)
 * - text_full / vision → deepseek-v4.1-flash
 * - Strips *-eco from GET /v1/models
 * - API-168: scrub eco id from chat/stream response bodies → public flash
 * - API-170: ignore/strip client x-cd-force-pool (and x-cd-force-*); strip upstream CORS
 * - API-171: no artificial max_tokens clamp (sanitize garbage; reject only >1e9)
 * - API-172: strip OpenDesign / upstream provider traces from client responses
 * - API-174: retry on upstream 502/503/connection flaps; soft CacheDeep errors (no fake 200)
 * - API-180: long-stream survival — no Node 5m request kill; upstream keepalive;
 *   SSE idle comments; budgets sized for Cursor/agent 24h sessions (no Continue from our edge)
 * - API-181: soft resume — stream bootstrap retry before client headers; mid-stream soft
 *   close (no res.destroy); bilingual CacheDeep soft errors (ZH/EN) only when exhausted
 * - API-192: soft-map upstream CF 520–524 → CacheDeep 503 (never pass 524 through);
 *   soft in-flight admit/queue so ~20 concurrent does not stampede OD (no fake capacity)
 * - API-194: mid-stream client disconnect / EOF / idle — tighter SSE keepalives,
 *   abort upstream when client gone, clearer stream_interrupted soft errors;
 *   keep API-181 soft resume; document limits (client abort ≠ our edge)
 * - API-210: never pass upstream OD/New API wallet 402 to clients — soft-map to
 *   CacheDeep 503; New API RetryTimes handles account1→account2 failover
 * - API-228: customer Deep / pre-consume shortfall → CacheDeep 403
 *   `insufficient_quota` (never gateway 502; never soft-map as upstream OD 402/503)
 * - API-212: open SSE headers (+ early : cd-open KA) as soon as upstream is 2xx —
 *   do NOT wait for first body byte (WorkBuddy/agents ~30s response-start timeout)
 * - API-232: debug correlation `ts` + `msg` id in logs / route-mix and upstream
 *   `x-cd-msg-*` headers only. NEVER injected into messages[] (models echo it to
 *   end users); legacy `[cd-debug]` headers echoed in history are stripped
 * - API-235: proxy re-issues on upstream **account-unusable** (402/auth/quota/
 *   no-channel/5xx drain) so New API can pick the next healthy channel after
 *   auto-disable — never leave clients stuck on a dead account. Customer Deep
 *   shortfall (API-228) and client invalid-token stay non-retry.
 * - API-149: free-window 階梯 RPM + usage ledger
 *
 * Upstream pools still share one channel until Kyle splits eco/vision URLs.
 * Multi-OD / multi-upstream failover is New API channels (API-153); this proxy
 * retries New API so flaps and post-disable races can succeed on the next try.
 */

import fs from "node:fs";
import http from "node:http";
import dns from "node:dns";
import { createHash, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { decidePool } from "./lib/score.js";
import { applyPayloadLastUserDebugPrefix } from "./lib/debug-prefix.js";
import { recordRoute, snapshot, aggregateJsonlSince } from "./lib/counters.js";
import {
  checkFreeApiRpm,
  resolveFreeApiWindow,
  accountKeyFromIdentity,
  publicRpmTiers,
} from "./lib/free-api-rpm.js";
import {
  resolveRequestIdentity,
  swapRequestKey,
  tokenOwner,
  tokenQuota,
  unlimitedSiblingKey,
} from "./lib/newapi-identity.js";
import { adjustTokenQuota, tokenQuotaWritable } from "./lib/pass-token-quota.js";
import {
  addAccountTokens,
  tokensFromChatJson,
  tokensFromStreamText,
  freeApiUsageStats,
} from "./lib/free-api-usage.js";
import {
  admitPass,
  attachPassRequest,
  passBreakerState,
  passEnabled,
  pendingPassRetries,
  settlePass,
  releasePass,
  usageFromSseText,
} from "./lib/pass-bridge.js";
import {
  normalizePathname,
  isChatCompletions,
  isHeavyRelayPath,
  isPassAdmitPath,
  isRelayPath,
  isResponsesPath,
  modelFromPath,
  isModelsList,
} from "./lib/pass-paths.js";
import { paceSseBlock, createPacer, createSseFramer, sseContentChars } from "./lib/sse-pace.js";
import { createInflightSplit } from "./lib/inflight-split.js";

// Prefer IPv4 on Docker / dual-stack hosts (avoids AAAA stall quirks).
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  /* older Node */
}

const PUBLIC_MODEL = "deepseek-v4.1-flash";
const ECO_MODEL = "deepseek-v4.1-flash-eco";
const UPSTREAM = (process.env.CD_NEWAPI_BASE || "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
);
const PORT = Number(process.env.PORT || process.env.CD_ROUTE_PORT || 8788);
const BIND = process.env.CD_ROUTE_BIND || "0.0.0.0";

/** API-180: client↔proxy keep-alive (ms). Node default 5s is too short for agent clients. */
const CLIENT_KEEPALIVE_MS = (() => {
  const n = Number(process.env.CD_CLIENT_KEEPALIVE_MS ?? 120_000);
  if (!Number.isFinite(n) || n < 5_000) return 120_000;
  return Math.min(600_000, Math.floor(n));
})();
/**
 * SSE comment keepalive while upstream is silent (tool/thinking pauses). 0 = off.
 * API-194: default 10s (was 15s) — CN NAT / mobile idle cuts often sit under ~30–60s.
 */
const SSE_KEEPALIVE_MS = (() => {
  const n = Number(process.env.CD_SSE_KEEPALIVE_MS ?? 10_000);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(120_000, Math.max(5_000, Math.floor(n)));
})();
const UPSTREAM_KEEPALIVE_MS = (() => {
  const n = Number(process.env.CD_UPSTREAM_KEEPALIVE_MS ?? 60_000);
  if (!Number.isFinite(n) || n < 1_000) return 60_000;
  return Math.min(600_000, Math.floor(n));
})();
const UPSTREAM_MAX_SOCKETS = (() => {
  const n = Number(process.env.CD_UPSTREAM_MAX_SOCKETS ?? 64);
  if (!Number.isFinite(n) || n < 4) return 64;
  return Math.min(256, Math.floor(n));
})();

/**
 * Keep-alive agent to New API (same Docker network). Avoids undici fetch defaults
 * (headers/body timeout 300s) that cut long SSE mid-tool.
 */
const upstreamAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: UPSTREAM_KEEPALIVE_MS,
  maxSockets: UPSTREAM_MAX_SOCKETS,
  maxFreeSockets: Math.min(32, UPSTREAM_MAX_SOCKETS),
  scheduling: "lifo",
});

/**
 * Fetch-compatible HTTP client for UPSTREAM (http only). No body/request timeout —
 * long agent streams must not be killed by the proxy hop.
 * @param {string} target
 * @param {{ method?: string, headers?: any, body?: any, redirect?: string }} init
 */
function upstreamFetch(target, init = {}) {
  const u = new URL(target);
  if (u.protocol !== "http:") {
    return fetch(target, init);
  }
  const method = init.method || "GET";
  const srcHeaders = init.headers || {};
  const hdrs = {};
  if (typeof srcHeaders.forEach === "function") {
    srcHeaders.forEach((v, k) => {
      if (v != null) hdrs[k] = Array.isArray(v) ? v.join(", ") : String(v);
    });
  } else {
    for (const [k, v] of Object.entries(srcHeaders)) {
      if (v == null) continue;
      hdrs[k] = Array.isArray(v) ? v.join(", ") : String(v);
    }
  }
  const body = init.body;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 80,
        path: `${u.pathname}${u.search}`,
        method,
        headers: hdrs,
        agent: upstreamAgent,
      },
      (incoming) => {
        const responseHeaders = new Headers();
        for (const [k, v] of Object.entries(incoming.headers)) {
          if (v == null) continue;
          responseHeaders.set(k, Array.isArray(v) ? v.join(", ") : String(v));
        }
        const webBody = Readable.toWeb(incoming);
        const response = {
          ok: incoming.statusCode >= 200 && incoming.statusCode < 300,
          status: incoming.statusCode || 0,
          headers: responseHeaders,
          body: webBody,
          async arrayBuffer() {
            const reader = webBody.getReader();
            const parts = [];
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) parts.push(Buffer.from(value));
            }
            return Buffer.concat(parts);
          },
        };
        resolve(response);
      }
    );
    req.on("error", reject);
    req.setTimeout(0);
    if (body != null && method !== "GET" && method !== "HEAD") {
      if (Buffer.isBuffer(body) || typeof body === "string") {
        req.write(body);
      } else {
        reject(new Error("unsupported_upstream_body"));
        return;
      }
    }
    req.end();
  });
}
/**
 * API-171 (Kyle): no artificial max_tokens clamp on live — model may use its full budget.
 * Optional ops re-clamp: set CD_MAX_TOKENS_CAP to a positive int.
 * Always: drop non-numeric garbage; reject only insane values (>1e9).
 */
const INSANE_MAX_TOKENS = 1_000_000_000; // 1e9
const MAX_TOKENS_CAP = (() => {
  const raw = process.env.CD_MAX_TOKENS_CAP;
  if (
    raw == null ||
    raw === "" ||
    raw === "0" ||
    /^(off|false|disabled|none)$/i.test(String(raw).trim())
  ) {
    return null; // disabled (default)
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
})();

/** API-174: extra attempts after first failure (1–2). Total attempts = 1 + RETRIES. */
const UPSTREAM_RETRIES = (() => {
  const n = Number(process.env.CD_UPSTREAM_RETRIES ?? 2);
  if (!Number.isFinite(n) || n < 0) return 2;
  return Math.min(2, Math.floor(n));
})();
const UPSTREAM_RETRY_MS = (() => {
  const n = Number(process.env.CD_UPSTREAM_RETRY_MS ?? 450);
  if (!Number.isFinite(n) || n < 50) return 450;
  return Math.min(2000, Math.floor(n));
})();
/** Extra delay when New API says "no available channel" (ability cache / brief drain). */
const NO_CHANNEL_RETRY_MS = (() => {
  const n = Number(process.env.CD_NO_CHANNEL_RETRY_MS ?? 700);
  if (!Number.isFinite(n) || n < 100) return 700;
  return Math.min(3000, Math.floor(n));
})();

/** API-181: extra stream opens when first upstream byte fails (API-212: after client headers). */
const STREAM_BOOTSTRAP_RETRIES = (() => {
  const n = Number(process.env.CD_STREAM_BOOTSTRAP_RETRIES ?? UPSTREAM_RETRIES);
  if (!Number.isFinite(n) || n < 0) return UPSTREAM_RETRIES;
  return Math.min(2, Math.floor(n));
})();

/**
 * API-212 ops-only: after opening client SSE, wait N ms before reading first upstream
 * byte — reproduces WorkBuddy-like long prefill (default 0; unset in production).
 */
const DEBUG_DELAY_FIRST_CHUNK_MS = (() => {
  const n = Number(process.env.CD_DEBUG_DELAY_FIRST_CHUNK_MS ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(120_000, Math.floor(n));
})();

/**
 * API-192: soft in-flight cap for heavy relay paths.
 * OD’s Cloudflare returns 524 (~100s) when the shared upstream is saturated under
 * ~20 concurrent chat completions. Cap + short queue is honesty, not fake capacity.
 * Set CD_MAX_INFLIGHT=0 to disable.
 */
const MAX_INFLIGHT = (() => {
  const n = Number(process.env.CD_MAX_INFLIGHT ?? 16);
  if (!Number.isFinite(n) || n < 0) return 16;
  return Math.min(64, Math.floor(n));
})();
const INFLIGHT_WAIT_MS = (() => {
  const n = Number(process.env.CD_INFLIGHT_WAIT_MS ?? 12_000);
  if (!Number.isFinite(n) || n < 0) return 12_000;
  return Math.min(60_000, Math.floor(n));
})();
const INFLIGHT_QUEUE_MAX = (() => {
  const n = Number(process.env.CD_INFLIGHT_QUEUE_MAX ?? 40);
  if (!Number.isFinite(n) || n < 0) return 40;
  return Math.min(200, Math.floor(n));
})();

const PAYG_RESERVED_SLOTS = (() => {
  const n = Number(process.env.CD_PAYG_RESERVED_SLOTS ?? 4);
  if (!Number.isFinite(n) || n < 0) return 4;
  return Math.min(Math.max(0, MAX_INFLIGHT - 1), Math.floor(n));
})();

const inflightSplit = createInflightSplit({
  max: MAX_INFLIGHT,
  reserved: PAYG_RESERVED_SLOTS,
  waitMs: INFLIGHT_WAIT_MS,
  queueMax: INFLIGHT_QUEUE_MAX,
});

function inflightSnapshot() {
  return {
    ...inflightSplit.snapshot(),
    wait_ms: INFLIGHT_WAIT_MS,
    queue_max: INFLIGHT_QUEUE_MAX,
  };
}

function refreshPassLimits() {
  if (!passEnabled()) {
    inflightSplit.setReserved(0);
    return;
  }
  const file =
    process.env.CD_PASS_ENGINE_PATH || "/opt/cachedeep/config/pass-engine.json";
  try {
    const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
    if (cfg?.payg?.reserved_slots != null) inflightSplit.setReserved(cfg.payg.reserved_slots);
  } catch {
    /* keep boot default */
  }
}

async function acquireInflightSlot(kind = "payg") {
  refreshPassLimits();
  return inflightSplit.acquire(kind);
}

const SOFT_MESSAGES = {
  en: {
    retryable:
      "CacheDeep is temporarily unable to complete this request. Please retry shortly.",
    hard: "CacheDeep could not complete this request. Please try again later.",
    stream_cut:
      "CacheDeep stream interrupted. Please retry this turn shortly.",
  },
  "zh-Hans": {
    retryable: "CacheDeep 暂时无法完成此请求，请稍后重试。",
    hard: "CacheDeep 无法完成此请求，请稍后再试。",
    stream_cut: "CacheDeep 流式响应中断，请稍后重试本轮。",
  },
  "zh-Hant": {
    retryable: "CacheDeep 暫時無法完成此請求，請稍後重試。",
    hard: "CacheDeep 無法完成此請求，請稍後再試。",
    stream_cut: "CacheDeep 串流回應中斷，請稍後重試本輪。",
  },
};

/** Customer wallet / Deep shortfall (docs: insufficient_quota — Deep 不足，請儲值). */
const CUSTOMER_QUOTA_MESSAGES = {
  en: "Insufficient Deep balance. Please top up and retry.",
  "zh-Hans": "Deep 不足，请储值后再试。",
  "zh-Hant": "Deep 不足，請儲值後再試。",
};

function resolveClientLocale(acceptLanguage) {
  const al = String(acceptLanguage || "");
  if (/zh[-_](TW|HK|MO|Hant)/i.test(al)) return "zh-Hant";
  if (/zh/i.test(al)) return "zh-Hans";
  return "en";
}

function mapUpstreamModel(pool) {
  if (pool === "text_simple") return ECO_MODEL;
  return PUBLIC_MODEL;
}

/**
 * Sanitize max_tokens / max_completion_tokens (mutates payload).
 * @param {Record<string, unknown>} payload
 * @returns {{ ok: true, sanitized: boolean, clamped: boolean } | { ok: false, error: string }}
 */
function sanitizeChatMaxTokens(payload) {
  let sanitized = false;
  let clamped = false;
  for (const key of ["max_tokens", "max_completion_tokens"]) {
    if (payload[key] == null || payload[key] === "") continue;
    const n = Number(payload[key]);
    if (!Number.isFinite(n)) {
      delete payload[key];
      sanitized = true;
      continue;
    }
    if (n > INSANE_MAX_TOKENS) {
      return {
        ok: false,
        error: `${key} too large (max ${INSANE_MAX_TOKENS})`,
      };
    }
    // Coerce string/float numerics to int for upstream
    const asInt = Math.floor(n);
    if (payload[key] !== asInt) {
      payload[key] = asInt;
      sanitized = true;
    }
    if (MAX_TOKENS_CAP != null && asInt > MAX_TOKENS_CAP) {
      payload[key] = MAX_TOKENS_CAP;
      clamped = true;
    }
  }
  return { ok: true, sanitized, clamped };
}

/** Non-secret fingerprint of Authorization for Admin correlation (never log raw keys). */
function authFingerprint(authHeader) {
  const raw = String(authHeader || "").trim();
  if (!raw) return null;
  return createHash("sha256").update(raw).digest("hex").slice(0, 12);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Customer-facing API must never accept or expose internal *-eco ids.
 * Parse JSON when present, reject explicit eco calls, and normalize the
 * public model id so every /v1 text path follows the same contract.
 * @param {Buffer|null|undefined} raw
 * @returns {{
 *   ok: true,
 *   payload: Record<string, unknown> | null,
 *   body: Buffer | null,
 *   changed: boolean,
 * } | { ok: false, status: number, body: Record<string, unknown> }}
 */
function enforcePublicModelBody(raw) {
  if (!raw || !raw.length) {
    return { ok: true, payload: null, body: raw ?? null, changed: false };
  }
  let payload = null;
  try {
    payload = JSON.parse(raw.toString("utf8"));
  } catch {
    return { ok: true, payload: null, body: raw, changed: false };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: true, payload: null, body: raw, changed: false };
  }
  const model = payload.model;
  if (typeof model === "string" && (model === ECO_MODEL || model.endsWith("-eco"))) {
    return {
      ok: false,
      status: 400,
      body: {
        error: {
          message: `Unknown model. Use ${PUBLIC_MODEL}.`,
          type: "invalid_request_error",
        },
      },
    };
  }
  let changed = false;
  if (typeof model === "string" && model !== PUBLIC_MODEL) {
    payload.model = PUBLIC_MODEL;
    changed = true;
  }
  return {
    ok: true,
    payload,
    body: changed ? Buffer.from(JSON.stringify(payload)) : raw,
    changed,
  };
}

function filterModelsPayload(buf) {
  try {
    const json = JSON.parse(buf.toString("utf8"));
    if (Array.isArray(json?.data)) {
      json.data = json.data.filter(
        (m) => m?.id !== ECO_MODEL && !String(m?.id || "").endsWith("-eco")
      );
      return Buffer.from(JSON.stringify(json));
    }
  } catch {
    /* pass through */
  }
  return buf;
}

/** Never leak internal *-eco ids in chat/completion JSON bodies (API-168). */
function scrubResponseModelJson(buf) {
  try {
    const json = JSON.parse(buf.toString("utf8"));
    const id = json?.model;
    if (typeof id === "string" && (id === ECO_MODEL || id.endsWith("-eco"))) {
      json.model = PUBLIC_MODEL;
      return Buffer.from(JSON.stringify(json));
    }
  } catch {
    /* fall through to string scrub */
  }
  return scrubEcoModelBuffer(buf);
}

/** Exact eco id + `"model":"…-eco"` replacements for SSE/text chunks. */
function scrubEcoModelText(text) {
  let out = String(text).split(ECO_MODEL).join(PUBLIC_MODEL);
  out = out.replace(
    /"model"\s*:\s*"[^"]*-eco"/g,
    `"model":"${PUBLIC_MODEL}"`
  );
  return out;
}

function scrubEcoModelBuffer(buf) {
  const text = buf.toString("utf8");
  const scrubbed = scrubEcoModelText(text);
  if (scrubbed === text) return buf;
  return Buffer.from(scrubbed);
}

/**
 * Streaming scrubber for OpenAI-style SSE: buffer incomplete lines so a
 * torn `"model":"…-eco"` / eco id is never emitted across chunk boundaries.
 */
function createEcoModelScrubber() {
  let pending = "";
  return {
    push(chunkStr) {
      const combined = pending + chunkStr;
      const parts = combined.split("\n");
      pending = parts.pop() ?? "";
      if (parts.length === 0) return "";
      return scrubEcoModelText(parts.join("\n") + "\n");
    },
    flush() {
      const out = scrubEcoModelText(pending);
      pending = "";
      return out;
    },
  };
}

function applyRpmHeaders(outHeaders, rpm) {
  if (!rpm || !rpm.active) return;
  if (rpm.rpm_enabled === false) {
    outHeaders["x-cd-free-api-rpm-enabled"] = "0";
    return;
  }
  if (rpm.bypass) {
    outHeaders["x-cd-free-api-rpm-bypass"] = "1";
    return;
  }
  if (rpm.limit != null) {
    outHeaders["x-cd-free-api-rpm-limit"] = String(rpm.limit);
  }
  if (rpm.tier_label) {
    outHeaders["x-cd-free-api-rpm-tier"] = String(rpm.tier_label);
  }
  if (rpm.tokens != null) {
    outHeaders["x-cd-free-api-tokens"] = String(rpm.tokens);
  }
}

/**
 * API-170: clients must not force eco/vision pools or spoof route meta.
 * Strip x-cd-force-* and client-supplied route headers before upstream.
 */
function stripClientForceHeaders(headers) {
  const dropExact = new Set([
    "x-cd-force-pool",
    "x-cd-force-model",
    "x-cd-route-pool",
    "x-cd-route-reason",
    "x-cd-upstream-model",
    "x-cd-vision-hint",
    "x-cd-prefer-pool",
    "x-cd-sticky",
  ]);
  for (const k of Object.keys(headers)) {
    const low = k.toLowerCase();
    if (dropExact.has(low) || low.startsWith("x-cd-force-")) {
      delete headers[k];
    }
  }
}

/** Defense in depth: New API may emit ACAO *; Caddy allowlist is SSOT. */
function stripUpstreamCorsHeaders(outHeaders) {
  for (const k of Object.keys(outHeaders)) {
    if (k.toLowerCase().startsWith("access-control-")) {
      delete outHeaders[k];
    }
  }
}

/**
 * API-172: clients must not learn upstream is OpenDesign / New API stock.
 * Drop OD request ids, OD Cloudflare hop headers, and New API branding headers.
 * Keep only CacheDeep `x-cd-*` (plus normal content-type / length / cache).
 */
const UPSTREAM_HEADER_DROP = new Set([
  "x-request-id", // OD UUID (also often forwarded by New API)
  "server", // OD Cloudflare
  "cf-ray",
  "cf-cache-status",
  "cf-apo-via",
  "cf-edge-cache",
  "nel",
  "report-to",
  "alt-svc",
  "x-new-api-version",
  "x-oneapi-request-id",
  "x-one-api-request-id",
]);

const OD_BODY_RE =
  /open-?design\.ai|amr-link\.open-design\.ai|amr-link|opendesign|open[_ -]?design|OD Go Plus|od-plus-\d+/gi;

function stripUpstreamProviderHeaders(outHeaders) {
  for (const k of Object.keys(outHeaders)) {
    const low = k.toLowerCase();
    if (
      UPSTREAM_HEADER_DROP.has(low) ||
      low.startsWith("cf-") ||
      low === "server"
    ) {
      delete outHeaders[k];
      continue;
    }
    const v = String(outHeaders[k] ?? "");
    if (OD_BODY_RE.test(v)) {
      OD_BODY_RE.lastIndex = 0;
      delete outHeaders[k];
    }
    OD_BODY_RE.lastIndex = 0;
  }
}

/** Rewrite OD completion ids (resp_…) → opaque chatcmpl-cd-…; scrub OD / New API strings. */
function scrubOdTracesText(text) {
  let out = String(text);
  out = out.replace(
    /"id"\s*:\s*"resp_[^"]+"/g,
    (_m) => `"id":"chatcmpl-cd-${createHash("sha256").update(_m).digest("hex").slice(0, 24)}"`
  );
  out = out.replace(OD_BODY_RE, "upstream");
  // New API stock error type → CacheDeep-neutral
  out = out.replace(/"type"\s*:\s*"new_api_error"/g, `"type":"api_error"`);
  return out;
}

function scrubOdTracesBuffer(buf) {
  const text = buf.toString("utf8");
  const scrubbed = scrubOdTracesText(text);
  if (scrubbed === text) return buf;
  return Buffer.from(scrubbed);
}

/**
 * Combined client-facing body scrub: eco model id (API-168) + OD traces (API-172).
 */
function scrubClientResponseText(text) {
  return scrubOdTracesText(scrubEcoModelText(text));
}

function scrubClientResponseBuffer(buf) {
  return scrubOdTracesBuffer(scrubEcoModelBuffer(buf));
}

function createClientBodyScrubber() {
  let pending = "";
  return {
    push(chunkStr) {
      const combined = pending + chunkStr;
      const parts = combined.split("\n");
      pending = parts.pop() ?? "";
      if (parts.length === 0) return "";
      return scrubClientResponseText(parts.join("\n") + "\n");
    },
    flush() {
      const out = scrubClientResponseText(pending);
      pending = "";
      return out;
    },
  };
}

function scrubModelsOwnedBy(buf) {
  try {
    const json = JSON.parse(buf.toString("utf8"));
    if (Array.isArray(json?.data)) {
      for (const m of json.data) {
        if (m && typeof m === "object") {
          m.owned_by = "cachedeep";
        }
      }
      return Buffer.from(JSON.stringify(json));
    }
  } catch {
    /* pass */
  }
  return buf;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableHttpStatus(status) {
  // Intentionally NOT 520–524: each OD CF 524 costs ~100s; re-issuing multiplies wait.
  // Soft-map those instead (API-192).
  // 402 / auth account death: see shouldRetryUpstreamResponse (API-235) — peek body first.
  return status === 502 || status === 503 || status === 504;
}

/**
 * Customer auth failures (bad CacheDeep token) — never treat as upstream account death.
 * Do NOT key off `"type":"new_api_error"`: New API uses that envelope for many
 * upstream failures (402 wallet, no-channel 503, …). Matching it blocked API-235
 * failover re-issue and API-210 soft scrub (security review on PR #27).
 */
function bodyLooksCustomerAuthFailure(text) {
  const t = String(text || "");
  return /invalid token|access token.*(invalid|expired)|未提供令牌|令牌无效|令牌無效|token.?expired|authentication.?failed.*user|user.*(unauthorized|not found)|"code"\s*:\s*"(invalid_token|token_expired|unauthorized)"/i.test(
    t
  );
}

/** Cloudflare edge gateway timeouts / origin-unreachable class (OD front door). */
function isCfEdgeTimeoutStatus(status) {
  return status >= 520 && status <= 524;
}

/**
 * HTTP status clients should see for soft errors.
 * Never pass CF 52x through — customers misread as CacheDeep Cloudflare 524.
 * API-228: never emit gateway 502 on the soft path (map to 503).
 */
function softHttpStatus(upstreamStatus) {
  if (upstreamStatus === 503 || upstreamStatus === 504) {
    return upstreamStatus;
  }
  // 502 and everything else (402 / 52x / …) → CacheDeep 503
  return 503;
}

function isConnectionError(err) {
  const code = String(err?.cause?.code || err?.code || "");
  if (
    [
      "ECONNREFUSED",
      "ECONNRESET",
      "ECONNABORTED",
      "ETIMEDOUT",
      "ENETUNREACH",
      "EAI_AGAIN",
      "EPIPE",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_HEADERS_TIMEOUT",
      "UND_ERR_BODY_TIMEOUT",
      "UND_ERR_SOCKET",
      "ABORT_ERR",
    ].includes(code)
  ) {
    return true;
  }
  const msg = String(err?.message || err || "");
  // API-194: bare EOF / unexpected end / aborted show up on mid-stream flaps
  return /fetch failed|network|socket|timed? ?out|ECONN|UND_ERR|\bEOF\b|unexpected end|aborted|canceled|cancelled/i.test(
    msg
  );
}

/**
 * Stable soft-error detail codes for stream cuts (ops + client retry hints).
 * Never include upstream host / OD brand.
 */
function classifyStreamDetail(errOrMsg) {
  const code = String(errOrMsg?.cause?.code || errOrMsg?.code || "");
  const msg = String(errOrMsg?.message || errOrMsg || "");
  const blob = `${code} ${msg}`;
  if (/client.?gone|client.?disconnect|EPIPE|ECONNABORTED|ABORT_ERR|aborted by client/i.test(blob)) {
    return "client_disconnect";
  }
  if (/ETIMEDOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|timed? ?out/i.test(blob)) {
    return "upstream_idle_timeout";
  }
  if (/\bEOF\b|unexpected end|ECONNRESET|UND_ERR_SOCKET/i.test(blob)) {
    return "upstream_eof";
  }
  if (/empty_stream/i.test(blob)) return "empty_stream";
  if (/stream_bootstrap/i.test(blob)) return "stream_bootstrap_failed";
  const scrubbed = scrubOdTracesText(msg)
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 120);
  return scrubbed || "stream_interrupted";
}

function bodyLooksNoAvailableChannel(text) {
  const t = String(text || "");
  return (
    /no available channel/i.test(t) ||
    /get_channel_failed/i.test(t) ||
    /無可用管道|无可用渠道|无可用通道|可用管道不存在|可用渠道不存在/i.test(t)
  );
}

/**
 * Customer CacheDeep wallet shortfall from New API pre-consume / user quota gate.
 * Distinct from upstream OD Coding Plan / account wallet exhaustion (API-210).
 */
function bodyLooksCustomerQuotaInsufficient(text) {
  const t = String(text || "");
  return (
    /not enough quota to pre-consume/i.test(t) ||
    /insufficient user quota/i.test(t) ||
    /"code"\s*:\s*"insufficient_user_quota"/i.test(t) ||
    /用戶額度不足|用户额度不足|額度不足，剩餘|额度不足，剩余/i.test(t)
  );
}

function isCustomerQuotaInsufficient(status, bodyText) {
  // Upstream OD Payment Required stays on the soft-503 path (API-210).
  if (status === 402) return false;
  if (!(status >= 400 && status < 500)) return false;
  return bodyLooksCustomerQuotaInsufficient(bodyText);
}

/**
 * CacheDeep-branded customer balance error. HTTP 403 + insufficient_quota.
 * Never 402 (product rule) and never gateway 502.
 */
function customerQuotaInsufficientError({ locale = "en" } = {}) {
  const loc = CUSTOMER_QUOTA_MESSAGES[locale] ? locale : "en";
  const message = CUSTOMER_QUOTA_MESSAGES[loc];
  const message_en = CUSTOMER_QUOTA_MESSAGES.en;
  const message_zh =
    locale === "zh-Hant"
      ? CUSTOMER_QUOTA_MESSAGES["zh-Hant"]
      : CUSTOMER_QUOTA_MESSAGES["zh-Hans"];
  return {
    status: 403,
    headers: {
      "content-type": "application/json",
      "x-cd-retryable": "0",
      "x-cd-soft-locale": loc,
      "x-cd-quota": "insufficient",
    },
    body: {
      error: {
        message,
        message_en,
        message_zh,
        type: "insufficient_quota",
        code: "insufficient_quota",
        retryable: false,
        detail: "customer_quota_insufficient",
      },
    },
  };
}

/** SSE frame for customer quota after headers already committed (no second writeHead). */
function customerQuotaInsufficientSsePayload({ locale = "en" } = {}) {
  const err = customerQuotaInsufficientError({ locale });
  return `data: ${JSON.stringify(err.body)}\n\ndata: [DONE]\n\n`;
}

/** OD / New API wallet or Coding Plan exhaustion (must never reach clients as HTTP 402). */
function bodyLooksUpstreamQuotaExhausted(text) {
  const t = String(text || "");
  // Customer Deep shortfall is a different path (API-228) — do not soft-map as OD wallet.
  if (bodyLooksCustomerQuotaInsufficient(t)) return false;
  return (
    /insufficient_balance|insufficient[_\s-]?quota|wallet balance is insufficient|coding plan quota is exhausted|credit balance is too low|you exceeded your current quota|payment.?required/i.test(
      t
    ) || /"code"\s*:\s*"insufficient_balance"/i.test(t)
  );
}

function isUpstreamWalletExhausted(status, bodyText) {
  if (status === 402) return true;
  // Never remap successful completions whose assistant text happens to mention quota phrases.
  if (!(status >= 400)) return false;
  if (isCustomerQuotaInsufficient(status, bodyText)) return false;
  return bodyLooksUpstreamQuotaExhausted(bodyText);
}

/**
 * Provider/account death signals (OD or future upstreams) — channel should be skipped.
 * Provider-agnostic on purpose (API-235 pluggable multi-upstream).
 */
function bodyLooksUpstreamAccountUnusable(text) {
  const t = String(text || "");
  if (bodyLooksCustomerQuotaInsufficient(t) || bodyLooksCustomerAuthFailure(t)) {
    return false;
  }
  return (
    bodyLooksUpstreamQuotaExhausted(t) ||
    /invalid_api_key|incorrect api key|authentication_error|permission_error|account (has been )?deactivated|organization has been disabled|your account is not authorized|permission denied|security token included in the request is invalid|operation not allowed|coding plan quota is exhausted/i.test(
      t
    ) ||
    /"code"\s*:\s*"(invalid_api_key|account_deactivated|authentication_error)"/i.test(
      t
    )
  );
}

function isUpstreamAccountUnusable(status, bodyText) {
  if (isCustomerQuotaInsufficient(status, bodyText)) return false;
  if (bodyLooksCustomerAuthFailure(bodyText)) return false;
  if (status === 402) return true;
  if (!(status >= 400)) return false;
  // 401/403/407 only when body looks like upstream account death (not customer token).
  if (status === 401 || status === 403 || status === 407) {
    return bodyLooksUpstreamAccountUnusable(bodyText);
  }
  return bodyLooksUpstreamAccountUnusable(bodyText);
}

function bodyLooksTransientUpstream(text) {
  const t = String(text || "");
  return (
    bodyLooksNoAvailableChannel(t) ||
    bodyLooksUpstreamQuotaExhausted(t) ||
    bodyLooksUpstreamAccountUnusable(t) ||
    /bad gateway|service unavailable|gateway timeout|upstream.*(error|fail|timeout)|connection.*(reset|refused)|temporarily unavailable/i.test(
      t
    ) ||
    /status_code\s*=\s*52[0-4]|bad response status code 52[0-4]|error code 524|524:\s*A timeout occurred|cloudflare/i.test(
      t
    )
  );
}

/**
 * API-235: should the proxy re-issue to New API so multi-channel failover can win?
 * Never retry customer Deep shortfall or customer invalid-token.
 */
function shouldRetryUpstreamResponse(status, bodyText) {
  if (isCustomerQuotaInsufficient(status, bodyText)) return false;
  if (bodyLooksCustomerAuthFailure(bodyText)) return false;
  if (isRetryableHttpStatus(status)) return true;
  if (status >= 400 && bodyLooksNoAvailableChannel(bodyText)) return true;
  if (isUpstreamAccountUnusable(status, bodyText)) return true;
  if (status >= 500 && bodyLooksTransientUpstream(bodyText)) return true;
  return false;
}

function shouldPeekForRetry(status) {
  if (isRetryableHttpStatus(status)) return true;
  // May be account-unusable / no-channel — need body before deciding.
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 407 ||
    (status >= 500 && status <= 599 && !isCfEdgeTimeoutStatus(status))
  ) {
    return true;
  }
  return false;
}

/** Pull a short human message from upstream JSON/text for soft-error detail. */
function extractUpstreamErrorMessage(detail) {
  const raw = String(detail || "").trim();
  if (!raw) return "";
  if (
    /status_code\s*=\s*52[0-4]|bad response status code 52[0-4]|error code 524|524:\s*A timeout occurred|<!DOCTYPE html/i.test(
      raw
    )
  ) {
    return "upstream_timeout";
  }
  if (bodyLooksUpstreamQuotaExhausted(raw)) {
    return "upstream_quota_exhausted";
  }
  try {
    const j = JSON.parse(raw);
    const msg = j?.error?.message || j?.message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  } catch {
    /* not JSON — fall through */
  }
  // Prefer first error.message=… snippet if body was truncated JSON
  const m = raw.match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (m) {
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      return m[1];
    }
  }
  return raw.slice(0, 200);
}

/**
 * CacheDeep-branded soft error for clients. Never invents completions / fake tokens.
 * Scrubs OD / group / distributor internals from any upstream snippet.
 */
function softUnavailableError({
  status = 503,
  detail = "",
  retryable = true,
  locale = "en",
  kind = "retryable",
  retryAfter = 2,
} = {}) {
  const clientStatus = softHttpStatus(status);
  const isStreamCut = kind === "stream_cut";
  // API-194: stream cuts get stable detail codes (eof / idle / empty), not raw socket text
  const rawDetail = isStreamCut
    ? classifyStreamDetail(detail)
    : extractUpstreamErrorMessage(detail);
  let scrubbed = scrubOdTracesText(rawDetail)
    .replace(
      /No available channel for model \S+/gi,
      "No available upstream"
    )
    // New API ZH distributor copy (group/model leak) → stable CacheDeep detail
    .replace(
      /分組\s*\S+\s*下模型\s*\S+\s*無可用管道(?:（distributor）|\(distributor\))?/gi,
      "No available upstream"
    )
    .replace(
      /分组\s*\S+\s*下模型\s*\S+\s*无可用渠道?/gi,
      "No available upstream"
    )
    .replace(/\(\s*request id:[^)]*\)/gi, "")
    .replace(/under group \w+/gi, "")
    .replace(/\(distributor\)|（distributor）/gi, "")
    .replace(/分組\s*\S+/gi, "")
    .replace(/分组\s*\S+/gi, "")
    .replace(/channel[_ ]?id[=:]?\s*\d+/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/[.\s]+$/g, "")
    .trim();
  if (bodyLooksNoAvailableChannel(rawDetail) || bodyLooksNoAvailableChannel(scrubbed)) {
    scrubbed = "No available upstream";
  }
  if (bodyLooksUpstreamQuotaExhausted(rawDetail)) {
    scrubbed = "upstream_quota_exhausted";
  }
  const loc = SOFT_MESSAGES[locale] ? locale : "en";
  const pack = SOFT_MESSAGES[loc];
  const msgKey = isStreamCut ? "stream_cut" : retryable ? "retryable" : "hard";
  const message = pack[msgKey] || pack.retryable;
  const message_en = SOFT_MESSAGES.en[msgKey] || SOFT_MESSAGES.en.retryable;
  const message_zh =
    (locale === "zh-Hant" ? SOFT_MESSAGES["zh-Hant"] : SOFT_MESSAGES["zh-Hans"])[
      msgKey
    ] || SOFT_MESSAGES["zh-Hans"].retryable;
  const ra = Math.max(1, Math.min(60, Number(retryAfter) || 2));
  const errCode = isStreamCut ? "stream_interrupted" : "service_unavailable";
  return {
    status: clientStatus,
    headers: {
      "content-type": "application/json",
      "x-cd-retryable": retryable ? "1" : "0",
      "x-cd-soft-locale": loc,
      ...(isStreamCut ? { "x-cd-stream-cut": "1" } : {}),
      ...(retryable ? { "retry-after": String(ra) } : {}),
    },
    body: {
      error: {
        message,
        message_en,
        message_zh,
        type: "api_error",
        code: errCode,
        retryable: Boolean(retryable),
        ...(scrubbed && scrubbed.length < 180
          ? { detail: scrubbed.slice(0, 160) }
          : {}),
      },
    },
  };
}

/** API-181: soft SSE error frame + [DONE] — keeps client turn orderly (no abrupt destroy). */
function softUnavailableSsePayload({ detail = "", locale = "en", retryable = true } = {}) {
  const soft = softUnavailableError({
    status: 503,
    detail,
    retryable,
    locale,
    kind: "stream_cut",
  });
  return `data: ${JSON.stringify(soft.body)}\n\ndata: [DONE]\n\n`;
}

function streamLooksComplete(text) {
  return /data:\s*\[DONE\]/i.test(String(text || ""));
}

function streamHasAssistantDelta(text) {
  const t = String(text || "");
  return /"delta"\s*:\s*\{/.test(t) || /"content"\s*:\s*"/.test(t);
}

function shouldSoftMapError(status, bodyText) {
  // API-228: customer Deep shortfall gets a dedicated 403 — never soft 503 / 502.
  if (isCustomerQuotaInsufficient(status, bodyText)) return false;
  if (bodyLooksCustomerAuthFailure(bodyText)) return false;
  if (isRetryableHttpStatus(status)) return true;
  if (isCfEdgeTimeoutStatus(status)) return true;
  // API-210 / API-235: scrub upstream wallet / account-unusable → soft 503
  if (isUpstreamWalletExhausted(status, bodyText)) return true;
  if (isUpstreamAccountUnusable(status, bodyText)) return true;
  if (status >= 500 && bodyLooksTransientUpstream(bodyText)) return true;
  // Distributor / ability drain (any status) — never leak group/model channel text
  if (status >= 400 && bodyLooksNoAvailableChannel(bodyText)) return true;
  return false;
}

/** Write CacheDeep customer-quota JSON if body matches; returns true when handled. */
function tryWriteCustomerQuotaError(res, outHeaders, status, bodyText, locale) {
  if (!isCustomerQuotaInsufficient(status, bodyText)) return false;
  const err = customerQuotaInsufficientError({ locale });
  const headers = { ...(outHeaders || {}), ...err.headers };
  const buf = Buffer.from(JSON.stringify(err.body));
  headers["content-length"] = String(buf.length);
  res.writeHead(err.status, headers);
  res.end(buf);
  return true;
}

/**
 * Fetch New API with short retries on flaps + account-unusable (API-235).
 * Re-issuing lets New API multi-channel failover pick another upstream account
 * after auto-disable — does not invent success bodies.
 */
async function fetchUpstreamWithRetry(target, init, { retries = UPSTREAM_RETRIES } = {}) {
  let lastErr = null;
  let lastRes = null;
  let lastBuf = null;
  let attempts = 0;
  const maxAttempts = 1 + Math.max(0, retries);

  for (let i = 0; i < maxAttempts; i++) {
    attempts = i + 1;
    try {
      const res = await upstreamFetch(target, init);
      lastRes = res;
      lastErr = null;

      // Fast path: success / non-candidate statuses keep the body streamable.
      if (!shouldPeekForRetry(res.status)) {
        return {
          response: res,
          buffer: null,
          attempts,
          error: null,
          retried: attempts > 1,
        };
      }

      // Peek body before retry (body is one-shot). Prefer succeed via failover.
      const buf = Buffer.from(await res.arrayBuffer());
      lastBuf = buf;
      const text = buf.toString("utf8");
      const canRetry =
        i < maxAttempts - 1 && shouldRetryUpstreamResponse(res.status, text);
      if (!canRetry) {
        return {
          response: res,
          buffer: buf,
          attempts,
          error: null,
          retried: attempts > 1,
        };
      }
      const waitMs =
        bodyLooksNoAvailableChannel(text) ||
        isUpstreamAccountUnusable(res.status, text)
          ? NO_CHANNEL_RETRY_MS
          : UPSTREAM_RETRY_MS * (i + 1);
      await sleep(waitMs);
      continue;
    } catch (e) {
      lastErr = e;
      lastRes = null;
      lastBuf = null;
      if (i === maxAttempts - 1 || !isConnectionError(e)) {
        return {
          response: null,
          buffer: null,
          attempts,
          error: e,
          retried: attempts > 1,
        };
      }
      await sleep(UPSTREAM_RETRY_MS * (i + 1));
    }
  }

  if (lastRes && lastBuf) {
    return {
      response: lastRes,
      buffer: lastBuf,
      attempts,
      error: null,
      retried: attempts > 1,
    };
  }
  return {
    response: lastRes,
    buffer: lastBuf,
    attempts,
    error: lastErr,
    retried: attempts > 1,
  };
}

function upstreamRequestId(response) {
  return response?.headers?.get?.("x-oneapi-request-id") || response?.headers?.get?.("x-one-api-request-id") || null;
}

function requestIdentity(req, url) {
  try {
    return resolveRequestIdentity(req, url);
  } catch {
    return { userId: null, username: null, tokenKey: null };
  }
}

function writePassReject(res, decision) {
  res.writeHead(decision.http_status || 403, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      error: {
        message: decision.message || "通行證請求未能完成。",
        type: "invalid_request_error",
        code: decision.error || "pass_rejected",
      },
    })
  );
}

/**
 * Tracks one admitted request. Cleanup is attached before admission and slot
 * acquisition so a client that leaves early cannot leak either.
 */
function createPassSession(res, identity, { payload, model, nonChat = false } = {}) {
  const s = {
    decision: null,
    slot: null,
    gone: false,
    closed: false,
    settled: false,
    upstreamStarted: false,
    upstreamOk: false,
    requestId: null,
    usageText: "",
    swapKey: null,
    get active() {
      return s.decision?.billing === "pass";
    },
    sawUpstream(response) {
      s.awaitingUpstream = false;
      s.upstreamOk = Boolean(response && response.status >= 200 && response.status < 300);
      const id = upstreamRequestId(response);
      if (id && id !== s.requestId) {
        s.requestId = id;
        if (s.active && s.upstreamOk) attachPassRequest(s.decision.lease_id, id);
      }
      if (s.closed && s.active && !s.settled) void s.finish(s.usageText, true);
    },
    async finish(text, disconnected) {
      if (!s.active || s.settled) return;
      s.settled = true;
      if (!s.upstreamOk) {
        await releasePass(s.decision.lease_id);
        return;
      }
      const usage = usageFromSseText(text || "", payload || {});
      await settlePass({
        lease_id: s.decision.lease_id,
        user_id: identity.userId,
        plan_id: s.decision.plan_id,
        model: model || (nonChat ? undefined : s.decision.model),
        route: s.decision.route,
        request_id: s.requestId || undefined,
        non_chat: nonChat,
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        cache_tokens: usage.cache_tokens,
        disconnected: Boolean(disconnected),
        estimated: usage.estimated,
      });
    },
    cleanup() {
      s.slot?.release?.();
      s.slot = null;
      if (!s.decision) return;
      if (s.active) {
        // Upstream may still bill a request whose headers have not arrived.
        if (!s.settled && !s.awaitingUpstream) void s.finish(s.usageText, true);
      } else if (s.decision.payg_lease_id && !s.settled) {
        s.settled = true;
        void releasePass(s.decision.payg_lease_id);
      }
    },
    async admit(opts = {}) {
      let token = null;
      if (passEnabled() && identity.userId && identity.tokenKey && !opts.paygOnly) {
        token = tokenQuota(identity.tokenKey);
        if (token && !token.unlimited && !tokenQuotaWritable()) {
          s.swapKey = unlimitedSiblingKey(identity.tokenKey);
          token = null;
        }
      }
      s.decision = await admitPass({
        userId: identity.userId,
        tokenKey: identity.tokenKey,
        payload: payload || {},
        billingModel: model,
        anyModel: nonChat && !model,
        token,
        ...opts,
      });
      if (!s.active) s.swapKey = null;
      if (s.closed) {
        s.cleanup();
        return false;
      }
      if (s.decision?.billing === "reject") {
        s.settled = true;
        writePassReject(res, s.decision);
        return false;
      }
      return true;
    },
    async acquire(locale) {
      const slot = await acquireInflightSlot(s.active ? "pass" : "payg");
      if (slot.ok) s.slot = slot;
      if (s.closed) {
        s.cleanup();
        return false;
      }
      if (!slot.ok) {
        s.cleanup();
        const soft = softUnavailableError({
          status: 503,
          detail: slot.reason === "queue_full" ? "busy_queue_full" : "busy_retry",
          retryable: true,
          locale,
          retryAfter: 5,
        });
        soft.headers["x-cd-inflight"] = "shed";
        res.writeHead(soft.status, soft.headers);
        res.end(JSON.stringify(soft.body));
        return false;
      }
      return true;
    },
  };
  const close = () => {
    if (!res.writableEnded) s.gone = true;
    s.closed = true;
    s.cleanup();
  };
  res.on("close", close);
  res.on("finish", close);
  if (res.destroyed) close();
  return s;
}

async function proxy(req, res, { rewriteBody, filterModels, pass } = {}) {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  let search = url.search;
  const clientLocale = resolveClientLocale(req.headers["accept-language"]);

  let headers = { ...req.headers };
  if (pass?.swapKey) {
    const swapped = swapRequestKey(headers, url, pass.swapKey);
    headers = swapped.headers;
    search = swapped.search;
  }
  const target = `${UPSTREAM}${url.pathname}${search}`;
  delete headers.host;
  delete headers["content-length"];
  stripClientForceHeaders(headers);

  let body = rewriteBody;
  if (body == null && req.method !== "GET" && req.method !== "HEAD") {
    body = await readBody(req);
  }
  if (body && !headers["content-type"]) {
    headers["content-type"] = "application/json";
  }
  if (body) {
    headers["content-length"] = String(body.length);
  }

  if (pass?.active) pass.awaitingUpstream = true;
  const fetched = await fetchUpstreamWithRetry(target, {
    method: req.method,
    headers,
    body: body && req.method !== "GET" && req.method !== "HEAD" ? body : undefined,
    redirect: "manual",
  });

  if (fetched.error && !fetched.response) {
    pass?.sawUpstream(null);
    const soft = softUnavailableError({
      status: 503,
      detail: fetched.error?.message || "upstream_unreachable",
      retryable: true,
    });
    res.writeHead(soft.status, soft.headers);
    res.end(JSON.stringify(soft.body));
    return;
  }

  const upstream = fetched.response;
  pass?.sawUpstream(upstream);
  const outHeaders = {};
  upstream.headers.forEach((v, k) => {
    if (k === "transfer-encoding") return;
    outHeaders[k] = v;
  });
  stripUpstreamCorsHeaders(outHeaders);
  stripUpstreamProviderHeaders(outHeaders);
  if (fetched.retried) outHeaders["x-cd-upstream-retried"] = "1";

  let outBuf =
    fetched.buffer != null
      ? fetched.buffer
      : Buffer.from(await upstream.arrayBuffer());
  if (filterModels) {
    outBuf = filterModelsPayload(outBuf);
    outBuf = scrubModelsOwnedBy(outBuf);
  }

  const textPeek = outBuf.toString("utf8").slice(0, 4000);
  // API-228: customer Deep shortfall → branded 403 (before soft-map / raw passthrough)
  if (
    tryWriteCustomerQuotaError(
      res,
      outHeaders,
      upstream.status,
      textPeek,
      clientLocale
    )
  ) {
    return;
  }
  if (shouldSoftMapError(upstream.status, textPeek)) {
    const soft = softUnavailableError({
      status: upstream.status,
      detail: textPeek,
      retryable: true,
      locale: clientLocale,
      retryAfter: isCfEdgeTimeoutStatus(upstream.status) ? 5 : 2,
    });
    Object.assign(outHeaders, soft.headers);
    if (isCfEdgeTimeoutStatus(upstream.status)) {
      outHeaders["x-cd-upstream-edge"] = "timeout";
    }
    const softBuf = Buffer.from(JSON.stringify(soft.body));
    outHeaders["content-length"] = String(softBuf.length);
    res.writeHead(soft.status, outHeaders);
    res.end(softBuf);
    return;
  }

  if (pass?.active) {
    pass.usageText = outBuf.toString("utf8");
    await pass.finish(pass.usageText, pass.gone);
  }
  // Always scrub OD/provider strings on proxied JSON/text (errors + models).
  outBuf = scrubClientResponseBuffer(outBuf);
  outHeaders["content-length"] = String(outBuf.length);

  res.writeHead(upstream.status, outHeaders);
  res.end(outBuf);
  return { status: upstream.status, body: outBuf };
}

async function handleChat(req, res) {
  const authHeader = req.headers.authorization;
  const authFp = authFingerprint(authHeader) || "anon";
  const clientLocale = resolveClientLocale(req.headers["accept-language"]);
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host}`);
  const identity = requestIdentity(req, reqUrl);
  const accountKey = accountKeyFromIdentity(identity, authFp);
  const rpm = checkFreeApiRpm({ accountKey, identity });
  if (!rpm.ok) {
    const hdrs = {
      "content-type": "application/json",
      "retry-after": String(rpm.retry_after || 60),
    };
    applyRpmHeaders(hdrs, rpm);
    res.writeHead(rpm.status || 429, hdrs);
    res.end(JSON.stringify(rpm.body));
    return;
  }

  const raw = await readBody(req);
  const publicModel = enforcePublicModelBody(raw);
  if (!publicModel.ok) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify(publicModel.body));
    return;
  }
  let payload = {};
  if (publicModel.payload) {
    payload = publicModel.payload;
  } else {
    try {
      payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "invalid_json" } }));
      return;
    }
  }

  const clientModel = payload.model || PUBLIC_MODEL;

  // API-170: never honor client x-cd-force-pool / x-cd-force-* (eco/vision abuse)
  // Score on the **pre-prefix** payload so API-232 debug header cannot skew eco routing.
  const decision = decidePool(payload);
  const upstreamModel = mapUpstreamModel(decision.pool);

  // API-232: correlation ids go to logs + x-cd-msg-* headers only; never into messages[]
  // (models echo leading user text → leaked `[cd-debug]` into DeepSelect results).
  const debug = applyPayloadLastUserDebugPrefix(payload);
  const next = {
    ...debug.payload,
    model: upstreamModel,
  };
  if (debug.msgId) {
    try {
      console.log(
        JSON.stringify({
          event: "cd_msg_debug",
          ts: debug.ts,
          msg: debug.msgId,
          applied: debug.applied,
          skipped: debug.skipped,
          index: debug.index,
          pool: decision.pool,
          auth_fp: authFp,
        })
      );
    } catch {
      /* never fail request on log */
    }
  }

  // API-171: no artificial clamp by default; sanitize garbage; reject only >1e9
  const maxTok = sanitizeChatMaxTokens(next);
  if (!maxTok.ok) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: {
          message: maxTok.error,
          type: "invalid_request_error",
          code: "max_tokens_insane",
        },
      })
    );
    return;
  }

  const pass = createPassSession(res, identity, { payload: next });
  if (!(await pass.admit())) return;
  const passDecision = pass.decision;
  const passActive = pass.active;
  if (passActive && passDecision.model) {
    next.model = passDecision.model;
  }
  if (next.stream && (passActive || next.stream_options?.include_usage)) {
    next.stream_options = { ...(next.stream_options || {}), include_usage: true };
  }
  if (!(await pass.acquire(clientLocale))) return;
  const finishPass = (text, disconnected) => pass.finish(text, disconnected);

  const routeMeta = {
    pool: decision.pool,
    reason: decision.reason,
    upstream_model: passActive ? passDecision.model : upstreamModel,
    vision_reply_hint: decision.vision_reply_hint || null,
    max_tokens_clamped: maxTok.clamped,
    max_tokens_sanitized: maxTok.sanitized,
    debug_ts: debug.ts,
    debug_msg: debug.msgId,
  };

  const rewriteBody = Buffer.from(JSON.stringify(next));
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const target = `${UPSTREAM}${url.pathname}${url.search}`;

  const headers = pass.swapKey ? swapRequestKey(req.headers, reqUrl, pass.swapKey).headers : { ...req.headers };
  delete headers.host;
  stripClientForceHeaders(headers);
  headers["content-type"] = "application/json";
  headers["content-length"] = String(rewriteBody.length);
  headers["x-cd-route-pool"] = decision.pool;
  headers["x-cd-route-reason"] = String(decision.reason || "").slice(0, 120);
  if (identity.userId) {
    headers["x-cd-sticky"] = createHash("sha256")
      .update(String(identity.userId))
      .digest("hex")
      .slice(0, 16);
  }
  if (debug.msgId) {
    headers["x-cd-msg-id"] = debug.msgId;
    headers["x-cd-msg-ts"] = debug.ts;
  }

  const wantsStream = Boolean(next.stream);

  let fetched;
  pass.awaitingUpstream = passActive;
  try {
    fetched = await fetchUpstreamWithRetry(target, {
      method: "POST",
      headers,
      body: rewriteBody,
    });
  } catch (e) {
    pass.sawUpstream(null);
    const soft = softUnavailableError({
      status: 503,
      detail: e?.message || "upstream_unreachable",
      retryable: true,
      locale: clientLocale,
    });
    res.writeHead(soft.status, soft.headers);
    res.end(JSON.stringify(soft.body));
    return;
  }

  if (fetched.error && !fetched.response) {
    pass.sawUpstream(null);
    const soft = softUnavailableError({
      status: 503,
      detail: fetched.error?.message || "upstream_unreachable",
      retryable: true,
      locale: clientLocale,
    });
    res.writeHead(soft.status, soft.headers);
    res.end(JSON.stringify(soft.body));
    return;
  }

  const upstream = fetched.response;
  pass.sawUpstream(upstream);
  const outHeaders = {};
  upstream.headers.forEach((v, k) => {
    if (k === "transfer-encoding" || k === "content-length") return;
    outHeaders[k] = v;
  });
  stripUpstreamCorsHeaders(outHeaders);
  stripUpstreamProviderHeaders(outHeaders);
  outHeaders["x-cd-route-pool"] = routeMeta.pool;
  outHeaders["x-cd-upstream-model"] = upstreamModel;
  outHeaders["x-cd-max-tokens-cap"] =
    MAX_TOKENS_CAP == null ? "off" : String(MAX_TOKENS_CAP);
  if (routeMeta.max_tokens_clamped) {
    outHeaders["x-cd-max-tokens-clamped"] = "1";
  }
  if (routeMeta.max_tokens_sanitized) {
    outHeaders["x-cd-max-tokens-sanitized"] = "1";
  }
  if (routeMeta.vision_reply_hint) {
    outHeaders["x-cd-vision-hint"] = routeMeta.vision_reply_hint;
  }
  if (fetched.retried) {
    outHeaders["x-cd-upstream-retried"] = "1";
    outHeaders["x-cd-upstream-attempts"] = String(fetched.attempts);
  }
  applyRpmHeaders(outHeaders, rpm);

  // Soft-map retryable / CF-edge / wallet-402 / other 4xx–5xx before streaming headers
  // (no fake 200 / empty tokens). API-192: include 520–524 (too expensive to retry).
  // API-210: residual 402/500 channel-fail must buffer + soft-map — never writeHead(402).
  if (
    isRetryableHttpStatus(upstream.status) ||
    isCfEdgeTimeoutStatus(upstream.status) ||
    isUpstreamWalletExhausted(upstream.status, "") ||
    upstream.status >= 400 ||
    fetched.buffer
  ) {
    let errBuf =
      fetched.buffer != null
        ? fetched.buffer
        : Buffer.from(await upstream.arrayBuffer());
    const textPeek = errBuf.toString("utf8").slice(0, 4000);
    // API-228: customer Deep / pre-consume shortfall — branded 403, never soft 503/502
    if (isCustomerQuotaInsufficient(upstream.status, textPeek)) {
      try {
        recordRoute({
          pool: decision.pool,
          reason: decision.reason,
          client_model: clientModel,
          upstream_model: upstreamModel,
          status: 403,
          auth_fp: authFp,
          debug_ts: routeMeta.debug_ts,
          debug_msg: routeMeta.debug_msg,
        });
      } catch {
        /* ignore */
      }
      tryWriteCustomerQuotaError(
        res,
        outHeaders,
        upstream.status,
        textPeek,
        clientLocale
      );
      return;
    }
    if (shouldSoftMapError(upstream.status, textPeek)) {
      try {
        recordRoute({
          pool: decision.pool,
          reason: decision.reason,
          client_model: clientModel,
          upstream_model: upstreamModel,
          status: upstream.status,
          auth_fp: authFp,
          debug_ts: routeMeta.debug_ts,
          debug_msg: routeMeta.debug_msg,
        });
      } catch {
        /* ignore */
      }
      const soft = softUnavailableError({
        status: upstream.status,
        detail: textPeek,
        retryable: true,
        locale: clientLocale,
        retryAfter: isCfEdgeTimeoutStatus(upstream.status) ? 5 : 2,
      });
      Object.assign(outHeaders, soft.headers);
      if (isCfEdgeTimeoutStatus(upstream.status)) {
        outHeaders["x-cd-upstream-edge"] = "timeout";
      }
      const softBuf = Buffer.from(JSON.stringify(soft.body));
      outHeaders["content-length"] = String(softBuf.length);
      res.writeHead(soft.status, outHeaders);
      res.end(softBuf);
      return;
    }
    // Non-soft error body already buffered — fall through as buffered non-stream.
    fetched.buffer = errBuf;
  }

  try {
    recordRoute({
      pool: decision.pool,
      reason: decision.reason,
      client_model: clientModel,
      upstream_model: upstreamModel,
      status: upstream.status,
      auth_fp: authFp,
      debug_ts: routeMeta.debug_ts,
      debug_msg: routeMeta.debug_msg,
    });
  } catch {
    /* never fail the request on metrics */
  }

  const recordUsage = (n) => {
    if (!(upstream.status >= 200 && upstream.status < 300)) return;
    if (!n || n <= 0) return;
    try {
      addAccountTokens(accountKey, n);
    } catch {
      /* ignore */
    }
  };

  if (wantsStream && upstream.body && fetched.buffer == null) {
    // API-181/212: soft resume on open flaps, but NEVER withhold client headers until
    // first upstream body byte — WorkBuddy/agents often abort ~30s with
    // 「等待模型响应」while OD prefills large contexts (API-210 failover adds delay).
    // Soft-map 4xx/5xx before writeHead; on 2xx open SSE immediately + early KA.
    // API-194: if the client already left, stop quietly (no soft JSON into a dead socket).
    let activeFetched = fetched;
    let activeUpstream = upstream;
    let reader = null;
    let firstChunk = null;
    let bootstrapResumed = false;
    let clientGone = false;
    let headersSent = false;
    let kaTimer = null;
    const clearKa = () => {
      if (kaTimer) {
        clearTimeout(kaTimer);
        kaTimer = null;
      }
    };
    const cancelActiveReader = () => {
      try {
        reader?.cancel?.("client_disconnect");
      } catch {
        /* ignore */
      }
    };
    const markClientGone = () => {
      if (clientGone) return;
      clientGone = true;
      clearKa();
      cancelActiveReader();
    };
    req.on("close", markClientGone);
    res.on("close", markClientGone);
    const maxBootstrap = 1 + Math.max(0, STREAM_BOOTSTRAP_RETRIES);

    const armKa = () => {
      clearKa();
      if (!SSE_KEEPALIVE_MS || clientGone) return;
      kaTimer = setTimeout(() => {
        try {
          if (!clientGone && !res.writableEnded && !res.destroyed) {
            res.write(passActive ? ": ping\n\n" : ": cd-ka\n\n");
            armKa();
          }
        } catch {
          markClientGone();
        }
      }, SSE_KEEPALIVE_MS);
    };

    // API-212: commit SSE to the client as soon as upstream is a healthy 2xx stream.
    const openClientStream = (statusCode) => {
      if (headersSent || clientGone || res.headersSent) return;
      const code =
        statusCode >= 200 && statusCode < 300 ? statusCode : 200;
      res.writeHead(code, outHeaders);
      headersSent = true;
      try {
        // Immediate comment so clients see bytes before OD first token.
        res.write(": cd-open\n\n");
        armKa(); // KA during long OD prefill / bootstrap wait
      } catch {
        markClientGone();
      }
    };

    for (let boot = 0; boot < maxBootstrap; boot++) {
      if (clientGone) return;
      // Open client SSE before waiting on first upstream byte (except error statuses,
      // which were already soft-mapped above). Bootstrap retries after headers require
      // soft SSE instead of a second writeHead.
      if (
        activeUpstream &&
        activeUpstream.status >= 200 &&
        activeUpstream.status < 300
      ) {
        openClientStream(activeUpstream.status);
      }
      try {
        // WorkBuddy-like idle-before-first-token: headers + KA already open.
        if (DEBUG_DELAY_FIRST_CHUNK_MS > 0 && boot === 0) {
          await sleep(DEBUG_DELAY_FIRST_CHUNK_MS);
          if (clientGone) return;
        }
        reader = activeUpstream.body.getReader();
        firstChunk = await reader.read();
        break;
      } catch (e) {
        reader = null;
        firstChunk = null;
        if (clientGone) return;
        // API-212 Bugbot: after openClientStream, never let throws escape to the
        // server catch (it would writeHead again and hang the open SSE).
        const endOpenedSoft = (detail) => {
          clearKa();
          if (clientGone || res.writableEnded) return;
          try {
            const softSse = softUnavailableSsePayload({
              detail,
              locale: clientLocale,
              retryable: true,
            });
            res.write(Buffer.from(softSse));
            res.end();
          } catch {
            /* ignore */
          }
        };
        const endJsonSoft = (detail, status = 503) => {
          const soft = softUnavailableError({
            status,
            detail,
            retryable: true,
            locale: clientLocale,
            kind: "stream_cut",
          });
          res.writeHead(soft.status, soft.headers);
          res.end(JSON.stringify(soft.body));
        };
        try {
          if (boot >= maxBootstrap - 1 || !isConnectionError(e)) {
            if (headersSent) {
              endOpenedSoft(
                classifyStreamDetail(e?.message || "stream_bootstrap_failed")
              );
              return;
            }
            endJsonSoft(
              classifyStreamDetail(e?.message || "stream_bootstrap_failed")
            );
            return;
          }
          await sleep(
            bodyLooksNoAvailableChannel(e?.message)
              ? NO_CHANNEL_RETRY_MS
              : UPSTREAM_RETRY_MS * (boot + 1)
          );
          if (clientGone) return;
          const retryFetched = await fetchUpstreamWithRetry(target, {
            method: "POST",
            headers,
            body: rewriteBody,
          });
          if (retryFetched.response) pass.sawUpstream(retryFetched.response);
          if (clientGone) return;
          if (retryFetched.error && !retryFetched.response) {
            // fetchUpstreamWithRetry already exhausted API-174 flaps
            if (headersSent) {
              endOpenedSoft(
                retryFetched.error?.message || "upstream_unreachable"
              );
              return;
            }
            endJsonSoft(retryFetched.error?.message || "upstream_unreachable");
            return;
          }
          // Match main chat gate: any ≥400 (402 wallet / 500 get_channel_failed / …)
          if (
            retryFetched.response.status >= 400 ||
            isCfEdgeTimeoutStatus(retryFetched.response.status) ||
            retryFetched.buffer
          ) {
            let errBuf =
              retryFetched.buffer != null
                ? retryFetched.buffer
                : Buffer.from(await retryFetched.response.arrayBuffer());
            const textPeek = errBuf.toString("utf8").slice(0, 4000);
            if (
              isCustomerQuotaInsufficient(
                retryFetched.response.status,
                textPeek
              )
            ) {
              if (clientGone) return;
              if (headersSent) {
                // Headers already opened as SSE — branded quota frame, not retryable stream_cut.
                clearKa();
                try {
                  if (!res.writableEnded && !res.destroyed) {
                    res.write(
                      Buffer.from(
                        customerQuotaInsufficientSsePayload({
                          locale: clientLocale,
                        })
                      )
                    );
                    res.end();
                  }
                } catch {
                  /* ignore */
                }
                return;
              }
              tryWriteCustomerQuotaError(
                res,
                outHeaders,
                retryFetched.response.status,
                textPeek,
                clientLocale
              );
              return;
            }
            if (shouldSoftMapError(retryFetched.response.status, textPeek)) {
              if (clientGone) return;
              if (headersSent) {
                endOpenedSoft(textPeek);
                return;
              }
              endJsonSoft(
                textPeek,
                retryFetched.response.status >= 500
                  ? retryFetched.response.status
                  : 503
              );
              return;
            }
            // Non-streamable error — fall through buffered path
            fetched = retryFetched;
            fetched.buffer = errBuf;
            // break out to non-stream handling below
            activeUpstream = null;
            break;
          }
          activeFetched = retryFetched;
          activeUpstream = retryFetched.response;
          bootstrapResumed = true;
          if (retryFetched.retried || boot > 0) {
            outHeaders["x-cd-upstream-retried"] = "1";
            outHeaders["x-cd-upstream-attempts"] = String(
              (retryFetched.attempts || 1) + boot
            );
          }
          outHeaders["x-cd-stream-resumed"] = "1";
          // Refresh hop headers from new upstream (keep our x-cd-*)
          // Only if we have not already committed the client response.
          if (!headersSent) {
            const refreshed = {};
            activeUpstream.headers.forEach((v, k) => {
              if (k === "transfer-encoding" || k === "content-length") return;
              refreshed[k] = v;
            });
            stripUpstreamCorsHeaders(refreshed);
            stripUpstreamProviderHeaders(refreshed);
            for (const [k, v] of Object.entries(refreshed)) {
              if (k.toLowerCase().startsWith("x-cd-")) continue;
              outHeaders[k] = v;
            }
          }
        } catch (inner) {
          if (headersSent || res.headersSent) {
            endOpenedSoft(
              classifyStreamDetail(
                inner?.message || e?.message || "stream_bootstrap_failed"
              )
            );
            return;
          }
          endJsonSoft(
            classifyStreamDetail(
              inner?.message || e?.message || "stream_bootstrap_failed"
            )
          );
          return;
        }
      }
    }

    if (!activeUpstream || !activeUpstream.body || fetched.buffer != null) {
      // Buffered fallthrough — if SSE already opened, soft-end (cannot rewrite JSON).
      if (headersSent) {
        clearKa();
        if (!clientGone && !res.writableEnded) {
          try {
            const softSse = softUnavailableSsePayload({
              detail: "upstream_non_stream_after_open",
              locale: clientLocale,
              retryable: true,
            });
            res.write(Buffer.from(softSse));
            res.end();
          } catch {
            /* ignore */
          }
        }
        return;
      }
      // fall through to buffered non-stream path
    } else if (clientGone) {
      clearKa();
      cancelActiveReader();
      await finishPass(pass.usageText, true);
      return;
    } else {
      if (bootstrapResumed) {
        outHeaders["x-cd-stream-resumed"] = "1";
      }
      // API-212: headers should already be open; keep as safety net.
      openClientStream(activeUpstream.status);
      const decoder = new TextDecoder();
      const scrubber = createClientBodyScrubber(); // API-168 eco + API-172 OD
      let textBuf = "";
      let clientBytes = 0;
      const paced = passActive && Number(passDecision.tok_s) > 0;
      const framer = paced ? createSseFramer() : null;
      const pacer = paced ? createPacer(passDecision.tok_s) : null;
      const writeScrubbed = async (rawChunk) => {
        if (!rawChunk) return;
        textBuf += rawChunk;
        pass.usageText = textBuf;
        if (clientGone) return;
        if (textBuf.length > 2_000_000) {
          textBuf = textBuf.slice(-500_000);
        }
        let scrubbed = scrubber.push(rawChunk);
        const pieces = [];
        if (scrubbed && paced) {
          for (const block of framer.push(String(scrubbed))) {
            pieces.push(...paceSseBlock(block, {
              jsonObject: Boolean(passDecision.json_object),
              maxChars: Math.max(8, Math.floor(Number(passDecision.tok_s) / 2)),
            }));
          }
        } else if (scrubbed) {
          pieces.push(scrubbed);
        }
        for (const piece of pieces) {
          if (clientGone) return;
          try {
            res.write(Buffer.from(piece));
            clientBytes += Buffer.byteLength(piece);
          } catch {
            markClientGone();
            return;
          }
          if (paced) {
            const wait = pacer.delayFor(sseContentChars(piece));
            if (wait >= 4) await sleep(Math.min(wait, 1000));
          }
        }
      };
      try {
        // Process peeked first chunk
        if (firstChunk && !firstChunk.done && firstChunk.value) {
          armKa();
          await writeScrubbed(decoder.decode(firstChunk.value, { stream: true }));
        }
        if (!firstChunk || !firstChunk.done) {
          while (!clientGone) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength) {
              armKa();
              await writeScrubbed(decoder.decode(value, { stream: true }));
            }
          }
        }
        if (clientGone) {
          clearKa();
          cancelActiveReader();
          await finishPass(textBuf, true);
          return;
        }
        textBuf += decoder.decode();
        pass.usageText = textBuf;
        const tail = (framer ? framer.flush() : "") + (scrubber.flush() || "");
        if (tail) {
          try {
            res.write(Buffer.from(tail));
            clientBytes += Buffer.byteLength(tail);
          } catch {
            markClientGone();
            clearKa();
            await finishPass(textBuf, true);
            return;
          }
        }
        recordUsage(tokensFromStreamText(textBuf));
        await finishPass(textBuf, false);
        // If upstream ended without [DONE] and no deltas, surface soft SSE (rare)
        if (
          clientBytes === 0 &&
          !streamLooksComplete(textBuf) &&
          activeUpstream.status >= 200 &&
          activeUpstream.status < 300
        ) {
          const softSse = softUnavailableSsePayload({
            detail: "empty_stream",
            locale: clientLocale,
            retryable: true,
          });
          res.write(Buffer.from(softSse));
        }
      } catch (e) {
        clearKa();
        // API-194: client already left — release quietly (inflight via close/finish)
        if (clientGone || res.writableEnded || res.destroyed) {
          cancelActiveReader();
          await finishPass(pass.usageText || textBuf, true);
          return;
        }
        // API-181: never abrupt destroy — soft SSE if client already got headers
        try {
          if (!res.writableEnded && !res.destroyed) {
            if (!streamLooksComplete(textBuf)) {
              // If no assistant tokens yet, one silent upstream re-fetch into same response
              if (
                !streamHasAssistantDelta(textBuf) &&
                isConnectionError(e) &&
                !clientGone
              ) {
                try {
                  const mid = await fetchUpstreamWithRetry(target, {
                    method: "POST",
                    headers,
                    body: rewriteBody,
                  });
                  if (mid.response && mid.response.status >= 200 && mid.response.status < 300) pass.sawUpstream(mid.response);
                  // Only resume into a successful 2xx stream — never pipe 4xx/5xx bodies
                  if (
                    !clientGone &&
                    mid.response &&
                    mid.buffer == null &&
                    mid.response.body &&
                    mid.response.status >= 200 &&
                    mid.response.status < 300
                  ) {
                    outHeaders["x-cd-stream-resumed"] = "1";
                    const midReader = mid.response.body.getReader();
                    reader = midReader;
                    armKa();
                    while (!clientGone) {
                      const { done, value } = await midReader.read();
                      if (done) break;
                      if (value && value.byteLength) {
                        armKa();
                        await writeScrubbed(
                          decoder.decode(value, { stream: true })
                        );
                      }
                    }
                    if (clientGone) {
                      clearKa();
                      cancelActiveReader();
                      await finishPass(textBuf, true);
                      return;
                    }
                    textBuf += decoder.decode();
                    pass.usageText = textBuf;
                    const midTail = (framer ? framer.flush() : "") + (scrubber.flush() || "");
                    if (midTail) res.write(Buffer.from(midTail));
                    recordUsage(tokensFromStreamText(textBuf));
                    await finishPass(textBuf, false);
                    clearKa();
                    res.end();
                    return;
                  }
                } catch {
                  /* fall through to soft SSE */
                }
              }
              if (!clientGone) {
                const softSse = softUnavailableSsePayload({
                  detail: classifyStreamDetail(e || "stream_interrupted"),
                  locale: clientLocale,
                  retryable: true,
                });
                res.write(Buffer.from(softSse));
              }
            }
            if (!clientGone) res.end();
          }
        } catch {
          /* ignore */
        }
        return;
      }
      clearKa();
      if (!clientGone && !res.writableEnded) res.end();
      return;
    }
  }

  const finalUpstream = fetched.response || upstream;
  let outBuf =
    fetched.buffer != null
      ? fetched.buffer
      : Buffer.from(await finalUpstream.arrayBuffer());
  // Soft-map "no available channel" / CF 52x even if status was oddly non-503
  const textPeek = outBuf.toString("utf8").slice(0, 4000);
  if (
    tryWriteCustomerQuotaError(
      res,
      outHeaders,
      finalUpstream.status,
      textPeek,
      clientLocale
    )
  ) {
    return;
  }
  if (shouldSoftMapError(finalUpstream.status, textPeek)) {
    const soft = softUnavailableError({
      status: finalUpstream.status,
      detail: textPeek,
      retryable: true,
      locale: clientLocale,
      retryAfter: isCfEdgeTimeoutStatus(finalUpstream.status) ? 5 : 2,
    });
    Object.assign(outHeaders, soft.headers);
    if (isCfEdgeTimeoutStatus(finalUpstream.status)) {
      outHeaders["x-cd-upstream-edge"] = "timeout";
    }
    const softBuf = Buffer.from(JSON.stringify(soft.body));
    outHeaders["content-length"] = String(softBuf.length);
    res.writeHead(soft.status, outHeaders);
    res.end(softBuf);
    return;
  }
  recordUsage(tokensFromChatJson(outBuf));
  if (passActive) {
    pass.usageText = outBuf.toString("utf8");
    await finishPass(pass.usageText, false);
  }
  outBuf = scrubResponseModelJson(outBuf); // API-168 eco model field
  outBuf = scrubClientResponseBuffer(outBuf); // API-172 OD ids/strings
  outHeaders["content-length"] = String(outBuf.length);
  res.writeHead(finalUpstream.status, outHeaders);
  res.end(outBuf);
}

/** Loopback alone is not proof: a local reverse proxy also connects from it. */
function passInternalAllowed(req) {
  if (req.headers["x-forwarded-for"] || req.headers.forwarded) return false;
  const secret = String(process.env.CD_PASS_INTERNAL_SECRET || "");
  if (!secret) {
    const remote = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
    return remote === "127.0.0.1" || remote === "::1";
  }
  const got = String(req.headers["x-cd-pass-internal"] || "");
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

async function handlePassInternal(req, res, url) {
  const reply = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (!passInternalAllowed(req)) return reply(403, { ok: false, error: "internal_only" });
  if (req.method !== "POST") return reply(405, { ok: false, error: "method" });
  let body;
  try {
    body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
  } catch {
    return reply(400, { ok: false, error: "invalid_json" });
  }
  if (url.pathname === "/internal/pass/token-owner") {
    return reply(200, { ok: true, ...tokenOwner(body.token_key) });
  }
  if (url.pathname === "/internal/pass/token-quota") {
    const out = adjustTokenQuota(body);
    return reply(out.status, out.body);
  }
  return reply(404, { ok: false, error: "not_found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);
    url.pathname = normalizePathname(url.pathname);
    if (req.method === "GET" && url.pathname === "/health") {
      const snap = snapshot();
      const freeWin = resolveFreeApiWindow();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "routing-proxy",
          public_model: PUBLIC_MODEL,
          upstream: UPSTREAM,
          max_tokens_cap: MAX_TOKENS_CAP, // null = disabled (default)
          max_tokens_insane_limit: INSANE_MAX_TOKENS,
          upstream_retries: UPSTREAM_RETRIES,
          upstream_retry_ms: UPSTREAM_RETRY_MS,
          no_channel_retry_ms: NO_CHANNEL_RETRY_MS,
          // API-235: proxy re-issue on account-unusable / no-channel
          failover_retry_on: [
            "502",
            "503",
            "504",
            "402_wallet",
            "auth_account_unusable",
            "no_available_channel",
            "5xx_transient",
          ],
          // API-180 long-stream knobs
          client_keepalive_ms: CLIENT_KEEPALIVE_MS,
          sse_keepalive_ms: SSE_KEEPALIVE_MS,
          upstream_keepalive_ms: UPSTREAM_KEEPALIVE_MS,
          upstream_max_sockets: UPSTREAM_MAX_SOCKETS,
          request_timeout_ms: server.requestTimeout || 0,
          headers_timeout_ms: server.headersTimeout || 0,
          // API-181 soft-resume knobs
          stream_bootstrap_retries: STREAM_BOOTSTRAP_RETRIES,
          debug_delay_first_chunk_ms: DEBUG_DELAY_FIRST_CHUNK_MS,
          soft_locales: ["en", "zh-Hans", "zh-Hant"],
          // API-192 soft concurrency
          inflight: inflightSnapshot(),
          pass: { enabled: passEnabled(), breaker: passBreakerState(), retries: pendingPassRetries() },
          soft_map_cf_edge: "520-524",
          // API-194 mid-stream disconnect / clearer stream cuts
          stream_cut_code: "stream_interrupted",
          client_abort_cancels_upstream: true,
          route_mix_total: snap.total,
          free_api: {
            active: freeWin.active,
            reason: freeWin.reason,
            rpm_enabled: freeWin.rpm_enabled !== false,
            rpm_limit:
              freeWin.rpm_enabled === false ? null : freeWin.rpm_limit,
            rpm_tiers:
              freeWin.rpm_enabled === false
                ? []
                : publicRpmTiers(freeWin.cfg),
            usage: freeApiUsageStats(),
          },
        })
      );
      return;
    }

    if (
      req.method === "GET" &&
      (url.pathname === "/route-mix" || url.pathname === "/internal/route-mix")
    ) {
      const range = url.searchParams.get("range") || "";
      const snap = snapshot();
      let jsonl = null;
      if (range === "24h" || range === "7d" || range === "30d") {
        const hours = range === "24h" ? 24 : range === "7d" ? 24 * 7 : 24 * 30;
        jsonl = aggregateJsonlSince(Date.now() - hours * 3600 * 1000);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...snap, jsonl }));
      return;
    }

    // API-180: SSE survival probe (no upstream). Not on public Caddy (/v1* only).
    // Port publish is 127.0.0.1:8788 → container sees Docker bridge as peer, not 127.0.0.1.
    if (req.method === "GET" && url.pathname === "/internal/stream-survival") {
      const ra = String(req.socket?.remoteAddress || "").replace(
        /^::ffff:/,
        ""
      );
      const allowed =
        ra === "127.0.0.1" ||
        ra === "::1" ||
        /^10\./.test(ra) ||
        /^192\.168\./.test(ra) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(ra);
      if (!allowed) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "local_only" } }));
        return;
      }
      const seconds = Math.min(
        900,
        Math.max(1, Number(url.searchParams.get("seconds") || 30) || 30)
      );
      const interval = Math.min(
        30_000,
        Math.max(1_000, Number(url.searchParams.get("interval_ms") || SSE_KEEPALIVE_MS || 15_000) || 15_000)
      );
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-cd-survival-seconds": String(seconds),
        "x-cd-survival-interval-ms": String(interval),
      });
      const started = Date.now();
      let n = 0;
      const tick = () => {
        if (res.writableEnded || res.destroyed) return;
        const elapsed = (Date.now() - started) / 1000;
        if (elapsed >= seconds) {
          res.write(`data: ${JSON.stringify({ done: true, elapsed, pings: n })}\n\n`);
          res.end();
          return;
        }
        n += 1;
        res.write(`:\n\n`);
        res.write(`data: ${JSON.stringify({ ping: n, elapsed: Math.round(elapsed * 10) / 10 })}\n\n`);
        setTimeout(tick, interval);
      };
      res.write(`data: ${JSON.stringify({ start: true, seconds, interval_ms: interval })}\n\n`);
      setTimeout(tick, interval);
      req.on("close", () => {
        try {
          res.destroy();
        } catch {
          /* ignore */
        }
      });
      return;
    }

    if (url.pathname.startsWith("/internal/pass/")) {
      await handlePassInternal(req, res, url);
      return;
    }

    if (req.method === "POST" && isChatCompletions(url.pathname)) {
      await handleChat(req, res);
      return;
    }

    if (req.method === "GET" && isModelsList(url.pathname)) {
      await proxy(req, res, { filterModels: true });
      return;
    }

    // API-192: soft admit on other heavy relay paths (e.g. /v1/responses)
    if (req.method === "POST" && isPassAdmitPath(url.pathname) && !isChatCompletions(url.pathname)) {
      const locale = resolveClientLocale(req.headers["accept-language"]);
      const identity = requestIdentity(req, url);
      // Text relay paths keep the public chat model. Other /v1 APIs keep the caller's model.
      const rewriteModel = isHeavyRelayPath(url.pathname);
      let rewriteBody = null;
      let payload = null;
      try {
        const raw = await readBody(req);
        let publicChanged = false;
        if (rewriteModel) {
          const publicModel = enforcePublicModelBody(raw);
          if (!publicModel.ok) {
            res.writeHead(publicModel.status, { "content-type": "application/json" });
            res.end(JSON.stringify(publicModel.body));
            return;
          }
          payload = publicModel.payload;
          publicChanged = publicModel.changed;
          rewriteBody = publicModel.body;
        }
        if (payload == null && raw && raw.length) {
          try {
            payload = JSON.parse(raw.toString("utf8"));
          } catch {
            rewriteBody = raw;
            payload = null;
          }
        }
        if (payload && Array.isArray(payload.messages)) {
          const debug = applyPayloadLastUserDebugPrefix(payload);
          if (debug.msgId) {
            console.log(
              JSON.stringify({
                event: "cd_msg_debug",
                ts: debug.ts,
                msg: debug.msgId,
                applied: debug.applied,
                skipped: debug.skipped,
                index: debug.index,
                path: url.pathname,
              })
            );
          }
          payload = debug.payload;
          rewriteBody = Buffer.from(JSON.stringify(payload));
        } else if (payload != null && publicChanged) {
          rewriteBody = Buffer.from(JSON.stringify(payload));
        } else if (rewriteBody == null) {
          rewriteBody = raw;
        }
      } catch {
        /* fall through — proxy will read empty / fail open */
      }
      const billedModel =
        !rewriteModel && typeof payload?.model === "string" && payload.model
          ? payload.model
          : rewriteModel ? undefined : modelFromPath(url.pathname);
      const pass = createPassSession(res, identity, {
        payload: payload || {},
        model: billedModel,
        nonChat: !rewriteModel,
      });
      if (!(await pass.admit())) return;
      const passDecision = pass.decision;
      if (rewriteModel && pass.active && passDecision.model && payload && typeof payload === "object") {
        payload.model = passDecision.model;
        if (payload.stream && !isResponsesPath(url.pathname)) {
          payload.stream_options = { ...(payload.stream_options || {}), include_usage: true };
        }
        rewriteBody = Buffer.from(JSON.stringify(payload));
      }
      if (!(await pass.acquire(locale))) return;
      try {
        await proxy(req, res, { ...(rewriteBody != null ? { rewriteBody } : {}), pass });
      } finally {
        pass.awaitingUpstream = false;
        pass.cleanup();
      }
      return;
    }

    // Other relay routes can still spend quota. Hold a PAYG lease so they
    // cannot draw on a pass hold, and refuse pass_only keys.
    if (passEnabled() && isRelayPath(url.pathname) && req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      const identity = requestIdentity(req, url);
      const pass = createPassSession(res, identity, { nonChat: true });
      if (!(await pass.admit({ paygOnly: true }))) return;
      try {
        await proxy(req, res);
      } finally {
        pass.cleanup();
      }
      return;
    }

    await proxy(req, res);
  } catch (e) {
    // API-228: never emit gateway 502 from the soft-error path (use 503).
    const soft = softUnavailableError({
      status: 503,
      detail: e?.message || "routing_proxy_error",
      retryable: true,
    });
    // API-212: if SSE already opened, soft-end the stream (never second writeHead).
    if (res.headersSent) {
      try {
        if (!res.writableEnded && !res.destroyed) {
          const softSse = softUnavailableSsePayload({
            detail: e?.message || "routing_proxy_error",
            retryable: true,
          });
          res.write(Buffer.from(softSse));
          res.end();
        }
      } catch {
        /* ignore */
      }
      return;
    }
    res.writeHead(soft.status, soft.headers);
    res.end(JSON.stringify(soft.body));
  }
});

if (process.argv.includes("--smoke")) {
  const trivial = decidePool({ messages: [{ role: "user", content: "你好" }] });
  const vision = decidePool({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "这张图?" },
          { type: "image_url", image_url: { url: "data:image/png;base64,xx" } },
        ],
      },
    ],
  });
  // API-232: no debug text in messages[]; legacy echoed headers stripped; score strips too
  const {
    applyPayloadLastUserDebugPrefix: smokeApply,
    stripDebugPrefixFromText,
  } = await import("./lib/debug-prefix.js");
  const { flattenContentForScore } = await import("./lib/score.js");
  const smokeMsgs = [
    { role: "system", content: "You are helpful." },
    { role: "user", content: "old turn" },
    {
      role: "assistant",
      content: "[cd-debug] ts=2026-11-30T01:55:00Z msg=cdmsg_smoke00\n\nold reply",
    },
    { role: "user", content: "hello world" },
  ];
  const smokeOut = smokeApply(
    { messages: smokeMsgs },
    { ts: "2026-11-30T01:55:00Z", msgId: "cdmsg_smoke01" }
  );
  const scoreWithPrefix = decidePool({
    messages: [
      {
        role: "user",
        content:
          "[cd-debug] ts=2026-11-30T01:55:00Z msg=cdmsg_smoke01\n\n你好",
      },
    ],
  });
  const scoreBare = decidePool({ messages: [{ role: "user", content: "你好" }] });
  const smoke232 = {
    ids_allocated: smokeOut.msgId === "cdmsg_smoke01",
    not_applied: smokeOut.applied === false,
    no_marker_in_messages: !JSON.stringify(smokeOut.payload.messages).includes(
      "[cd-debug]"
    ),
    user_untouched:
      smokeOut.payload.messages[3].content === "hello world" &&
      smokeOut.payload.messages[1].content === "old turn",
    legacy_history_stripped:
      smokeOut.payload.messages[2].content === "old reply",
    strip_ok:
      stripDebugPrefixFromText(
        "[cd-debug] ts=2026-11-30T01:55:00Z msg=cdmsg_x\n\nhi"
      ) === "hi",
    score_unaffected:
      scoreWithPrefix.pool === scoreBare.pool &&
      scoreWithPrefix.score === scoreBare.score,
    flatten_strips:
      flattenContentForScore(
        "[cd-debug] ts=2026-11-30T01:55:00Z msg=cdmsg_x\n\n你好"
      ).trim() === "你好",
  };
  const api232Ok = Object.values(smoke232).every(Boolean);
  // API-228: customer quota vs upstream OD wallet must not share soft-map path
  const customerBody =
    '{"error":{"message":"Not enough quota to pre-consume for this request: ＄0.01 remaining, ＄0.02 required","type":"new_api_error","code":"insufficient_user_quota"}}';
  const customerBody2 =
    '{"error":{"message":"Insufficient user quota, remaining quota: ＄0.000000","type":"new_api_error","code":"insufficient_user_quota"}}';
  const upstream402 =
    '{"error":{"message":"Insufficient balance","code":"insufficient_balance"}}';
  const cq = customerQuotaInsufficientError({ locale: "zh-Hant" });
  const smokeQuota = {
    customer_preconsume: isCustomerQuotaInsufficient(403, customerBody),
    customer_user_quota: isCustomerQuotaInsufficient(403, customerBody2),
    customer_not_soft: !shouldSoftMapError(403, customerBody),
    upstream_402_soft: shouldSoftMapError(402, upstream402),
    upstream_402_not_customer: !isCustomerQuotaInsufficient(402, upstream402),
    branded_status: cq.status,
    branded_code: cq.body.error.code,
    branded_not_502: cq.status !== 502 && cq.status !== 402,
    sse_quota_code: false,
    sse_quota_not_retryable: false,
  };
  const sseQuota = customerQuotaInsufficientSsePayload({ locale: "zh-Hant" });
  smokeQuota.sse_quota_code = /"code":"insufficient_quota"/.test(sseQuota);
  smokeQuota.sse_quota_not_retryable = /"retryable":false/.test(sseQuota);
  const quotaOk =
    smokeQuota.customer_preconsume &&
    smokeQuota.customer_user_quota &&
    smokeQuota.customer_not_soft &&
    smokeQuota.upstream_402_soft &&
    smokeQuota.upstream_402_not_customer &&
    smokeQuota.branded_status === 403 &&
    smokeQuota.branded_code === "insufficient_quota" &&
    smokeQuota.branded_not_502 &&
    smokeQuota.sse_quota_code &&
    smokeQuota.sse_quota_not_retryable;
  console.log(
    JSON.stringify(
      {
        trivial: { pool: trivial.pool, model: mapUpstreamModel(trivial.pool) },
        vision: { pool: vision.pool, model: mapUpstreamModel(vision.pool) },
        api232_prefix: smoke232,
        api232_ok: api232Ok,
        api228_quota: smokeQuota,
        api228_ok: quotaOk,
      },
      null,
      2
    )
  );
  process.exit(quotaOk && api232Ok ? 0 : 1);
}

// API-180: Node 18+ defaults requestTimeout=300s — that forces "Continue" on long agent turns.
server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = CLIENT_KEEPALIVE_MS;
server.maxRequestsPerSocket = 0; // unlimited reuse

server.listen(PORT, BIND, () => {
  console.log(
    JSON.stringify({
      listening: `${BIND}:${PORT}`,
      upstream: UPSTREAM,
      public_model: PUBLIC_MODEL,
      request_timeout_ms: 0,
      client_keepalive_ms: CLIENT_KEEPALIVE_MS,
      sse_keepalive_ms: SSE_KEEPALIVE_MS,
    })
  );
});
