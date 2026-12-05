import assert from "node:assert/strict";
import { mapAdminUsageRow } from "./admin-usage-board.js";

function hitLog(other) {
  return {
    id: 1,
    prompt_tokens: 100,
    completion_tokens: 10,
    quota: 0,
    created_at: 1_700_000_000,
    use_time: 1.2,
    model_name: "deepseek-v4.1-flash",
    other: { cache_tokens: 1000, ...other },
  };
}

{
  const row = mapAdminUsageRow(
    hitLog({ cache_ratio: 0.1, model_ratio: 1, group_ratio: 1 })
  );
  assert.equal(row.cache, "hit");
  assert.ok(row.cache_hit_deep > 0);
  assert.equal(row.free_card, false);
}

{
  const row = mapAdminUsageRow(
    hitLog({ cache_ratio: 0, model_ratio: 1, group_ratio: 1 })
  );
  assert.equal(row.cache_hit_deep, 0);
  assert.equal(row.free_card, true);
  assert.ok(row.list_hit_deep > 0);
}

{
  // Missing ratios must not fall back to list rate as billed.
  const row = mapAdminUsageRow(hitLog({}));
  assert.equal(row.cache_hit_deep, null);
  assert.equal(row.free_card, false);
  assert.ok(row.list_hit_deep > 0);
}

{
  // Zero group ratio is billed 0 (known), not list estimate.
  const row = mapAdminUsageRow(
    hitLog({ cache_ratio: 0.1, model_ratio: 1, group_ratio: 0 })
  );
  assert.equal(row.cache_hit_deep, 0);
  assert.equal(row.free_card, true);
}

console.log("admin-usage-board.test.mjs ok");
