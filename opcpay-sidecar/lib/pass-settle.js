/**
 * Settle a pass request from tokens already sent, including early disconnect.
 */
import { appendUsage, applyRefundCap, latestUsageForLease } from "./pass-usage-ledger.js";
import { upstreamMicroUsd } from "./pass-cost.js";
import { releasePassSlot } from "./pass-slots.js";
import { endPaygAdmission, passHold, passHoldInputTokens, reconcilePassWalletHolds, settlePassWallet } from "./pass-wallet.js";
import { readPassEngineConfig } from "./pass-engine-config.js";

export { applyRefundCap };

const releasedLeases = new Map();

export function leaseWasReleased(leaseId) {
  return Boolean(leaseId && releasedLeases.has(leaseId));
}

function rememberRelease(leaseId) {
  const now = Date.now();
  for (const [id, at] of releasedLeases) {
    if (now - at < 10 * 60_000) break;
    releasedLeases.delete(id);
  }
  releasedLeases.set(leaseId, now);
}

function usageRow(input, hold, config) {
  const prompt = Math.max(0, Math.floor(Number(input.prompt_tokens) || 0));
  const completion = Math.max(0, Math.floor(Number(input.completion_tokens) || 0));
  const cache = Math.min(prompt, Math.max(0, Math.floor(Number(input.cache_tokens) || 0)));
  const model = input.model || hold?.model || null;
  const cost = upstreamMicroUsd({ miss: Math.max(0, prompt - cache), hit: cache, output: completion }, model, config);
  return {
    leaseId: input.leaseId || input.lease_id,
    userId: input.userId || hold?.userId,
    planId: input.planId || input.plan_id || hold?.plan_id || null,
    model,
    route: input.route || hold?.route || null,
    request_id: input.request_id || hold?.request_id || null,
    prompt_tokens: prompt,
    completion_tokens: completion,
    cache_tokens: cache,
    official_micro_usd: cost.official_micro_usd,
    upstream_micro_usd: cost.upstream_micro_usd,
    multiplier: cost.multiplier,
    disconnected: input.disconnected === true,
    estimated: input.estimated === true,
    non_chat: input.non_chat === true || input.nonChat === true,
  };
}

/** Replace an estimate with the token counts New API actually billed. */
function correctEstimate(leaseId, settled, config) {
  const current = latestUsageForLease(leaseId);
  const log = settled?.log_usage;
  if (!current?.estimated || !log || !(log.prompt_tokens || log.completion_tokens)) return null;
  const row = usageRow({ ...current, ...log, estimated: false }, null, config);
  return appendUsage({ ...row, log_id: current.log_id || null, at: current.at });
}

export async function settlePassRequest(input, deps = {}) {
  const leaseId = input.leaseId || input.lease_id;
  const config = deps.config || readPassEngineConfig();
  const nonChat = input.non_chat === true || input.nonChat === true;
  const wallet = deps.settleWallet || settlePassWallet;
  try {
    const prior = leaseId ? latestUsageForLease(leaseId) : null;
    // The upstream request is over. Settlement must not keep its concurrency slot.
    if (prior) releasePassSlot(leaseId);
    if (prior) {
      const again = await wallet(leaseId, input);
      if (again?.ok !== false) {
        correctEstimate(leaseId, again, config);
        applyRefundCap(leaseId, again, nonChat || prior.non_chat === true);
      }
      return { ok: again?.ok !== false, already: true, wallet: again, usage: latestUsageForLease(leaseId) };
    }
    let prompt = Math.max(0, Math.floor(Number(input.prompt_tokens) || 0));
    const floor = passHoldInputTokens(leaseId);
    if ((input.estimated === true || prompt <= 0) && floor > prompt) prompt = floor;
    const hold = leaseId ? passHold(leaseId) : null;
    const row = appendUsage(usageRow({ ...input, leaseId, prompt_tokens: prompt }, hold, config));
    releasePassSlot(leaseId);
    if (leaseId) {
      const settled = await wallet(leaseId, {
        prompt_tokens: row.prompt_tokens,
        completion_tokens: row.completion_tokens,
        cache_tokens: row.cache_tokens,
        estimated: row.estimated,
        model: input.model || null,
        request_id: input.request_id || null,
        finished_at: input.finished_at || null,
      });
      if (settled && settled.ok === false) return { ok: false, usage: row, wallet: settled };
      const corrected = correctEstimate(leaseId, settled, config);
      const raised = applyRefundCap(leaseId, settled, nonChat);
      if (raised) return { ok: true, usage: raised, wallet: settled };
      if (corrected) return { ok: true, usage: corrected };
    }
    return { ok: true, usage: row };
  } finally {
    releasePassSlot(leaseId);
  }
}

export async function releasePassRequest(leaseId, deps = {}) {
  if (!leaseId) return { ok: true, released: true };
  rememberRelease(leaseId);
  if (endPaygAdmission(leaseId)) return { ok: true, released: true, billing: "payg" };
  try {
    const wallet = deps.settleWallet || settlePassWallet;
    const prior = latestUsageForLease(leaseId);
    const settled = await wallet(leaseId, prior || { released: true });
    if (settled?.ok === false) return { ok: false, released: false, wallet: settled };
    applyRefundCap(leaseId, settled, prior?.non_chat === true);
  } finally {
    releasePassSlot(leaseId);
  }
  return { ok: true, released: true };
}

/** Retry open holds and record usage for requests lost across a restart. */
export function reconcilePassHolds(deps = {}) {
  const config = deps.config || readPassEngineConfig();
  return reconcilePassWalletHolds({
    ...deps,
    onRecovered: (leaseId, hold, log, logId) => {
      appendUsage({ ...usageRow({ ...log, leaseId, userId: hold.userId, disconnected: true }, hold, config), log_id: logId || null, at: hold.at });
    },
  });
}
