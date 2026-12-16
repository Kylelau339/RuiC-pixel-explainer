/**
 * API-232 — gateway debug correlation (ts + msg id).
 *
 * The correlation ids are logged and sent upstream as `x-cd-msg-ts` /
 * `x-cd-msg-id` headers only. They are NEVER written into `messages[]`: models
 * echo/translate the leading user text, which leaked
 * `[cd-debug] ts=… msg=cdmsg_…` into DeepSelect results (2026-12). Legacy
 * headers echoed back by clients in history are stripped before forwarding.
 *
 * Legacy format (strip only):
 *   [cd-debug] ts=2026-11-30T01:55:00Z msg=cdmsg_a1b2c3d4e5f6
 *
 *   <original user content>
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
 * Strip a legacy `[cd-debug]` header from every message's content so a client
 * that echoed a leaked header in history cannot feed it back to the model.
 * Returns the original array when nothing changed.
 * @param {unknown[]} messages
 * @returns {{ messages: unknown[], stripped: number }}
 */
export function stripDebugPrefixFromMessages(messages) {
  if (!Array.isArray(messages)) return { messages: [], stripped: 0 };
  let stripped = 0;
  const out = messages.map((m) => {
    if (!m || typeof m !== "object" || !contentHasDebugPrefix(m.content)) {
      return m;
    }
    stripped++;
    return { ...m, content: contentWithoutDebugPrefix(m.content) };
  });
  return { messages: stripped ? out : messages, stripped };
}

/**
 * Chat payload helper: allocate correlation ids and sanitize `messages`.
 * Never adds text to any message.
 *
 * @param {Record<string, unknown>} payload
 * @param {{ ts?: string, msgId?: string, now?: Date }} [opts]
 * @returns {{
 *   payload: Record<string, unknown>,
 *   applied: false,
 *   skipped: boolean,
 *   stripped: number,
 *   ts: string|null,
 *   msgId: string|null,
 *   index: number,
 * }}
 */
export function applyPayloadLastUserDebugPrefix(payload, opts = {}) {
  const out = { ...payload };
  if (!Array.isArray(out.messages)) {
    return {
      payload: out,
      applied: false,
      skipped: false,
      stripped: 0,
      ts: null,
      msgId: null,
      index: -1,
    };
  }
  const { messages, stripped } = stripDebugPrefixFromMessages(out.messages);
  out.messages = messages;
  return {
    payload: out,
    applied: false,
    skipped: stripped > 0,
    stripped,
    ts: opts.ts || utcTimeslot(opts.now),
    msgId: opts.msgId || newMessageId(),
    index: lastUserIndex(out.messages),
  };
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
