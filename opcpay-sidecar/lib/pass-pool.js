/**
 * One shared Coding Plan pool. Flash 1214 and Eco debit the same 1× credits.
 */
import { readPassEngineConfig } from "./pass-engine-config.js";
import { poolBurn, readUsageRows } from "./pass-usage-ledger.js";
import { microToUsd, usdToMicro } from "./pass-cost.js";

export function sharedPoolState(config = readPassEngineConfig(), nowMs = Date.now(), rows = readUsageRows()) {
  const burn7 = poolBurn("7d", nowMs, rows);
  const burn5 = poolBurn("5h", nowMs, rows);
  const budget7 = usdToMicro(config.pool.window_7d_credits_usd);
  const budget5 = usdToMicro(config.pool.window_5h_credits_usd);
  const remain7 = Math.max(0, budget7 - burn7.upstream_micro_usd);
  const remain5 = Math.max(0, budget5 - burn5.upstream_micro_usd);
  const usedPct7 = budget7 > 0 ? Math.round((burn7.upstream_micro_usd / budget7) * 1000) / 10 : 0;
  const shield7 = usdToMicro(config.pool.shield_7d_credits_usd);
  const shield5 = usdToMicro(config.pool.shield_5h_credits_usd);
  const plus = config.pool.plan !== "go";
  const exhausted7 = remain7 <= shield7;
  const exhausted5 = !plus && remain5 <= shield5;
  return {
    shared: true,
    plan: config.pool.plan,
    window_7d: {
      budget_credits_usd: config.pool.window_7d_credits_usd,
      burned_credits_usd: microToUsd(burn7.upstream_micro_usd),
      remaining_credits_usd: microToUsd(remain7),
      used_pct: usedPct7,
      alert: usedPct7 >= config.pool.alert_pct,
      exhausted: exhausted7,
    },
    window_5h: {
      applies: !plus,
      budget_credits_usd: config.pool.window_5h_credits_usd,
      burned_credits_usd: microToUsd(burn5.upstream_micro_usd),
      remaining_credits_usd: microToUsd(remain5),
      exhausted: exhausted5,
    },
    remaining_face_usd: {
      flash_1214: config.multipliers.flash_1214 > 0 ? microToUsd(remain7) / config.multipliers.flash_1214 : 0,
      eco: config.multipliers.eco > 0 ? microToUsd(remain7) / config.multipliers.eco : 0,
    },
    multipliers: { ...config.multipliers },
    pass_blocked: exhausted7 || exhausted5,
    spill_to_api_wallet: false,
  };
}
