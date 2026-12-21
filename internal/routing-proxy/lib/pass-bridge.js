/**
 * Routing-proxy client for sidecar pass admission.
 * Sidecar down → PAYG continues. Pass decisions never leak upstream names.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const SIDECAR = (process.env.CD_PASS_SIDECAR_URL || "http://127.0.0.1:8790").replace(/\/$/, "");

function normalizeTokenKey(tokenKey) {
  let raw = String(tokenKey || "").trim();
  if (!raw) return "";
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (/^sk-/i.test(raw)) raw = raw.slice(3);
  return raw;
}

function billingModeFile() {
  const dir =
    process.env.CD_PAY_DATA_DIR ||
    "/opt/cachedeep/opcpay-sidecar/data";
  return path.join(dir, "pass-billing-modes.json");
}

let lastGoodModes = null;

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
    const data = parseModeFile(billingModeFile());
    lastGoodModes = data;
    try {
      fs.writeFileSync(lastGoodModeFile(), JSON.stringify(data));
    } catch {
      /* memory cache still covers this process */
    }
    return data;
  } catch {
    if (lastGoodModes) return lastGoodModes;
    try {
      lastGoodModes = parseModeFile(lastGoodModeFile());
      return lastGoodModes;
    } catch {
      return null;
    }
  }
}

function localPassOnly(tokenKey) {
  const raw = normalizeTokenKey(tokenKey);
  if (!raw) return false;
  const data = readBillingModes();
  if (!data) return false;
  const fp = createHash("sha256").update(raw).digest("hex").slice(0, 24);
  return data?.byKey?.[fp]?.mode === "pass_only";
}

function billingModesKnown() {
  return Boolean(readBillingModes());
}

function sidecarFallback(tokenKey, sidecar) {
  const unavailable = {
    ok: false,
    billing: "reject",
    http_status: 503,
    error: "pass_billing_unavailable",
    message: "通行證計費暫時無法確認，請稍後再試。",
    sidecar,
  };
  if (!billingModesKnown() || localPassOnly(tokenKey)) return unavailable;
  return { billing: "payg", ok: true, sidecar };
}

export function resetBillingModeCache() {
  lastGoodModes = null;
  try {
    fs.unlinkSync(lastGoodModeFile());
  } catch {
    /* absent */
  }
}

function internalHeaders() {
  const headers = { "content-type": "application/json", accept: "application/json" };
  const secret = String(process.env.CD_PASS_INTERNAL_SECRET || "");
  if (secret) headers["x-cd-pass-internal"] = secret;
  return headers;
}

async function post(pathname, body) {
  const res = await fetch(`${SIDECAR}${pathname}`, {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

export async function admitPass({ userId, tokenKey, payload, billingModel }) {
  if (!userId && !tokenKey) return { billing: "payg", ok: true };
  const paygLeaseId = `payg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    const { data } = await post("/internal/pass/admit", {
      user_id: userId,
      token_key: tokenKey,
      payload,
      payg_lease_id: paygLeaseId,
      billing_model: billingModel || undefined,
    });
    if (!data || !data.billing) {
      await releasePass(data?.payg_lease_id || paygLeaseId);
      return sidecarFallback(tokenKey, "empty");
    }
    return data;
  } catch {
    await releasePass(paygLeaseId);
    return sidecarFallback(tokenKey, "unreachable");
  }
}

export async function settlePass(body) {
  try {
    await post("/internal/pass/settle", body);
  } catch {
    /* ledger retry is sidecar-side; request already finished */
  }
}

export async function releasePass(leaseId) {
  if (!leaseId) return;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await post("/internal/pass/release", { lease_id: leaseId });
      return;
    } catch {
      /* retry once; sidecar lease TTL clears a lease that never releases */
    }
  }
}

function addTextChars(value, state) {
  if (typeof value === "string") {
    state.chars += value.length;
    return;
  }
  if (Array.isArray(value)) {
    for (const part of value) addTextChars(part, state);
    return;
  }
  if (!value || typeof value !== "object") return;
  if (typeof value.text === "string") state.chars += value.text.length;
  if (typeof value.content === "string" || Array.isArray(value.content)) addTextChars(value.content, state);
  if (typeof value.input === "string" || Array.isArray(value.input)) addTextChars(value.input, state);
}

export function estimatePromptTokens(payload) {
  const state = { chars: 0 };
  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  for (const msg of messages) addTextChars(msg?.content, state);
  addTextChars(payload?.prompt, state);
  addTextChars(payload?.input, state);
  addTextChars(payload?.instructions, state);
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

function usageFromObject(usage) {
  if (!usage || typeof usage !== "object") return null;
  const prompt = Number(usage.prompt_tokens || usage.input_tokens || 0);
  const completion = Number(usage.completion_tokens || usage.output_tokens || 0);
  const cache = Number(
    usage.prompt_tokens_details?.cached_tokens ||
      usage.input_tokens_details?.cached_tokens ||
      usage.cache_tokens ||
      0
  );
  if (!prompt && !completion) return null;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    cache_tokens: cache,
    estimated: false,
  };
}

export function usageFromSseText(text, payload) {
  const rawText = String(text || "");
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const direct = usageFromObject(parsed?.usage);
      if (direct) return withPromptFloor(direct, payload);
    } catch {
      /* fall through to SSE scan */
    }
  }
  const lines = rawText.split("\n");
  let usage = null;
  let contentChars = 0;
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      const payload = JSON.parse(raw);
      if (payload?.usage) usage = payload.usage;
      const delta = payload?.choices?.[0]?.delta?.content;
      if (typeof delta === "string") contentChars += delta.length;
      const responseDelta = payload?.delta;
      if (typeof responseDelta === "string") contentChars += responseDelta.length;
    } catch {
      /* ignore */
    }
  }
  const parsed = usageFromObject(usage);
  if (parsed) return withPromptFloor(parsed, payload);
  return withPromptFloor(
    {
      prompt_tokens: 0,
      completion_tokens: contentChars ? Math.max(1, Math.ceil(contentChars / 4)) : 0,
      cache_tokens: 0,
      estimated: true,
    },
    payload
  );
}
