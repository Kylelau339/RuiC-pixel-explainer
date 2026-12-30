/**
 * Stripe Checkout (hosted) for Deep packs — HKD presentment (WeChat + card).
 * Keys from /opt/cachedeep/secrets/stripe.env only — never log values.
 * Charge uses exact break-even gross-up from lib/stripe-config.js. Never CNY on Stripe.
 */
import Stripe from "stripe";
import {
  DEEP_PACKS,
  USD_PER_DEEP,
  roundMoney,
  stripeChargeUsd,
  stripeChargeHkd,
} from "./finance.js";
import { getStripeFeeConfig } from "./stripe-config.js";

const SUCCESS_URL =
  process.env.CD_STRIPE_SUCCESS_URL ||
  "https://cachedeep.com/console?tab=credits&pay=stripe_return&session_id={CHECKOUT_SESSION_ID}";
const CANCEL_URL =
  process.env.CD_STRIPE_CANCEL_URL ||
  "https://cachedeep.com/console?tab=credits&pay=stripe_cancel";

function safeHttpsUrl(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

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
  const cfg = getStripeFeeConfig();
  return {
    configured,
    stripe_ready: configured,
    secret_present: secret,
    webhook_secret_present: webhook,
    publishable_present: publishablePresent,
    min_stripe_deep: cfg.minStripeDeep,
    packs: DEEP_PACKS.map((p) => {
      const hkd = stripeChargeHkd(p.deep, cfg);
      const usdFace = stripeChargeUsd(p.deep, cfg);
      return {
        id: p.id,
        deep: p.deep,
        cny: p.cny,
        usdLedger: roundMoney(p.deep * USD_PER_DEEP),
        usdFace,
        chargeUsd: usdFace,
        hkd,
        chargeHkd: hkd,
        supported_on_stripe: p.deep >= cfg.minStripeDeep,
      };
    }),
    mode: "payment",
    rail: "stripe",
    currency: "hkd",
    payment_method_types: ["card", "wechat_pay"],
    pricing: {
      usd_per_deep: USD_PER_DEEP,
      hkd_per_usd: cfg.hkdPerUsd,
      min_stripe_deep: cfg.minStripeDeep,
      mode: cfg.mode,
      presentment: "hkd",
      note: "Checkout bills in HKD via card or WeChat Pay; Deep credited equals pack Deep.",
    },
    wechat_pay: {
      requested: true,
      presentment: "hkd",
      note: "WeChat Pay enabled on HKD Checkout.",
    },
  };
}

/**
 * Customer-facing Stripe status — no filesystem paths, env var names, or fee formulas.
 */
export function publicStripeStatus() {
  const st = stripeStatus();
  return {
    configured: st.configured,
    stripe_ready: st.stripe_ready,
    min_stripe_deep: st.min_stripe_deep,
    packs: st.packs
      .filter((p) => p.supported_on_stripe)
      .map((p) => ({
        id: p.id,
        deep: p.deep,
        cny: p.cny,
        usdLedger: p.usdLedger,
        hkd: p.hkd,
        chargeHkd: p.chargeHkd,
      })),
    mode: st.mode,
    rail: st.rail,
    currency: st.currency,
    payment_method_types: st.payment_method_types,
    pricing: {
      usd_per_deep: st.pricing.usd_per_deep,
      min_stripe_deep: st.pricing.min_stripe_deep,
      presentment: st.pricing.presentment,
      note: st.pricing.note,
    },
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
 * @param {{ userId: string, pack: { id: string, deep: number }, idempotencyKey?: string, customerEmail?: string, stripeClient?: import("stripe").default, feeConfig?: object }} opts
 */
export async function createCheckoutSession(opts) {
  const stripe = opts.stripeClient || getStripeClient();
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
  const cfg = opts.feeConfig || getStripeFeeConfig();
  if (Number(pack.deep) < cfg.minStripeDeep) {
    const err = new Error("pack_not_supported_on_stripe");
    err.status = 400;
    err.code = "pack_not_supported_on_stripe";
    err.minStripeDeep = cfg.minStripeDeep;
    throw err;
  }
  const ledgerUsd = roundMoney(pack.deep * USD_PER_DEEP);
  const hkd = stripeChargeHkd(pack.deep, cfg);
  const usdFace = stripeChargeUsd(pack.deep, cfg);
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
    customer_creation: "always",
    billing_address_collection: "auto",
    tax_id_collection: { enabled: true },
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
      hkdPerUsd: String(cfg.hkdPerUsd),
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
            description: `CacheDeep ${pack.deep} Deep credit top-up`,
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
        description: `CacheDeep ${pack.deep} Deep credit top-up`,
      },
    },
  };

  if (opts.customerEmail) {
    sessionParams.customer_email = String(opts.customerEmail).slice(0, 256);
  }

  let session;
  let suffix = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      session = await stripe.checkout.sessions.create(sessionParams, {
        idempotencyKey: `${idempotencyKey.slice(0, 240)}${suffix}`,
      });
      break;
    } catch (e) {
      const msg = String(e?.message || e || "");
      const wechatBlocked =
        /wechat_pay|payment.?method.?type|invalid.*payment_method/i.test(msg) &&
        Array.isArray(sessionParams.payment_method_types) &&
        sessionParams.payment_method_types.includes("wechat_pay");
      const mpBlocked =
        Boolean(sessionParams.managed_payments) &&
        /managed_payments|unknown parameter/i.test(msg);
      const invoiceBlocked =
        Boolean(sessionParams.invoice_creation) &&
        /invoice_creation|invoice.*not.*supported|post[- ]payment invoice/i.test(msg);

      if (mpBlocked) {
        delete sessionParams.managed_payments;
        suffix += "_nomp";
        continue;
      }
      if (wechatBlocked) {
        sessionParams.payment_method_types = ["card"];
        delete sessionParams.payment_method_options;
        suffix += "_nowechat";
        continue;
      }
      if (invoiceBlocked) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "stripe_invoice_creation_fallback",
            packId: pack.id,
            deep: pack.deep,
            err: msg.slice(0, 300),
          })
        );
        delete sessionParams.invoice_creation;
        sessionParams.metadata.invoice_fallback = "1";
        sessionParams.payment_intent_data.metadata.invoice_fallback = "1";
        suffix += "_noinv";
        continue;
      }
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
 * Extract Invoice PDF, hosted invoice URL, and Charge receipt URL from a Stripe
 * Checkout Session (works with expanded objects or string IDs via Stripe client).
 * Never throws on lookup errors so webhook settlement stays resilient.
 * @param {object} session
 * @param {import("stripe").default | null} [stripe]
 * @returns {Promise<{ invoiceId: string|null, hostedInvoiceUrl: string|null, invoicePdfUrl: string|null, receiptUrl: string|null }>}
 */
export async function extractStripeVouchers(session, stripe = null) {
  const out = {
    invoiceId: null,
    hostedInvoiceUrl: null,
    invoicePdfUrl: null,
    receiptUrl: null,
  };
  if (!session || typeof session !== "object") return out;

  const client = stripe || getStripeClient();

  // 1. Invoice (post-payment invoice_creation or hosted invoice)
  const inv = session.invoice;
  if (inv && typeof inv === "object") {
    out.invoiceId = typeof inv.id === "string" ? inv.id : null;
    out.hostedInvoiceUrl = safeHttpsUrl(inv.hosted_invoice_url);
    out.invoicePdfUrl = safeHttpsUrl(inv.invoice_pdf);
  } else if (typeof inv === "string" && inv.trim()) {
    out.invoiceId = inv.trim();
    if (client?.invoices?.retrieve) {
      try {
        const fetched = await client.invoices.retrieve(out.invoiceId);
        out.hostedInvoiceUrl = safeHttpsUrl(fetched?.hosted_invoice_url);
        out.invoicePdfUrl = safeHttpsUrl(fetched?.invoice_pdf);
      } catch (e) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "stripe_voucher_invoice_fetch_failed",
            invoiceId: out.invoiceId,
            err: String(e?.message || e || "").slice(0, 200),
          })
        );
      }
    }
  }

  // 2. PaymentIntent -> latest_charge.receipt_url
  const pi = session.payment_intent;
  if (pi && typeof pi === "object") {
    const ch = pi.latest_charge;
    if (ch && typeof ch === "object") {
      out.receiptUrl = safeHttpsUrl(ch.receipt_url);
    } else if (typeof ch === "string" && ch.trim() && client?.charges?.retrieve) {
      try {
        const charge = await client.charges.retrieve(ch.trim());
        out.receiptUrl = safeHttpsUrl(charge?.receipt_url);
      } catch (e) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "stripe_voucher_charge_fetch_failed",
            err: String(e?.message || e || "").slice(0, 200),
          })
        );
      }
    }
  } else if (typeof pi === "string" && pi.trim() && client?.paymentIntents?.retrieve) {
    try {
      const intent = await client.paymentIntents.retrieve(pi.trim(), {
        expand: ["latest_charge"],
      });
      const ch = intent?.latest_charge;
      if (ch && typeof ch === "object") {
        out.receiptUrl = safeHttpsUrl(ch.receipt_url);
      } else if (typeof ch === "string" && ch.trim() && client?.charges?.retrieve) {
        const charge = await client.charges.retrieve(ch.trim());
        out.receiptUrl = safeHttpsUrl(charge?.receipt_url);
      }
    } catch (e) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "stripe_voucher_pi_fetch_failed",
          err: String(e?.message || e || "").slice(0, 200),
        })
      );
    }
  }

  return out;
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
