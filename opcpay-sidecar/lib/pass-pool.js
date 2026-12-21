/**
 * One shared Coding Plan pool. Flash 1214 and Eco debit the same 1× credits.
 * Pool burn comes from New API consume logs so PAYG and pass share the window.
 */
import { readPassEngineConfig, windowMs } from "./pass-engine-config.js";
import { poolBurn, readUsageRows } from "./pass-usage-ledger.js";
import { microToUsd, usdToMicro } from "./pass-cost.js";
import { hasNewApiAdmin, listConsumeLogs } from "./newapi.js";

let logCache = { at: 0, burn7: null, burn5: null, ok: false };

async function creditsMicroFromLogs(logs, config, sinceMs, nowMs) {
  const { codingCreditsFromLog } = await import("./route-mix.js");
  let credits = 0;
  for (const log of logs || []) {
    const raw = log.created_at || log.createdAt || log.created_time || 0;
    const parsed = typeof raw === "string" ? Date.parse(raw) : Number(raw);
    const at = parsed > 1e12 ? parsed : parsed > 1e9 ? parsed * 1000 : parsed;
    if (!Number.isFinite(at) || at < sinceMs || at > nowMs) continue;
    credits += codingCreditsFromLog(log, config).credits;
  }
  return usdToMicro(credits);
}

async function consumeLogBurn(config, nowMs) {
  if (!hasNewApiAdmin()) return { ok: false, reason: "no_admin_token" };
  if (logCache.ok && nowMs - logCache.at < 5000) return logCache;
  const start = Math.floor((nowMs - (windowMs("7d") || 7 * 86400000)) / 1000);
  const end = Math.ceil(nowMs / 1000);
  const logs = await listConsumeLogs({
    startTimestamp: start,
    endTimestamp: end,
    maxPages: 500,
  });
  if (!logs.ok) return { ok: false, reason: logs.error || "log_fetch_failed" };
  if (logs.truncated) return { ok: false, reason: "log_truncated" };
  const burn7 = await creditsMicroFromLogs(logs.items, config, nowMs - windowMs("7d"), nowMs);
  const burn5 = await creditsMicroFromLogs(logs.items, config, nowMs - windowMs("5h"), nowMs);
  logCache = { at: nowMs, burn7, burn5, ok: true };
  return logCache;
}

export async function sharedPoolState(config = readPassEngineConfig(), nowMs = Date.now(), rows = readUsageRows(), deps = {}) {
  const pass7 = poolBurn("7d", nowMs, rows);
  const pass5 = poolBurn("5h", nowMs, rows);
  const logs = deps.logBurn || (await consumeLogBurn(config, nowMs));
  const measured = logs.ok === true;
  const burn7 = measured ? Math.max(pass7.upstream_micro_usd, logs.burn7 || 0) : pass7.upstream_micro_usd;
  const burn5 = measured ? Math.max(pass5.upstream_micro_usd, logs.burn5 || 0) : pass5.upstream_micro_usd;
  const budget7 = usdToMicro(config.pool.window_7d_credits_usd);
  const budget5 = usdToMicro(config.pool.window_5h_credits_usd);
  const remain7 = Math.max(0, budget7 - burn7);
  const remain5 = Math.max(0, budget5 - burn5);
  const usedPct7 = budget7 > 0 ? Math.round((burn7 / budget7) * 1000) / 10 : 0;
  const shield7 = usdToMicro(config.pool.shield_7d_credits_usd);
  const shield5 = usdToMicro(config.pool.shield_5h_credits_usd);
  const plus = config.pool.plan !== "go";
  const exhausted7 = remain7 <= shield7;
  const exhausted5 = !plus && remain5 <= shield5;
  const unmeasured = hasNewApiAdmin() && !measured && !deps.logBurn;
  return {
    shared: true,
    plan: config.pool.plan,
    burn_source: measured ? "consume_logs" : "pass_usage",
    window_7d: {
      budget_credits_usd: config.pool.window_7d_credits_usd,
      burned_credits_usd: microToUsd(burn7),
      remaining_credits_usd: microToUsd(remain7),
      used_pct: usedPct7,
      alert: usedPct7 >= config.pool.alert_pct,
      exhausted: exhausted7,
    },
    window_5h: {
      applies: !plus,
      budget_credits_usd: config.pool.window_5h_credits_usd,
      burned_credits_usd: microToUsd(burn5),
      remaining_credits_usd: microToUsd(remain5),
      exhausted: exhausted5,
    },
    remaining_face_usd: {
      flash_1214: config.multipliers.flash_1214 > 0 ? microToUsd(remain7) / config.multipliers.flash_1214 : 0,
      eco: config.multipliers.eco > 0 ? microToUsd(remain7) / config.multipliers.eco : 0,
    },
    multipliers: { ...config.multipliers },
    pass_blocked: exhausted7 || exhausted5 || unmeasured,
    spill_to_api_wallet: false,
  };
}
