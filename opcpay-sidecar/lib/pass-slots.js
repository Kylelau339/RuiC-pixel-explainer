/**
 * In-process concurrency leases. A restart drops in-flight requests, so leases
 * are not restored. Release is required on settle, error, and disconnect.
 */
const leases = new Map();
const LEASE_TTL_MS = Math.max(60_000, Number(process.env.CD_PASS_LEASE_TTL_MS) || 24 * 60 * 60_000);

export function expirePassSlots(nowMs = Date.now()) {
  for (const [leaseId, lease] of leases) {
    if (nowMs - lease.at > LEASE_TTL_MS) leases.delete(leaseId);
  }
}

export function acquirePassSlot({ leaseId, userId, limit }) {
  expirePassSlots();
  if (!leaseId || !userId) return { ok: false, reason: "lease_required" };
  if (leases.has(leaseId)) return { ok: true, already: true, leaseId };
  let held = 0;
  for (const lease of leases.values()) {
    if (lease.userId === userId) held += 1;
  }
  if (held >= limit) return { ok: false, reason: "concurrency", held, limit };
  leases.set(leaseId, { userId, at: Date.now() });
  return { ok: true, leaseId, held: held + 1, limit };
}

export function releasePassSlot(leaseId) {
  if (!leaseId) return false;
  return leases.delete(leaseId);
}

export function passSlotHeld(leaseId) {
  expirePassSlots();
  return Boolean(leaseId) && leases.has(leaseId);
}

export function passSlotCount(userId) {
  let held = 0;
  for (const lease of leases.values()) {
    if (!userId || lease.userId === userId) held += 1;
  }
  return held;
}

export function resetPassSlots() {
  leases.clear();
}
