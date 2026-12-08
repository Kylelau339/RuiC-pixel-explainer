/**
 * In-memory email-change OTP challenges.
 * Codes stored as sha256 hashes — never log plaintext.
 */
import { createHash, timingSafeEqual } from "node:crypto";

const TTL_MS = Number(process.env.CD_EMAIL_CHANGE_TTL_MS || 10 * 60 * 1000);
/** @type {Map<string, { email: string, hash: string, exp: number, userId: number }>} */
const pending = new Map();

function keyFor(userId) {
  return `u:${Number(userId)}`;
}

function hashCode(code) {
  return createHash("sha256")
    .update(String(code || "").trim().toUpperCase())
    .digest();
}

/**
 * @param {{ userId: number, email: string, code: string }} opts
 */
export function saveEmailChangeChallenge(opts) {
  const userId = Number(opts.userId);
  const email = String(opts.email || "")
    .trim()
    .toLowerCase();
  if (!(userId > 0) || !email.includes("@")) return { ok: false, error: "invalid_args" };
  pending.set(keyFor(userId), {
    userId,
    email,
    hash: hashCode(opts.code).toString("hex"),
    exp: Date.now() + Math.max(60_000, TTL_MS),
  });
  if (pending.size > 5000) {
    const now = Date.now();
    for (const [k, v] of pending) {
      if (v.exp <= now) pending.delete(k);
    }
  }
  return { ok: true, ttlMs: TTL_MS };
}

/**
 * @param {{ userId: number, email: string, code: string }} opts
 */
export function consumeEmailChangeChallenge(opts) {
  const userId = Number(opts.userId);
  const email = String(opts.email || "")
    .trim()
    .toLowerCase();
  const code = String(opts.code || "").trim();
  if (!(userId > 0) || !email.includes("@") || !/^[A-Za-z0-9]{6}$/.test(code)) {
    return { ok: false, error: "invalid_args" };
  }
  const row = pending.get(keyFor(userId));
  if (!row) return { ok: false, error: "otp_expired" };
  if (row.exp <= Date.now()) {
    pending.delete(keyFor(userId));
    return { ok: false, error: "otp_expired" };
  }
  if (row.email !== email) return { ok: false, error: "email_mismatch" };
  const a = Buffer.from(row.hash, "hex");
  const b = hashCode(code);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, error: "invalid_code" };
  }
  pending.delete(keyFor(userId));
  return { ok: true, email: row.email, userId: row.userId };
}

export function clearEmailChangeChallenge(userId) {
  pending.delete(keyFor(userId));
}
