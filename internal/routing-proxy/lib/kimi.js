/**
 * Request shaping for the public kimi-k3.2-flash model.
 * Upstream ignores n, logprobs, and thinking toggles, and caps output at
 * 32,000 tokens.
 */
export const KIMI_CONTEXT_BUDGET = 232_000;
export const KIMI_MAX_OUTPUT = 32_000;

const IGNORED_PARAMS = ["logprobs", "top_logprobs", "thinking", "enable_thinking"];
const LIMIT_PARAMS = ["max_tokens", "max_completion_tokens", "max_output_tokens"];
const FOLDED_PARAMS = new Set([...LIMIT_PARAMS, ...IGNORED_PARAMS, "n", "response_format"]);

/** New API matches JSON keys case-insensitively, so fold the keys this module controls. */
export function foldKimiKeys(payload) {
  for (const k of Object.keys(payload)) {
    const low = k.toUpperCase().toLowerCase();
    if (k === low || !FOLDED_PARAMS.has(low)) continue;
    if (payload[low] == null) payload[low] = payload[k];
    delete payload[k];
  }
  return payload;
}

/**
 * Structured output cannot be enforced upstream, so refuse it up front.
 * @returns {{ status: number, body: object } | null}
 */
export function kimiUnsupportedRequest(payload) {
  foldKimiKeys(payload);
  if (payload.response_format?.type !== "json_schema") return null;
  return {
    status: 400,
    body: {
      error: {
        message: "kimi-k3.2-flash does not support response_format json_schema. Use json_object instead.",
        type: "invalid_request_error",
        param: "response_format",
        code: "unsupported_parameter",
      },
    },
  };
}

/**
 * Mutates payload in place.
 * @returns {{ ignored: string[], clamped: boolean }}
 */
export function normalizeKimiRequest(payload, limit = KIMI_MAX_OUTPUT) {
  const ignored = [];
  let clamped = false;
  const cap = Math.min(KIMI_MAX_OUTPUT, limit > 0 ? limit : KIMI_MAX_OUTPUT);
  foldKimiKeys(payload);

  if ("max_output_tokens" in payload) {
    if (payload.max_tokens == null && payload.max_completion_tokens == null) payload.max_tokens = payload.max_output_tokens;
    delete payload.max_output_tokens;
  }
  let limited = false;
  for (const key of LIMIT_PARAMS) {
    if (!(key in payload)) continue;
    const n = Math.floor(Number(payload[key]));
    if (!Number.isFinite(n) || n <= 0) {
      delete payload[key];
      continue;
    }
    limited = true;
    if (n > cap) {
      payload[key] = cap;
      clamped = true;
    } else payload[key] = n;
  }
  if (!limited) payload.max_tokens = cap;

  if (payload.n != null && Number(payload.n) !== 1) {
    delete payload.n;
    ignored.push("n");
  }
  for (const key of IGNORED_PARAMS) {
    if (key in payload) {
      delete payload[key];
      ignored.push(key);
    }
  }

  return { ignored, clamped };
}

/**
 * Clearer client error for Kimi limit or parameter rejections.
 * @returns {{ status: number, body: object } | null}
 */
export function kimiClientError(status, text) {
  if (status !== 400 && status !== 413 && status !== 422) return null;
  let message = "";
  try {
    const json = JSON.parse(text);
    message = String(json?.error?.message || json?.message || "");
  } catch {
    message = String(text || "");
  }
  if (/context[ _-]?(length|window|limit|budget)|maximum context|(input|prompt)( is| tokens?)?( is)? too long|(input|prompt)( length| tokens?)? exceeds?|exceeds?.{0,30}(context|input token)/i.test(message)) {
    return {
      status: 400,
      body: {
        error: {
          message: `kimi-k3.2-flash input is too long. Keep context within ${KIMI_CONTEXT_BUDGET} tokens.`,
          type: "invalid_request_error",
          code: "context_length_exceeded",
        },
      },
    };
  }
  if (/unsupported|not supported|unrecognized (request )?(argument|field|parameter)|unknown (field|parameter)/i.test(message)) {
    return {
      status: 400,
      body: {
        error: {
          message: `kimi-k3.2-flash does not support one of the request parameters: ${message.slice(0, 200)}`,
          type: "invalid_request_error",
          code: "unsupported_parameter",
        },
      },
    };
  }
  return null;
}
