/**
 * Settle a pass request from tokens already sent, including early disconnect.
 */
import { appendUsage } from "./pass-usage-ledger.js";
import { upstreamMicroUsd } from "./pass-cost.js";
import { releasePassSlot } from "./pass-slots.js";
import { settlePassWallet } from "./pass-wallet.js";
import { readPassEngineConfig } from "./pass-engine-config.js";

export async function settlePassRequest(input, deps = {}) {
  const leaseId = input.leaseId || input.lease_id;
  try {
    const prompt = Math.max(0, Math.floor(Number(input.prompt_tokens) || 0));
    const completion = Math.max(0, Math.floor(Number(input.completion_tokens) || 0));
    const cache = Math.min(prompt, Math.max(0, Math.floor(Number(input.cache_tokens) || 0)));
    const miss = Math.max(0, prompt - cache);
    const config = deps.config || readPassEngineConfig();
    const cost = upstreamMicroUsd(
      { miss, hit: cache, output: completion },
      input.model,
      config
    );
    const row = appendUsage({
      leaseId,
      userId: input.userId,
      planId: input.planId || null,
      model: input.model || null,
      route: input.route || null,
      prompt_tokens: prompt,
      completion_tokens: completion,
      cache_tokens: cache,
      official_micro_usd: cost.official_micro_usd,
      upstream_micro_usd: cost.upstream_micro_usd,
      multiplier: cost.multiplier,
      disconnected: input.disconnected === true,
      estimated: input.estimated === true,
    });
    const wallet = deps.settleWallet || settlePassWallet;
    if (leaseId) await wallet(leaseId);
    return { ok: true, usage: row };
  } finally {
    releasePassSlot(leaseId);
  }
}

export async function releasePassRequest(leaseId, deps = {}) {
  try {
    const wallet = deps.settleWallet || settlePassWallet;
    if (leaseId) await wallet(leaseId);
  } finally {
    releasePassSlot(leaseId);
  }
  return { ok: true, released: true };
}
