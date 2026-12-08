/**
 * Pure helpers for Admin average cache hit ratio (API-233).
 * No I/O — safe to unit-test without New API / free-cards deps.
 */

const RANGE_HOURS = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };

/** Admin UI aliases: 日 → 24h, 週 → 7d (same consume-log window). */
const RANGE_ALIASES = {
  day: "24h",
  "1d": "24h",
  week: "7d",
};

export function parseRange(raw) {
  const key = String(raw || "24h").toLowerCase();
  const mapped = RANGE_ALIASES[key] || key;
  if (RANGE_HOURS[mapped]) return mapped;
  return "24h";
}

/** Hours in the parsed window. */
export function rangeHours(rangeKey) {
  return RANGE_HOURS[parseRange(rangeKey)];
}

/** Human label for Admin: day/week when 24h/7d. */
export function rangeLabel(rangeKey) {
  const r = parseRange(rangeKey);
  if (r === "24h") return "日";
  if (r === "7d") return "週";
  return r;
}

/**
 * Token-level average cache hit rate from New API consume logs.
 * Formula: Σ other.cache_tokens / Σ prompt_tokens
 * (= cache-hit input tokens ÷ (hit + miss) input tokens).
 */
export function cacheHitSummary(models) {
  let hitTokens = 0;
  let promptTokens = 0;
  for (const m of models || []) {
    hitTokens += Math.max(0, Number(m.cache_tokens) || 0);
    promptTokens += Math.max(0, Number(m.prompt_tokens) || 0);
  }
  const missTokens = Math.max(0, promptTokens - hitTokens);
  const avg_rate_pct =
    promptTokens > 0
      ? Math.round((Math.min(hitTokens, promptTokens) / promptTokens) * 1000) / 10
      : null;
  return {
    formula: "Σ cache_tokens / Σ prompt_tokens",
    formula_note:
      "hit ÷ (hit+miss) input tokens · New API consume other.cache_tokens",
    hit_tokens: hitTokens,
    miss_tokens: missTokens,
    prompt_tokens: promptTokens,
    avg_rate_pct,
    range_label: null,
  };
}

export function rangeWindow(rangeKey, nowSec = Math.floor(Date.now() / 1000)) {
  const hours = rangeHours(rangeKey);
  const end = nowSec;
  const start = end - hours * 3600;
  return { range: parseRange(rangeKey), start, end, hours };
}
