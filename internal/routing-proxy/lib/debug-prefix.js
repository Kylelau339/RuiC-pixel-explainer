/**
 * API-232 — gateway debug correlation header on the **last user turn only**.
 *
 * Placement (cache-safe):
 *   - Mutate only the newest `role:user` message in outbound `messages`.
 *   - System prompt + prior history stay byte-stable → DeepSeek prompt-cache hits.
 *   - Never rewrite earlier user turns (that would bust the cached prefix).
 *
 * Format (UTC ISO-8601 with Z, machine-grepable):
 *   [cd-debug] ts=2026-11-30T01:55:00Z msg=cdmsg_a1b2c3d4e5f6
 *
 *   <original user content>
 *
 * ComplexityScore: callers should score the **pre-prefix** payload, or use
 * `stripDebugPrefixFromText` / `contentWithoutDebugPrefix` when reading text.
 */

import { randomBytes } from "node:crypto";

/** Leading marker — also used to detect / skip double-prefix. */
export const DEBUG_MARKER = "[cd-debug]";

/**
 * Match a leading debug header (optional blank line after).
 * Groups: ts, msg id.
 */
export const DEBUG_PREFIX_RE =
  /^\[cd-debug\]\s+ts=(\S+)\s+msg=([A-Za-z0-9_-]+)\s*(?:\r?\n(?:\r?\n)?)?/;

/**
 * UTC timeslot — stable machine format (always Z, no ms).
 * @param {Date} [d]
 */
export function utcTimeslot(d = new Date()) {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** @returns {string} e.g. cdmsg_a1b2c3d4e5f6 */
export function newMessageId() {
  return `cdmsg_${randomBytes(6).toString("hex")}`;
}

/**
 * @param {{ ts: string, msgId: string }} meta
 */
export function formatDebugHeader({ ts, msgId }) {
  return `${DEBUG_MARKER} ts=${ts} msg=${msgId}\n\n`;
}

/**
 * @param {string} text
 */
export function textHasDebugPrefix(text) {
  return DEBUG_PREFIX_RE.test(String(text || ""));
}

/**
 * Strip leading debug header from plain text (scoring / grep helpers).
 * @param {string} text
 */
export function stripDebugPrefixFromText(text) {
  return String(text || "").replace(DEBUG_PREFIX_RE, "");
}

/**
 * @param {unknown} content
 * @returns {boolean}
 */
export function contentHasDebugPrefix(content) {
  if (typeof content === "string") return textHasDebugPrefix(content);
  if (!Array.isArray(content)) return false;
  for (const part of content) {
    if (typeof part === "string" && textHasDebugPrefix(part)) return true;
    if (part?.type === "text" && textHasDebugPrefix(part.text || "")) return true;
  }
  return false;
}

/**
 * Content with debug header removed (string or multimodal parts).
 * @param {unknown} content
 */
export function contentWithoutDebugPrefix(content) {
  if (typeof content === "string") return stripDebugPrefixFromText(content);
  if (!Array.isArray(content)) return content;
  return content.map((part) => {
    if (typeof part === "string") return stripDebugPrefixFromText(part);
    if (part?.type === "text" && typeof part.text === "string") {
      return { ...part, text: stripDebugPrefixFromText(part.text) };
    }
    return part;
  });
}

/**
 * Prepend header to user content (string or multimodal array).
 * @param {unknown} content
 * @param {string} header
 * @returns {{ content: unknown, skipped: boolean }}
 */
export function prependDebugHeader(content, header) {
  if (contentHasDebugPrefix(content)) {
    return { content, skipped: true };
  }
  if (content == null || content === "") {
    return { content: header.trimEnd() + "\n", skipped: false };
  }
  if (typeof content === "string") {
    return { content: header + content, skipped: false };
  }
  if (Array.isArray(content)) {
    // Insert a dedicated text part at index 0 so image parts stay intact.
    return {
      content: [{ type: "text", text: header.trimEnd() }, ...content],
      skipped: false,
    };
  }
  // Unknown shape — stringify via header-only string wrap is unsafe; skip.
  return { content, skipped: true };
}

/**
 * Index of the last `role:user` message, or -1.
 * @param {unknown[]} messages
 */
export function lastUserIndex(messages) {
  if (!Array.isArray(messages)) return -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") return i;
  }
  return -1;
}

/**
 * Apply debug header to **last user turn only** (mutates a shallow copy of messages).
 * System + prior history untouched for prompt-cache stability.
 *
 * @param {unknown[]} messages
 * @param {{ ts?: string, msgId?: string, now?: Date }} [opts]
 * @returns {{
 *   messages: unknown[],
 *   applied: boolean,
 *   skipped: boolean,
 *   ts: string|null,
 *   msgId: string|null,
 *   index: number,
 * }}
 */
export function applyLastUserDebugPrefix(messages, opts = {}) {
  const list = Array.isArray(messages) ? messages.map((m) => ({ ...m })) : [];
  const idx = lastUserIndex(list);
  if (idx < 0) {
    return {
      messages: list,
      applied: false,
      skipped: false,
      ts: null,
      msgId: null,
      index: -1,
    };
  }

  const ts = opts.ts || utcTimeslot(opts.now);
  const msgId = opts.msgId || newMessageId();
  const header = formatDebugHeader({ ts, msgId });
  const { content, skipped } = prependDebugHeader(list[idx].content, header);
  if (skipped) {
    // Already prefixed (e.g. client echoed prior gateway header) — leave alone.
    const m = String(
      typeof list[idx].content === "string"
        ? list[idx].content
        : Array.isArray(list[idx].content)
          ? list[idx].content.find((p) => p?.type === "text")?.text || ""
          : ""
    ).match(DEBUG_PREFIX_RE);
    return {
      messages: list,
      applied: false,
      skipped: true,
      ts: m?.[1] || ts,
      msgId: m?.[2] || msgId,
      index: idx,
    };
  }
  list[idx] = { ...list[idx], content };
  return {
    messages: list,
    applied: true,
    skipped: false,
    ts,
    msgId,
    index: idx,
  };
}

/**
 * Chat / responses payload helper: only touch `messages` last user turn.
 * Does not mutate `input` string forms of Responses API (no stable last-user slot).
 *
 * @param {Record<string, unknown>} payload
 * @param {{ ts?: string, msgId?: string, now?: Date }} [opts]
 */
export function applyPayloadLastUserDebugPrefix(payload, opts = {}) {
  const out = { ...payload };
  if (!Array.isArray(out.messages)) {
    return {
      payload: out,
      applied: false,
      skipped: false,
      ts: null,
      msgId: null,
      index: -1,
    };
  }
  const result = applyLastUserDebugPrefix(out.messages, opts);
  out.messages = result.messages;
  return { payload: out, ...result };
}
