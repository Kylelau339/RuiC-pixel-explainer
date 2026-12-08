/**
 * Stripe Checkout (hosted) for Deep packs — HKD presentment (WeChat + card).
 * Keys from /opt/cachedeep/secrets/stripe.env only — never log values.
 * Charge = (deep × 0.1 × 1.03) × HKD_PER_USD(7.8). Never CNY on Stripe.
 */
import Stripe from "stripe";
import {
  DEEP_PACKS,
  USD_PER_DEEP,
  HKD_PER_USD,
  roundMoney,
  stripeChargeUsd,
  stripeChargeHkd,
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
    packs: DEEP_PACKS.map((p) => ({
      id: p.id,
      deep: p.deep,
      cny: p.cny,
      usdLedger: roundMoney(p.deep * USD_PER_DEEP),
      // Intermediate USD face after +3% (before FX).
      usdFace: stripeChargeUsd(p.deep),
      chargeUsd: stripeChargeUsd(p.deep),
      // Checkout presentment (HKD).
      hkd: stripeChargeHkd(p.deep),
      chargeHkd: stripeChargeHkd(p.deep),
      // Back-compat: `usd` previously meant Checkout charge — now HKD is Checkout.
      // Keep chargeUsd as face; expose chargeHkd as Checkout amount.
    })),
    mode: "payment",
    rail: "stripe",
    currency: "hkd",
    payment_method_types: ["card", "wechat_pay"],
    pricing: {
      usd_per_deep: USD_PER_DEEP,
      customer_markup: 1.03,
      hkd_per_usd: HKD_PER_USD,
      presentment: "hkd",
      note: "Checkout charge HKD = deep × 0.1 × 1.03 × 7.8 (locked FX; never CNY). Methods: card + WeChat Pay. Deep credited = pack Deep; ledger still USD.",
    },
    wechat_pay: {
      requested: true,
      presentment: "hkd",
      note: "WeChat enabled on HKD Checkout (this account rejects wechat_pay + USD).",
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
    currency: st.currency,
    payment_method_types: st.payment_method_types,
    pricing: st.pricing,
    wechat_pay: st.wechat_pay,
  };
}

export function getStripeClient() {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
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
 * Create hosted Checkout Session for a Deep pack (HKD + card + WeChat).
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
  const usdFace = stripeChargeUsd(pack.deep); // deep × 0.1 × 1.03
  const hkd = stripeChargeHkd(pack.deep); // × HKD_PER_USD
  const unitAmount = Math.round(hkd * 100); // HKD cents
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
    // HKD presentment — enables WeChat on this Stripe account (never CNY).
    payment_method_types: ["card", "wechat_pay"],
    payment_method_options: {
      wechat_pay: { client: "web" },
    },
    managed_payments: { enabled: false },
    metadata: {
      userId: opts.userId,
      deep: String(pack.deep),
      packId: pack.id,
      rail: "stripe",
      currency: "hkd",
      chargeHkd: String(hkd),
      chargeUsdFace: String(usdFace),
      hkdPerUsd: String(HKD_PER_USD),
      ledgerUsd: String(ledgerUsd),
      idempotencyKey,
    },
    payment_intent_data: {
      metadata: {
        userId: opts.userId,
        deep: String(pack.deep),
        packId: pack.id,
        rail: "stripe",
        currency: "hkd",
        chargeHkd: String(hkd),
        chargeUsdFace: String(usdFace),
        ledgerUsd: String(ledgerUsd),
        idempotencyKey,
      },
    },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "hkd",
          unit_amount: unitAmount,
          product_data: {
            name: `CacheDeep ${pack.deep} Deep`,
            description: `${pack.deep} Deep · HK$${hkd.toFixed(2)} (USD face $${usdFace.toFixed(2)} × ${HKD_PER_USD}; includes 3% cover; ledger $${ledgerUsd.toFixed(2)})`,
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
    invoice_creation: {
      enabled: true,
      invoice_data: {
        metadata: {
          userId: opts.userId,
          deep: String(pack.deep),
          packId: pack.id,
          rail: "stripe",
          chargeHkd: String(hkd),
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
      sessionParams.payment_method_types = ["card"];
      delete sessionParams.payment_method_options;
    }
    if (sessionParams.invoice_creation) {
      delete sessionParams.invoice_creation;
      try {
        session = await stripe.checkout.sessions.create(sessionParams, {
          idempotencyKey: `${idempotencyKey.slice(0, 240)}_noinv`,
        });
      } catch (e2) {
        const msg2 = String(e2?.message || e2 || "");
        if (
          sessionParams.managed_payments &&
          /managed_payments|unknown parameter/i.test(msg2 || msg)
        ) {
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
    } else if (
      sessionParams.managed_payments &&
      /managed_payments|unknown parameter/i.test(msg)
    ) {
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
    hkd,
    usd: usdFace,
    usdFace,
    ledgerUsd,
    chargeHkd: hkd,
    chargeUsd: usdFace,
    currency: "hkd",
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
