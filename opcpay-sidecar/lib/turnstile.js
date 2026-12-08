/**
 * Cloudflare Turnstile verify (sidecar). Mock-ok when secret unset.
 */

export const TURNSTILE_SITEKEY =
  process.env.TURNSTILE_SITEKEY || "0x4AAAAAAGBxLHsjdGZxpRTP";

export function isLiveSitekey(sitekey = TURNSTILE_SITEKEY) {
  const k = String(sitekey || "").trim();
  return Boolean(k) && !k.includes("CACHEDEEP") && !k.includes("PLACEHOLDER");
}

/**
 * @param {{ token: string, ip?: string }} opts
 */
export async function verifyTurnstile(opts) {
  const secret = process.env.TURNSTILE_SECRET_KEY || "";
  const token = String(opts.token || "").trim();
  if (!token) return { ok: false, error: "missing_captcha" };

  if (!secret) {
    return {
      ok: true,
      mock: true,
      provider: "turnstile",
      message: "TURNSTILE_SECRET_KEY missing — mock verify",
    };
  }

  const body = new URLSearchParams({
    secret,
    response: token,
    ...(opts.ip ? { remoteip: opts.ip } : {}),
  });
  const res = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!data.success) {
    return { ok: false, mock: false, error: "captcha_failed", provider: "turnstile", data };
  }
  return { ok: true, mock: false, provider: "turnstile", data };
}
