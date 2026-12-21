/**
 * Settle a pass request from tokens already sent, including early disconnect.
 */
import { appendUsage, applyRefundCap, latestUsageForLease, readUsageRows } from "./pass-usage-ledger.js";
import { upstreamMicroUsd } from "./pass-cost.js";
import { releasePassSlot } from "./pass-slots.js";
import { endPaygAdmission, passHoldInputTokens, settlePassWallet } from "./pass-wallet.js";
import { readPassEngineConfig } from "./pass-engine-config.js";

export { applyRefundCap };

export async function settlePassRequest(input, deps = {}) {
  const leaseId = input.leaseId || input.lease_id;
  const config = deps.config || readPassEngineConfig();
  try {
    if (leaseId && readUsageRows().some((row) => row.leaseId === leaseId)) {
      const wallet = deps.settleWallet || settlePassWallet;
      const again = await wallet(leaseId, input);
      if (again?.ok !== false) {
        applyRefundCap(leaseId, again, input.non_chat === true || input.nonChat === true || latestUsageForLease(leaseId)?.non_chat === true);
      }
      return { ok: again?.ok !== false, already: true, wallet: again, usage: latestUsageForLease(leaseId) };
    }
    let prompt = Math.max(0, Math.floor(Number(input.prompt_tokens) || 0));
    const floor = passHoldInputTokens(leaseId);
    if ((input.estimated === true || prompt <= 0) && floor > prompt) prompt = floor;
    const completion = Math.max(0, Math.floor(Number(input.completion_tokens) || 0));
    const cache = Math.min(prompt, Math.max(0, Math.floor(Number(input.cache_tokens) || 0)));
    const miss = Math.max(0, prompt - cache);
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
      non_chat: input.non_chat === true || input.nonChat === true,
    });
    const wallet = deps.settleWallet || settlePassWallet;
    if (leaseId) {
      const settled = await wallet(leaseId, {
        prompt_tokens: prompt,
        completion_tokens: completion,
        cache_tokens: cache,
        estimated: input.estimated === true,
        model: input.model || null,
      });
      if (settled && settled.ok === false) return { ok: false, usage: row, wallet: settled };
      const raised = applyRefundCap(leaseId, settled, input.non_chat === true || input.nonChat === true);
      if (raised) return { ok: true, usage: raised, wallet: settled };
    }
    return { ok: true, usage: row };
  } finally {
    releasePassSlot(leaseId);
  }
}

export async function releasePassRequest(leaseId, deps = {}) {
  if (endPaygAdmission(leaseId)) return { ok: true, released: true, billing: "payg" };
  try {
    const wallet = deps.settleWallet || settlePassWallet;
    if (leaseId) {
      const prior = latestUsageForLease(leaseId);
      const settled = await wallet(leaseId, prior || {});
      if (settled?.ok !== false) applyRefundCap(leaseId, settled, prior?.non_chat === true);
    }
  } finally {
    releasePassSlot(leaseId);
  }
  return { ok: true, released: true };
}
