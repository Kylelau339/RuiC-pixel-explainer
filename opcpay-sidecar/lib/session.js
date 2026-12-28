/**
 * HttpOnly cookie session — user_id bound server-side to authenticated New API identity.
 * POST /session requires Bearer (+ New-Api-User); client user_id/username cannot open another ledger.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const COOKIE = "cd_pay_session";
const MAX_AGE_SEC = 60 * 60 * 24 * 14; // 14d

function secret() {
  const s = process.env.CD_PAY_SESSION_SECRET;
  if (!s) throw new Error("CD_PAY_SESSION_SECRET missing");
  return s;
}

function b64url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function fromB64url(s) {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function sign(payloadB64) {
  return b64url(createHmac("sha256", secret()).update(payloadB64).digest());
}

/**
 * Server-owned pay ledger key for a New API numeric user id.
 * Kept as `cd_uid_<N>` so existing credits.json balances migrate with zero remap.
 * Never derive keys from usernames (username `uid_4` must not become `cd_uid_4`).
 * @param {string|number|undefined|null} apiUserId
 * @returns {string|null}
 */
export function payUserIdForApiId(apiUserId) {
  const raw = String(apiUserId ?? "").trim();
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (!(n > 0) || !Number.isSafeInteger(n)) return null;
  return `cd_uid_${n}`;
}

/**
 * @deprecated Username must never mint a ledger key (collision with cd_uid_<N>).
 * Always returns null — kept so old imports fail closed.
 * @param {string} [_username]
 */
export function userIdFromUsername(_username) {
  return null;
}

/**
 * Parse a client-claimed pay user id. Accepts bare New API id or `cd_uid_<N>` only.
 * Rejects legacy `cd_<username>` shapes (including `cd_uid_*` that came from a username).
 * @param {string|number|undefined|null} userId
 * @param {string} [_username] ignored — username never aliases a ledger
 * @returns {string|null}
 */
export function resolvePayUserId(userId, _username) {
  const raw = String(userId ?? "").trim();
  if (/^\d+$/.test(raw)) return payUserIdForApiId(raw);
  const m = /^cd_uid_(\d+)$/i.exec(raw);
  if (m) return payUserIdForApiId(m[1]);
  return null;
}

/**
 * True when claimed id matches authenticated New API numeric id.
 * @param {string|number|undefined|null} claimed
 * @param {string|number} authApiId
 */
export function claimedUserMatchesAuth(claimed, authApiId) {
  if (claimed == null || String(claimed).trim() === "") return true;
  const authPay = payUserIdForApiId(authApiId);
  if (!authPay) return false;
  const claimedPay = resolvePayUserId(claimed);
  if (!claimedPay) return false;
  return claimedPay === authPay;
}

/**
 * @param {{ userId: string, username: string }} claims
 */
export function mintSession(claims) {
  const body = {
    uid: claims.userId,
    un: claims.username,
    iat: Math.floor(Date.now() / 1000),
    nonce: randomBytes(8).toString("hex"),
  };
  const payloadB64 = b64url(JSON.stringify(body));
  const sig = sign(payloadB64);
  return `${payloadB64}.${sig}`;
}

/**
 * @param {string | undefined} token
 * @returns {{ userId: string, username: string } | null}
 */
export function verifySession(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  let expected;
  try {
    expected = sign(payloadB64);
  } catch {
    return null;
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let body;
  try {
    body = JSON.parse(fromB64url(payloadB64).toString("utf8"));
  } catch {
    return null;
  }
  if (!body?.uid || !body?.iat) return null;
  if (Math.floor(Date.now() / 1000) - Number(body.iat) > MAX_AGE_SEC) return null;
  return { userId: String(body.uid), username: String(body.un || "") };
}

/**
 * @param {import('node:http').IncomingMessage} req
 */
export function readCookies(req) {
  const raw = req.headers.cookie || "";
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of String(raw).split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      /* skip a malformed cookie */
    }
  }
  return out;
}

/**
 * @param {import('node:http').IncomingMessage} req
 */
export function sessionFromRequest(req) {
  const cookies = readCookies(req);
  return verifySession(cookies[COOKIE]);
}

/**
 * @param {boolean} [secure]
 */
export function setSessionCookieHeader(token, secure = true) {
  const parts = [
    `${COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${MAX_AGE_SEC}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookieHeader(secure = true) {
  const parts = [
    `${COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export { COOKIE, MAX_AGE_SEC };
