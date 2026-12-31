import assert from "node:assert/strict";
import { computePassSavings } from "./pass-savings.js";

// 1. Zero calls -> never negative, clear break-even target
{
  const s = computePassSavings({ usage: null, paidCny: 9.9, hardUsd: 25 });
  assert.equal(s.paid_deep, 14.8);
  assert.equal(s.official_deep, 0);
  assert.equal(s.saved_deep, 0);
  assert.equal(s.saved_vs_peak_deep, 0);
  assert.equal(s.is_broken_even, false);
  assert.equal(s.remaining_to_break_even_deep, 14.8);
  assert.equal(s.break_even_pct, 0);
  assert.equal(s.cap_deep, 250);
  assert.equal(s.requests, 0);
}

// 2. Partial usage below break-even -> saved_deep clamped at 0 (never negative)
{
  const s = computePassSavings({
    usage: { official_micro_usd: 600_000, requests: 4, prompt_tokens: 10000, cache_tokens: 7500 },
    paidCny: 9.9,
    hardUsd: 25,
  });
  assert.equal(s.official_deep, 6);
  assert.equal(s.peak_deep_equiv, 3);
  assert.equal(s.saved_deep, 0);
  assert.equal(s.is_broken_even, false);
  assert.equal(s.remaining_to_break_even_deep, 8.8);
  assert.equal(s.break_even_pct, 41);
  assert.equal(s.cache_hit_pct, 75);
}

// 3. Exact break-even
{
  const s = computePassSavings({
    usage: { official_micro_usd: 1_480_000, requests: 9 },
    paidCny: 9.9,
    hardUsd: 25,
  });
  assert.equal(s.official_deep, 14.8);
  assert.equal(s.saved_deep, 0);
  assert.equal(s.is_broken_even, true);
  assert.equal(s.remaining_to_break_even_deep, 0);
  assert.equal(s.break_even_pct, 100);
}

// 4. Strong profit above break-even
{
  const s = computePassSavings({
    usage: { official_micro_usd: 7_000_000, requests: 42, prompt_tokens: 500_000, cache_tokens: 450_000 },
    paidCny: 9.9,
    hardUsd: 25,
  });
  assert.equal(s.official_deep, 70);
  assert.equal(s.peak_deep_equiv, 35);
  assert.equal(s.saved_deep, 55.2);
  assert.equal(s.saved_vs_peak_deep, 20.2);
  assert.equal(s.is_broken_even, true);
  assert.equal(s.value_multiplier, 4.7);
  assert.equal(s.cap_used_pct, 28);
  assert.equal(s.cache_hit_pct, 90);
}

// 5. Defensive clamping on negative / NaN inputs
{
  const s = computePassSavings({
    usage: { official_micro_usd: -999, requests: NaN, prompt_tokens: 100, cache_tokens: 500 },
    paidCny: -5,
    hardUsd: NaN,
  });
  assert.equal(s.saved_deep, 0);
  assert.equal(s.paid_deep, 0);
  assert.equal(s.official_deep, 0);
  assert.equal(s.requests, 0);
  assert.equal(s.cache_tokens, 100);
  assert.equal(s.cache_hit_pct, 100);
}

console.log("pass-savings ok");
