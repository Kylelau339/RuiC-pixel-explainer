/**
 * Offline smoke for Admin usage board mapping + user enrich shape.
 * Run: node scripts/smoke-admin-usage-board.mjs
 */
import { mapAdminUsageRow } from "../lib/admin-usage-board.js";

const sample = {
  id: 1,
  user_id: 68,
  username: "xiaopchong",
  model_name: "deepseek-v4.1-flash",
  prompt_tokens: 1000,
  completion_tokens: 50,
  quota: 5000,
  created_at: Math.floor(Date.now() / 1000),
  use_time: 12,
  token_name: "key",
  other: JSON.stringify({
    cache_tokens: 0,
    cache_ratio: 0.02,
    model_ratio: 0.15,
    group_ratio: 0.25,
  }),
};

const mapped = mapAdminUsageRow(sample, new Map());
if (!mapped?.user?.username) {
  console.error("FAIL: username missing", mapped);
  process.exit(1);
}
if (mapped.cache !== "miss") {
  console.error("FAIL: expected miss", mapped);
  process.exit(1);
}
if (!(mapped.deep > 0)) {
  console.error("FAIL: deep", mapped);
  process.exit(1);
}

const eco = mapAdminUsageRow(
  { ...sample, model_name: "deepseek-v4.1-flash-eco" },
  new Map([[68, { id: 68, username: "xiaopchong", email: "a@b.com" }]])
);
if (eco.route !== "eco") {
  console.error("FAIL: eco route", eco);
  process.exit(1);
}

const eco1214 = mapAdminUsageRow(
  { ...sample, model_name: "deepseek-v4.1-flash-eco-1214" },
  new Map()
);
if (eco1214.route !== "eco") {
  console.error("FAIL: eco-1214 route", eco1214);
  process.exit(1);
}
if (eco.user.email !== "a@b.com") {
  console.error("FAIL: email enrich", eco);
  process.exit(1);
}

console.log("OK smoke-admin-usage-board", {
  username: mapped.user.username,
  deep: mapped.deep,
  eco: eco.route,
  email: eco.user.email,
});
