/**
 * Resend / verification OTP cooldown (in-memory).
 * Keyed by kind + canonical email (Gmail dots/+tag and other +alias share a bucket).
 */
import { normalizeEmailCanonical } from "./gmail-normalize.js";

const store = new Map();

export const OTP_COOLDOWN_SEC = Number(process.env.CD_OTP_COOLDOWN_SEC || 60);

function normEmail(email) {
  return normalizeEmailCanonical(email);
}

function keyFor(kind, email) {
  return `${kind}:${normEmail(email)}`;
}

/**
 * @param {string} kind e.g. verify_email | password_reset | resend_verify
 * @param {string} email
 * @returns {{ ok: true } | { ok: false, retryAfterSec: number, error: string }}
 */
export function checkOtpCooldown(kind, email) {
  const k = keyFor(kind, email);
  const until = store.get(k) || 0;
  const now = Date.now();
  if (until > now) {
    return {
      ok: false,
      error: "otp_cooldown",
      retryAfterSec: Math.ceil((until - now) / 1000),
      cooldownSec: OTP_COOLDOWN_SEC,
    };
  }
  return { ok: true, cooldownSec: OTP_COOLDOWN_SEC };
}

export function markOtpSent(kind, email, { sec = OTP_COOLDOWN_SEC } = {}) {
  const k = keyFor(kind, email);
  store.set(k, Date.now() + Math.max(1, Number(sec) || OTP_COOLDOWN_SEC) * 1000);
  // opportunistic prune
  if (store.size > 5000) {
    const now = Date.now();
    for (const [kk, until] of store) {
      if (until <= now) store.delete(kk);
    }
  }
}

export function cooldownStatus(kind, email) {
  const k = keyFor(kind, email);
  const until = store.get(k) || 0;
  const now = Date.now();
  if (until > now) {
    return {
      active: true,
      retryAfterSec: Math.ceil((until - now) / 1000),
      cooldownSec: OTP_COOLDOWN_SEC,
    };
  }
  return { active: false, retryAfterSec: 0, cooldownSec: OTP_COOLDOWN_SEC };
}
