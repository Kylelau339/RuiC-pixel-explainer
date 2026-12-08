/**
 * Captcha grant window for OTP resend (API-164).
 * First send must pass captcha; resend_verify may skip only while grant is live.
 * Never trust client skipCaptcha flags.
 */
const grants = new Map();

export const CAPTCHA_GRANT_TTL_SEC = Number(
  process.env.CD_CAPTCHA_GRANT_TTL_SEC || 30 * 60
);

function keyFor(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

function prune(now) {
  if (grants.size <= 5000) return;
  for (const [k, until] of grants) {
    if (until <= now) grants.delete(k);
  }
}

/** Record that this mailbox passed captcha on a send path. */
export function markCaptchaGrant(email, { sec = CAPTCHA_GRANT_TTL_SEC } = {}) {
  const k = keyFor(email);
  if (!k) return;
  const ttl = Math.max(60, Number(sec) || CAPTCHA_GRANT_TTL_SEC);
  grants.set(k, Date.now() + ttl * 1000);
  prune(Date.now());
}

/** True if a recent captcha-gated send succeeded for this mailbox. */
export function hasCaptchaGrant(email) {
  const k = keyFor(email);
  if (!k) return false;
  const until = grants.get(k) || 0;
  const now = Date.now();
  if (until <= now) {
    grants.delete(k);
    return false;
  }
  return true;
}
