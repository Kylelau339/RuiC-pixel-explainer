/**
 * Routing-proxy client for sidecar pass admission.
 * Admission is off unless CD_PASS_ENABLED is set. When the sidecar is down,
 * only pass_only keys and users with an active pass are refused.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { contentChars } from "./sse-pace.js";

const SIDECAR = (process.env.CD_PASS_SIDECAR_URL || "http://127.0.0.1:8790").replace(/\/$/, "");

function envNum(name, fallback, min = 0) {
  const n = Number(process.env[name]);
  return process.env[name] != null && process.env[name] !== "" && Number.isFinite(n) && n >= min ? n : fallback;
}

export function passEnabled() {
  return /^(1|true|yes|on)$/i.test(String(process.env.CD_PASS_ENABLED || "").trim());
}

export function normalizeTokenKey(tokenKey) {
  let raw = String(tokenKey || "").trim();
  if (!raw) return "";
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (/^sk-/i.test(raw)) raw = raw.slice(3);
  return raw.split("-")[0];
}

function payDataDir() {
  return process.env.CD_PAY_DATA_DIR || "/opt/cachedeep/opcpay-sidecar/data";
}

function billingModeFile() {
  return path.join(payDataDir(), "pass-billing-modes.json");
}

let lastGoodModes = null;
let modeStamp = null;

function lastGoodModeFile() {
  return `${billingModeFile()}.last-good`;
}

function parseModeFile(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad_modes");
  return data;
}

function readBillingModes() {
  try {
    const file = billingModeFile();
    const st = fs.statSync(file, { bigint: true });
    const stamp = `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
    if (lastGoodModes && stamp === modeStamp) return lastGoodModes;
    const data = parseModeFile(file);
    lastGoodModes = data;
    modeStamp = stamp;
    try {
      fs.writeFileSync(lastGoodModeFile(), JSON.stringify(data));
    } catch {
      /* memory cache still covers this process */
    }
    return data;
  } catch {
    modeStamp = null;
    if (lastGoodModes) return lastGoodModes;
    try {
      lastGoodModes = parseModeFile(lastGoodModeFile());
      return lastGoodModes;
    } catch {
      return null;
    }
  }
}

function localMode(tokenKey) {
  const raw = normalizeTokenKey(tokenKey);
  if (!raw) return "auto";
  const data = readBillingModes();
  if (!data) return "auto";
  const fp = createHash("sha256").update(raw).digest("hex").slice(0, 24);
  return data?.byKey?.[fp]?.mode || "auto";
}

let activeUsers = { at: 0, users: {} };

/** Snapshot of users with an active pass, written by the sidecar. */
function hasActivePass(userId, nowMs = Date.now()) {
  if (userId == null || userId === "") return false;
  if (nowMs - activeUsers.at > 2000) {
    activeUsers.at = nowMs;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(payDataDir(), "pass-active-users.json"), "utf8"));
      if (data?.users && typeof data.users === "object") activeUsers.users = data.users;
    } catch {
      /* keep the last snapshot */
    }
  }
  const id = String(userId).replace(/^cd_uid_/, "");
  const until = Date.parse(activeUsers.users[id] || "");
  return Number.isFinite(until) && until > nowMs;
}

function sidecarFallback(tokenKey, sidecar, userId) {
  const mode = localMode(tokenKey);
  const protect = mode === "pass_only" || (mode !== "payg_only" && hasActivePass(userId));
  if (protect) {
    return {
      ok: false,
      billing: "reject",
      http_status: 503,
      error: "pass_billing_unavailable",
      message: "通行證計費暫時無法確認，請稍後再試。",
      retry_after: 2,
      sidecar,
    };
  }
  return { billing: "payg", ok: true, sidecar };
}

export function resetBillingModeCache() {
  lastGoodModes = null;
  modeStamp = null;
  activeUsers = { at: 0, users: {} };
  try {
    fs.unlinkSync(lastGoodModeFile());
  } catch {
    /* absent */
  }
}

const breaker = { failures: 0, openUntil: 0, probing: false, checked: false };
let probeTimer = null;

export function resetPassBreaker() {
  breaker.failures = 0;
  breaker.openUntil = 0;
  breaker.probing = false;
  breaker.checked = false;
  clearTimeout(probeTimer);
  probeTimer = null;
}

export function passBreakerState() {
  return { open: breaker.openUntil > Date.now(), failures: breaker.failures };
}

function breakerAllows() {
  if (!breaker.openUntil) return true;
  if (Date.now() < breaker.openUntil || breaker.probing) return false;
  breaker.probing = true;
  return "trial";
}

function breakerSuccess() {
  resetPassBreaker();
}

function breakerFailure(trial) {
  // A request sent before the breaker opened says nothing new when it fails late.
  if (breaker.openUntil && !trial) return;
  breaker.probing = false;
  breaker.failures += 1;
  if (!breaker.openUntil && breaker.failures < envNum("CD_PASS_BREAKER_FAILURES", 3, 1)) return;
  breaker.openUntil = Date.now() + envNum("CD_PASS_BREAKER_COOLDOWN_MS", 5000, 1);
  // Admission failed although the health check passed, so only the cooldown can reopen it.
  if (breaker.checked) breaker.checked = false;
  else scheduleProbe();
}

/** Checks the sidecar in the background so recovery does not wait out the cooldown. */
function scheduleProbe() {
  if (probeTimer) return;
  probeTimer = setTimeout(async () => {
    let up = false;
    try {
      const res = await fetch(`${SIDECAR}/health`, { signal: AbortSignal.timeout(1000) });
      up = res.ok;
      await res.body?.cancel();
    } catch {
      /* still down */
    }
    probeTimer = null;
    if (!breaker.openUntil || breaker.openUntil <= Date.now()) return;
    if (!up) return scheduleProbe();
    breaker.checked = true;
    breaker.openUntil = Date.now();
  }, envNum("CD_PASS_BREAKER_PROBE_MS", 500, 10));
  probeTimer.unref?.();
}

function internalHeaders() {
  const headers = { "content-type": "application/json", accept: "application/json" };
  const secret = String(process.env.CD_PASS_INTERNAL_SECRET || "");
  if (secret) headers["x-cd-pass-internal"] = secret;
  return headers;
}

async function post(pathname, body, timeoutMs = 4000) {
  const res = await fetch(`${SIDECAR}${pathname}`, {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

const OUTAGE_RETRY_MS = 200;

/**
 * During a sidecar outage a user with an active pass is held briefly, then refused.
 * PAYG would charge Deep for usage the pass covers, and could spend the temporary
 * quota of a pass request that is still open.
 */
export async function admitPass(input) {
  const deadline = Date.now() + envNum("CD_PASS_OUTAGE_WAIT_MS", 5000);
  for (;;) {
    const decision = await admitPassOnce(input);
    // A timed-out admission may still be running in the sidecar, so it is not sent again.
    const outage = decision.sidecar && decision.sidecar !== "timeout" && decision.billing === "reject";
    if (!outage || Date.now() + OUTAGE_RETRY_MS >= deadline || input.cancelled?.()) return decision;
    await new Promise((resolve) => setTimeout(resolve, OUTAGE_RETRY_MS));
  }
}

async function admitPassOnce({ userId, tokenKey, payload, billingModel, anyModel, paygOnly, token }) {
  if (!passEnabled()) return { billing: "payg", ok: true, sidecar: "disabled" };
  if (!userId && !tokenKey) return { billing: "payg", ok: true };
  const key = normalizeTokenKey(tokenKey);
  const allowed = breakerAllows();
  if (!allowed) return sidecarFallback(key, "circuit_open", userId);
  const suffix = randomUUID().replace(/-/g, "").slice(0, 20);
  const paygLeaseId = `payg_${suffix}`;
  const leaseId = `lease_${suffix}`;
  const abandon = (reason) => {
    breakerFailure(allowed === "trial");
    void releasePass(leaseId, paygLeaseId);
    return sidecarFallback(key, reason, userId);
  };
  try {
    const { data } = await post(
      "/internal/pass/admit",
      {
        user_id: userId,
        token_key: key,
        payload: paygOnly ? {} : payload,
        input_tokens: paygOnly ? 0 : estimatePromptTokens(payload),
        lease_id: leaseId,
        payg_lease_id: paygLeaseId,
        billing_model: billingModel || undefined,
        any_model: anyModel === true || undefined,
        payg_only: paygOnly === true || undefined,
        token: token || undefined,
      },
      envNum("CD_PASS_ADMIT_TIMEOUT_MS", 4000, 100),
    );
    if (!data || !data.billing) return abandon("empty");
    breakerSuccess();
    return data;
  } catch (e) {
    return abandon(e?.name === "TimeoutError" ? "timeout" : "unreachable");
  }
}

export function attachPassRequest(leaseId, requestId) {
  if (!leaseId || !requestId) return;
  post("/internal/pass/attach", { lease_id: leaseId, request_id: requestId }, 2000).catch(() => {});
}

const retryQueue = new Map();
let retryTimer = null;

function retryBaseMs() {
  return envNum("CD_PASS_SETTLE_RETRY_MS", 2000, 10);
}

function queueRetry(id, pathname, body) {
  if (!id || retryQueue.has(id)) return;
  retryQueue.set(id, { pathname, body, attempt: 0, at: Date.now() + retryBaseMs(), since: Date.now() });
  if (!retryTimer) {
    retryTimer = setInterval(() => void drainRetries(), Math.min(1000, retryBaseMs()));
    retryTimer.unref?.();
  }
}

let draining = false;
async function drainRetries() {
  if (draining) return;
  draining = true;
  try {
    for (const [id, job] of retryQueue) {
      if (job.at > Date.now()) continue;
      let done = false;
      try {
        const { status, data } = await post(job.pathname, job.body, 10_000);
        done = status < 500 && status !== 403 && data?.ok !== false;
      } catch {
        /* retry later */
      }
      if (done || Date.now() - job.since > 30 * 60_000) {
        retryQueue.delete(id);
        continue;
      }
      job.attempt += 1;
      job.at = Date.now() + Math.min(60_000, retryBaseMs() * 2 ** job.attempt);
    }
  } finally {
    draining = false;
    if (!retryQueue.size && retryTimer) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  }
}

export function pendingPassRetries() {
  return retryQueue.size;
}

export async function settlePass(body) {
  const payload = { ...body, finished_at: body.finished_at || new Date().toISOString() };
  try {
    const { status, data } = await post("/internal/pass/settle", payload, 10_000);
    if (status >= 500 || status === 403 || data?.ok === false) queueRetry(payload.lease_id, "/internal/pass/settle", payload);
  } catch {
    queueRetry(payload.lease_id, "/internal/pass/settle", payload);
  }
}

export async function releasePass(leaseId, alsoLeaseId) {
  if (!leaseId) return;
  const body = alsoLeaseId ? { lease_id: leaseId, also_lease_id: alsoLeaseId } : { lease_id: leaseId };
  try {
    const { status, data } = await post("/internal/pass/release", body);
    if (status >= 500 || data?.ok === false) queueRetry(leaseId, "/internal/pass/release", body);
  } catch {
    queueRetry(leaseId, "/internal/pass/release", body);
  }
}

const TEXT_FIELDS = [
  "text", "content", "input", "output", "parts", "arguments", "reasoning", "reasoning_content",
  "thinking", "summary", "refusal", "tool_calls", "function_call", "functionCall", "functionResponse",
  "function", "args", "response", "tool_use", "tool_result", "contents",
];

function jsonChars(value) {
  if (value == null) return 0;
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

function addTextChars(value, state, depth = 0) {
  if (value == null || depth > 12) return;
  if (typeof value === "string") {
    state.chars += value.length;
    return;
  }
  if (Array.isArray(value)) {
    for (const part of value) addTextChars(part, state, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  for (const field of TEXT_FIELDS) {
    const child = value[field];
    if (child == null) continue;
    if (typeof child === "object" && !Array.isArray(child) && (field === "input" || field === "args" || field === "arguments" || field === "response" || field === "output")) {
      state.chars += jsonChars(child);
      continue;
    }
    addTextChars(child, state, depth + 1);
  }
  if (value.image_url || value.inlineData || value.inline_data || value.type === "image" || value.type === "input_image") {
    state.chars += 4 * 800;
  }
}

export function estimatePromptTokens(payload) {
  const state = { chars: 0 };
  for (const field of ["messages", "prompt", "input", "instructions", "system", "contents", "systemInstruction", "system_instruction", "prefix", "suffix"]) {
    addTextChars(payload?.[field], state);
  }
  for (const field of ["tools", "functions", "response_format", "text"]) {
    if (payload?.[field] != null) state.chars += jsonChars(payload[field]);
  }
  return Math.ceil(state.chars / 4);
}

function withPromptFloor(usage, payload) {
  const prompt = Math.max(0, Math.floor(Number(usage?.prompt_tokens) || 0));
  if (prompt > 0) return usage;
  const estimated = estimatePromptTokens(payload);
  if (!(estimated > 0)) return usage;
  return {
    prompt_tokens: estimated,
    completion_tokens: Math.max(0, Math.floor(Number(usage?.completion_tokens) || 0)),
    cache_tokens: Math.max(0, Math.floor(Number(usage?.cache_tokens) || 0)),
    estimated: true,
  };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function usageFromObject(usage) {
  if (!usage || typeof usage !== "object") return null;
  let prompt = num(usage.prompt_tokens) || num(usage.input_tokens) || num(usage.promptTokenCount);
  let completion = num(usage.completion_tokens) || num(usage.output_tokens) || num(usage.candidatesTokenCount) + num(usage.thoughtsTokenCount);
  const anthropicCache = num(usage.cache_read_input_tokens);
  if (usage.input_tokens != null && (usage.cache_read_input_tokens != null || usage.cache_creation_input_tokens != null)) {
    prompt += anthropicCache + num(usage.cache_creation_input_tokens);
  }
  const reasoning = num(usage.completion_tokens_details?.reasoning_tokens) || num(usage.output_tokens_details?.reasoning_tokens);
  if (reasoning > completion) completion = reasoning;
  const cache =
    num(usage.prompt_tokens_details?.cached_tokens) ||
    num(usage.input_tokens_details?.cached_tokens) ||
    num(usage.prompt_cache_hit_tokens) ||
    num(usage.cachedContentTokenCount) ||
    anthropicCache ||
    num(usage.cache_tokens);
  if (!prompt && !completion) return null;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    cache_tokens: cache,
    estimated: false,
  };
}

function eventUsage(event) {
  return event?.usage || event?.response?.usage || event?.message?.usage || event?.usageMetadata || null;
}

function bufferedOutputChars(body) {
  let chars = contentChars(body);
  for (const item of Array.isArray(body?.output) ? body.output : []) {
    chars += typeof item?.arguments === "string" ? item.arguments.length : 0;
    for (const part of [...(Array.isArray(item?.content) ? item.content : []), ...(Array.isArray(item?.summary) ? item.summary : [])]) {
      if (typeof part?.text === "string") chars += part.text.length;
    }
  }
  for (const part of Array.isArray(body?.content) ? body.content : []) {
    chars += (part?.text?.length || 0) + (part?.thinking?.length || 0) + (part?.input ? jsonChars(part.input) : 0);
  }
  return chars;
}

export function usageFromSseText(text, payload) {
  const rawText = String(text || "");
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const events = Array.isArray(parsed) ? parsed : [parsed];
      let direct = null;
      let chars = 0;
      for (const event of events) {
        direct = usageFromObject(eventUsage(event)) || direct;
        chars += bufferedOutputChars(event);
      }
      if (direct) return withPromptFloor(direct, payload);
      return withPromptFloor(
        { prompt_tokens: 0, completion_tokens: chars ? Math.max(1, Math.ceil(chars / 4)) : 0, cache_tokens: 0, estimated: true },
        payload,
      );
    } catch {
      /* fall through to SSE scan */
    }
  }
  let usage = null;
  let chars = 0;
  for (const line of rawText.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      const event = JSON.parse(raw);
      const found = eventUsage(event);
      if (found && typeof found === "object") usage = { ...(usage || {}), ...found };
      chars += contentChars(event);
    } catch {
      /* ignore */
    }
  }
  const parsed = usageFromObject(usage);
  if (parsed) return withPromptFloor(parsed, payload);
  return withPromptFloor(
    {
      prompt_tokens: 0,
      completion_tokens: chars ? Math.max(1, Math.ceil(chars / 4)) : 0,
      cache_tokens: 0,
      estimated: true,
    },
    payload
  );
}
