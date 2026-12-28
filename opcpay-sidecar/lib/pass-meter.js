/**
 * Meter pass-window usage from New API consume logs.
 * Does not change /v1 billing. The Deep wallet still pays each request.
 */
import { getUserById } from "./newapi.js";
import { listAllUserConsumeLogs } from "./user-usage.js";
import {
  latestEntitlement,
  listEntitlements,
  listPassEntitlementUsers,
  saveEntitlement,
  savePassLedger,
} from "./pass-store.js";

export async function readPassWindowUsage(userId, validFrom, validUntil) {
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  if (!/^\d+$/.test(apiId) || !validFrom || !validUntil) {
    return { ok: false, error: "window_missing", requests: 0 };
  }
  try {
    const user = await getUserById(apiId);
    if (!user?.username) return { ok: false, error: "user_missing", requests: 0 };
    const logs = await listAllUserConsumeLogs({
      username: user.username,
      startTimestamp: Math.floor(Date.parse(validFrom) / 1000),
      endTimestamp: Math.floor(Date.parse(validUntil) / 1000),
    });
    if (!logs.ok) {
      return { ok: false, error: logs.error || "usage_unavailable", requests: 0 };
    }
    const requests = Array.isArray(logs.items) ? logs.items.length : 0;
    return { ok: true, requests };
  } catch (e) {
    return { ok: false, error: e.message || "usage_unavailable", requests: 0 };
  }
}

/**
 * Raise usageUsed to the in-window request count. Never lowers a stored count.
 * @param {string} userId
 * @param {{ readUsage?: Function, nowMs?: number }} [opts]
 */
export async function meterUserPass(userId, opts = {}) {
  const entitlement = latestEntitlement(userId, opts.nowMs || Date.now());
  if (!entitlement?.validFrom || !entitlement?.validUntil) {
    return { ok: false, metered: false, reason: "no_pass" };
  }
  const readUsage = opts.readUsage || readPassWindowUsage;
  const usage = await readUsage(userId, entitlement.validFrom, entitlement.validUntil);
  if (!usage?.ok || !Number.isFinite(Number(usage.requests))) {
    return { ok: false, metered: false, reason: usage?.error || "usage_unavailable" };
  }
  // Re-read so a pause or extend made during the usage lookup survives.
  const current = listEntitlements(userId).find((row) => row.id === entitlement.id);
  if (!current) return { ok: false, metered: false, reason: "no_pass" };
  const nextUsed = Math.max(Number(current.usageUsed || 0), Number(usage.requests));
  if (nextUsed === Number(current.usageUsed || 0)) {
    return { ok: true, metered: false, usage_used: nextUsed };
  }
  const saved = saveEntitlement({ ...current, usageUsed: nextUsed });
  if (entitlement.passId) {
    savePassLedger({ id: entitlement.passId, usageUsed: nextUsed });
  }
  return { ok: true, metered: true, usage_used: saved.usageUsed };
}

export async function meterOpenPasses(opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const results = [];
  for (const userId of listPassEntitlementUsers()) {
    const entitlement = latestEntitlement(userId, nowMs);
    const until = Date.parse(entitlement?.validUntil || "");
    if (!entitlement || !Number.isFinite(until) || nowMs >= until) continue;
    results.push({ userId, ...(await meterUserPass(userId, opts)) });
  }
  return results;
}
