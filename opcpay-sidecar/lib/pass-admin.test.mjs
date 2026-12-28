/**
 * Admin pass summary reads the ledger and ignores Deep pack rows.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-admin-"));
process.env.CD_PAY_DATA_DIR = tmp;
delete process.env.opcpay_pass_api_key;

const { savePassLedger } = await import("./pass-store.js");
const { buildPassSummary, listAdminPasses, passStatus } = await import("./pass-admin.js");

savePassLedger({
  id: "pass_a",
  userId: "cd_uid_3",
  purchaseKey: "buy_a",
  skuId: "sku_day",
  displayName: "日卡",
  grossCny: 9.9,
  feeCny: 0.1,
  netCny: 9.8,
  paidAt: new Date().toISOString(),
  status: "paid_unredeemed",
});
savePassLedger({
  id: "pass_b",
  userId: "cd_uid_4",
  purchaseKey: "buy_b",
  skuId: "sku_day",
  paidAt: new Date().toISOString(),
  redeemedAt: new Date().toISOString(),
  validFrom: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 3600_000).toISOString(),
  consumeId: "rdm_b",
  usageUsed: 1,
  usageCap: 200,
});

const summary = buildPassSummary();
assert.equal(summary.ok, true);
assert.equal(summary.configured, false);
assert.equal(summary.month.count, 2);
assert.equal(summary.paid_unredeemed, 1);
assert.equal(summary.active, 1);

const active = listAdminPasses({ status: "active" });
assert.equal(active.count, 1);
assert.equal(active.passes[0].consume_id, "rdm_b");
assert.equal(passStatus({ paidAt: "2020-01-01T00:00:00Z", redeemedAt: "2020-01-01T00:00:00Z", validUntil: "2020-01-02T00:00:00Z" }), "expired");

const empty = listAdminPasses({ status: "failed" });
assert.equal(empty.count, 0);
console.log("pass-admin tests passed");
