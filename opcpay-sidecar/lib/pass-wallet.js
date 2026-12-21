/**
 * Pass requests must not leave a Deep deduction.
 * Hold quota so New API pre-consume can proceed, then credit back this
 * request's consume-log charge. Failed refunds stay unsettled for retry.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import {
  creditNewApiQuota,
  debitNewApiDeep,
  getUserById,
  hasNewApiAdmin,
  listUserConsumeLogs,
  QUOTA_PER_USD,
} from "./newapi.js";

const userLocks = new Map();

function holdsPath() {
  return path.join(dataDir(), "pass-wallet-holds.json");
}

function readHolds() {
  try {
    return JSON.parse(fs.readFileSync(holdsPath(), "utf8"));
  } catch {
    return { holds: {} };
  }
}

function writeHolds(data) {
  fs.mkdirSync(path.dirname(holdsPath()), { recursive: true });
  const tmp = `${holdsPath()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, holdsPath());
}

function microToQuota(micro) {
  return Math.max(QUOTA_PER_USD / 100, Math.ceil((Math.max(0, micro) / 1_000_000) * QUOTA_PER_USD));
}

function withUserLock(userId, fn) {
  const key = String(userId || "");
  const prev = userLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const next = prev.then(() => gate);
  userLocks.set(key, next);
  return prev.then(fn).finally(() => {
    release();
    if (userLocks.get(key) === next) userLocks.delete(key);
  });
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

export async function preparePassWallet({ leaseId, userId, officialMicroUsd, model }, deps = {}) {
  const admin = deps.hasAdmin || hasNewApiAdmin;
  if (!admin()) return { ok: false, waived: false, reason: "wallet_waiver_unavailable" };
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  return withUserLock(apiId, async () => {
    const loadUser = deps.getUser || getUserById;
    const user = await loadUser(apiId);
    if (!user) return { ok: false, waived: false, reason: "user_missing" };
    const before = Number(user.quota || 0);
    const need = microToQuota(officialMicroUsd || 50_000);
    let added = 0;
    if (before < need) {
      added = need - before;
      const credit = deps.credit || creditNewApiQuota;
      const credited = await credit(apiId, added);
      if (!credited?.ok) return { ok: false, waived: false, reason: "hold_failed" };
    }
    const fresh = await loadUser(apiId);
    const data = readHolds();
    data.holds[leaseId] = {
      userId,
      apiId,
      username: user.username || null,
      model: model || null,
      quota_before: Number(fresh?.quota || before + added),
      added,
      at: new Date().toISOString(),
      settled: false,
      claimed_log_ids: data.holds[leaseId]?.claimed_log_ids || [],
    };
    writeHolds(data);
    return { ok: true, waived: true, leaseId };
  });
}

async function refundQuotaForHold(hold, usage, deps) {
  const prompt = Math.max(0, Math.floor(Number(usage?.prompt_tokens) || 0));
  const completion = Math.max(0, Math.floor(Number(usage?.completion_tokens) || 0));
  if (!prompt && !completion) return { ok: true, quota: 0, logId: null };
  const listLogs = deps.listLogs || listUserConsumeLogs;
  const start = Math.floor((Date.parse(hold.at) - 5000) / 1000);
  const end = Math.ceil(Date.now() / 1000) + 1;
  const logs = await listLogs({
    username: hold.username || undefined,
    startTimestamp: start,
    endTimestamp: end,
    pageSize: 50,
  });
  if (!logs?.ok) return { ok: false, reason: "log_fetch_failed" };
  const claimed = new Set();
  const data = readHolds();
  for (const other of Object.values(data.holds || {})) {
    for (const id of other?.claimed_log_ids || []) claimed.add(String(id));
  }
  const match = (logs.items || []).find((log) => {
    const id = String(log.id || log.request_id || "");
    if (id && claimed.has(id)) return false;
    if (logCreatedMs(log) && logCreatedMs(log) + 1000 < Date.parse(hold.at)) return false;
    const logPrompt = Number(log.prompt_tokens || 0);
    const logCompletion = Number(log.completion_tokens || 0);
    if (logPrompt !== prompt || logCompletion !== completion || logQuota(log) <= 0) return false;
    if (hold.model && log.model_name && String(log.model_name) !== String(hold.model)) return false;
    return true;
  });
  if (!match) return { ok: false, reason: "consume_log_pending" };
  return { ok: true, quota: logQuota(match), logId: String(match.id || match.request_id || "") };
}

export async function settlePassWallet(leaseId, usage = {}, deps = {}) {
  const data0 = readHolds();
  const hold0 = data0.holds?.[leaseId];
  if (!hold0 || hold0.settled) return { ok: true, already: true };
  const admin = deps.hasAdmin || hasNewApiAdmin;
  if (!admin()) return { ok: false, reason: "wallet_waiver_unavailable" };
  return withUserLock(hold0.apiId, async () => {
    const data = readHolds();
    const hold = data.holds?.[leaseId];
    if (!hold || hold.settled) return { ok: true, already: true };
    if (usage && (usage.prompt_tokens || usage.completion_tokens)) {
      hold.usage = {
        prompt_tokens: Math.max(0, Math.floor(Number(usage.prompt_tokens) || 0)),
        completion_tokens: Math.max(0, Math.floor(Number(usage.completion_tokens) || 0)),
        cache_tokens: Math.max(0, Math.floor(Number(usage.cache_tokens) || 0)),
      };
      data.holds[leaseId] = hold;
      writeHolds(data);
    }
    const refund = await refundQuotaForHold(hold, hold.usage || usage, deps);
    if (!refund.ok) return refund;
    if (refund.quota > 0) {
      const credit = deps.credit || creditNewApiQuota;
      const credited = await credit(hold.apiId, refund.quota);
      if (!credited?.ok) return { ok: false, reason: "refund_failed" };
    }
    const openOthers = Object.entries(data.holds || {}).some(
      ([id, row]) => id !== leaseId && row && !row.settled && row.apiId === hold.apiId
    );
    if (!openOthers && hold.added > 0) {
      const debit = deps.debit || debitNewApiDeep;
      const removed = await debit(hold.apiId, hold.added / (QUOTA_PER_USD * 0.1), "pass-hold-release");
      if (!removed?.ok) return { ok: false, reason: "hold_release_failed" };
    }
    hold.settled = true;
    hold.settledAt = new Date().toISOString();
    hold.claimed_log_ids = refund.logId ? [refund.logId] : [];
    hold.refunded_quota = refund.quota;
    data.holds[leaseId] = hold;
    writeHolds(data);
    return { ok: true, credited_quota: refund.quota };
  });
}

export async function reconcilePassWalletHolds(deps = {}) {
  const data = readHolds();
  const open = Object.entries(data.holds || {}).filter(([, hold]) => hold && !hold.settled);
  for (const [leaseId, hold] of open) {
    try {
      await settlePassWallet(leaseId, hold.usage || {}, deps);
    } catch {
      /* retry next tick */
    }
  }
  return open.length;
}
