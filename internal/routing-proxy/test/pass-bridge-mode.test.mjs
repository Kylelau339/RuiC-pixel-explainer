import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pass-bridge-"));
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_PASS_SIDECAR_URL = "http://127.0.0.1:1";

const { admitPass, resetBillingModeCache, usageFromSseText, estimatePromptTokens } = await import("../lib/pass-bridge.js");
const { isPassAdmitPath, isChatCompletions, normalizePathname } = await import("../lib/pass-paths.js");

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
assert.equal(corruptUnknown.billing, "reject");
assert.equal(corruptUnknown.http_status, 503);

const paygCorrupt = await admitPass({ userId: null, tokenKey: paygKey, payload: {} });
assert.equal(paygCorrupt.billing, "reject");

resetBillingModeCache();
fs.unlinkSync(modeFile);
try {
  fs.unlinkSync(`${modeFile}.last-good`);
} catch {
  /* absent */
}
const missingModes = await admitPass({ userId: "cd_uid_1", tokenKey: passKey, payload: {} });
assert.equal(missingModes.billing, "reject");
assert.equal(missingModes.error, "pass_billing_unavailable");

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

const largePrompt = { messages: [{ role: "user", content: "abcd".repeat(1000) }] };
assert.equal(estimatePromptTokens(largePrompt), 1000);
const missingUsage = usageFromSseText("data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\n", largePrompt);
assert.equal(missingUsage.prompt_tokens, 1000);
assert.equal(missingUsage.estimated, true);
const missingJson = usageFromSseText(JSON.stringify({ choices: [] }), largePrompt);
assert.equal(missingJson.prompt_tokens, 1000);

assert.equal(normalizePathname("/v1/chat/completions/"), "/v1/chat/completions");
assert.equal(isChatCompletions("/v1/chat/completions/"), true);
assert.equal(isPassAdmitPath("/v1/embeddings"), true);
assert.equal(isPassAdmitPath("/v1/images/generations"), true);
assert.equal(isPassAdmitPath("/v1/responses/"), true);
assert.equal(isPassAdmitPath("/v1/models"), true);
assert.equal(isPassAdmitPath("/health"), false);

console.log("pass-bridge-mode ok");
