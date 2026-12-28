/**
 * /v1 admission for an active pass. Soft caps change route or pace.
 * They do not return 429. Hard cap, oversized input, abuse, and pool shield reject.
 */
import { randomUUID } from "node:crypto";
import { latestEntitlement } from "./pass-store.js";
import { readPassEngineConfig, planById, planForSku } from "./pass-engine-config.js";
import { officialMicroUsd, usdToMicro, upstreamMicroUsd } from "./pass-cost.js";
import { entitlementUsage, rollingUsage, readUsageRows } from "./pass-usage-ledger.js";
import { acquirePassSlot, releasePassSlot } from "./pass-slots.js";
import { sharedPoolState } from "./pass-pool.js";
import { getBillingMode } from "./pass-billing-mode.js";
import { beginPaygAdmission, preparePassWallet, settlePassWallet } from "./pass-wallet.js";

const SLOT_GRACE_MS = 500;

const TEXT_FIELDS = [
  "text", "content", "input", "output", "parts", "arguments", "reasoning", "reasoning_content",
  "thinking", "summary", "refusal", "tool_calls", "function_call", "functionCall", "functionResponse",
  "function", "args", "response", "tool_use", "tool_result", "contents",
];

function jsonChars(value) {
  if (value == null) return 0;
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

function addTextChars(value, state, depth = 0) {
  if (value == null || depth > 12) return;
  if (typeof value === "string") {
    state.chars += value.length;
    return;
  }
  if (Array.isArray(value)) {
    for (const part of value) addTextChars(part, state, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  for (const field of TEXT_FIELDS) {
    const child = value[field];
    if (child == null) continue;
    if (typeof child === "object" && !Array.isArray(child) && (field === "input" || field === "args" || field === "arguments" || field === "response" || field === "output")) {
      state.chars += jsonChars(child);
      continue;
    }
    addTextChars(child, state, depth + 1);
  }
  if (value.image_url || value.inlineData || value.inline_data || value.type === "image" || value.type === "input_image") {
    state.chars += 4 * 800;
  }
}

export function estimateInputTokens(payload) {
  const state = { chars: 0 };
  for (const field of ["messages", "prompt", "input", "instructions", "system", "contents", "systemInstruction", "system_instruction", "prefix", "suffix"]) {
    addTextChars(payload?.[field], state);
  }
  for (const field of ["tools", "functions", "response_format", "text"]) {
    if (payload?.[field] != null) state.chars += jsonChars(payload[field]);
  }
  return Math.ceil(state.chars / 4);
}

function activeEntitlement(userId, nowMs) {
  const ent = latestEntitlement(userId, nowMs);
  if (!ent || ent.paused) return null;
  const until = Date.parse(ent.validUntil || "");
  const from = Date.parse(ent.validFrom || "");
  if (!Number.isFinite(until) || nowMs >= until) return null;
  if (Number.isFinite(from) && nowMs < from) return null;
  return ent;
}

function resolvePlan(ent, config) {
  return planById(config, ent.planId) || planForSku(config, ent.skuId) || null;
}

function routeForPlan(plan, usedMicro, config) {
  const soft = usdToMicro(plan.soft_usd);
  const throttle = plan.throttle_usd == null ? null : usdToMicro(plan.throttle_usd);
  let route = plan.route === "fast_then_eco" ? "fast" : "eco";
  let tokS = plan.tok_s;
  let concurrency = plan.concurrency;
  if (plan.route === "fast_then_eco" && usedMicro >= soft) {
    route = "eco";
    tokS = plan.eco_tok_s || plan.soft_tok_s;
    concurrency = plan.eco_concurrency || plan.concurrency;
  } else if (plan.route !== "fast_then_eco" && usedMicro >= soft) {
    tokS = plan.soft_tok_s;
  }
  if (throttle != null && usedMicro >= throttle) {
    route = plan.route === "fast_then_eco" ? "eco" : route;
    tokS = plan.soft_tok_s;
  }
  const model = route === "eco" ? config.models.eco : config.models.fast;
  return { route, tok_s: tokS, concurrency, model };
}

function abuseHit(userId, plan, config, rows, nowMs) {
  const usage = rollingUsage(userId, plan.window, nowMs, rows);
  if (usage.requests < config.abuse.min_requests) return false;
  if (usage.prompt_tokens < config.abuse.min_prompt_tokens) return false;
  const pct = usage.prompt_tokens > 0 ? (usage.cache_tokens / usage.prompt_tokens) * 100 : 0;
  return pct <= config.abuse.max_cache_hit_pct;
}

/**
 * @returns {Promise<object>} decision. billing is pass | payg | reject
 */
export async function admitPassRequest(input, deps = {}) {
  const nowMs = deps.nowMs || Date.now();
  const config = deps.config || readPassEngineConfig();
  const userId = input.userId;
  const mode = input.billingMode || getBillingMode(input.tokenKey) || "auto";
  const payg = {
    ok: true,
    billing: "payg",
    http_status: 200,
    reserved_slots: config.payg.reserved_slots,
    max_inflight: config.payg.max_inflight,
    mode,
  };
  const beginPayg = deps.beginPayg || beginPaygAdmission;
  const paygOrHold = async () => {
    if (!userId) return payg;
    const started = await beginPayg(userId, input.paygLeaseId);
    if (!started?.ok) {
      return {
        ok: false,
        billing: "reject",
        http_status: 409,
        error: "pass_hold_open",
        message: "通行證請求進行中，暫時不能改扣 Deep。",
      };
    }
    return { ...payg, payg_lease_id: started.leaseId || null };
  };
  if (mode === "payg_only") return await paygOrHold();
  if (!userId) {
    if (mode === "pass_only") {
      return {
        ok: false,
        billing: "reject",
        http_status: 403,
        error: "pass_required",
        message: "此金鑰只使用通行證。目前無法確認帳戶。",
      };
    }
    return await paygOrHold();
  }

  if (input.paygOnly) {
    if (mode === "pass_only") {
      return {
        ok: false,
        billing: "reject",
        http_status: 403,
        error: "pass_path_unsupported",
        message: "此金鑰只使用通行證，不能用於這個接口。",
      };
    }
    return await paygOrHold();
  }

  const ent = activeEntitlement(userId, nowMs);
  if (!ent) {
    if (mode === "pass_only") {
      return {
        ok: false,
        billing: "reject",
        http_status: 403,
        error: "pass_required",
        message: "此金鑰只使用通行證。目前沒有有效通行證。",
      };
    }
    return await paygOrHold();
  }

  const plan = resolvePlan(ent, config);
  if (!plan || !(plan.hard_usd > 0)) {
    return { ok: false, billing: "reject", http_status: 403, error: "pass_plan_missing", message: "通行證方案未設定上限。" };
  }

  const inputTokens = Math.max(estimateInputTokens(input.payload), Math.floor(Number(input.inputTokens) || 0));
  if (inputTokens > plan.max_input) {
    return {
      ok: false,
      billing: "reject",
      http_status: 400,
      error: "input_too_large",
      message: "本次輸入超過此通行證允許的長度。",
    };
  }

  const rows = deps.rows || readUsageRows();
  const used = entitlementUsage(ent, plan.window, nowMs, rows);
  if (used.official_micro_usd >= usdToMicro(plan.hard_usd)) {
    return {
      ok: false,
      billing: "reject",
      http_status: 403,
      error: "pass_hard_cap",
      message: "通行證用量已達上限。時效結束前不會改扣 Deep。",
    };
  }
  if (abuseHit(userId, plan, config, rows, nowMs)) {
    return {
      ok: false,
      billing: "reject",
      http_status: 403,
      error: "pass_abuse",
      message: "通行證用量異常，本次請求已拒絕。",
    };
  }

  const pool = deps.pool || (await sharedPoolState(config, nowMs, rows));
  if (pool.pass_blocked) {
    return {
      ok: false,
      billing: "reject",
      http_status: 503,
      error: "pass_capacity",
      message: "通行證通道暫時繁忙，請稍後再試。",
      spill_to_api_wallet: false,
    };
  }

  const chosen = routeForPlan(plan, used.official_micro_usd, config);
  const leaseId = input.leaseId || `lease_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
  let slot = acquirePassSlot({ leaseId, userId, limit: chosen.concurrency });
  // A client can send its next request just before the previous slot is released.
  for (let waited = 0; !slot.ok && waited < SLOT_GRACE_MS; waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    slot = acquirePassSlot({ leaseId, userId, limit: chosen.concurrency });
  }
  if (!slot.ok) {
    return {
      ok: false,
      billing: "reject",
      http_status: 429,
      error: "pass_concurrency",
      message: "通行證並行已滿，請稍後再試。",
    };
  }

  const waive = deps.prepareWallet || preparePassWallet;
  let wallet;
  try {
    wallet = await waive({
      leaseId,
      userId,
      officialMicroUsd: usdToMicro(plan.hard_usd),
      model: input.anyModel ? null : typeof input.billingModel === "string" && input.billingModel ? input.billingModel : chosen.model,
      inputTokens,
      planId: plan.id,
      route: chosen.route,
      token: input.token || null,
    });
  } catch (e) {
    releasePassSlot(leaseId);
    throw e;
  }
  if (!wallet?.ok) {
    releasePassSlot(leaseId);
    if (wallet?.cleanup) await settlePassWallet(leaseId, { released: true }).catch(() => {});
    return {
      ok: false,
      billing: "reject",
      http_status: 503,
      error: "pass_billing_unavailable",
      message: "通行證暫時無法計入，請稍後再試。",
    };
  }

  return {
    ok: true,
    billing: "pass",
    http_status: 200,
    lease_id: leaseId,
    plan_id: plan.id,
    route: chosen.route,
    model: chosen.model,
    tok_s: chosen.tok_s,
    channel_label: chosen.route === "fast" ? "高速通道" : "標準暢用通道",
    json_object: input.payload?.response_format?.type === "json_object",
    used_official_micro_usd: used.official_micro_usd,
    soft_crossed: used.official_micro_usd >= usdToMicro(plan.soft_usd),
    reserved_slots: config.payg.reserved_slots,
    max_inflight: config.payg.max_inflight,
    mode,
  };
}

export function quoteUsage(tokens, model, config) {
  return upstreamMicroUsd(tokens, model, config);
}

export { officialMicroUsd };
