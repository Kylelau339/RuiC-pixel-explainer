/**
 * In-process concurrency leases. A restart drops in-flight requests, so leases
 * are not restored. Release is required on settle, error, and disconnect.
 */
const leases = new Map();

export function acquirePassSlot({ leaseId, userId, limit }) {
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
