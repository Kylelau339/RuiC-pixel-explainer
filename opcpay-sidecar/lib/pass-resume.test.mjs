import assert from "node:assert/strict";
import { pickPassResumeKey } from "../../internal/cachedeep-web/public/volt/pass-resume.js";

const pending = [
  { idempotencyKey: "old_abandoned", createdAt: "2026-12-21T01:00:00Z" },
  { idempotencyKey: "current_purchase", createdAt: "2026-12-21T02:00:00Z" },
];

assert.equal(
  pickPassResumeKey(pending, { activeKey: "current_purchase", savedKey: "old_abandoned" }),
  "current_purchase"
);
assert.equal(pickPassResumeKey(pending, { savedKey: "current_purchase" }), "current_purchase");
assert.equal(pickPassResumeKey(pending, {}), "current_purchase");
assert.equal(pickPassResumeKey(pending, { activeKey: "missing", savedKey: "missing" }), "current_purchase");
console.log("pass-resume tests passed");
