/**
 * CacheDeep product currency helpers.
 * Ledger remains New API USD under the hood; UI displays Deep.
 * Locked: 1 Deep = 0.1 USD → display Deep = USD / 0.1 (×10).
 * CNY_PER_DEEP is a fixed display rate — Kyle reviews monthly (not live FX).
 */

/** USD face value of 1 Deep (ledger stays USD). */
export const USD_PER_DEEP = 0.1;

/** Fixed CNY per 1 Deep. Review monthly; do not wire live FX. */
export const CNY_PER_DEEP = 0.67;

/**
 * @param {number} usd New API / ledger USD amount
 * @returns {number} Deep for display
 */
export function usdToDeep(usd) {
  return Number(usd || 0) / USD_PER_DEEP;
}

/**
 * @param {number} deep Deep amount from UI inputs
 * @returns {number} USD for ledger fields
 */
export function deepToUsd(deep) {
  return Number(deep || 0) * USD_PER_DEEP;
}

/**
 * Format a ledger USD amount as Deep for console/UI.
 * @param {number} usd New API / ledger USD amount
 * @param {{ digits?: number }} [opts]
 * @returns {string} e.g. "124.00 Deep" for $12.40
 */
export function formatDeep(usd, opts = {}) {
  const v = usdToDeep(usd);
  let digits = opts.digits;
  if (digits == null) {
    digits = Math.abs(v) > 0 && Math.abs(v) < 0.01 ? 3 : 2;
  }
  return `${v.toFixed(digits)} Deep`;
}

/**
 * @param {number} deep Deep amount (already in Deep, not USD)
 * @returns {number} CNY at fixed CNY_PER_DEEP
 */
export function deepToCny(deep) {
  return Number(deep || 0) * CNY_PER_DEEP;
}

/**
 * Docs/reference helper from ledger USD: Deep + optional CNY note.
 * @param {number} usd Ledger USD
 * @param {{ digits?: number, withCny?: boolean }} [opts]
 * @returns {string}
 */
export function formatDeepWithCny(usd, opts = {}) {
  const deep = formatDeep(usd, { digits: opts.digits });
  if (opts.withCny === false) return deep;
  const cny = deepToCny(usdToDeep(usd));
  const cnyDigits = Math.abs(cny) > 0 && Math.abs(cny) < 0.01 ? 3 : 2;
  return `${deep} (≈ ¥${cny.toFixed(cnyDigits)})`;
}
