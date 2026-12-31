/**
 * In-memory IP / action rate limits for auth abuse (API-164 / API-217).
 * Complements per-email OTP cooldown — stops cross-mailbox spam from one IP.
 * OTP send also keys on real IP + email hash (not domain-only).
 */
import { createHash } from "node:crypto";
import { normalizeEmailCanonical } from "./gmail-normalize.js";

const store = new Map();

function prune(now) {
  if (store.size <= 8000) return;
  for (const [k, row] of store) {
    if (!row?.resetsAt || row.resetsAt <= now) store.delete(k);
  }
  while (store.size > 8000) store.delete(store.keys().next().value);
}

/**
 * Stable short hash of canonical email for rate-limit keys (no PII in maps).
 * @param {string} email
 * @returns {string}
 */
export function emailRateHash(email) {
  const canon =
    normalizeEmailCanonical(email) ||
    String(email || "")
      .trim()
      .toLowerCase();
  if (!canon) return "empty";
  return createHash("sha256").update(`cd-otp:${canon}`).digest("hex").slice(0, 16);
}

/**
 * Dual key: real IP + email hash (API-217).
 * @param {string} ip
 * @param {string} email
 */
export function ipEmailRateKey(ip, email) {
  const a = String(ip || "").trim() || "unknown";
  return `${a}:${emailRateHash(email)}`;
}

/**
 * OTP send limits: real IP bucket + IP×email-hash bucket (API-217).
 * Not domain-only — distinct mailboxes on one IP still share the IP cap.
 * @param {string} ip
 * @param {string} email
 */
export function checkSendCodeRateLimits(ip, email) {
  const rlIp = checkAuthRateLimit("send_code", ip, AUTH_RATE.sendCodeIp);
  if (!rlIp.ok) return rlIp;
  const rlPair = checkAuthRateLimit(
    "send_code_ip_email",
    ipEmailRateKey(ip, email),
    AUTH_RATE.sendCodeIpEmail
  );
  if (!rlPair.ok) return rlPair;
  return rlIp;
}

/**
 * @param {string} bucket e.g. send_code | register | slide_challenge | send_code_ip_email
 * @param {string} key IP or other id
 * @param {{ max: number, windowSec: number }} opts
 * @returns {{ ok: true, remaining: number, limit: number, windowSec: number } | { ok: false, error: string, retryAfterSec: number, limit: number, windowSec: number }}
 */
export function checkAuthRateLimit(bucket, key, opts) {
  const max = Math.max(1, Number(opts?.max) || 10);
  const windowSec = Math.max(1, Number(opts?.windowSec) || 3600);
  const id = String(key || "").trim() || "unknown";
  const k = `${bucket}:${id}`;
  const now = Date.now();
  prune(now);
  let row = store.get(k);
  if (!row || row.resetsAt <= now) {
    row = { count: 0, resetsAt: now + windowSec * 1000 };
  }
  if (row.count >= max) {
    store.set(k, row);
    return {
      ok: false,
      error: "rate_limited",
      retryAfterSec: Math.max(1, Math.ceil((row.resetsAt - now) / 1000)),
      limit: max,
      windowSec,
    };
  }
  row.count += 1;
  store.set(k, row);
  return {
    ok: true,
    remaining: Math.max(0, max - row.count),
    limit: max,
    windowSec,
  };
}

/** Env-tunable defaults (safe for welcome-grant signup surface). */
export const AUTH_RATE = {
  sendCodeIp: {
    max: Number(process.env.CD_AUTH_SEND_IP_MAX || 8),
    windowSec: Number(process.env.CD_AUTH_SEND_IP_WINDOW_SEC || 3600),
  },
  /** Per real-IP + email-hash (not domain). Caps same-mailbox retries / scripted pairs. */
  sendCodeIpEmail: {
    max: Number(process.env.CD_AUTH_SEND_IP_EMAIL_MAX || 3),
    windowSec: Number(process.env.CD_AUTH_SEND_IP_EMAIL_WINDOW_SEC || 600),
  },
  registerIp: {
    max: Number(process.env.CD_AUTH_REGISTER_IP_MAX || 5),
    windowSec: Number(process.env.CD_AUTH_REGISTER_IP_WINDOW_SEC || 3600),
  },
  slideChallengeIp: {
    max: Number(process.env.CD_AUTH_SLIDE_IP_MAX || 20),
    windowSec: Number(process.env.CD_AUTH_SLIDE_IP_WINDOW_SEC || 600),
  },
  slideVerifyIp: {
    max: Number(process.env.CD_AUTH_SLIDE_VERIFY_IP_MAX || 30),
    windowSec: Number(process.env.CD_AUTH_SLIDE_VERIFY_IP_WINDOW_SEC || 600),
  },
  /** Cached public reads such as status history and the payment catalog. */
  publicReadIp: {
    max: Number(process.env.CD_PUBLIC_READ_IP_MAX || 120),
    windowSec: Number(process.env.CD_PUBLIC_READ_IP_WINDOW_SEC || 60),
  },
  /** Public status-page live probe (expensive upstream check). */
  statusProbeIp: {
    max: Number(process.env.CD_STATUS_PROBE_IP_MAX || 6),
    windowSec: Number(process.env.CD_STATUS_PROBE_IP_WINDOW_SEC || 60),
  },
};
