#!/usr/bin/env node
/**
 * API-219 smoke (no live chat): same abuse IP + 10 device_ids → IP day cap.
 * Self-contained: stubs env/newapi so the github slice can run without full sidecar.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-ext-trial-"));
const libDir = path.join(tmp, "lib");
fs.mkdirSync(libDir);

const rootLib = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "../lib"
);

fs.writeFileSync(
  path.join(libDir, "env.js"),
  `export function dataDir(){ return ${JSON.stringify(tmp)}; }\n`
);
fs.writeFileSync(
  path.join(libDir, "newapi.js"),
  `export const QUOTA_PER_DEEP = 50000;\nexport function newApiBase(){ return "http://127.0.0.1:9"; }\n`
);
fs.copyFileSync(
  path.join(rootLib, "ext-trial-abuse.js"),
  path.join(libDir, "ext-trial-abuse.js")
);
fs.copyFileSync(
  path.join(rootLib, "ext-trial.js"),
  path.join(libDir, "ext-trial.js")
);

process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_EXT_TRIAL_PATH = path.join(tmp, "ext-devices.json");
process.env.CD_EXT_DEVICE_SALT = "api219-smoke-salt";
process.env.CD_EXT_CLAIMS_PER_IP_DAY = "5";
process.env.CD_EXT_CLAIMS_PER_SOFT_FP_DAY = "2";

const { claimDeviceTrial, CLAIMS_PER_IP_DAY } = await import(
  pathToFileURL(path.join(libDir, "ext-trial.js")).href
);

function deviceId() {
  return randomBytes(32).toString("base64url");
}

const abuseIp = "203.0.113.77";
const remoteHost = "203.0.113.77";
const baseHeaders = {
  "user-agent": "CacheDeep-API219-Smoke/1.0",
  "accept-language": "en-US,en;q=0.9",
  "x-cd-client-ip": abuseIp,
  "x-cd-remote-ip": remoteHost,
};

const results = [];
for (let i = 1; i <= 10; i++) {
  const r = claimDeviceTrial({
    device_id: deviceId(),
    ip: abuseIp,
    remote_host: remoteHost,
    soft_fp: `smoke-fp-${i}`,
    headers: {
      ...baseHeaders,
      "cf-connecting-ip": `198.51.100.${i}`,
    },
  });
  results.push({
    i,
    ok: r.ok,
    claimed: r.claimed,
    already: r.already,
    error: r.error || null,
  });
}

const firstFive = results.slice(0, CLAIMS_PER_IP_DAY);
const rest = results.slice(CLAIMS_PER_IP_DAY);
const okMint = firstFive.every((r) => r.ok && r.claimed === true);
const okReject = rest.every(
  (r) => r.ok === false && r.error === "ip_claim_rate_limited"
);

const prefer = claimDeviceTrial({
  device_id: deviceId(),
  ip: abuseIp,
  remote_host: remoteHost,
  headers: baseHeaders,
  access_token: "eyJhbGciOi.test",
});

const soft = "shared-soft-fp";
const a = claimDeviceTrial({
  device_id: deviceId(),
  ip: "203.0.113.78",
  remote_host: "203.0.113.78",
  soft_fp: soft,
  headers: { ...baseHeaders, "x-cd-client-ip": "203.0.113.78" },
});
const b = claimDeviceTrial({
  device_id: deviceId(),
  ip: "203.0.113.78",
  remote_host: "203.0.113.78",
  soft_fp: soft,
  headers: { ...baseHeaders, "x-cd-client-ip": "203.0.113.78" },
});

const out = {
  tmp,
  results,
  okMint,
  okReject,
  prefer_account: Boolean(prefer.prefer_account),
  same_fp_reuse: Boolean(a.claimed && b.already && a.ledger_key === b.ledger_key),
  pass:
    okMint &&
    okReject &&
    Boolean(prefer.prefer_account) &&
    Boolean(a.claimed && b.already && a.ledger_key === b.ledger_key),
};
console.log(JSON.stringify(out, null, 2));
if (!out.pass) process.exit(1);
