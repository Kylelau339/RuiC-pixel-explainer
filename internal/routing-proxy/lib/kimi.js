/**
 * Request shaping for the public kimi-k3.2-flash model.
 * Upstream ignores n, logprobs, and thinking toggles, and caps output at
 * 32,000 tokens.
 */
export const KIMI_CONTEXT_BUDGET = 232_000;
export const KIMI_MAX_OUTPUT = 32_000;

const IGNORED_PARAMS = ["logprobs", "top_logprobs", "thinking", "enable_thinking"];

/**
 * Mutates payload in place.
 * @returns {{ ignored: string[], clamped: boolean }}
 */
export function normalizeKimiRequest(payload) {
  const ignored = [];
  let clamped = false;

  for (const key of ["max_tokens", "max_completion_tokens"]) {
    if (Number(payload[key]) > KIMI_MAX_OUTPUT) {
      payload[key] = KIMI_MAX_OUTPUT;
      clamped = true;
    }
  }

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
  if (/context[ _-]?(length|window|limit)|too long|maximum context|input.{0,20}(too long|exceed)|exceed.{0,30}(context|input)/i.test(message)) {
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
  if (/unsupported|not supported|unrecognized|unknown (field|parameter)|invalid (parameter|value)/i.test(message)) {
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
