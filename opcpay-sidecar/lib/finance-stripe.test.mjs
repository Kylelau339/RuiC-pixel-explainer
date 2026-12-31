import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-stripe-fin-"));
const cfgFile = path.join(tmpDir, "stripe-fees.json");
process.env.CD_PAY_DATA_DIR = tmpDir;
process.env.CD_STRIPE_FEE_CONFIG_PATH = cfgFile;
process.env.CD_INVITE_PROGRAM_PATH = path.join(tmpDir, "invite-program.json");
process.env.CD_INVITE_LADDER_PATH = path.join(tmpDir, "invite-ladder.json");
process.env.CD_INVITE_OUTBOX_PATH = path.join(tmpDir, "invite-outbox.json");
process.env.CD_INVITE_SMOKE_MOCK_CREDIT = "1";

const {
  DEFAULT_STRIPE_FEE_CONFIG,
  getStripeFeeConfig,
  saveStripeFeeConfig,
  computeStripeChargeHkd,
  computeStripeFeeEstimate,
} = await import("./stripe-config.js");
const { DEEP_PACKS, roundMoney, stripeChargeHkd, stripeFee, buildFinanceOrder } = await import("./finance.js");
const { createCheckoutSession, extractStripeVouchers, publicStripeStatus } = await import("./stripe.js");
const store = await import("./store.js");
const fe = await import("../../internal/cachedeep-web/public/volt/finance-constants.js");

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("default stripe fee config matches HK worst-case intl card spec", () => {
  const cfg = getStripeFeeConfig();
  assert.equal(cfg.cardPctRate, 0.039);
  assert.equal(cfg.cardFixedHkd, 2.35);
  assert.equal(cfg.wechatPctRate, 0.022);
  assert.equal(cfg.wechatFixedHkd, 2.0);
  assert.equal(cfg.invoicePctRate, 0.004);
  assert.equal(cfg.invoiceCapHkd, 15.6);
  assert.equal(cfg.hkdPerUsd, 7.8);
  assert.equal(cfg.minStripeDeep, 0);
  assert.equal(cfg.mode, "gross_up_intl_card");
  assert.deepEqual(DEFAULT_STRIPE_FEE_CONFIG.minStripeDeep, 0);
});

test("net >= baseHkd for all packs 10/30/50/100/500 across HK card, intl card, and WeChat + Invoice PDF", () => {
  const cfg = getStripeFeeConfig();
  for (const deep of [10, 30, 50, 100, 500]) {
    const baseHkd = roundMoney(deep * 0.1 * cfg.hkdPerUsd);
    const gross = computeStripeChargeHkd(deep, cfg);
    assert.equal(gross, stripeChargeHkd(deep));
    assert.equal(gross, fe.stripeChargeHkd(deep));
    for (const method of ["hk_card", "intl_card", "wechat_pay"]) {
      const fee = computeStripeFeeEstimate(gross, method, cfg, { withInvoice: true });
      const net = roundMoney(gross - fee);
      assert.ok(
        net >= baseHkd,
        `deep=${deep} method=${method} gross=${gross} fee=${fee} net=${net} < base=${baseHkd}`
      );
      if (method === "intl_card") {
        assert.equal(fee, stripeFee(gross));
        assert.equal(fee, fe.stripeFee(gross));
        // Tight break-even: should not overcharge by more than HK$0.05
        assert.ok(net - baseHkd <= 0.05, `overcharged deep=${deep}: net=${net} base=${baseHkd}`);
      }
    }
  }
  assert.equal(stripeFee(0), 0);
  assert.equal(fe.stripeFee(0), 0);
});

test("invoice cap HK$15.60 engages on large top-ups and stays exact break-even", () => {
  const cfg = getStripeFeeConfig();
  const base = roundMoney(5000 * 0.1 * cfg.hkdPerUsd);
  const gross = computeStripeChargeHkd(5000, cfg);
  const uncappedInv = roundMoney(gross * cfg.invoicePctRate);
  assert.ok(uncappedInv > cfg.invoiceCapHkd);
  const fee = computeStripeFeeEstimate(gross, "intl_card", cfg, { withInvoice: true });
  const expected = roundMoney(roundMoney(gross * 0.039 + 2.35) + 15.6);
  assert.equal(fee, expected);
  assert.ok(roundMoney(gross - fee) >= base);
});

test("saveStripeFeeConfig persists, reloads, and rejects bad values", () => {
  assert.throws(() => saveStripeFeeConfig({ cardPctRate: 0.6 }), /combined_pct_rate|invalid_cardPctRate/);
  assert.throws(() => saveStripeFeeConfig({ cardFixedHkd: -1 }), /invalid_cardFixedHkd/);
  assert.throws(() => saveStripeFeeConfig({ mode: "bogus" }), /invalid_mode/);
  const saved = saveStripeFeeConfig({ minStripeDeep: 50, cardFixedHkd: 2.5 });
  assert.equal(saved.minStripeDeep, 50);
  assert.equal(getStripeFeeConfig().cardFixedHkd, 2.5);
  assert.ok(fs.existsSync(cfgFile));
  // Restore defaults for subsequent tests
  saveStripeFeeConfig({ minStripeDeep: 0, cardFixedHkd: 2.35 });
});

test("all 5 packs supported by default (minStripeDeep=0); pack_10 blocked only when raised", async () => {
  const pubAll = publicStripeStatus();
  assert.equal(pubAll.min_stripe_deep, 0);
  assert.deepEqual(pubAll.packs.map((p) => p.deep), [10, 30, 50, 100, 500]);
  for (const p of DEEP_PACKS) {
    assert.ok(fe.stripeChargeCny(p.deep, p.cny) > p.cny, `stripeChargeCny should add fee for ${p.deep} Deep`);
  }
  const serialized = JSON.stringify(pubAll);
  assert.doesNotMatch(serialized, /hkd_per_usd|hkdPerUsd|1\.03|3% cover|USD face|gross_up/i);

  const pack10 = DEEP_PACKS.find((p) => p.deep === 10);
  const mockOk = { checkout: { sessions: { create: async () => ({ id: "cs_ok_10", url: "https://checkout.stripe.com/ok10" }) } } };
  const ok10 = await createCheckoutSession({ userId: "cd_uid_1", pack: pack10, stripeClient: mockOk });
  assert.equal(ok10.hkd, computeStripeChargeHkd(10));

  saveStripeFeeConfig({ minStripeDeep: 30 });
  const mockStripe = { checkout: { sessions: { create: async () => ({ id: "cs_never" }) } } };
  await assert.rejects(
    () => createCheckoutSession({ userId: "cd_uid_1", pack: pack10, stripeClient: mockStripe }),
    (err) => err.status === 400 && err.code === "pack_not_supported_on_stripe"
  );
  const pubRestricted = publicStripeStatus();
  assert.equal(pubRestricted.min_stripe_deep, 30);
  assert.deepEqual(pubRestricted.packs.map((p) => p.deep), [30, 50, 100, 500]);
  saveStripeFeeConfig({ minStripeDeep: 0 });
});

test("createCheckoutSession scrubs description, enables customer/tax/invoice, handles fallbacks cleanly", async () => {
  const pack50 = DEEP_PACKS.find((p) => p.deep === 50);
  let captured = null;
  const mockStripe = {
    checkout: {
      sessions: {
        create: async (params) => {
          captured = params;
          return { id: "cs_ok_50", url: "https://checkout.stripe.com/ok" };
        },
      },
    },
  };
  const res = await createCheckoutSession({
    userId: "cd_uid_42",
    pack: pack50,
    customerEmail: "dev@example.com",
    stripeClient: mockStripe,
  });
  assert.equal(res.hkd, computeStripeChargeHkd(50));
  assert.equal(captured.customer_creation, "always");
  assert.equal(captured.billing_address_collection, "auto");
  assert.deepEqual(captured.tax_id_collection, { enabled: true });
  assert.equal(captured.invoice_creation.enabled, true);
  assert.equal(captured.customer_email, "dev@example.com");
  const desc = captured.line_items[0].price_data.product_data.description;
  assert.equal(desc, "CacheDeep 50 Deep credit top-up");
  assert.doesNotMatch(desc, /USD|7\.8|3%|cover|ledger|fee|markup/i);

  // wechat_pay rejection alone keeps invoice_creation enabled
  const wechatCalls = [];
  const mockWechatFail = {
    checkout: {
      sessions: {
        create: async (params) => {
          wechatCalls.push(structuredClone(params));
          if (params.payment_method_types.includes("wechat_pay")) {
            throw new Error("wechat_pay payment_method_type is invalid");
          }
          return { id: "cs_card_only", url: "https://checkout.stripe.com/card" };
        },
      },
    },
  };
  await createCheckoutSession({ userId: "cd_uid_42", pack: pack50, stripeClient: mockWechatFail });
  assert.equal(wechatCalls.length, 2);
  assert.deepEqual(wechatCalls[1].payment_method_types, ["card"]);
  assert.equal(wechatCalls[1].invoice_creation.enabled, true);
  assert.equal(wechatCalls[1].metadata.invoice_fallback, undefined);

  // invoice_creation failure logs structured warning and marks invoice_fallback="1"
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (m) => warnings.push(String(m));
  try {
    const invCalls = [];
    const mockInvFail = {
      checkout: {
        sessions: {
          create: async (params) => {
            invCalls.push(structuredClone(params));
            if (params.invoice_creation) {
              throw new Error("invoice_creation is not supported for this session");
            }
            return { id: "cs_noinv", url: "https://checkout.stripe.com/noinv" };
          },
        },
      },
    };
    await createCheckoutSession({ userId: "cd_uid_42", pack: pack50, stripeClient: mockInvFail });
    assert.equal(invCalls.length, 2);
    assert.equal(invCalls[1].invoice_creation, undefined);
    assert.equal(invCalls[1].metadata.invoice_fallback, "1");
    assert.equal(invCalls[1].payment_intent_data.metadata.invoice_fallback, "1");
    assert.ok(warnings.some((w) => w.includes('"event":"stripe_invoice_creation_fallback"')));
  } finally {
    console.warn = origWarn;
  }
});

test("extractStripeVouchers handles expanded objects, string IDs, errors, and non-HTTPS URLs", async () => {
  const expanded = await extractStripeVouchers({
    invoice: {
      id: "in_exp",
      hosted_invoice_url: "https://invoice.stripe.com/i/exp",
      invoice_pdf: "https://pay.stripe.com/invoice/exp/pdf",
    },
    payment_intent: {
      latest_charge: {
        receipt_url: "http://insecure.example/receipt",
      },
    },
  });
  assert.deepEqual(expanded, {
    invoiceId: "in_exp",
    hostedInvoiceUrl: "https://invoice.stripe.com/i/exp",
    invoicePdfUrl: "https://pay.stripe.com/invoice/exp/pdf",
    receiptUrl: null,
  });

  const mockClient = {
    invoices: {
      retrieve: async (id) => ({
        id,
        hosted_invoice_url: "https://invoice.stripe.com/i/str",
        invoice_pdf: "https://pay.stripe.com/invoice/str/pdf",
      }),
    },
    paymentIntents: {
      retrieve: async () => ({
        latest_charge: { receipt_url: "https://pay.stripe.com/receipts/str" },
      }),
    },
  };
  const fetched = await extractStripeVouchers(
    { invoice: "in_str", payment_intent: "pi_str" },
    mockClient
  );
  assert.deepEqual(fetched, {
    invoiceId: "in_str",
    hostedInvoiceUrl: "https://invoice.stripe.com/i/str",
    invoicePdfUrl: "https://pay.stripe.com/invoice/str/pdf",
    receiptUrl: "https://pay.stripe.com/receipts/str",
  });

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const broken = await extractStripeVouchers(
      { invoice: "in_bad", payment_intent: "pi_bad" },
      {
        invoices: { retrieve: async () => { throw new Error("boom"); } },
        paymentIntents: { retrieve: async () => { throw new Error("boom"); } },
      }
    );
    assert.deepEqual(broken, {
      invoiceId: "in_bad",
      hostedInvoiceUrl: null,
      invoicePdfUrl: null,
      receiptUrl: null,
    });
  } finally {
    console.warn = origWarn;
  }
});

test("store persists and exposes gross, currency, and Stripe vouchers via toConsoleOrder", async () => {
  store.saveIntent({
    userId: "cd_uid_99",
    idempotencyKey: "stripe_v_99",
    packId: "pack_50",
    deep: 50,
    gross: computeStripeChargeHkd(50),
    rail: "stripe",
    checkoutSessionId: "cs_v_99",
  });
  const settled = await store.settlePaid({
    userId: "cd_uid_99",
    idempotencyKey: "stripe_v_99",
    rail: "stripe",
    deep: 50,
    gross: computeStripeChargeHkd(50),
    checkoutSessionId: "cs_v_99",
    invoiceId: "in_99",
    hostedInvoiceUrl: "https://invoice.stripe.com/i/99",
    invoicePdfUrl: "https://pay.stripe.com/invoice/99/pdf",
    receiptUrl: null,
  });
  assert.equal(settled.ok, true);
  assert.equal(settled.order.invoiceId, "in_99");

  // Late receipt URL backfill via attachOrderVouchers
  const patched = store.attachOrderVouchers(
    { checkoutSessionId: "cs_v_99" },
    { receiptUrl: "https://pay.stripe.com/receipts/99" }
  );
  assert.ok(patched);
  const raw = store.listOrders().find((o) => o.idempotencyKey === "stripe_v_99");
  assert.equal(raw.gross, computeStripeChargeHkd(50));
  assert.equal(raw.currency, "HKD");
  assert.equal(raw.invoiceId, "in_99");
  assert.equal(raw.receiptUrl, "https://pay.stripe.com/receipts/99");

  const co = store.toConsoleOrder(raw);
  assert.equal(co.gross, computeStripeChargeHkd(50));
  assert.equal(co.currency, "HKD");
  assert.equal(co.invoiceId, "in_99");
  assert.equal(co.hostedInvoiceUrl, "https://invoice.stripe.com/i/99");
  assert.equal(co.invoicePdfUrl, "https://pay.stripe.com/invoice/99/pdf");
  assert.equal(co.receiptUrl, "https://pay.stripe.com/receipts/99");

  // Also ensure buildFinanceOrder keeps locked OPCPay pack_10 gross intact
  const opc = buildFinanceOrder({ rail: "opcpay", deep: 10 });
  assert.equal(opc.gross, 7.8);
  assert.equal(opc.currency, "CNY");
  assert.equal(opc.fee, 0.08);
});
