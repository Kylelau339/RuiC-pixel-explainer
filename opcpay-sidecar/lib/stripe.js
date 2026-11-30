/**
 * Stripe Checkout (hosted) for Deep packs.
 * Keys from /opt/cachedeep/secrets/stripe.env only — never log values.
 */
import Stripe from "stripe";
import {
  DEEP_PACKS,
  USD_PER_DEEP,
  roundMoney,
  stripeChargeUsd,
} from "./finance.js";

const SUCCESS_URL =
  process.env.CD_STRIPE_SUCCESS_URL ||
  "https://cachedeep.com/console?tab=credits&pay=stripe_return&session_id={CHECKOUT_SESSION_ID}";
const CANCEL_URL =
  process.env.CD_STRIPE_CANCEL_URL ||
  "https://cachedeep.com/console?tab=credits&pay=stripe_cancel";

/**
 * Internal readiness bits (ops / health). Never returns key material.
 */
export function stripeStatus() {
  const secret = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  const webhook = Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());
  const publishablePresent = Boolean(
    process.env.STRIPE_PUBLISHABLE_KEY?.trim()
  );
  const configured = secret && webhook;
  return {
    configured,
    stripe_ready: configured,
    secret_present: secret,
    webhook_secret_present: webhook,
    publishable_present: publishablePresent,
    // Prefer server session URL; publishable not required for redirect Checkout.
    packs: DEEP_PACKS.map((p) => ({
      id: p.id,
      deep: p.deep,
      // OPCPay CNY list (not charged on Stripe — Stripe is USD only).
      cny: p.cny,
      // Ledger face (deep × 0.1) — UI may also show chargeUsd.
      usdLedger: roundMoney(p.deep * USD_PER_DEEP),
      // Amount charged at Checkout (deep × 0.1 × 1.03 USD).
      usd: stripeChargeUsd(p.deep),
      chargeUsd: stripeChargeUsd(p.deep),
    })),
    mode: "payment",
    rail: "stripe",
    payment_method_types: ["card", "wechat_pay"],
    pricing: {
      usd_per_deep: USD_PER_DEEP,
      customer_markup: 1.03,
      note: "Checkout charge = deep × 0.1 × 1.03 USD (USD only; never CNY). Requests card + wechat_pay; this Stripe account accepts WeChat only for hkd/cny presentment — USD sessions keep card (WeChat omitted). Deep credited = pack Deep",
    },
    wechat_pay: {
      requested: true,
      usd_presentment: false,
      supported_presentment_currencies: ["hkd", "cny"],
      note: "Live probe: wechat_pay + USD rejected; wechat_pay + HKD OK. Policy keeps Checkout USD — Kyle must allow HKD (not CNY) to show WeChat on Checkout.",
    },
  };
}

/**
 * Customer-facing Stripe status — no filesystem paths or env var names.
 */
export function publicStripeStatus() {
  const st = stripeStatus();
  return {
    configured: st.configured,
    stripe_ready: st.stripe_ready,
    packs: st.packs,
    mode: st.mode,
    rail: st.rail,
    payment_method_types: st.payment_method_types,
    pricing: st.pricing,
    wechat_pay: st.wechat_pay,
  };
}

export function getStripeClient() {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  // Use account default API version (omit pin so Dashboard upgrades apply).
  return new Stripe(key);
}

/**
 * @param {number} deep
 */
export function packForDeep(deep) {
  const n = Number(deep);
  return DEEP_PACKS.find((p) => p.deep === n) || null;
}

/**
 * Resolve pack from body: packId | deep | sku-like pack_N.
 * @param {{ packId?: string, deep?: number|string, pack_id?: string }} body
 */
export function resolveStripePack(body = {}) {
  const packId = String(body.packId || body.pack_id || "").trim();
  if (packId) {
    const byId = DEEP_PACKS.find((p) => p.id === packId);
    if (byId) return byId;
  }
  const deep = Number(body.deep);
  if (Number.isFinite(deep) && deep > 0) {
    return packForDeep(deep);
  }
  return null;
}

/**
 * Create hosted Checkout Session for a Deep pack.
 * @param {{ userId: string, pack: { id: string, deep: number }, idempotencyKey?: string, customerEmail?: string }} opts
 */
export async function createCheckoutSession(opts) {
  const stripe = getStripeClient();
  if (!stripe) {
    const err = new Error("stripe_not_configured");
    err.status = 503;
    err.code = "stripe_not_configured";
    throw err;
  }
  const pack = opts.pack;
  if (!pack?.deep) {
    const err = new Error("invalid_pack");
    err.status = 400;
    err.code = "invalid_pack";
    throw err;
  }
  const ledgerUsd = roundMoney(pack.deep * USD_PER_DEEP);
  const usd = stripeChargeUsd(pack.deep); // deep × 0.1 × 1.03
  const unitAmount = Math.round(usd * 100); // cents
  if (!(unitAmount > 0)) {
    const err = new Error("invalid_amount");
    err.status = 400;
    throw err;
  }

  const idempotencyKey =
    opts.idempotencyKey ||
    `stripe_${opts.userId}_${pack.id}_${Date.now()}`;

  const sessionParams = {
    mode: "payment",
    success_url: SUCCESS_URL,
    cancel_url: CANCEL_URL,
    client_reference_id: opts.userId.slice(0, 200),
    // USD Checkout only (never CNY). Card + WeChat Pay (Kyle: Stripe accepts WeChat).
    payment_method_types: ["card", "wechat_pay"],
    payment_method_options: {
      wechat_pay: { client: "web" },
    },
    // Deep packs are digital wallet credit — not Managed Payments / physical goods.
    managed_payments: { enabled: false },
    metadata: {
      userId: opts.userId,
      deep: String(pack.deep),
      packId: pack.id,
      rail: "stripe",
      chargeUsd: String(usd),
      ledgerUsd: String(ledgerUsd),
      idempotencyKey,
    },
    payment_intent_data: {
      metadata: {
        userId: opts.userId,
        deep: String(pack.deep),
        packId: pack.id,
        rail: "stripe",
        chargeUsd: String(usd),
        ledgerUsd: String(ledgerUsd),
        idempotencyKey,
      },
    },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: unitAmount,
          product_data: {
            name: `CacheDeep ${pack.deep} Deep`,
            description: `${pack.deep} Deep credit pack · charged $${usd.toFixed(2)} (includes 3% processing cover; ledger $${ledgerUsd.toFixed(2)})`,
            // Electronic services / digital credit (helps if Managed Payments is re-enabled).
            tax_code: "txcd_10000000",
            metadata: {
              packId: pack.id,
              deep: String(pack.deep),
              rail: "stripe",
            },
          },
        },
      },
    ],
    // Hosted Checkout receipt email; optional Invoice object for Dashboard branding.
    invoice_creation: {
      enabled: true,
      invoice_data: {
        metadata: {
          userId: opts.userId,
          deep: String(pack.deep),
          packId: pack.id,
          rail: "stripe",
          chargeUsd: String(usd),
        },
        description: `CacheDeep ${pack.deep} Deep top-up`,
      },
    },
  };

  if (opts.customerEmail) {
    sessionParams.customer_email = String(opts.customerEmail).slice(0, 256);
  }

  let session;
  try {
    session = await stripe.checkout.sessions.create(sessionParams, {
      idempotencyKey: idempotencyKey.slice(0, 255),
    });
  } catch (e) {
    const msg = String(e?.message || e || "");
    const wechatBlocked =
      /wechat_pay|payment.?method.?type|invalid.*payment_method/i.test(msg) &&
      Array.isArray(sessionParams.payment_method_types) &&
      sessionParams.payment_method_types.includes("wechat_pay");
    if (wechatBlocked) {
      // Dashboard may not have WeChat Pay activated yet — keep Checkout on card (USD).
      sessionParams.payment_method_types = ["card"];
      delete sessionParams.payment_method_options;
    }
    // Some accounts reject invoice_creation; fall back to Checkout receipt email only.
    if (sessionParams.invoice_creation) {
      delete sessionParams.invoice_creation;
      try {
        session = await stripe.checkout.sessions.create(sessionParams, {
          idempotencyKey: `${idempotencyKey.slice(0, 240)}_noinv`,
        });
      } catch (e2) {
        const msg2 = String(e2?.message || e2 || "");
        // Older API / SDK may not know managed_payments — retry without it (tax_code remains).
        if (sessionParams.managed_payments && /managed_payments|unknown parameter/i.test(msg2 || msg)) {
          delete sessionParams.managed_payments;
          session = await stripe.checkout.sessions.create(sessionParams, {
            idempotencyKey: `${idempotencyKey.slice(0, 240)}_nomp`,
          });
        } else if (
          /wechat_pay|payment.?method.?type|invalid.*payment_method/i.test(msg2) &&
          Array.isArray(sessionParams.payment_method_types) &&
          sessionParams.payment_method_types.includes("wechat_pay")
        ) {
          sessionParams.payment_method_types = ["card"];
          delete sessionParams.payment_method_options;
          session = await stripe.checkout.sessions.create(sessionParams, {
            idempotencyKey: `${idempotencyKey.slice(0, 240)}_nowechat`,
          });
        } else {
          throw e2;
        }
      }
    } else if (sessionParams.managed_payments && /managed_payments|unknown parameter/i.test(msg)) {
      delete sessionParams.managed_payments;
      session = await stripe.checkout.sessions.create(sessionParams, {
        idempotencyKey: `${idempotencyKey.slice(0, 240)}_nomp`,
      });
    } else if (wechatBlocked) {
      session = await stripe.checkout.sessions.create(sessionParams, {
        idempotencyKey: `${idempotencyKey.slice(0, 240)}_nowechat`,
      });
    } else {
      throw e;
    }
  }

  return {
    session,
    pack,
    usd,
    ledgerUsd,
    chargeUsd: usd,
    idempotencyKey,
  };
}

/**
 * Verify webhook signature with raw body Buffer/string.
 * @param {Buffer|string} rawBody
 * @param {string} signature
 */
export function constructWebhookEvent(rawBody, signature) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    const err = new Error("stripe_webhook_secret_missing");
    err.status = 503;
    throw err;
  }
  const stripe = getStripeClient();
  if (!stripe) {
    const err = new Error("stripe_not_configured");
    err.status = 503;
    throw err;
  }
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}
