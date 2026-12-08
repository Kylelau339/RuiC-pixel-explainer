import {
  parseRange,
  rangeLabel,
  rangeHours,
  rangeWindow,
  cacheHitSummary,
} from "./route-mix-hit.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

assert(parseRange("day") === "24h");
assert(parseRange("week") === "7d");
assert(parseRange("1d") === "24h");
assert(parseRange("30d") === "30d");
assert(rangeLabel("day") === "日");
assert(rangeLabel("week") === "週");
assert(rangeHours("week") === 168);
assert(rangeWindow("day", 1_700_000_000).hours === 24);
const s = cacheHitSummary([
  { cache_tokens: 97, prompt_tokens: 100 },
  { cache_tokens: 3, prompt_tokens: 100 },
]);
assert(s.avg_rate_pct === 50, String(s.avg_rate_pct));
assert(s.formula === "Σ cache_tokens / Σ prompt_tokens");
console.log("route-mix-hit ok");
