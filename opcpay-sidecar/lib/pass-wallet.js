/**
 * Pass requests must not leave a Deep deduction.
 * Hold quota so New API pre-consume can proceed, then credit back this
 * request's consume-log charge. Failed refunds stay unsettled for retry.
 */
import path from "node:path";
import { dataDir } from "./env.js";
import {
  creditNewApiQuota,
  debitNewApiDeep,
  getUserById,
  hasNewApiAdmin,
  listUserConsumeLogs,
  listUserQuotaAdjustLogs,
  QUOTA_PER_USD,
} from "./newapi.js";
import { applyRefundCap, latestUsageForLease, noteUsageLog } from "./pass-usage-ledger.js";
import { passSlotHeld } from "./pass-slots.js";
import { readLedger, viewLedger, writeLedger } from "./pass-ledger-file.js";
import { publicModelName } from "./pass-cost.js";
import { readPassEngineConfig } from "./pass-engine-config.js";
import { callRoutingProxy } from "./pass-proxy-client.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRY_STEP_MS = 100;

/** New API writes the consume log after it answers, so the first lookup can miss it. */
function logWaitMs(deps) {
  if (deps.logWaitMs != null) return deps.logWaitMs;
  return deps.listLogs ? 0 : 2000;
}

/** Kept under the proxy's admission timeout. */
function admitWaitMs(deps) {
  if (deps.admitWaitMs != null) return deps.admitWaitMs;
  return deps.getUser || deps.credit ? 0 : 2000;
}

const walletLocks = new Map();
const paygLeases = new Map();

function holdsPath() {
  return path.join(dataDir(), "pass-wallet-holds.json");
}

function receiptsPath() {
  return path.join(dataDir(), "pass-wallet-refunds.json");
}

function readHolds() {
  return readLedger(holdsPath(), { holds: {} });
}

function viewHolds() {
  return viewLedger(holdsPath(), { holds: {} });
}

function writeHolds(data) {
  writeLedger(holdsPath(), data);
}

function readReceipts() {
  return readLedger(receiptsPath(), { credits: {} });
}

function viewReceipts() {
  return viewLedger(receiptsPath(), { credits: {} });
}

function writeReceipts(data) {
  writeLedger(receiptsPath(), data);
}

function receiptKey(leaseId, logId) {
  return `${leaseId}:${logId || "none"}`;
}

function leaseTtlMs() {
  return Math.max(60_000, Number(process.env.CD_PASS_LEASE_TTL_MS) || 24 * 60 * 60_000);
}

function microToQuota(micro) {
  return Math.max(QUOTA_PER_USD / 100, Math.ceil((Math.max(0, micro) / 1_000_000) * QUOTA_PER_USD));
}

function apiIdOf(userId) {
  return String(userId || "").replace(/^cd_uid_/, "");
}

/** One lock per user, so one account's settlement never queues another's. */
function withWalletLock(userId, fn) {
  const key = apiIdOf(userId);
  const prev = walletLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  walletLocks.set(key, tail);
  return prev.then(fn).finally(() => {
    release();
    if (walletLocks.get(key) === tail) walletLocks.delete(key);
  });
}

/**
 * Persist one user's rows onto the latest ledger. Other users may have
 * written while this operation awaited New API.
 */
function commitUser(data, apiId) {
  const latest = readHolds();
  latest.holds = latest.holds || {};
  latest.users = latest.users || {};
  for (const [id, hold] of Object.entries(data.holds || {})) {
    if (hold && String(hold.apiId) === String(apiId)) latest.holds[id] = hold;
  }
  const wave = data.users?.[apiId];
  if (wave) latest.users[apiId] = wave;
  else delete latest.users[apiId];
  writeHolds(latest);
}

function syncOwn(wave, current) {
  const temporary = Math.max(0, Number(wave.temporary) || 0);
  if (wave.last_quota != null && Number.isFinite(Number(wave.last_quota))) {
    wave.own = Math.max(0, (Number(wave.own) || 0) + (current - Number(wave.last_quota)));
  } else {
    wave.own = Math.max(0, current - temporary);
  }
  wave.last_quota = current;
}

async function readQuota(apiId, deps) {
  const loadUser = deps.getUser || getUserById;
  try {
    const user = await loadUser(apiId);
    if (!user) return null;
    return Math.max(0, Number(user.quota) || 0);
  } catch {
    return null;
  }
}

function logQuota(log) {
  const quota = Number(log?.quota);
  return Number.isFinite(quota) && quota > 0 ? Math.round(quota) : 0;
}

function logCreatedMs(log) {
  const created = Number(log?.created_at || log?.created_time || 0);
  if (!Number.isFinite(created) || created <= 0) return 0;
  return created > 1e12 ? created : created * 1000;
}

function logIdOf(log) {
  return String(log?.id || log?.request_id || "");
}

function holdBlocksPayg(hold, userId, apiId) {
  return Boolean(
    hold &&
      !hold.settled &&
      !hold.request_done &&
      (hold.userId === userId || String(hold.apiId) === apiId)
  );
}

export function openPassHoldForUser(userId) {
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  if (!apiId) return false;
  const data = viewHolds();
  return Object.values(data.holds || {}).some((hold) => holdBlocksPayg(hold, userId, apiId));
}

export function forgetStalePaygLeases(now = Date.now()) {
  const ttl = leaseTtlMs();
  for (const [leaseId, row] of paygLeases) {
    const at = typeof row === "object" ? Number(row.at) || 0 : 0;
    if (!at || now - at >= ttl) paygLeases.delete(leaseId);
  }
}

function paygOwner(row) {
  return typeof row === "object" ? row.userId : row;
}

function paygInflight(userId) {
  forgetStalePaygLeases();
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  for (const row of paygLeases.values()) {
    const owner = paygOwner(row);
    if (owner === userId || String(owner).replace(/^cd_uid_/, "") === apiId) return true;
  }
  return false;
}

function refundWaveOpen(userId) {
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  if (!apiId) return false;
  const wave = viewHolds().users?.[apiId];
  return Boolean(wave?.awaiting_refund);
}

/** Pass requests that have answered and only wait for settlement. */
function onlySettlingHolds(userId) {
  const apiId = apiIdOf(userId);
  return Object.values(viewHolds().holds || {}).every((hold) => !holdBlocksPayg(hold, userId, apiId) || hold.finished_at);
}

export async function beginPaygAdmission(userId, leaseId, deps = {}) {
  const deadline = Date.now() + admitWaitMs(deps);
  for (;;) {
    const started = await beginPaygOnce(userId, leaseId);
    if (started.ok || started.reason !== "pass_hold_open" || Date.now() >= deadline || !onlySettlingHolds(userId)) return started;
    await sleep(RETRY_STEP_MS);
  }
}

async function beginPaygOnce(userId, leaseId) {
  if (!userId) return { ok: true, leaseId: null };
  return withWalletLock(userId, async () => {
    forgetStalePaygLeases();
    if (openPassHoldForUser(userId)) return { ok: false, reason: "pass_hold_open" };
    const id =
      typeof leaseId === "string" && leaseId.startsWith("payg_")
        ? leaseId
        : `payg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const existing = paygLeases.get(id);
    if (existing && paygOwner(existing) !== userId) return { ok: false, reason: "payg_lease_conflict" };
    paygLeases.set(id, { userId, at: Date.now() });
    return { ok: true, leaseId: id };
  });
}

export function endPaygAdmission(leaseId) {
  if (!leaseId) return false;
  return paygLeases.delete(leaseId);
}

export function passHoldInputTokens(leaseId) {
  const hold = viewHolds().holds?.[leaseId];
  return Math.max(0, Math.floor(Number(hold?.input_tokens) || 0));
}

export function passHold(leaseId) {
  return viewHolds().holds?.[leaseId] || null;
}

/** Record the New API request id as soon as the upstream answers. */
export async function attachPassRequestId(leaseId, requestId) {
  const id = String(requestId || "").trim();
  const hold0 = passHold(leaseId);
  if (!id || !hold0 || hold0.settled) return { ok: false };
  return withWalletLock(hold0.apiId, async () => {
    const data = readHolds();
    const hold = data.holds?.[leaseId];
    if (!hold || hold.settled) return { ok: false };
    hold.request_id = id;
    commitUser(data, hold.apiId);
    return { ok: true };
  });
}

function tokenAdjuster(deps) {
  if (deps.adjustToken) return deps.adjustToken;
  if (deps.credit) return null;
  return (body) => callRoutingProxy("/internal/pass/token-quota", body);
}

async function topUpToken(hold, token, need, deps) {
  const adjust = tokenAdjuster(deps);
  if (!adjust || !token?.id || token.unlimited) return null;
  const remain = Number(token.remain_quota);
  if (!Number.isFinite(remain)) return null;
  const add = Math.max(0, need - Math.max(0, remain));
  if (!(add > 0)) return { id: token.id, added: 0 };
  hold.token = { id: token.id, added: add, status: "adding" };
  return hold.token;
}

async function applyTokenTopUp(data, hold, deps) {
  const token = hold.token;
  if (!token || token.status !== "adding") return { ok: true };
  const adjust = tokenAdjuster(deps);
  try {
    const res = await adjust({ op: "add", receipt: `${hold.leaseId}:token_add`, token_id: token.id, user_id: hold.apiId, delta: token.added });
    if (!res?.ok) throw new Error(res?.error || "token_quota_failed");
    token.status = "added";
    commitUser(data, hold.apiId);
    return { ok: true };
  } catch (e) {
    if (e.status === 501 || e.message === "token_db_readonly") {
      token.status = "unavailable";
      token.added = 0;
      commitUser(data, hold.apiId);
      return { ok: true, unavailable: true };
    }
    return { ok: false, reason: "token_quota_failed" };
  }
}

/** Return the token's remain_quota to what it was before this pass request. */
async function restoreTokenQuota(data, hold, deps) {
  const token = hold.token;
  if (!token || token.status === "restored" || token.status === "unavailable") return { ok: true };
  const adjust = tokenAdjuster(deps);
  if (!adjust) return { ok: true };
  if (token.status === "adding") {
    try {
      const res = await adjust({ op: "status", receipt: `${hold.leaseId}:token_add`, token_id: token.id, user_id: hold.apiId });
      token.status = res?.applied ? "added" : "restored";
      if (!res?.applied) token.added = 0;
      commitUser(data, hold.apiId);
    } catch {
      return { ok: false, reason: "token_quota_pending" };
    }
    if (token.status === "restored") return { ok: true };
  }
  const spent = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
  const delta = spent - Math.max(0, Math.round(Number(token.added) || 0));
  if (delta !== 0) {
    try {
      const res = await adjust({
        op: "restore",
        receipt: `${hold.leaseId}:token_restore`,
        token_id: token.id,
        user_id: hold.apiId,
        delta,
        used_delta: -spent,
      });
      if (!res?.ok) return { ok: false, reason: "token_quota_pending" };
    } catch {
      return { ok: false, reason: "token_quota_pending" };
    }
  }
  token.status = "restored";
  commitUser(data, hold.apiId);
  return { ok: true };
}

/** Waits out a previous request's late settlement instead of refusing the next one. */
export async function preparePassWallet(input, deps = {}) {
  const deadline = Date.now() + admitWaitMs(deps);
  for (;;) {
    const prepared = await preparePassWalletOnce(input, deps);
    if (prepared.ok || Date.now() >= deadline) return prepared;
    if (prepared.reason === "refund_pending") await retryUserRefunds(input.userId, deps);
    else if (prepared.reason !== "payg_inflight") return prepared;
    await sleep(RETRY_STEP_MS);
  }
}

async function retryUserRefunds(userId, deps) {
  const apiId = apiIdOf(userId);
  for (const [leaseId, hold] of Object.entries(viewHolds().holds || {})) {
    if (!hold || hold.settled || !hold.request_done || String(hold.apiId) !== apiId) continue;
    await settlePassWallet(leaseId, hold.usage || usageFromLedger(leaseId) || {}, { ...deps, logWaitMs: 0 }).catch(() => {});
  }
}

async function preparePassWalletOnce({ leaseId, userId, officialMicroUsd, model, inputTokens, planId, route, token }, deps = {}) {
  const admin = deps.hasAdmin || hasNewApiAdmin;
  if (!admin()) return { ok: false, waived: false, reason: "wallet_waiver_unavailable" };
  const apiId = apiIdOf(userId);
  return withWalletLock(apiId, async () => {
    const loadUser = deps.getUser || getUserById;
    const user = await loadUser(apiId);
    if (!user) return { ok: false, waived: false, reason: "user_missing" };
    if (paygInflight(userId) || paygInflight(apiId)) {
      return { ok: false, waived: false, reason: "payg_inflight" };
    }
    if (refundWaveOpen(userId) || refundWaveOpen(apiId)) {
      return { ok: false, waived: false, reason: "refund_pending" };
    }
    const before = Number(user.quota || 0);
    const need = microToQuota(officialMicroUsd || 50_000);
    const data = readHolds();
    data.holds = data.holds || {};
    data.users = data.users || {};
    if (data.holds[leaseId] && !data.holds[leaseId].settled) {
      return { ok: false, waived: false, reason: "lease_conflict" };
    }
    const priorWave = data.users[apiId] ? { ...data.users[apiId] } : null;
    const wave = data.users[apiId] || { temporary: 0 };
    syncOwn(wave, before);
    const added = before < need ? need - before : 0;
    const hold = {
      leaseId,
      userId,
      apiId,
      username: user.username || null,
      model: model || null,
      public_model: model ? publicModelName(model) : null,
      plan_id: planId || null,
      route: route || null,
      input_tokens: Math.max(0, Math.floor(Number(inputTokens) || 0)),
      quota_before: before + added,
      added,
      at: new Date().toISOString(),
      settled: false,
      request_done: false,
      refund_credited: false,
      claimed_log_ids: [],
    };
    const tokenHold = await topUpToken(hold, token, need, deps);
    if (tokenHold) hold.token = { status: "added", ...tokenHold };
    wave.temporary = Math.max(0, Number(wave.temporary) || 0) + added;
    wave.last_quota = before + added;
    data.users[apiId] = wave;
    data.holds[leaseId] = hold;
    if (added > 0) {
      hold.credit_pending = true;
      hold.credit_before = before;
      hold.credit_seen_log_ids = await snapshotAddLogIds(hold, deps);
    }
    // The hold is durable before any quota moves, so a crash leaves a record to settle.
    commitUser(data, apiId);
    if (added > 0) {
      const credit = deps.credit || creditNewApiQuota;
      let credited;
      try {
        credited = await credit(apiId, added);
      } catch {
        credited = { ok: false, unknown: true };
      }
      if (!credited?.ok) {
        const landed = await holdCreditLanded(hold, deps);
        if (landed === null) {
          return { ok: false, waived: false, reason: "hold_failed" };
        }
        if (!landed) {
          if (priorWave) data.users[apiId] = priorWave;
          else delete data.users[apiId];
          hold.added = 0;
          hold.credit_pending = false;
          hold.settled = true;
          hold.request_done = true;
          hold.settledAt = new Date().toISOString();
          if (hold.token) hold.token.status = "restored";
          commitUser(data, apiId);
          return { ok: false, waived: false, reason: "hold_failed" };
        }
      }
      hold.credit_pending = false;
    }
    const fresh = await loadUser(apiId).catch(() => null);
    wave.last_quota = Number(fresh?.quota || before + added);
    hold.quota_before = wave.last_quota;
    commitUser(data, apiId);
    const topped = await applyTokenTopUp(data, hold, deps);
    if (!topped.ok) return { ok: false, waived: false, reason: topped.reason, cleanup: true };
    return { ok: true, waived: true, leaseId, token_quota_unavailable: topped.unavailable === true };
  });
}

const HOLD_CREDIT_UNCLEAR_MS = 60_000;

/**
 * Whether an unconfirmed hold credit reached the wallet. null when unknown.
 * Quota logs can be written late, so a log never proves which credit landed. The balance
 * decides, and logs only account for other top-ups. Unclear cases end as not landed, so
 * settlement never removes quota the user owns.
 */
async function holdCreditLanded(hold, deps) {
  const amount = Math.max(0, Math.round(Number(hold.added) || 0));
  if (!(amount > 0)) return true;
  let otherAdds = 0;
  if (Array.isArray(hold.credit_seen_log_ids)) {
    const listed = await listAdjustLogs(hold, Date.parse(hold.at || "") || Date.now(), deps);
    if (!listed.ok) return null;
    const seen = new Set(hold.credit_seen_log_ids.map(String));
    const claimed = claimedAdjustIds(viewReceipts());
    for (const log of listed.items) {
      const id = logIdOf(log);
      if (!id || seen.has(id) || !isQuotaAddLog(log)) continue;
      const added = quotaAddAmount(log) || 0;
      if (added !== amount || claimed.has(id)) otherAdds += added;
    }
  }
  const current = await readQuota(hold.apiId, deps);
  if (current == null) return null;
  const rise = current - Number(hold.credit_before || 0);
  // A late log may describe a top-up already in credit_before, so try both with and without it.
  const gap = (base) => Math.min(Math.abs(rise - base), Math.abs(rise - base - otherAdds));
  const landedGap = gap(amount);
  const missedGap = gap(0);
  if (Math.min(landedGap, missedGap) > amount / 2) {
    return Date.now() - (Date.parse(hold.at || "") || 0) < HOLD_CREDIT_UNCLEAR_MS ? null : false;
  }
  return landedGap < missedGap;
}

function logCacheTokens(log) {
  const other = parseOther(log);
  const cache = Number(other.cache_tokens ?? log?.cache_tokens ?? log?.prompt_tokens_details?.cached_tokens);
  return Number.isFinite(cache) ? cache : null;
}

async function listHoldLogs(hold, deps) {
  const listLogs = deps.listLogs || listUserConsumeLogs;
  const start = Math.floor((Date.parse(hold.at) - 5000) / 1000);
  const end = Math.ceil(Date.now() / 1000) + 1;
  const items = [];
  for (let page = 1; page <= 20; page += 1) {
    const logs = await listLogs({
      username: hold.username || undefined,
      startTimestamp: start,
      endTimestamp: end,
      pageSize: 100,
      page,
    });
    if (!logs?.ok) return { ok: false, items };
    const batch = logs.items || [];
    items.push(...batch);
    if (batch.length < 100) return { ok: true, items, truncated: false };
  }
  return { ok: true, items, truncated: true };
}

function claimedLogIds(data) {
  const claimed = new Set();
  for (const other of Object.values(data.holds || {})) {
    for (const id of other?.claimed_log_ids || []) claimed.add(String(id));
  }
  return claimed;
}

function pickConsumeLog(candidates, { estimated, prompt, completion }) {
  const ranked = estimated
    ? [...candidates].sort((a, b) => {
        const da = Math.abs(Number(a.completion_tokens || 0) - completion);
        const db = Math.abs(Number(b.completion_tokens || 0) - completion);
        if (da !== db) return da - db;
        return Math.abs(Number(a.prompt_tokens || 0) - prompt) - Math.abs(Number(b.prompt_tokens || 0) - prompt);
      })
    : candidates;
  const bestDistance = estimated
    ? Math.abs(Number(ranked[0].completion_tokens || 0) - completion)
    : 0;
  const tied = estimated
    ? ranked.filter((log) => Math.abs(Number(log.completion_tokens || 0) - completion) === bestDistance)
    : ranked;
  const quotas = new Set(tied.map((log) => logQuota(log)));
  if (quotas.size > 1) return { ok: false, reason: "consume_log_ambiguous" };
  tied.sort((a, b) => {
    const created = logCreatedMs(a) - logCreatedMs(b);
    if (created) return created;
    return logIdOf(a).localeCompare(logIdOf(b));
  });
  const match = tied[0];
  return { ok: true, quota: logQuota(match), logId: logIdOf(match) };
}

function logRequestId(log) {
  return String(log?.request_id || log?.requestId || "").trim();
}

function sameModel(log, hold, config) {
  const want = hold.public_model || hold.model;
  if (!want || !log?.model_name) return true;
  return publicModelName(log.model_name, config) === publicModelName(want, config);
}

function matchedLog(log) {
  return {
    ok: true,
    quota: logQuota(log),
    logId: logIdOf(log),
    log: {
      prompt_tokens: Math.max(0, Math.floor(Number(log.prompt_tokens) || 0)),
      completion_tokens: Math.max(0, Math.floor(Number(log.completion_tokens) || 0)),
      cache_tokens: logCacheTokens(log) || 0,
    },
  };
}

const ESTIMATE_SLACK_MS = 30_000;
const ESTIMATE_GIVE_UP_MS = 60_000;

async function refundQuotaForHold(hold, usage, deps) {
  const prompt = Math.max(0, Math.floor(Number(usage?.prompt_tokens) || 0));
  const completion = Math.max(0, Math.floor(Number(usage?.completion_tokens) || 0));
  const cache = Math.max(0, Math.floor(Number(usage?.cache_tokens) || 0));
  const requestId = String(hold.request_id || usage?.request_id || "").trim();
  const orphan = usage?.orphan === true || hold.orphan === true;
  const estimated = orphan || usage?.estimated === true || (!prompt && completion > 0);
  if (hold.released) return { ok: true, quota: 0, logId: null };
  if (!prompt && !completion && !requestId && !orphan) return { ok: true, quota: 0, logId: null };
  const logs = await listHoldLogs(hold, deps);
  if (!logs.ok) return { ok: false, reason: "log_fetch_failed" };
  const data = viewHolds();
  const claimed = claimedLogIds(data);
  const config = readPassEngineConfig();
  const free = (logs.items || []).filter((log) => {
    const id = logIdOf(log);
    if (id && claimed.has(id)) return false;
    const owner = log?.user_id ?? log?.userId;
    return owner == null || String(owner) === String(hold.apiId);
  });
  if (requestId) {
    const exact = free.find((log) => logRequestId(log) === requestId);
    if (exact) {
      if (!sameModel(exact, hold, config)) return { ok: false, reason: "consume_log_model_mismatch" };
      return matchedLog(exact);
    }
    // Logs that carry a request id belong to that request only.
    if (free.some((log) => logRequestId(log)) || deps.strictRequestId || (!deps.listLogs && requestId)) {
      return { ok: false, reason: logs.truncated ? "consume_log_truncated" : "consume_log_pending" };
    }
  }
  if (!prompt && !completion && !orphan) return { ok: true, quota: 0, logId: null };
  const others = new Set(
    Object.values(data.holds || {})
      .filter((h) => h && h.leaseId !== hold.leaseId && h.request_id)
      .map((h) => String(h.request_id)),
  );
  const finished = Date.parse(hold.finished_at || "") || Date.now();
  const candidates = free.filter((log) => {
    const rid = logRequestId(log);
    if (rid && others.has(rid)) return false;
    const created = logCreatedMs(log);
    if (created && created + 1000 < Date.parse(hold.at)) return false;
    if (estimated && created && created > finished + ESTIMATE_SLACK_MS) return false;
    if (!sameModel(log, hold, config)) return false;
    const logCache = logCacheTokens(log);
    if (logCache != null && cache > 0 && logCache !== cache) return false;
    if (estimated) {
      const got = Number(log.prompt_tokens || 0);
      if (prompt > 0 && got > 0 && !orphan && Math.abs(got - prompt) > Math.max(256, prompt * 0.75)) return false;
      return true;
    }
    return Number(log.prompt_tokens || 0) === prompt && Number(log.completion_tokens || 0) === completion;
  });
  if (!candidates.length) {
    if (estimated && Date.now() - finished > ESTIMATE_GIVE_UP_MS) return { ok: true, quota: 0, logId: null };
    return { ok: false, reason: logs.truncated ? "consume_log_truncated" : "consume_log_pending" };
  }
  const picked = pickConsumeLog(candidates, { estimated, prompt, completion });
  if (!picked.ok) return picked;
  const log = candidates.find((c) => logIdOf(c) === picked.logId) || candidates[0];
  return { ...matchedLog(log), ...picked };
}

function parseOther(log) {
  const other = log?.other;
  if (!other) return {};
  if (typeof other === "object") return other;
  try {
    return JSON.parse(other);
  } catch {
    return {};
  }
}

function quotaAddAmount(log) {
  const other = parseOther(log);
  const params = other?.op?.params || {};
  const raw = Number(params.quota ?? params.requested_quota ?? log?.quota);
  if (Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const content = String(log?.content || "");
  const points = content.match(/(\d+)\s*quota points/i);
  if (points) return Number(points[1]);
  const usd = content.match(/[＄$]\s*([0-9]+(?:\.[0-9]+)?)/);
  if (usd) return Math.round(Number(usd[1]) * QUOTA_PER_USD);
  return null;
}

function isQuotaAddLog(log) {
  const type = Number(log?.type);
  if (type && type !== 1 && type !== 3) return false;
  const other = parseOther(log);
  const action = String(other?.op?.action || "");
  if (action === "user.quota_subtract" || action === "user.quota_override") return false;
  if (action === "user.quota_add") return true;
  const content = String(log?.content || "");
  return /增加用户额度|Increased user quota|quota_add/i.test(content);
}

function isQuotaSubtractLog(log) {
  const type = Number(log?.type);
  if (type && type !== 1 && type !== 3) return false;
  const action = String(parseOther(log)?.op?.action || "");
  if (action === "user.quota_subtract") return true;
  return /减少用户额度|Decreased user quota|Reduced user quota|quota_subtract/i.test(String(log?.content || ""));
}

async function listAdjustLogs(hold, sinceMs, deps, lookbackMs = 5000) {
  const listLogs = deps.listQuotaLogs || (deps.credit ? async () => ({ ok: true, items: [] }) : listUserQuotaAdjustLogs);
  const start = Math.floor((sinceMs - lookbackMs) / 1000);
  const end = Math.ceil(Date.now() / 1000) + 1;
  try {
    const logs = await listLogs({
      username: hold.username || undefined,
      startTimestamp: start,
      endTimestamp: end,
      pageSize: 100,
    });
    if (!logs?.ok) return { ok: false, items: [] };
    return { ok: true, items: logs.items || [] };
  } catch {
    return { ok: false, items: [] };
  }
}

function claimedAdjustIds(receipts) {
  const claimed = new Set();
  for (const row of Object.values(receipts.credits || {})) {
    if (row?.adjust_log_id) claimed.add(String(row.adjust_log_id));
  }
  return claimed;
}

async function refundCreditLanded(hold, receipt, deps) {
  const listed = await listAdjustLogs(hold, Date.parse(receipt.at || "") || Date.now(), deps);
  if (!listed.ok) return { ok: false, reason: "refund_witness_pending" };
  const receipts = readReceipts();
  const claimed = claimedAdjustIds(receipts);
  const seen = new Set((receipt.seen_log_ids || []).map(String));
  const fresh = (listed.items || []).filter((log) => {
    const id = logIdOf(log);
    if (id && (claimed.has(id) || seen.has(id))) return false;
    if (!isQuotaAddLog(log)) return false;
    const created = logCreatedMs(log);
    if (created && created + 1000 < Date.parse(receipt.at || "")) return false;
    return true;
  });
  const amount = Math.round(Number(receipt.quota) || 0);
  const matched = fresh.filter((log) => {
    const parsed = quotaAddAmount(log);
    return parsed == null || parsed === amount;
  });
  const exact = matched.filter((log) => quotaAddAmount(log) === amount);
  if (exact.length > 1) return { ok: false, reason: "refund_witness_pending" };
  if (exact.length === 1) {
    if (!refundLogBelongsToHold(hold, amount, logIdOf(exact[0]), receipt)) {
      return { ok: false, reason: "refund_witness_pending" };
    }
    return { ok: true, landed: true, logId: logIdOf(exact[0]) };
  }
  const pick = matched.length === 1 && fresh.length === 1 ? matched : [];
  if (pick.length === 1) {
    if (!refundLogBelongsToHold(hold, amount, logIdOf(pick[0]), receipt)) {
      return { ok: false, reason: "refund_witness_pending" };
    }
    return { ok: true, landed: true, logId: logIdOf(pick[0]) };
  }
  if (fresh.length > 1 && !exact.length) return { ok: false, reason: "refund_witness_pending" };
  return { ok: true, landed: false };
}

function markReceipt(key, patch) {
  const receipts = readReceipts();
  receipts.credits = receipts.credits || {};
  const prior = receipts.credits[key] || {};
  receipts.credits[key] = {
    ...prior,
    ...patch,
    at: patch.at || prior.at || new Date().toISOString(),
  };
  writeReceipts(receipts);
  return receipts.credits[key];
}

function receiptRecovery(prior, logId) {
  return {
    ok: true,
    applied: false,
    logId: logId || prior?.adjust_log_id || null,
    receiptAt: prior?.at || null,
    seenLogIds: prior?.seen_log_ids || [],
    quotaBefore: prior?.quota_before,
    quotaAfter: prior?.quota_after,
    quotaCheckedAt: prior?.quota_checked_at || null,
  };
}

async function findFreshAdjustLogId(hold, receipt, deps) {
  const amount = Math.max(0, Math.round(Number(receipt?.quota || hold.refunded_quota) || 0));
  const since = Date.parse(receipt?.at || "") || Date.now();
  const listed = await listAdjustLogs(hold, since, deps);
  if (!listed.ok) return null;
  const claimed = claimedAdjustIds(readReceipts());
  const seen = new Set((receipt?.seen_log_ids || []).map(String));
  const fresh = (listed.items || []).filter((log) => {
    const id = logIdOf(log);
    if (!id || claimed.has(id) || seen.has(id) || !isQuotaAddLog(log)) return false;
    const created = logCreatedMs(log);
    if (created && created + 1000 < since) return false;
    return quotaAddAmount(log) === amount;
  });
  if (fresh.length !== 1) return null;
  const logId = logIdOf(fresh[0]);
  if (!refundLogBelongsToHold(hold, amount, logId, receipt)) return null;
  return logId;
}

function siblingRefundReceipts(hold, amount) {
  const data = readHolds();
  const receipts = readReceipts().credits || {};
  const siblings = [];
  for (const [leaseId, other] of Object.entries(data.holds || {})) {
    if (!other || other.settled || leaseId === hold.leaseId) continue;
    if (String(other.apiId) !== String(hold.apiId)) continue;
    if (Math.round(Number(other.refunded_quota) || 0) !== amount) continue;
    const key = receiptKey(leaseId, other.claimed_log_ids?.[0] || null);
    siblings.push({ leaseId, receipt: receipts[key] || null });
  }
  return siblings;
}

function refundLogBelongsToHold(hold, amount, logId, receipt) {
  if (!logId) return false;
  const siblings = siblingRefundReceipts(hold, amount);
  if (!siblings.length) return true;
  for (const sibling of siblings) {
    if (sibling.receipt?.adjust_log_id && String(sibling.receipt.adjust_log_id) === String(logId)) return false;
  }
  // One matching log cannot be assigned while another same-amount refund is still open
  // and has not already observed that log. A missing log still lets the credit retry.
  if (siblings.some((sibling) => !sibling.receipt)) return false;
  for (const sibling of siblings) {
    const seen = new Set((sibling.receipt.seen_log_ids || []).map(String));
    if (!seen.has(String(logId))) return false;
  }
  const mine = Date.parse(receipt?.at || "") || 0;
  return siblings.every((sibling) => {
    const theirs = Date.parse(sibling.receipt?.at || "") || 0;
    return !theirs || !mine || mine <= theirs;
  });
}

async function storedAdjustLogMatches(hold, receipt, logId, deps) {
  if (!logId) return false;
  const since = Date.parse(receipt?.at || "") || Date.now();
  const listed = await listAdjustLogs(hold, since, deps);
  if (!listed.ok) return true;
  const log = (listed.items || []).find((item) => logIdOf(item) === String(logId));
  if (!log) return true;
  const amount = Math.max(0, Math.round(Number(receipt?.quota || hold.refunded_quota) || 0));
  if (quotaAddAmount(log) !== amount) return false;
  const created = logCreatedMs(log);
  return !(created && created + 1000 < since);
}

async function creditRefund(hold, leaseId, deps) {
  const amount = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
  if (amount <= 0) return { ok: true };
  const key = receiptKey(leaseId, hold.claimed_log_ids?.[0] || null);
  const prior = readReceipts().credits?.[key];
  if (prior?.status === "credited") {
    let logId = prior.adjust_log_id || null;
    if (logId && !(await storedAdjustLogMatches(hold, prior, logId, deps))) {
      logId = null;
      markReceipt(key, { adjust_log_id: null });
    }
    if (!logId) {
      logId = await findFreshAdjustLogId(hold, prior, deps);
      if (logId) markReceipt(key, { adjust_log_id: logId });
    }
    return receiptRecovery(prior, logId);
  }
  if (prior?.status === "started" || prior?.status === "failed") {
    const witness = await refundCreditLanded(hold, prior, deps);
    if (!witness.ok) return witness;
    if (witness.landed) {
      markReceipt(key, {
        status: "credited",
        apiId: hold.apiId,
        quota: amount,
        recovered: true,
        adjust_log_id: witness.logId || null,
        seen_log_ids: prior.seen_log_ids || [],
      });
      return receiptRecovery({ ...prior, adjust_log_id: witness.logId || prior.adjust_log_id }, witness.logId);
    }
  }
  const listed = await listAdjustLogs(hold, Date.now(), deps);
  if (!listed.ok) return { ok: false, reason: "refund_witness_pending" };
  const seen = (listed.items || []).map(logIdOf).filter(Boolean);
  const started = markReceipt(key, {
    status: "started",
    apiId: hold.apiId,
    quota: amount,
    seen_log_ids: seen,
  });
  const quotaBefore = await readQuota(hold.apiId, deps);
  const credit = deps.credit || creditNewApiQuota;
  let credited;
  try {
    credited = await credit(hold.apiId, amount);
  } catch {
    credited = { ok: false };
  }
  const quotaAfter = await readQuota(hold.apiId, deps);
  const quotaCheckedAt = new Date().toISOString();
  markReceipt(key, { quota_before: quotaBefore, quota_after: quotaAfter, quota_checked_at: quotaCheckedAt });
  if (!credited?.ok) {
    const witness = await refundCreditLanded(
      hold,
      { at: started.at, seen_log_ids: seen, quota: amount },
      deps
    );
    if (witness.ok && witness.landed) {
      markReceipt(key, {
        status: "credited",
        apiId: hold.apiId,
        quota: amount,
        recovered: true,
        adjust_log_id: witness.logId || null,
        seen_log_ids: seen,
      });
      return receiptRecovery({
        at: started.at,
        seen_log_ids: seen,
        adjust_log_id: witness.logId,
        quota_before: quotaBefore,
        quota_after: quotaAfter,
        quota_checked_at: quotaCheckedAt,
      }, witness.logId);
    }
    markReceipt(key, {
      status: witness.ok ? "failed" : "started",
      apiId: hold.apiId,
      quota: amount,
      seen_log_ids: seen,
    });
    return { ok: false, reason: witness.ok ? "refund_failed" : "refund_witness_pending" };
  }
  const creditedReceipt = markReceipt(key, {
    status: "credited",
    apiId: hold.apiId,
    quota: amount,
    seen_log_ids: seen,
  });
  const logId = await findFreshAdjustLogId(hold, creditedReceipt, deps);
  if (logId) markReceipt(key, { adjust_log_id: logId });
  return { ok: true, applied: true, logId: logId || null };
}

async function snapshotAddLogIds(hold, deps) {
  const started = Date.parse(hold.at || "") || Date.now();
  const listed = await listAdjustLogs(hold, started, deps);
  if (!listed.ok) return null;
  return (listed.items || []).filter(isQuotaAddLog).map(logIdOf).filter(Boolean);
}

async function recoveredCreditLandedAfterRelease(hold, credited, deps) {
  const releasedAt = Date.parse(hold.quota_released_at || "");
  if (!Number.isFinite(releasedAt)) return false;
  const amount = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
  if (!(amount > 0)) return false;
  const receiptAt = Date.parse(credited.receiptAt || "") || releasedAt;
  const since = Math.min(releasedAt, receiptAt);
  const listed = await listAdjustLogs(hold, since, deps);
  if (!listed.ok) return false;
  const logId = credited.logId ? String(credited.logId) : "";
  const seen = new Set((credited.seenLogIds || []).map(String));
  const candidates = (listed.items || []).filter((log) => {
    if (!isQuotaAddLog(log)) return false;
    const id = logIdOf(log);
    if (logId) return id === logId;
    if (id && seen.has(id)) return false;
    const parsed = quotaAddAmount(log);
    return parsed === amount;
  });
  const matched = logId
    ? candidates[0] || null
    : candidates.length === 1
      ? candidates[0]
      : null;
  if (!matched) return false;
  const id = logIdOf(matched);
  const snapshot = Array.isArray(hold.release_adjust_ids) ? hold.release_adjust_ids.map(String) : null;
  const created = logCreatedMs(matched);
  const releaseSecond = Math.floor(releasedAt / 1000);
  if (created && Math.floor(created / 1000) > releaseSecond) return true;
  if (created && Math.floor(created / 1000) < releaseSecond) return false;
  if (snapshot && id && snapshot.includes(id)) return false;
  const before = observedQuota(credited.quotaBefore);
  const after = observedQuota(credited.quotaAfter);
  const checkedAt = Date.parse(credited.quotaCheckedAt || "");
  const observed = before != null && after != null;
  const rose = observed && after - before >= amount;
  // A rise recorded after release is the post-release refund, even in the same second.
  if (rose && Number.isFinite(checkedAt) && checkedAt >= releasedAt) return true;
  // A rise recorded before release was already in the balance when the hold was released.
  if (rose) return false;
  const wave = readHolds().users?.[hold.apiId];
  const released = observedQuota(wave?.released_balance);
  const own = observedQuota(wave?.own);
  if (released != null && own != null && released - own >= amount) return false;
  // A failed quota read is stored as null. Do not treat that as a measured zero and claw.
  if (!observed) return false;
  if (after - before < amount) return true;
  return false;
}

function observedQuota(value) {
  if (value == null || value === "") return null;
  const quota = Number(value);
  return Number.isFinite(quota) ? quota : null;
}

async function refundAlreadyLanded(hold, deps) {
  if (hold.refund_credited || hold.refund_landed_unacked) return true;
  const amount = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
  if (!(amount > 0) || !hold.refund_pending) return false;
  const key = receiptKey(hold.leaseId, hold.claimed_log_ids?.[0] || null);
  const prior = readReceipts().credits?.[key];
  if (!prior) return false;
  if (prior.status === "credited") return true;
  if (prior.status !== "started" && prior.status !== "failed") return false;
  const witness = await refundCreditLanded(hold, prior, deps);
  return Boolean(witness.ok && witness.landed);
}

function usageFromLedger(leaseId) {
  const row = latestUsageForLease(leaseId);
  if (!row) return null;
  if (!(row.prompt_tokens || row.completion_tokens)) return null;
  return {
    prompt_tokens: row.prompt_tokens,
    completion_tokens: row.completion_tokens,
    cache_tokens: row.cache_tokens,
    estimated: row.estimated === true,
    model: row.model || null,
  };
}

function otherHoldInFlight(data, leaseId, apiId) {
  return Object.entries(data.holds || {}).some(
    ([id, row]) => id !== leaseId && row && !row.settled && !row.request_done && row.apiId === apiId
  );
}

function otherHoldUnsettled(data, leaseId, apiId) {
  return Object.entries(data.holds || {}).some(
    ([id, row]) => id !== leaseId && row && !row.settled && row.apiId === apiId
  );
}

function debitKey(hold, reason, stage) {
  return `debit:${hold.leaseId}:${reason}:${stage}`;
}

/** A debit already sent for this step. Returns the balance it started from. */
async function priorDebit(hold, reason, stage, deps) {
  const key = debitKey(hold, reason, stage);
  const prior = viewReceipts().credits?.[key];
  if (!prior) return null;
  if (prior.status === "debited") return { before: prior.quota_before, amount: prior.quota };
  if (prior.status !== "started") return null;
  const since = Date.parse(prior.at || "") || Date.now();
  const listed = await listAdjustLogs(hold, since, deps);
  if (!listed.ok) return { pending: true };
  const claimed = claimedAdjustIds(viewReceipts());
  const seen = new Set((prior.seen_log_ids || []).map(String));
  const hit = (listed.items || []).find((log) => {
    const id = logIdOf(log);
    if (!id || claimed.has(id) || seen.has(id) || !isQuotaSubtractLog(log)) return false;
    const created = logCreatedMs(log);
    if (created && created + 1000 < since) return false;
    const parsed = quotaAddAmount(log);
    return parsed == null || parsed === prior.quota;
  });
  let landed = Boolean(hit);
  if (!landed && deps.credit && !deps.listQuotaLogs) {
    const current = await readQuota(hold.apiId, deps);
    if (current == null) return { pending: true };
    landed = prior.quota_before - current >= prior.quota;
  }
  if (!landed) return null;
  markReceipt(key, { status: "debited", recovered: true, adjust_log_id: hit ? logIdOf(hit) : null });
  return { before: prior.quota_before, amount: prior.quota };
}

async function debitQuota(hold, quota, deps, reason, { stage = "final", before = null } = {}) {
  const amount = Math.max(0, Math.round(Number(quota) || 0));
  if (!(amount > 0)) return { ok: true };
  const key = debitKey(hold, reason, stage);
  const listed = await listAdjustLogs(hold, Date.now(), deps);
  if (!listed.ok) return { ok: false, reason: "hold_release_pending" };
  markReceipt(key, {
    status: "started",
    kind: "debit",
    apiId: hold.apiId,
    quota: amount,
    quota_before: before,
    seen_log_ids: (listed.items || []).filter(isQuotaSubtractLog).map(logIdOf).filter(Boolean),
    at: new Date().toISOString(),
  });
  const debit = deps.debit || debitNewApiDeep;
  let removed;
  try {
    removed = await debit(hold.apiId, amount / (QUOTA_PER_USD * 0.1), reason);
  } catch {
    // Outcome unknown: leave the receipt started so the retry checks for it.
    return { ok: false, reason: "hold_release_failed" };
  }
  if (!removed?.ok) {
    // Without an HTTP status the debit may have landed; the retry checks for it.
    if (deps.debit || (removed?.status && removed.status < 500)) markReceipt(key, { status: "failed" });
    return { ok: false, reason: "hold_release_failed" };
  }
  markReceipt(key, { status: "debited" });
  return { ok: true };
}

async function releaseTemporaryQuota(data, hold, deps, { refundPending }) {
  if (otherHoldInFlight(data, hold.leaseId, hold.apiId)) return { ok: true };
  const wave = data.users?.[hold.apiId];
  if (!wave) return { ok: true };
  const temporary = Math.max(0, Number(wave.temporary) || 0);
  if (!(temporary > 0) && !wave.awaiting_refund) {
    if (!refundPending) delete data.users[hold.apiId];
    return { ok: true };
  }
  const stage = refundPending ? `pending${hold.release_count || 0}` : "final";
  const prior = await priorDebit(hold, "pass-hold-release", stage, deps);
  if (prior?.pending) return { ok: false, reason: "hold_release_pending" };
  const current = prior ? prior.before : await readQuota(hold.apiId, deps);
  if (current == null) return { ok: false, reason: "hold_release_pending" };
  const own = Math.max(0, Number(wave.own) || 0);
  const last = wave.last_quota == null ? current : Number(wave.last_quota);
  const drop = Math.max(0, last - current);
  const gain = Math.max(0, current - last);
  const ownNow = own + gain;
  const temporaryLeft = Math.max(0, temporary - drop);
  const landedUnacked = refundPending && (await refundAlreadyLanded(hold, deps));
  const reserve = landedUnacked ? Math.max(0, Math.round(Number(hold.refunded_quota) || 0)) : 0;
  const remove = prior ? prior.amount : Math.min(temporaryLeft, Math.max(0, current - ownNow - reserve));
  const releaseSnapshot = refundPending ? await snapshotAddLogIds(hold, deps) : null;
  if (!prior) {
    const debited = await debitQuota(hold, remove, deps, "pass-hold-release", { stage, before: current });
    if (!debited.ok) return debited;
  }
  const left = Math.max(0, current - remove);
  const outstanding = Math.max(0, Number(wave.outstanding_refund) || 0);
  if (outstanding > 0) wave.outstanding_refund = Math.max(0, outstanding - Math.min(outstanding, remove));
  if (refundPending) {
    wave.temporary = Math.max(0, temporaryLeft - remove);
    wave.own = ownNow;
    wave.last_quota = left;
    wave.awaiting_refund = true;
    wave.released_balance = left;
    data.users[hold.apiId] = wave;
    hold.quota_released = true;
    hold.release_count = (hold.release_count || 0) + 1;
    hold.release_adjust_ids = releaseSnapshot;
    hold.quota_released_at = new Date().toISOString();
    if (landedUnacked) hold.refund_kept_on_release = true;
    return { ok: true };
  }
  if (otherHoldUnsettled(data, hold.leaseId, hold.apiId)) {
    wave.temporary = Math.max(0, temporaryLeft - remove);
    wave.own = ownNow;
    wave.last_quota = left;
    data.users[hold.apiId] = wave;
    return { ok: true };
  }
  delete data.users[hold.apiId];
  return { ok: true };
}

async function clawBackRefund(data, hold, deps) {
  const wave = data.users?.[hold.apiId];
  if (!wave?.awaiting_refund || !hold.refund_credited || hold.refund_clawed) return { ok: true };
  if (otherHoldInFlight(data, hold.leaseId, hold.apiId)) {
    return { ok: false, reason: "hold_release_pending" };
  }
  const prior = await priorDebit(hold, "pass-refund-clawback", "final", deps);
  if (prior?.pending) return { ok: false, reason: "hold_release_pending" };
  const current = prior ? prior.before : await readQuota(hold.apiId, deps);
  if (current == null) return { ok: false, reason: "hold_release_pending" };
  const refunded = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
  const outstanding = wave.outstanding_refund == null
    ? refunded
    : Math.max(0, Number(wave.outstanding_refund) || 0);
  let owed = Math.min(refunded, outstanding);
  if (hold.quota_released) {
    const kept = hold.refund_kept_on_release
      ? refunded
      : Math.max(0, Math.round((Number(wave.released_balance) || 0) - (Number(wave.own) || 0)));
    const applied = hold.refund_applied_after_release ? refunded : 0;
    owed = Math.min(owed, kept + applied);
  }
  const remove = prior ? prior.amount : Math.min(owed, current);
  if (!prior) {
    const debited = await debitQuota(hold, remove, deps, "pass-refund-clawback", { before: current });
    if (!debited.ok) return debited;
  }
  const left = Math.max(0, current - remove);
  const cleared =
    hold.quota_released && !hold.refund_applied_after_release && !hold.refund_kept_on_release && remove === 0
      ? Math.min(outstanding, refunded)
      : remove;
  wave.outstanding_refund = Math.max(0, outstanding - cleared);
  hold.refund_clawed = true;
  hold.quota_released = false;
  if (otherHoldUnsettled(data, hold.leaseId, hold.apiId)) {
    const still = Math.max(0, Number(wave.outstanding_refund) || 0);
    wave.own = Math.max(0, left - still);
    wave.last_quota = left;
    wave.released_balance = Math.max(0, left - still);
    data.users[hold.apiId] = wave;
    return { ok: true };
  }
  delete data.users[hold.apiId];
  return { ok: true };
}

async function finishPassRequest(data, hold, leaseId, deps, failure) {
  hold.leaseId = leaseId;
  const released = await releaseTemporaryQuota(data, hold, deps, { refundPending: !hold.refund_credited });
  if (!released.ok) {
    data.holds[leaseId] = hold;
    commitUser(data, hold.apiId);
    return released;
  }
  hold.request_done = true;
  data.holds[leaseId] = hold;
  commitUser(data, hold.apiId);
  return failure;
}

export async function settlePassWallet(leaseId, usage = {}, deps = {}) {
  const deadline = Date.now() + logWaitMs(deps);
  for (;;) {
    const waitForLog = Date.now() < deadline;
    const settled = await settlePassWalletOnce(leaseId, usage, deps, waitForLog);
    if (!settled?.log_pending) return settled;
    await sleep(RETRY_STEP_MS);
  }
}

async function settlePassWalletOnce(leaseId, usage, deps, waitForLog) {
  const hold0 = passHold(leaseId);
  if (!hold0 || hold0.settled) return { ok: true, already: true, credited_quota: hold0?.refunded_quota || 0 };
  const admin = deps.hasAdmin || hasNewApiAdmin;
  if (!admin()) return { ok: false, reason: "wallet_waiver_unavailable" };
  return withWalletLock(hold0.apiId, async () => {
    const data = readHolds();
    const hold = data.holds?.[leaseId];
    if (!hold || hold.settled) return { ok: true, already: true, credited_quota: hold?.refunded_quota || 0 };
    hold.leaseId = leaseId;
    if (hold.credit_pending) {
      const landed = await holdCreditLanded(hold, deps);
      if (landed === null) return { ok: false, reason: "hold_credit_pending" };
      if (!landed) {
        const wave = data.users?.[hold.apiId];
        if (wave) {
          wave.temporary = Math.max(0, (Number(wave.temporary) || 0) - (Number(hold.added) || 0));
          wave.last_quota = Math.max(0, (Number(wave.last_quota) || 0) - (Number(hold.added) || 0));
        }
        hold.added = 0;
      }
      hold.credit_pending = false;
      commitUser(data, hold.apiId);
    }
    const requestId = String(usage?.request_id || "").trim();
    if (requestId) hold.request_id = requestId;
    if (usage?.released === true && !hold.usage) hold.released = true;
    if (usage?.orphan === true) hold.orphan = true;
    if (!hold.finished_at) hold.finished_at = usage?.finished_at || new Date().toISOString();
    commitUser(data, hold.apiId);
    if (typeof usage?.model === "string" && usage.model) {
      hold.model = usage.model;
      hold.public_model = publicModelName(usage.model);
      data.holds[leaseId] = hold;
      commitUser(data, hold.apiId);
    }
    if (usage && (usage.prompt_tokens || usage.completion_tokens)) {
      hold.usage = {
        prompt_tokens: Math.max(0, Math.floor(Number(usage.prompt_tokens) || 0)),
        completion_tokens: Math.max(0, Math.floor(Number(usage.completion_tokens) || 0)),
        cache_tokens: Math.max(0, Math.floor(Number(usage.cache_tokens) || 0)),
        estimated: usage.estimated === true,
      };
      data.holds[leaseId] = hold;
      commitUser(data, hold.apiId);
    }
    if (!hold.refund_credited) {
      if (!hold.refund_pending) {
        let refund = await refundQuotaForHold(hold, hold.usage || usage, deps);
        if (!refund.ok && refund.reason === "consume_log_pending" && (hold.orphan || hold.usage?.estimated)) {
          const waited = Date.now() - (Date.parse(hold.finished_at) || Date.now());
          if (waited > (hold.request_id ? 5 * 60_000 : ESTIMATE_GIVE_UP_MS)) refund = { ok: true, quota: 0, logId: null };
        }
        if (!refund.ok && waitForLog && !hold.request_done && refund.reason === "consume_log_pending") return { ok: false, log_pending: true };
        if (!refund.ok) return finishPassRequest(data, hold, leaseId, deps, refund);
        if (refund.log) hold.log_usage = refund.log;
        hold.refund_pending = true;
        hold.claimed_log_ids = refund.logId ? [refund.logId] : [];
        hold.refunded_quota = refund.quota;
        data.holds[leaseId] = hold;
        commitUser(data, hold.apiId);
      }
      const beforeCredit = await readQuota(hold.apiId, deps);
      const credited = await creditRefund(hold, leaseId, deps);
      if (!credited.ok) {
        const afterCredit = await readQuota(hold.apiId, deps);
        const amount = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
        if (
          amount > 0 &&
          beforeCredit != null &&
          afterCredit != null &&
          afterCredit - beforeCredit >= amount
        ) {
          hold.refund_landed_unacked = true;
        }
        data.holds[leaseId] = hold;
        commitUser(data, hold.apiId);
        return finishPassRequest(data, hold, leaseId, deps, credited);
      }
      if (hold.quota_released && credited.applied) hold.refund_applied_after_release = true;
      if (hold.quota_released && !credited.applied && !hold.refund_kept_on_release) {
        const landedAfter = await recoveredCreditLandedAfterRelease(hold, credited, deps);
        if (landedAfter) hold.refund_applied_after_release = true;
      }
      const wave = data.users?.[hold.apiId];
      if (wave && (hold.refunded_quota || 0) > 0) {
        const after = await readQuota(hold.apiId, deps);
        if (after != null) {
          wave.last_quota = after;
          data.users[hold.apiId] = wave;
        }
      }
      hold.refund_credited = true;
      hold.refund_pending = false;
      const creditedAmount = Math.max(0, Math.round(Number(hold.refunded_quota) || 0));
      if (creditedAmount > 0 && !hold.refund_counted) {
        const wave = data.users?.[hold.apiId];
        if (wave) {
          wave.outstanding_refund = Math.max(0, Number(wave.outstanding_refund) || 0) + creditedAmount;
          data.users[hold.apiId] = wave;
        }
        hold.refund_counted = true;
      }
      data.holds[leaseId] = hold;
      commitUser(data, hold.apiId);
    }
    const clawed = await clawBackRefund(data, hold, deps);
    if (!clawed.ok) {
      data.holds[leaseId] = hold;
      commitUser(data, hold.apiId);
      return clawed;
    }
    const released = await releaseTemporaryQuota(data, hold, deps, { refundPending: false });
    if (!released.ok) {
      data.holds[leaseId] = hold;
      commitUser(data, hold.apiId);
      return released;
    }
    const restored = await restoreTokenQuota(data, hold, deps);
    if (!restored.ok) {
      hold.request_done = true;
      commitUser(data, hold.apiId);
      return restored;
    }
    hold.request_done = true;
    hold.settled = true;
    hold.settledAt = new Date().toISOString();
    data.holds[leaseId] = hold;
    commitUser(data, hold.apiId);
    if (hold.claimed_log_ids?.[0]) noteUsageLog(leaseId, hold.claimed_log_ids[0]);
    return { ok: true, credited_quota: hold.refunded_quota || 0, log_usage: hold.log_usage || null, log_id: hold.claimed_log_ids?.[0] || null };
  });
}

const ORPHAN_WINDOW_MS = 15 * 60_000;

function orphanGraceMs() {
  return Math.max(15_000, Number(process.env.CD_PASS_ORPHAN_GRACE_MS) || 2 * 60_000);
}

export async function reconcilePassWalletHolds(deps = {}) {
  forgetStalePaygLeases();
  const data = viewHolds();
  const ttl = leaseTtlMs();
  const now = Date.now();
  const open = Object.entries(data.holds || {}).filter(([, hold]) => hold && !hold.settled);
  for (const [leaseId, hold] of open) {
    const stored = hold.usage || usageFromLedger(leaseId);
    const age = now - Date.parse(hold.at || "");
    // After a restart the proxy may still be streaming. Wait before treating the hold as lost.
    const abandoned =
      !stored &&
      !hold.request_done &&
      !passSlotHeld(leaseId) &&
      Number.isFinite(age) &&
      age >= (hold.finished_at || hold.credit_pending ? 0 : orphanGraceMs());
    if (
      !stored &&
      !hold.request_done &&
      !hold.refund_credited &&
      !hold.refund_pending &&
      !abandoned &&
      Number.isFinite(age) &&
      age < ttl
    ) {
      continue;
    }
    let usage = stored || {};
    if (!stored && !hold.released && !hold.refund_pending && !hold.refund_credited && !hold.finished_at) {
      if (age >= ttl) usage = { released: true };
      else {
        const start = Date.parse(hold.at || "") || now;
        usage = {
          orphan: true,
          prompt_tokens: hold.input_tokens || 0,
          estimated: true,
          finished_at: new Date(Math.min(now, start + ORPHAN_WINDOW_MS)).toISOString(),
        };
      }
    } else if (!stored && hold.orphan) {
      usage = { orphan: true, estimated: true };
    }
    try {
      const settled = await settlePassWallet(leaseId, usage, deps);
      if (settled?.ok) {
        if (deps.onRecovered && !latestUsageForLease(leaseId) && settled.log_usage) {
          deps.onRecovered(leaseId, hold, settled.log_usage, settled.log_id);
        }
        applyRefundCap(leaseId, settled, latestUsageForLease(leaseId)?.non_chat === true);
      }
    } catch {
      /* retry next tick */
    }
  }
  return open.length;
}

/** Drop settled holds and their receipts once they are old enough. */
export function prunePassWallet(nowMs = Date.now(), keepMs = 7 * 24 * 60 * 60_000) {
  const data = readHolds();
  const cutoff = nowMs - keepMs;
  const removed = new Set();
  for (const [id, hold] of Object.entries(data.holds || {})) {
    if (!hold?.settled) continue;
    const at = Date.parse(hold.settledAt || hold.at || "");
    if (Number.isFinite(at) && at < cutoff) {
      delete data.holds[id];
      removed.add(id);
    }
  }
  if (removed.size) writeHolds(data);
  const receipts = readReceipts();
  let dropped = 0;
  for (const [key, row] of Object.entries(receipts.credits || {})) {
    const at = Date.parse(row?.at || "");
    if (!Number.isFinite(at) || at >= cutoff) continue;
    const leaseId = key.startsWith("debit:") ? key.split(":")[1] : key.split(":")[0];
    const hold = data.holds?.[leaseId];
    if (hold && !hold.settled) continue;
    delete receipts.credits[key];
    dropped += 1;
  }
  if (dropped) writeReceipts(receipts);
  return removed.size + dropped;
}

/** Consume logs a pass hold has refunded or is about to refund. */
export function passClaimedLogIds() {
  return claimedLogIds(viewHolds());
}

/** Whether an unsettled pass hold for this user could still claim this log. */
export function passHoldCoversLog(userId, log) {
  const apiId = apiIdOf(userId);
  const created = logCreatedMs(log);
  const rid = logRequestId(log);
  return Object.values(viewHolds().holds || {}).some((hold) => {
    if (!hold || String(hold.apiId) !== apiId) return false;
    if (rid && hold.request_id === rid) return !hold.released;
    if (hold.settled || hold.released) return false;
    const start = Date.parse(hold.at || "");
    const end = Date.parse(hold.finished_at || "") || Date.now();
    return created + 1000 >= start && created <= end + ESTIMATE_SLACK_MS;
  });
}
