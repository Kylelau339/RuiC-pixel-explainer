/**
 * Loopback or shared-secret admission API for the routing proxy.
 * Not published on Caddy.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { admitPassRequest } from "./pass-admit.js";
import { settlePassRequest, releasePassRequest, leaseWasReleased } from "./pass-settle.js";
import { attachPassRequestId, endPaygAdmission } from "./pass-wallet.js";
import { readPassEngineConfig } from "./pass-engine-config.js";
import { resolvePayUserId } from "./session.js";
import { resolveUserIdFromToken } from "./pass-token-identity.js";

export function secretMatches(got, secret) {
  if (!secret || !got) return false;
  const a = createHash("sha256").update(String(got)).digest();
  const b = createHash("sha256").update(String(secret)).digest();
  return timingSafeEqual(a, b);
}

/** Loopback alone is not proof: a local reverse proxy also connects from it. */
export function internalPassAllowed(req) {
  if (req.headers["x-forwarded-for"] || req.headers.forwarded) return false;
  const secret = String(process.env.CD_PASS_INTERNAL_SECRET || "");
  if (secret) return secretMatches(req.headers["x-cd-pass-internal"], secret);
  const remote = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  return remote === "127.0.0.1" || remote === "::1";
}

export async function handlePassInternal(req, res, url, helpers) {
  const { send, readJson } = helpers;
  if (!internalPassAllowed(req)) {
    return send(req, res, 403, { ok: false, error: "internal_only" });
  }
  if (req.method === "GET" && url.pathname === "/internal/pass/config") {
    const config = readPassEngineConfig();
    return send(req, res, 200, {
      ok: true,
      updated_at: config.updated_at,
      multipliers: config.multipliers,
      payg: config.payg,
      models: { public: config.models.public },
    });
  }
  if (req.method !== "POST") return send(req, res, 405, { ok: false, error: "method" });
  let clientGone = Boolean(res.destroyed && !res.writableEnded);
  res.on("close", () => {
    if (!res.writableEnded) clientGone = true;
  });
  const body = await readJson(req);
  if (url.pathname === "/internal/pass/admit") {
    const tokenKey = body.token_key || body.tokenKey;
    const userId = resolvePayUserId(body.user_id || body.userId) || (await resolveUserIdFromToken(tokenKey));
    const decision = await admitPassRequest({
      userId,
      tokenKey,
      payload: body.payload || {},
      inputTokens: body.input_tokens,
      leaseId: body.lease_id,
      paygLeaseId: body.payg_lease_id || body.paygLeaseId,
      billingModel: body.billing_model || body.billingModel,
      anyModel: body.any_model === true,
      paygOnly: body.payg_only === true,
      token: body.token && typeof body.token === "object" ? body.token : null,
    });
    const lease = decision.lease_id || decision.payg_lease_id;
    if (clientGone || leaseWasReleased(lease)) {
      if (decision.lease_id) await releasePassRequest(decision.lease_id);
      if (decision.payg_lease_id) endPaygAdmission(decision.payg_lease_id);
      if (clientGone) return;
      return send(req, res, 409, { ok: false, billing: "reject", error: "pass_released" });
    }
    return send(req, res, decision.ok ? 200 : decision.http_status || 403, decision);
  }
  if (url.pathname === "/internal/pass/attach") {
    const result = await attachPassRequestId(body.lease_id, body.request_id);
    return send(req, res, 200, result);
  }
  if (url.pathname === "/internal/pass/settle") {
    const userId = resolvePayUserId(body.user_id || body.userId);
    const result = await settlePassRequest({ ...body, userId });
    return send(req, res, 200, result);
  }
  if (url.pathname === "/internal/pass/release") {
    const result = await releasePassRequest(body.lease_id || body.leaseId);
    if (body.also_lease_id) await releasePassRequest(body.also_lease_id);
    return send(req, res, 200, result);
  }
  return send(req, res, 404, { ok: false, error: "not_found" });
}
