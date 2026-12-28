// Preloaded into the sidecar under test: replaces the OPCPay and Stripe clients.
import fs from "node:fs";
import { opcpay } from "opcpay";
import Stripe from "stripe";

const log = (entry) => fs.appendFileSync(process.env.FAKE_RAILS_LOG, JSON.stringify(entry) + "\n");

opcpay.prototype.product = async () => {
  log({ call: "product" });
  return { charging_options: [{ sku_id: "sku10", quota_amount: 10, price: 7 }, { sku_id: "sku100", quota_amount: 100, price: 70 }] };
};
opcpay.prototype.capabilities = async () => { log({ call: "capabilities" }); return { ok: true }; };
opcpay.prototype.purchase = async (o) => { log({ call: "purchase", ...o }); return { status: "READY", purchase_url: "alipays://x" }; };
opcpay.prototype.transactionQuery = async (o) => {
  log({ call: "query", ...o });
  return { status: o.idempotency_key.startsWith("paid") ? "PAID" : "PENDING" };
};

const proto = Object.getPrototypeOf(new Stripe("sk_test_fake").checkout.sessions);
proto.create = async (params) => ({ id: "cs_test_1", url: "https://checkout.example/1", metadata: params.metadata });
