/**
 * API-220 owned helpers — public pay health + redeem face-value resolution.
 * Safe to import from server.js after merge clearance.
 * Do not deploy alone; wire via internal/api220-server-patch.md.
 */
import { stripeStatus } from "./stripe.js";
import { getPromo } from "./promo.js";
import { findRedemptionByCode, QUOTA_PER_DEEP } from "./newapi.js";

/** Public liveness for `/api/pay/health` — no ops / bypass / token flags. */
export function publicPayHealth() {
  const stripe = stripeStatus();
  return {
    ok: true,
    service: "opcpay-sidecar",
    stripe: {
      configured: Boolean(stripe.configured),
      stripe_ready: Boolean(stripe.stripe_ready ?? stripe.configured),
    },
  };
}

/**
 * Resolve redeem-record face value server-side (ignore client deep/credit/quota).
 * Shared promo first, then New API one-shot redemption row.
 * @param {string} code
 * @returns {Promise<{ deep: number, creditUsd: number, quota: number, source: string }|null>}
 */
export async function resolveRedeemFaceValue(code) {
  const promo = getPromo(code);
  if (promo && Number(promo.deep) > 0) {
    const deep = Number(promo.deep);
    return {
      deep,
      creditUsd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
      quota: Math.round(deep * QUOTA_PER_DEEP),
      source: "promo",
    };
  }
  const red = await findRedemptionByCode(code);
  if (red && Number(red.deep) > 0) {
    const deep = Number(red.deep);
    return {
      deep,
      creditUsd: Math.round((deep * 0.1 + Number.EPSILON) * 100) / 100,
      quota:
        Number(red.quota) > 0
          ? Number(red.quota)
          : Math.round(deep * QUOTA_PER_DEEP),
      source: "newapi_redemption",
      usedBy: red.used_by || null,
    };
  }
  return null;
}

/** Minimal public ext-trial readiness (no abuse-cap / anti_abuse fields). */
export function publicExtTrialHealth(opts = {}) {
  return {
    ok: true,
    service: "ext-trial",
    trial_deep: opts.trial_deep,
    model: opts.model,
    bind_model: opts.bind_model,
    bind: true,
    upstream_configured: Boolean(opts.upstream_configured),
  };
}
