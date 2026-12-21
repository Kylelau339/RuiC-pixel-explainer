import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-bridge-"));
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_SIDECAR_URL = "http://127.0.0.1:1";

const { admitPass, resetBillingModeCache } = await import("../lib/pass-bridge.js");

const passKey = "pass-only-secret";
const paygKey = "payg-secret";
const fp = createHash("sha256").update(passKey).digest("hex").slice(0, 24);
const modeFile = path.join(tmp, "pass-billing-modes.json");

fs.writeFileSync(
  modeFile,
  JSON.stringify({ byKey: { [fp]: { mode: "pass_only", userId: "cd_uid_1" } } })
);
const blocked = await admitPass({ userId: null, tokenKey: passKey, payload: {} });
assert.equal(blocked.billing, "reject");
assert.equal(blocked.http_status, 503);

fs.writeFileSync(modeFile, "{");
const stillBlocked = await admitPass({ userId: null, tokenKey: passKey, payload: {} });
assert.equal(stillBlocked.billing, "reject");

const payg = await admitPass({ userId: null, tokenKey: paygKey, payload: {} });
assert.equal(payg.billing, "payg");
assert.equal(payg.ok, true);

resetBillingModeCache();
fs.writeFileSync(modeFile, "{");
const corruptUnknown = await admitPass({ userId: null, tokenKey: passKey, payload: {} });
assert.equal(corruptUnknown.billing, "payg");

fs.writeFileSync(
  modeFile,
  JSON.stringify({ byKey: { [fp]: { mode: "pass_only", userId: "cd_uid_1" } } })
);
assert.equal((await admitPass({ userId: null, tokenKey: passKey, payload: {} })).billing, "reject");
lastGoodOnly: {
  const { resetBillingModeCache: resetAgain } = await import("../lib/pass-bridge.js");
  fs.writeFileSync(modeFile, "{");
  resetAgain();
  fs.writeFileSync(
    `${modeFile}.last-good`,
    JSON.stringify({ byKey: { [fp]: { mode: "pass_only", userId: "cd_uid_1" } } })
  );
  const fromDisk = await admitPass({ userId: null, tokenKey: passKey, payload: {} });
  assert.equal(fromDisk.billing, "reject");
}

console.log("pass-bridge-mode ok");
