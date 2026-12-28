#!/usr/bin/env node
/**
 * Live product() discovery — prints packs only (never the API key).
 * Usage on VPS: docker compose exec opcpay-sidecar node scripts/discover-product.mjs
 * Or with env already loaded: node scripts/discover-product.mjs
 */
import { bootEnv } from "../lib/env.js";
import { opcpay } from "opcpay";
import { deepFromChargingOption, DEEP_PACKS } from "../lib/finance.js";

const boot = bootEnv();
if (!boot.hasKey) {
  console.error(JSON.stringify({ error: "opcpay_api_key missing", path: boot.opcPath }));
  process.exit(1);
}

const pay = new opcpay();
const [caps, product] = await Promise.all([pay.capabilities(), pay.product()]);

const options = (product.charging_options || []).map((opt) => {
  const deep = deepFromChargingOption(opt);
  return {
    sku_id: opt.sku_id,
    display_name: opt.display_name,
    billing_mode: opt.billing_mode,
    price: opt.price,
    currency: opt.currency,
    quota_unit: opt.quota_unit,
    quota_amount: opt.quota_amount,
    mapped_deep: deep,
    locked_pack_match: DEEP_PACKS.find((p) => p.deep === deep) || null,
  };
});

console.log(
  JSON.stringify(
    {
      capability_status: product.capability_status,
      product_name: product.product_name,
      billing_mode: product.billing_mode,
      transaction_query: caps?.capabilities?.transaction_query ?? null,
      consumption: caps?.capabilities?.consumption ?? null,
      charging_options: options,
      note: "Do not invent SKUs — only what product() returned",
    },
    null,
    2
  )
);
