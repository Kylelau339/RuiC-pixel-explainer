/**
 * SSE token pacer. Splits only plain assistant text.
 * reasoning_content, tool_calls, and json_object payloads stay in one event.
 */

export function paceDelayMs(tokenCount, tokPerSec) {
  const rate = Number(tokPerSec);
  const n = Math.max(0, Number(tokenCount) || 0);
  if (!(rate > 0) || n <= 0) return 0;
  return Math.ceil((n / rate) * 1000);
}

function eventHasFragileDelta(payload) {
  const choice = payload?.choices?.[0];
  const delta = choice?.delta || choice?.message || {};
  if (delta.reasoning_content) return true;
  if (delta.tool_calls) return true;
  if (payload?.usage) return true;
  return false;
}

/**
 * Split one SSE data payload into paced text slices.
 * @returns {object[]} payloads to emit in order
 */
export function sliceSsePayload(payload, { maxChars = 24, jsonObject = false } = {}) {
  if (!payload || typeof payload !== "object") return [payload];
  if (jsonObject || eventHasFragileDelta(payload)) return [payload];
  const choice = payload.choices?.[0];
  const delta = choice?.delta;
  const text = delta && typeof delta.content === "string" ? delta.content : null;
  if (text == null || text.length <= maxChars) return [payload];
  const out = [];
  for (let i = 0; i < text.length; i += maxChars) {
    const piece = text.slice(i, i + maxChars);
    const last = i + maxChars >= text.length;
    out.push({
      ...payload,
      choices: [
        {
          ...choice,
          finish_reason: last ? choice.finish_reason ?? null : null,
          delta: { ...delta, content: piece },
        },
      ],
    });
  }
  return out;
}

/**
 * Rewrite a complete SSE block. Comment keepalives pass through unchanged.
 */
export function paceSseBlock(block, opts = {}) {
  const lines = String(block || "").split("\n");
  if (lines.every((line) => !line || line.startsWith(":"))) return [block];
  const dataLines = lines.filter((line) => line.startsWith("data:"));
  if (dataLines.length !== 1) return [block];
  const raw = dataLines[0].slice(5).trim();
  if (!raw || raw === "[DONE]") return [block];
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return [block];
  }
  const slices = sliceSsePayload(payload, opts);
  if (slices.length === 1 && slices[0] === payload) return [block];
  return slices.map((slice) => `data: ${JSON.stringify(slice)}\n\n`);
}

export function estimateSentTokens(text) {
  const chars = String(text || "").length;
  if (!chars) return 0;
  return Math.max(1, Math.ceil(chars / 4));
}
