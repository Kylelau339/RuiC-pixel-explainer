/**
 * Pure non-negative Deep savings calculator for CacheDeep passes (Day/Week/Month cards).
 * Primary display unit is Deep (1 Deep = $0.10 ledger USD; CNY_PER_DEEP = 0.67).
 * Guarantees saved_deep >= 0 and never exposes internal pool costs or multipliers.
 */

export const DEFAULT_CNY_PER_DEEP = 0.67;

function nonNegNum(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function round1(value) {
  const n = nonNegNum(value);
  return Math.max(0, Math.round((n + Number.EPSILON) * 10) / 10);
}

function round2(value) {
  const n = nonNegNum(value);
  return Math.max(0, Math.round((n + Number.EPSILON) * 100) / 100);
}

/**
 * Compute customer-facing pass savings strictly in Deep (>= 0).
 * @param {{ usage?: object|null, paidCny?: number, hardUsd?: number, cnyPerDeep?: number }} input
 */
export function computePassSavings({
  usage = null,
  paidCny = 0,
  hardUsd = 0,
  cnyPerDeep = DEFAULT_CNY_PER_DEEP,
} = {}) {
  const rate = nonNegNum(cnyPerDeep) || DEFAULT_CNY_PER_DEEP;
  const officialUsd = nonNegNum(usage?.official_micro_usd) / 1_000_000;
  const officialDeep = round1(officialUsd * 10); // 1 Deep = $0.10 ledger USD
  const peakDeepEquiv = round1(officialUsd * 5); // CacheDeep peak 0.5x equivalent
  const paid = round2(paidCny);
  const paidDeep = round1(paid / rate);
  const capDeep = round1(nonNegNum(hardUsd) * 10);
  const savedDeep = Math.max(0, round1(officialDeep - paidDeep));
  const savedVsPeakDeep = Math.max(0, round1(peakDeepEquiv - paidDeep));
  const remainingToBreakEvenDeep = Math.max(0, round1(paidDeep - officialDeep));
  const breakEvenPct =
    paidDeep > 0 ? Math.min(100, Math.round((officialDeep / paidDeep) * 100)) : 100;
  const capUsedPct =
    capDeep > 0 ? Math.min(100, Math.round((officialDeep / capDeep) * 100)) : 0;
  const valueMultiplier =
    paidDeep > 0 && officialDeep > 0 ? Math.round((officialDeep / paidDeep) * 10) / 10 : 0;
  const requests = Math.max(0, Math.floor(nonNegNum(usage?.requests)));
  const promptTokens = Math.max(0, Math.floor(nonNegNum(usage?.prompt_tokens)));
  const cacheTokens = Math.min(promptTokens, Math.max(0, Math.floor(nonNegNum(usage?.cache_tokens))));
  const cacheHitPct =
    promptTokens > 0 ? Math.min(100, Math.round((cacheTokens / promptTokens) * 1000) / 10) : 0;

  return {
    paid_cny: paid,
    paid_deep: paidDeep,
    official_deep: officialDeep,
    peak_deep_equiv: peakDeepEquiv,
    cap_deep: capDeep,
    saved_deep: savedDeep,
    saved_vs_peak_deep: savedVsPeakDeep,
    is_broken_even: paidDeep > 0 && officialDeep >= paidDeep,
    remaining_to_break_even_deep: remainingToBreakEvenDeep,
    break_even_pct: breakEvenPct,
    cap_used_pct: capUsedPct,
    value_multiplier: valueMultiplier,
    requests,
    prompt_tokens: promptTokens,
    cache_tokens: cacheTokens,
    cache_hit_pct: cacheHitPct,
  };
}
