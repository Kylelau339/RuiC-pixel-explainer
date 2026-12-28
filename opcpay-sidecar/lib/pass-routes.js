/**
 * HTTP adapters for /api/pay/pass/*. Session user only. No client user_id.
 */
import { requireSafeToken } from "./order-id-validate.js";
import { passConfigured } from "./pass-config.js";
import { createPassClient } from "./pass-client.js";
import { createPassService, disabledPassPayload } from "./pass-service.js";
import { readPassWindowUsage } from "./pass-meter.js";
import { readPassEngineConfig } from "./pass-engine-config.js";
import { latestEntitlement } from "./pass-store.js";
import { entitlementUsage } from "./pass-usage-ledger.js";
import { getBillingMode, listBillingModes, setBillingMode } from "./pass-billing-mode.js";
import { resolveUserIdFromToken } from "./pass-token-identity.js";
import { planById, planForSku } from "./pass-engine-config.js";

const DEFAULT_CALLBACK = "https://cachedeep.com/console?tab=credits&pass=return";

function callbackAllowed(raw) {
  const value = String(raw || "").trim();
  if (!value) return DEFAULT_CALLBACK;
  try {
    const url = new URL(value);
    const hostOk =
      url.protocol === "https:" &&
      (url.hostname === "cachedeep.com" || url.hostname === "www.cachedeep.com");
    if (!hostOk) return DEFAULT_CALLBACK;
    if (!url.pathname.startsWith("/console")) return DEFAULT_CALLBACK;
    return url.toString();
  } catch {
    return DEFAULT_CALLBACK;
  }
}

function rejectClientUser(body, res, req, send) {
  if (body && (body.user_id || body.userId)) {
    send(req, res, 400, {
      error: "user_id_not_allowed",
      message: "user_id comes from server session only",
    });
    return true;
  }
  return false;
}

function readIdempotency(req, body) {
  const headerKey = req.headers["idempotency-key"];
  const raw =
    (typeof headerKey === "string" && headerKey.trim()) ||
    (typeof body?.idempotency_key === "string" && body.idempotency_key.trim()) ||
    (typeof body?.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
    "";
  if (!raw) return { ok: false, error: "idempotency_key_required" };
  return requireSafeToken(raw, "idempotency_key");
}

export async function handlePassHttp(req, res, url, pathname, helpers) {
  const { send, requireSession, readJson } = helpers;
  const sub = pathname.slice("/pass".length) || "/";

  if (req.method === "GET" && (sub === "/" || sub === "/status")) {
    return send(req, res, 200, {
      ok: true,
      enabled: passConfigured(),
      configured: passConfigured(),
      env: "opcpay_pass_api_key",
      point_checkout_unchanged: true,
    });
  }

  if (req.method === "GET" && sub === "/plans") {
    if (!passConfigured()) return send(req, res, 200, { ok: true, plans: [] });
    const plans = await createPassService({ client: createPassClient() }).readPlans();
    return send(req, res, 200, { ok: true, plans });
  }

  if (!passConfigured()) {
    return send(req, res, 503, disabledPassPayload());
  }

  const service = createPassService({
    client: createPassClient(),
    readUsage: readPassWindowUsage,
  });

  try {
    if (req.method === "GET" && sub === "/product") {
      return send(req, res, 200, await service.readProduct());
    }
    if (req.method === "GET" && sub === "/capabilities") {
      const caps = await service.readCapabilities();
      return send(req, res, 200, {
        ok: true,
        capabilities: caps.capabilities || {},
        limitations: caps.limitations || [],
      });
    }

    const session = requireSession(req, res);
    if (!session) return;

    if (req.method === "GET" && sub === "/access") {
      return send(req, res, 200, await service.accessFor(session.userId));
    }
    if (req.method === "GET" && sub === "/entitlement") {
      return send(req, res, 200, {
        ok: true,
        user_id: session.userId,
        ...(await service.entitlement(session.userId)),
      });
    }
    if (req.method === "GET" && sub === "/dashboard") {
      const nowMs = Date.now();
      const ent = latestEntitlement(session.userId, nowMs);
      const config = readPassEngineConfig();
      const plan = ent ? planById(config, ent.planId) || planForSku(config, ent.skuId) : null;
      const until = ent?.validUntil ? Date.parse(ent.validUntil) : NaN;
      const from = ent?.validFrom ? Date.parse(ent.validFrom) : NaN;
      const started = !Number.isFinite(from) || nowMs >= from;
      const usage = plan ? entitlementUsage(ent, plan.window, nowMs) : null;
      const fast = plan?.route === "fast_then_eco";
      return send(req, res, 200, {
        ok: true,
        active: Boolean(ent && started && Number.isFinite(until) && nowMs < until && !ent.paused),
        valid_until: ent?.validUntil || null,
        remaining_ms: Number.isFinite(until) ? Math.max(0, until - Date.now()) : 0,
        channel: fast ? "高速通道" : plan ? "標準暢用通道" : null,
        requests: usage?.requests || 0,
        billing_modes: listBillingModes(session.userId),
      });
    }
    if (req.method === "POST" && sub === "/billing-mode") {
      const body = await readJson(req);
      if (rejectClientUser(body, res, req, send)) return;
      const tokenKey = String(body.token_key || "").trim();
      if (!tokenKey) return send(req, res, 400, { error: "token_key_required" });
      const owner = resolveUserIdFromToken(tokenKey);
      if (!owner || owner !== session.userId) {
        return send(req, res, 403, { error: "token_not_owned" });
      }
      const saved = setBillingMode({
        userId: session.userId,
        tokenKey,
        mode: body.mode,
      });
      return send(req, res, 200, saved);
    }
    if (req.method === "GET" && sub === "/pending") {
      await service.recoverUser(session.userId);
      return send(req, res, 200, {
        ok: true,
        pending: service.pending(session.userId),
        page_return_is_not_paid: true,
      });
    }
    if (req.method === "GET" && sub === "/orders") {
      return send(req, res, 200, {
        ok: true,
        orders: service.orders(session.userId),
      });
    }

    if (req.method === "POST" && sub === "/purchase") {
      const body = await readJson(req);
      if (rejectClientUser(body, res, req, send)) return;
      const skuId = body.sku_id || body.skuId;
      if (!skuId) return send(req, res, 400, { error: "sku_id_required" });
      let idem = readIdempotency(req, body);
      if (!idem.ok && idem.error === "idempotency_key_required") {
        idem = { ok: true, value: service.newKey("passbuy", session.userId) };
      } else if (!idem.ok) {
        return send(req, res, 400, { error: idem.error, message: idem.message });
      }
      const result = await service.purchase({
        userId: session.userId,
        skuId,
        idempotencyKey: idem.value,
        callbackURL: callbackAllowed(body.callback_url || body.callbackURL),
      });
      return send(req, res, 200, result);
    }

    if (req.method === "POST" && sub === "/transaction/query") {
      const body = await readJson(req);
      if (rejectClientUser(body, res, req, send)) return;
      const idem = readIdempotency(req, body);
      if (!idem.ok) {
        return send(req, res, 400, {
          error:
            idem.error === "idempotency_key_invalid"
              ? "idempotency_key_required"
              : idem.error,
          message: idem.message,
        });
      }
      const result = await service.queryTransaction({
        userId: session.userId,
        idempotencyKey: idem.value,
      });
      return send(req, res, 200, result);
    }

    if (req.method === "POST" && sub === "/redeem") {
      const body = await readJson(req);
      if (rejectClientUser(body, res, req, send)) return;
      if (body.amount != null && Number(body.amount) !== 1) {
        return send(req, res, 400, {
          error: "amount_not_allowed",
          message: "Redeem consumes the count of the card's plan.",
        });
      }
      let idem = readIdempotency(req, body);
      if (!idem.ok && idem.error === "idempotency_key_required") {
        idem = { ok: true, value: service.newKey("passrdm", session.userId) };
      } else if (!idem.ok) {
        return send(req, res, 400, { error: idem.error, message: idem.message });
      }
      const result = await service.redeem({
        userId: session.userId,
        idempotencyKey: idem.value,
      });
      return send(req, res, 200, result);
    }

    if (req.method === "GET" && sub === "/cards") {
      return send(req, res, 200, await service.pocket(session.userId));
    }

    if (req.method === "POST" && sub === "/cards/activate") {
      const body = await readJson(req);
      if (rejectClientUser(body, res, req, send)) return;
      const card = requireSafeToken(body?.card_id, "card_id");
      if (!card.ok) return send(req, res, 400, { error: card.error, message: card.message });
      const result = await service.activateCard({ userId: session.userId, cardId: card.value });
      return send(req, res, 200, result);
    }

    if (req.method === "POST" && sub === "/gate") {
      const body = await readJson(req);
      if (rejectClientUser(body, res, req, send)) return;
      const result = await service.gate({
        userId: session.userId,
        record: body.record === true,
      });
      return send(req, res, 200, result);
    }

    return send(req, res, 404, { error: "not_found", path: pathname });
  } catch (e) {
    if (e?.body && e?.status) {
      return send(req, res, e.status, e.body);
    }
    throw e;
  }
}
