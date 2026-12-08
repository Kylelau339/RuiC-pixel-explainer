/**
 * API-220 owned admin auth helper — unify `/api/pay/admin/*` gates.
 * No fail-open when tokens unset. No `?token=` query auth (XSS residual).
 */
import { timingSafeEqual } from "node:crypto";
import {
  requireAdminSession,
  ADMIN_ROLE_MIN,
} from "./admin-gate.js";

/** Constant-time string compare for shared admin tokens. */
function safeTokenEqual(a, b) {
  const aa = Buffer.from(String(a ?? ""), "utf8");
  const bb = Buffer.from(String(b ?? ""), "utf8");
  if (aa.length !== bb.length) return false;
  return timingSafeEqual(aa, bb);
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @returns {{ accessToken: string, userId: string }}
 */
export function bearerAndUser(req) {
  const auth = req.headers.authorization || "";
  const accessToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const userId =
    req.headers["new-api-user"] ||
    req.headers["x-new-api-user"] ||
    "";
  return { accessToken, userId: String(userId || "").trim() };
}

function sharedAdminToken() {
  return (
    process.env.CD_PAY_ADMIN_TOKEN ||
    process.env.CD_SITE_ADMIN_TOKEN ||
    ""
  );
}

/** Header-only shared token (never query string). */
function sharedTokenFromRequest(req) {
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const headerTok = String(req.headers["x-cd-admin-token"] || "").trim();
  return headerTok || bearer || "";
}

/**
 * Preferred admin gate: Bearer JWT + New-Api-User, role ≥ 10.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {(req: any, res: any, status: number, body: any) => void} send
 */
export async function requireAdminOrSend(req, res, send) {
  try {
    const { accessToken, userId } = bearerAndUser(req);
    return await requireAdminSession({ accessToken, userId });
  } catch (e) {
    send(req, res, e.status || 401, {
      ok: false,
      error: e.code || e.message || "admin_unauthorized",
      role: e.role,
      admin_role_min: ADMIN_ROLE_MIN,
    });
    return null;
  }
}

/**
 * Unified pay-admin gate: Bearer role≥10 first; deprecated shared header token.
 * Never fail-open. Never accept `?token=`.
 * @returns {Promise<{ kind: 'session'|'token_deprecated', me?: object }|null>}
 */
export async function requirePayAdminOrSend(req, res, _url, send) {
  const { accessToken, userId } = bearerAndUser(req);
  if (accessToken && userId) {
    try {
      const me = await requireAdminSession({ accessToken, userId });
      return { kind: "session", me };
    } catch {
      /* try deprecated shared token */
    }
  }
  const token = sharedAdminToken();
  const got = sharedTokenFromRequest(req);
  // If Bearer was a user JWT that failed role check, still allow exact shared token match.
  if (token && got && safeTokenEqual(got, token)) {
    return { kind: "token_deprecated", me: null };
  }
  send(req, res, 401, {
    ok: false,
    error: "admin_unauthorized",
    admin_role_min: ADMIN_ROLE_MIN,
  });
  return null;
}

/**
 * Site-admin token (header) OR New API admin session. No fail-open, no query token.
 * @returns {Promise<boolean>}
 */
export async function requireSiteAdminOrSession(req, res, _url, send) {
  const token = sharedAdminToken();
  const got = String(req.headers["x-cd-admin-token"] || "").trim();
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token && got && safeTokenEqual(got, token)) return true;
  if (token && bearer && safeTokenEqual(bearer, token)) return true;
  // Fall through: New API admin session (Bearer is access token, not site token)
  const me = await requireAdminOrSend(req, res, send);
  return Boolean(me);
}

/**
 * Site-admin shared token only (header). No fail-open, no query token.
 * Prefer requireSiteAdminOrSession for Admin UI.
 */
export function requireSiteAdmin(req, res, _url, send) {
  const token = sharedAdminToken();
  if (!token) {
    send(req, res, 401, {
      ok: false,
      error: "admin_unauthorized",
      admin_role_min: ADMIN_ROLE_MIN,
    });
    return false;
  }
  const got = sharedTokenFromRequest(req);
  if (!safeTokenEqual(got, token)) {
    send(req, res, 401, {
      ok: false,
      error: "admin_unauthorized",
      admin_role_min: ADMIN_ROLE_MIN,
    });
    return false;
  }
  return true;
}

export { ADMIN_ROLE_MIN };

/** Admin auth matrix docstring for README / server comment. */
export const ADMIN_AUTH_MATRIX_DOC = `
Preferred for ALL /api/pay/admin/*:
  Bearer access JWT + New-Api-User header, New API role ≥ 10
  → requireAdminOrSend / requirePayAdminOrSend

Deprecated (still accepted on a few ops surfaces; do not add new callers):
  Shared CD_PAY_ADMIN_TOKEN / CD_SITE_ADMIN_TOKEN via
  Authorization: Bearer <token> or X-CD-Admin-Token only.
  NEVER ?token= query. NEVER fail-open when unset.

New admin endpoints MUST use Bearer + role (≥10). Token-only is deprecated.
Unauthenticated responses share: { ok:false, error, admin_role_min }
`.trim();
