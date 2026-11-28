/**
 * P0 #3 — client-supplied code / idempotency_key charset gate.
 * Keep this module tiny so server.js only needs a one-line import.
 */
import { createHash } from "node:crypto";

export const ORDER_ID_SAFE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSafeOrderToken(value) {
  return typeof value === "string" && ORDER_ID_SAFE_RE.test(value);
}

/**
 * @param {unknown} value
 * @param {"code"|"idempotency_key"|string} [field]
 * @returns {{ ok: true, value: string } | { ok: false, error: string, message: string }}
 */
export function requireSafeOrderToken(value, field = "token") {
  const s = String(value ?? "").trim();
  if (!isSafeOrderToken(s)) {
    return {
      ok: false,
      error: `${field}_invalid`,
      message: `${field} must match [A-Za-z0-9_-]{1,64}`,
    };
  }
  return { ok: true, value: s };
}

/** @deprecated alias — prefer requireSafeOrderToken */
export function requireSafeToken(value, field = "token") {
  return requireSafeOrderToken(value, field);
}

/** @deprecated alias — prefer isSafeOrderToken */
export function isSafeToken(value) {
  return isSafeOrderToken(value);
}

/**
 * Neutralize a stored poisoned token without deleting the finance row.
 * @param {unknown} value
 * @param {string} [prefix]
 * @returns {{ value: string, scrubbed: boolean }}
 */
export function scrubOrderToken(value, prefix = "scrubbed") {
  const s = String(value ?? "");
  if (isSafeOrderToken(s)) return { value: s, scrubbed: false };
  const digest = createHash("sha256").update(s).digest("hex").slice(0, 16);
  return { value: `${prefix}_${digest}`.slice(0, 64), scrubbed: true };
}

/** @deprecated alias */
export function scrubToken(value, prefix = "scrubbed") {
  return scrubOrderToken(value, prefix);
}
