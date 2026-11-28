/**
 * Unit smoke: pay session ledger key rules (P0 #1+#2).
 * Run: node scripts/smoke-pay-session-auth.mjs
 */
import assert from "node:assert/strict";
import {
  payUserIdForApiId,
  resolvePayUserId,
  userIdFromUsername,
  claimedUserMatchesAuth,
} from "../lib/session.js";

assert.equal(payUserIdForApiId(4), "cd_uid_4");
assert.equal(payUserIdForApiId("10"), "cd_uid_10");
assert.equal(payUserIdForApiId("0"), null);
assert.equal(payUserIdForApiId("uid_4"), null);

assert.equal(resolvePayUserId(4), "cd_uid_4");
assert.equal(resolvePayUserId("cd_uid_10"), "cd_uid_10");
assert.equal(resolvePayUserId("cd_kyle"), null);
assert.equal(resolvePayUserId(null, "uid_4"), null);
assert.equal(resolvePayUserId(undefined, "uid_10"), null);
assert.equal(userIdFromUsername("uid_4"), null);
assert.equal(userIdFromUsername("kylelau340"), null);

assert.equal(claimedUserMatchesAuth(10, 10), true);
assert.equal(claimedUserMatchesAuth("cd_uid_10", 10), true);
assert.equal(claimedUserMatchesAuth("", 10), true);
assert.equal(claimedUserMatchesAuth(null, 10), true);
assert.equal(claimedUserMatchesAuth(10, 4), false);
assert.equal(claimedUserMatchesAuth("uid_4", 4), false);
assert.equal(claimedUserMatchesAuth("cd_uid_4", 10), false);

console.log("SMOKE_OK pay-session-auth ledger keys");
