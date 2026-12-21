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
  listUserQuotaAdjustLogs,
  QUOTA_PER_USD,
} from "./newapi.js";
import { applyRefundCap, latestUsageForLease } from "./pass-usage-ledger.js";
import { passSlotHeld } from "./pass-slots.js";

let walletLock = Promise.resolve();
const paygLeases = new Map();

function holdsPath() {
  return path.join(dataDir(), "pass-wallet-holds.json");
}

function receiptsPath() {
  return path.join(dataDir(), "pass-wallet-refunds.json");
}

function readHolds() {
  try {
    return JSON.parse(fs.readFileSync(holdsPath(), "utf8"));
  } catch {
    return { holds: {} };
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function writeHolds(data) {
  writeJson(holdsPath(), data);
}

function readReceipts() {
  try {
    return JSON.parse(fs.readFileSync(receiptsPath(), "utf8"));
  } catch {
    return { credits: {} };
  }
}

function writeReceipts(data) {
  writeJson(receiptsPath(), data);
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

function withWalletLock(fn) {
  const prev = walletLock;
  let release;
  walletLock = new Promise((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(() => release());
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
  const data = readHolds();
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
  const wave = readHolds().users?.[apiId];
  return Boolean(wave?.awaiting_refund);
}

export async function beginPaygAdmission(userId, leaseId) {
  if (!userId) return { ok: true, leaseId: null };
  return withWalletLock(async () => {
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
  const hold = readHolds().holds?.[leaseId];
  return Math.max(0, Math.floor(Number(hold?.input_tokens) || 0));
}

export async function preparePassWallet({ leaseId, userId, officialMicroUsd, model, inputTokens }, deps = {}) {
  const admin = deps.hasAdmin || hasNewApiAdmin;
  if (!admin()) return { ok: false, waived: false, reason: "wallet_waiver_unavailable" };
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  return withWalletLock(async () => {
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
    const wave = data.users[apiId] || { temporary: 0 };
    syncOwn(wave, before);
    let added = 0;
    if (before < need) {
      added = need - before;
      const credit = deps.credit || creditNewApiQuota;
      const credited = await credit(apiId, added);
      if (!credited?.ok) return { ok: false, waived: false, reason: "hold_failed" };
    }
    const fresh = await loadUser(apiId);
    wave.temporary = Math.max(0, Number(wave.temporary) || 0) + added;
    wave.last_quota = Number(fresh?.quota || before + added);
    data.users[apiId] = wave;
    data.holds[leaseId] = {
      userId,
      apiId,
      username: user.username || null,
      model: model || null,
      input_tokens: Math.max(0, Math.floor(Number(inputTokens) || 0)),
      quota_before: Number(fresh?.quota || before + added),
      added,
      at: new Date().toISOString(),
      settled: false,
      request_done: false,
      refund_credited: false,
      claimed_log_ids: data.holds[leaseId]?.claimed_log_ids || [],
    };
    writeHolds(data);
    return { ok: true, waived: true, leaseId };
  });
}

function logCacheTokens(log) {
  const other = log?.other && typeof log.other === "object" ? log.other : {};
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

async function refundQuotaForHold(hold, usage, deps) {
  const prompt = Math.max(0, Math.floor(Number(usage?.prompt_tokens) || 0));
  const completion = Math.max(0, Math.floor(Number(usage?.completion_tokens) || 0));
  const cache = Math.max(0, Math.floor(Number(usage?.cache_tokens) || 0));
  const estimated = usage?.estimated === true || (!prompt && completion > 0);
  const unmatched = !prompt && !completion;
  if (unmatched) return { ok: true, quota: 0, logId: null };
  const logs = await listHoldLogs(hold, deps);
  if (!logs.ok) return { ok: false, reason: "log_fetch_failed" };
  const claimed = claimedLogIds(readHolds());
  const candidates = (logs.items || []).filter((log) => {
    const id = logIdOf(log);
    if (id && claimed.has(id)) return false;
    const created = logCreatedMs(log);
    if (created && created + 1000 < Date.parse(hold.at)) return false;
    if (logQuota(log) <= 0) return false;
    if (hold.model && log.model_name && String(log.model_name) !== String(hold.model)) return false;
    const logCache = logCacheTokens(log);
    if (logCache != null && cache > 0 && logCache !== cache) return false;
    if (estimated) return true;
    return Number(log.prompt_tokens || 0) === prompt && Number(log.completion_tokens || 0) === completion;
  });
  if (!candidates.length) {
    return { ok: false, reason: logs.truncated ? "consume_log_truncated" : "consume_log_pending" };
  }
  return pickConsumeLog(candidates, { estimated, prompt, completion });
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

async function snapshotReleaseAdjustIds(hold, deps) {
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

async function debitQuota(hold, quota, deps, reason) {
  const amount = Math.max(0, Math.round(Number(quota) || 0));
  if (!(amount > 0)) return { ok: true };
  const debit = deps.debit || debitNewApiDeep;
  const removed = await debit(hold.apiId, amount / (QUOTA_PER_USD * 0.1), reason);
  if (!removed?.ok) return { ok: false, reason: "hold_release_failed" };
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
  const current = await readQuota(hold.apiId, deps);
  if (current == null) return { ok: false, reason: "hold_release_pending" };
  const own = Math.max(0, Number(wave.own) || 0);
  const last = wave.last_quota == null ? current : Number(wave.last_quota);
  const drop = Math.max(0, last - current);
  const gain = Math.max(0, current - last);
  const ownNow = own + gain;
  const temporaryLeft = Math.max(0, temporary - drop);
  const landedUnacked = refundPending && (await refundAlreadyLanded(hold, deps));
  const reserve = landedUnacked ? Math.max(0, Math.round(Number(hold.refunded_quota) || 0)) : 0;
  const remove = Math.min(temporaryLeft, Math.max(0, current - ownNow - reserve));
  const releaseSnapshot = refundPending ? await snapshotReleaseAdjustIds(hold, deps) : null;
  const debited = await debitQuota(hold, remove, deps, "pass-hold-release");
  if (!debited.ok) return debited;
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
  const current = await readQuota(hold.apiId, deps);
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
  const remove = Math.min(owed, current);
  const debited = await debitQuota(hold, remove, deps, "pass-refund-clawback");
  if (!debited.ok) return debited;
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
    writeHolds(data);
    return released;
  }
  hold.request_done = true;
  data.holds[leaseId] = hold;
  writeHolds(data);
  return failure;
}

export async function settlePassWallet(leaseId, usage = {}, deps = {}) {
  const data0 = readHolds();
  const hold0 = data0.holds?.[leaseId];
  if (!hold0 || hold0.settled) return { ok: true, already: true, credited_quota: hold0?.refunded_quota || 0 };
  const admin = deps.hasAdmin || hasNewApiAdmin;
  if (!admin()) return { ok: false, reason: "wallet_waiver_unavailable" };
  return withWalletLock(async () => {
    const data = readHolds();
    const hold = data.holds?.[leaseId];
    if (!hold || hold.settled) return { ok: true, already: true, credited_quota: hold?.refunded_quota || 0 };
    hold.leaseId = leaseId;
    if (typeof usage?.model === "string" && usage.model) {
      hold.model = usage.model;
      data.holds[leaseId] = hold;
      writeHolds(data);
    }
    if (usage && (usage.prompt_tokens || usage.completion_tokens)) {
      hold.usage = {
        prompt_tokens: Math.max(0, Math.floor(Number(usage.prompt_tokens) || 0)),
        completion_tokens: Math.max(0, Math.floor(Number(usage.completion_tokens) || 0)),
        cache_tokens: Math.max(0, Math.floor(Number(usage.cache_tokens) || 0)),
        estimated: usage.estimated === true,
      };
      data.holds[leaseId] = hold;
      writeHolds(data);
    }
    if (!hold.refund_credited) {
      if (!hold.refund_pending) {
        const refund = await refundQuotaForHold(hold, hold.usage || usage, deps);
        if (!refund.ok) return finishPassRequest(data, hold, leaseId, deps, refund);
        hold.refund_pending = true;
        hold.claimed_log_ids = refund.logId ? [refund.logId] : [];
        hold.refunded_quota = refund.quota;
        data.holds[leaseId] = hold;
        writeHolds(data);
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
        writeHolds(data);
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
      writeHolds(data);
    }
    const clawed = await clawBackRefund(data, hold, deps);
    if (!clawed.ok) {
      data.holds[leaseId] = hold;
      writeHolds(data);
      return clawed;
    }
    const released = await releaseTemporaryQuota(data, hold, deps, { refundPending: false });
    if (!released.ok) {
      data.holds[leaseId] = hold;
      writeHolds(data);
      return released;
    }
    hold.request_done = true;
    hold.settled = true;
    hold.settledAt = new Date().toISOString();
    data.holds[leaseId] = hold;
    writeHolds(data);
    return { ok: true, credited_quota: hold.refunded_quota || 0 };
  });
}

export async function reconcilePassWalletHolds(deps = {}) {
  forgetStalePaygLeases();
  const data = readHolds();
  const ttl = leaseTtlMs();
  const now = Date.now();
  const open = Object.entries(data.holds || {}).filter(([, hold]) => hold && !hold.settled);
  for (const [leaseId, hold] of open) {
    const stored = hold.usage || usageFromLedger(leaseId);
    const age = now - Date.parse(hold.at || "");
    const abandoned =
      !stored &&
      !hold.request_done &&
      !passSlotHeld(leaseId) &&
      Number.isFinite(age) &&
      age >= 15_000;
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
    try {
      const settled = await settlePassWallet(leaseId, stored || {}, deps);
      if (settled?.ok) applyRefundCap(leaseId, settled, latestUsageForLease(leaseId)?.non_chat === true);
    } catch {
      /* retry next tick */
    }
  }
  return open.length;
}
