/**
 * Helpers for the extension trial chat proxy: never forward raw upstream
 * failures, and detect streams that die before producing any content.
 */

export const UPSTREAM_BUSY_CODE = "upstream_busy";
export const UPSTREAM_BUSY_STATUS = 503;
export const UPSTREAM_BUSY_RETRY_AFTER_S = 5;
export const UPSTREAM_BUSY_MESSAGE =
  "AI service is temporarily busy. Please retry in a moment.";

/**
 * Clean, non-paywall error body. `need_login` is always false and the code is
 * never trial_exhausted, so the extension treats it as a transient failure.
 * @param {{ request_id?: string, trial?: object }} [opts]
 */
export function upstreamBusyBody(opts = {}) {
  const body = {
    ok: false,
    error: {
      code: UPSTREAM_BUSY_CODE,
      message: UPSTREAM_BUSY_MESSAGE,
      retryable: true,
    },
    need_login: false,
    message: UPSTREAM_BUSY_MESSAGE,
    request_id: opts.request_id || undefined,
  };
  if (opts.trial) body.trial = opts.trial;
  return body;
}

/** Log-safe, truncated, single-line upstream summary (server logs only). */
export function summarizeUpstream(text, max = 160) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/(sk|cdx)-[A-Za-z0-9_-]{6,}/g, "$1-***")
    .slice(0, max);
}

function eventHasContent(json) {
  if (!json || typeof json !== "object") return false;
  const choice = Array.isArray(json.choices) ? json.choices[0] : null;
  const delta = choice?.delta;
  if (delta) {
    if (typeof delta.content === "string" && delta.content.length) return true;
    if (
      typeof delta.reasoning_content === "string" &&
      delta.reasoning_content.length
    )
      return true;
    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length) return true;
  }
  const msg = choice?.message;
  if (msg && typeof msg.content === "string" && msg.content.length) return true;
  return false;
}

/**
 * Classify the bytes buffered so far.
 * @returns {"content"|"error"|"pending"}
 */
export function classifyBufferedStream(text, { ended = false } = {}) {
  const lines = String(text).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith(":")) continue;
    let payload = null;
    if (line.startsWith("data:")) payload = line.slice(5).trim();
    else if (line.startsWith("{")) payload = line;
    else if (line.startsWith("event:") || line.startsWith("id:")) continue;
    else {
      if (ended) return "error";
      continue;
    }
    if (payload === "[DONE]") return "error";
    let json;
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    if (json?.error) return "error";
    if (eventHasContent(json)) return "content";
  }
  if (ended) return "error";
  return "pending";
}

/**
 * Read from an upstream stream until the first content chunk.
 * Resolves `{ ok:true, reader, initial }` (initial = buffered Uint8Arrays to
 * replay to the client) or `{ ok:false, reason }` after cancelling upstream.
 */
export async function primeUpstreamStream(upstreamRes, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 45_000;
  const body = upstreamRes?.body;
  if (!body || typeof body.getReader !== "function") {
    return { ok: false, reason: "no_body" };
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const initial = [];
  let text = "";
  const deadline = Date.now() + timeoutMs;
  const signal = opts.signal;

  const cancel = async () => {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
  };

  let onAbort;
  const aborted = new Promise((resolve) => {
    if (!signal) return;
    if (signal.aborted) return resolve({ aborted: true });
    onAbort = () => resolve({ aborted: true });
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const cleanup = () => {
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  };

  try {
    return await primeLoop();
  } finally {
    cleanup();
  }

  async function primeLoop() {
  while (true) {
    if (signal?.aborted) {
      await cancel();
      return { ok: false, reason: "client_disconnected" };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      await cancel();
      return { ok: false, reason: "first_chunk_timeout" };
    }
    let timer;
    let chunk;
    try {
      chunk = await Promise.race([
        aborted,
        reader.read(),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve({ timeout: true }), remaining);
        }),
      ]);
    } catch (e) {
      await cancel();
      return { ok: false, reason: `stream_error:${e?.message || e}` };
    } finally {
      clearTimeout(timer);
    }
    if (chunk?.aborted) {
      await cancel();
      return { ok: false, reason: "client_disconnected" };
    }
    if (chunk?.timeout) {
      await cancel();
      return { ok: false, reason: "first_chunk_timeout" };
    }
    if (chunk.done) {
      const verdict = classifyBufferedStream(text, { ended: true });
      if (verdict === "content") {
        return { ok: true, reader: null, initial };
      }
      return { ok: false, reason: "ended_before_content" };
    }
    initial.push(chunk.value);
    text += decoder.decode(chunk.value, { stream: true });
    const verdict = classifyBufferedStream(text);
    if (verdict === "error") {
      await cancel();
      return { ok: false, reason: "upstream_stream_error" };
    }
    if (verdict === "content") return { ok: true, reader, initial };
  }
  }
}
