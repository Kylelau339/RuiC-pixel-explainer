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

function len(value) {
  return typeof value === "string" ? value.length : 0;
}

/** Characters of generated content in one response event, ignoring the envelope. */
export function contentChars(payload) {
  if (!payload || typeof payload !== "object") return 0;
  let chars = 0;
  for (const choice of Array.isArray(payload.choices) ? payload.choices : []) {
    const d = choice?.delta || choice?.message || {};
    chars += len(choice?.text) + len(d.content) + len(d.reasoning_content) + len(d.reasoning) + len(d.refusal);
    chars += len(d.function_call?.arguments) + len(d.function_call?.name);
    for (const call of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
      chars += len(call?.function?.arguments) + len(call?.function?.name);
    }
  }
  const delta = payload.delta;
  if (typeof delta === "string") chars += delta.length;
  else if (delta && typeof delta === "object") {
    chars += len(delta.text) + len(delta.thinking) + len(delta.partial_json);
  }
  for (const cand of Array.isArray(payload.candidates) ? payload.candidates : []) {
    for (const part of cand?.content?.parts || []) {
      chars += len(part?.text);
      if (part?.functionCall) chars += JSON.stringify(part.functionCall).length;
    }
  }
  return chars;
}

/** Generated content characters in one SSE block. */
export function sseContentChars(block) {
  let chars = 0;
  for (const line of String(block || "").split("\n")) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      chars += contentChars(JSON.parse(raw));
    } catch {
      /* not an event */
    }
  }
  return chars;
}

/** Splits a byte stream into whole SSE blocks so pacing never cuts an event. */
export function createSseFramer() {
  let pending = "";
  return {
    push(chunk) {
      pending += chunk;
      const blocks = [];
      let end;
      while ((end = /\r?\n\r?\n/.exec(pending))) {
        const cut = end.index + end[0].length;
        blocks.push(pending.slice(0, cut));
        pending = pending.slice(cut);
      }
      return blocks;
    },
    flush() {
      const rest = pending;
      pending = "";
      return rest;
    },
  };
}

/** Accumulates fractional tokens so tiny events are not each rounded up. */
export function createPacer(tokPerSec, now = () => Date.now()) {
  const rate = Number(tokPerSec);
  let nextAt = 0;
  return {
    delayFor(chars) {
      if (!(rate > 0) || !(chars > 0)) return 0;
      const t = now();
      if (nextAt < t) nextAt = t;
      nextAt += (chars / 4 / rate) * 1000;
      return Math.max(0, Math.round(nextAt - t));
    },
  };
}
