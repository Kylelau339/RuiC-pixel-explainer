/**
 * Admin Finance order enrichment — username/email, related purchase, invite parties.
 * Read-path recovers historical rows that lack relatedOrderId / parties on disk.
 * Keep this module free of env.js / store.js top-level imports so smoke can run offline.
 */

/** Mirror free-cards.toNewApiUserId — local to avoid env.js on import. */
function toNewApiUserId(payOrApiId) {
  const raw = String(payOrApiId ?? "").trim();
  if (/^\d+$/.test(raw)) return raw;
  const m = /^cd_uid_(\d+)$/i.exec(raw);
  if (m) return m[1];
  return null;
}

/** Local aliases — avoid importing store.js (circular with settlePaid). */
function userIdAliases(userId) {
  const aliases = new Set();
  const apiId = toNewApiUserId(userId);
  if (apiId) {
    aliases.add(apiId);
    aliases.add(`cd_uid_${apiId}`);
  }
  const raw = String(userId || "").trim();
  if (raw) aliases.add(raw);
  return aliases;
}

async function defaultFetchUser(id) {
  const { getUserById } = await import("./newapi.js");
  return getUserById(id);
}

async function defaultRelations() {
  try {
    const { readInviteLadderStore } = await import("./invite-ladder-store.js");
    return readInviteLadderStore()?.relations || null;
  } catch {
    return null;
  }
}

const PAID_RAILS = new Set(["opcpay", "stripe"]);
const BONUS_RAILS = new Set([
  "first_topup_bonus",
  "invitee_first_topup",
]);
const INVITE_SUCCESS_INVITER_RE = /^invite_success_inviter:(.+)$/i;
const INVITE_SUCCESS_INVITEE_RE = /^invite_success_invitee:(.+)$/i;
const INVITE_TIER_KEY_RE = /^invite_tier:(\d+):(\d+)$/i;
const INVITE_RAIL_RE =
  /^(invite_success_inviter|invite_success_invitee|invite_tier_\d+|invitee_first_topup)$/i;

/**
 * @param {string|number|null|undefined} userId
 * @returns {string|null}
 */
export function normalizeApiUserId(userId) {
  return toNewApiUserId(userId) || null;
}

/**
 * @param {object} o
 * @returns {boolean}
 */
function isPaidRail(o) {
  const rail = String(o?.rail || "").toLowerCase();
  return PAID_RAILS.has(rail) && String(o?.status || "").toLowerCase() === "paid";
}

/**
 * Find the paid purchase that triggered a first-topup / invitee bonus.
 * Prefer explicit relatedOrderId; else ≥50 crossing snapshot; else nearest
 * paid order at/before the bonus (never a later top-up).
 * @param {object} bonusOrder
 * @param {object[]} allOrders
 * @returns {object|null}
 */
export function findRelatedPaidOrder(bonusOrder, allOrders) {
  if (!bonusOrder || !Array.isArray(allOrders)) return null;
  if (bonusOrder.relatedOrderId) {
    const hit = allOrders.find((o) => String(o.id) === String(bonusOrder.relatedOrderId));
    if (hit) return hit;
  }
  const aliases = userIdAliases(bonusOrder.userId);
  if (!aliases.size) return null;
  const bonusAt = Date.parse(bonusOrder.createdAt || "") || 0;
  // Clock skew: allow sibling settle a few seconds after bonus stamp.
  const skewMs = 5_000;
  const candidates = allOrders.filter((o) => {
    if (!isPaidRail(o)) return false;
    if (!aliases.has(String(o.userId || ""))) return false;
    if (String(o.id) === String(bonusOrder.id)) return false;
    return true;
  });
  if (!candidates.length) return null;

  // Prefer the settle that first crossed ≥50 when present on snapshot.
  const cross50 = candidates.find((o) => {
    const snap = o.inviteCrossingSnapshot;
    if (!snap) return false;
    const before = Number(snap.paidBeforeDeep) || 0;
    const after = Number(snap.paidAfterDeep) || 0;
    return before < 50 && after >= 50;
  });
  if (cross50) return cross50;

  // Only consider paid orders at or before the bonus (+small skew).
  const prior = candidates.filter((o) => {
    const t = Date.parse(o.createdAt || "") || 0;
    if (!bonusAt) return true;
    return t <= bonusAt + skewMs;
  });
  if (!prior.length) return null;

  let best = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const o of prior) {
    const t = Date.parse(o.createdAt || "") || 0;
    const delta = bonusAt ? Math.max(0, bonusAt - t) : 0;
    if (delta < bestDelta) {
      best = o;
      bestDelta = delta;
    }
  }
  return best;
}

function isInviteRewardOrder(order) {
  const rail = String(order?.rail || "");
  const key = String(order?.idempotencyKey || "");
  if (INVITE_RAIL_RE.test(rail)) return true;
  if (
    INVITE_SUCCESS_INVITER_RE.test(key) ||
    INVITE_SUCCESS_INVITEE_RE.test(key) ||
    INVITE_TIER_KEY_RE.test(key) ||
    key.startsWith("invitee_first_topup:")
  ) {
    return true;
  }
  if (order?.parties?.role && INVITE_RAIL_RE.test(String(order.parties.role))) {
    return true;
  }
  return false;
}

/**
 * Parse invite parties from order fields / idempotency key / ladder relations.
 * Relation lookup only for invite reward rails — never decorate ordinary top-ups.
 * Tier rewards expose inviter only (not bound to one friend).
 * @param {object} order
 * @param {Record<string, object>|null} relations
 * @returns {{ inviterId: string|null, inviteeId: string|null, role: string|null }}
 */
export function resolveInviteParties(order, relations = null) {
  const rail = String(order?.rail || "");
  const key = String(order?.idempotencyKey || "");
  let inviterId =
    normalizeApiUserId(order?.inviterId) ||
    normalizeApiUserId(order?.parties?.fromUserId) ||
    normalizeApiUserId(order?.parties?.inviterId) ||
    null;
  let inviteeId =
    normalizeApiUserId(order?.inviteeId) ||
    normalizeApiUserId(order?.parties?.toUserId) ||
    normalizeApiUserId(order?.parties?.inviteeId) ||
    null;
  let role = order?.parties?.role || null;

  const mTierKey = INVITE_TIER_KEY_RE.exec(key);
  const isTier =
    Boolean(mTierKey) ||
    /^invite_tier_\d+$/i.test(rail) ||
    /^invite_tier_\d+$/i.test(String(role || ""));

  if (isTier) {
    inviterId =
      inviterId ||
      (mTierKey ? normalizeApiUserId(mTierKey[1]) : null) ||
      normalizeApiUserId(order?.userId);
    // Cumulative tier — do not pin to whichever friend qualified this settle.
    inviteeId = null;
    role =
      role ||
      (mTierKey ? `invite_tier_${mTierKey[2]}` : rail) ||
      "invite_tier";
    return { inviterId, inviteeId, role };
  }

  if (!isInviteRewardOrder(order) && !inviterId && !inviteeId) {
    if (rail === "first_topup_bonus") {
      return { inviterId: null, inviteeId: null, role: "first_topup_bonus" };
    }
    return { inviterId: null, inviteeId: null, role: null };
  }

  const mInviter = INVITE_SUCCESS_INVITER_RE.exec(key) || INVITE_SUCCESS_INVITER_RE.exec(rail);
  if (mInviter) {
    inviteeId = inviteeId || normalizeApiUserId(mInviter[1]);
    inviterId = inviterId || normalizeApiUserId(order?.userId);
    role = role || "invite_success_inviter";
  }
  const mInvitee = INVITE_SUCCESS_INVITEE_RE.exec(key) || INVITE_SUCCESS_INVITEE_RE.exec(rail);
  if (mInvitee) {
    inviteeId = inviteeId || normalizeApiUserId(mInvitee[1]);
    role = role || "invite_success_invitee";
  }

  // Relation fill only when this row is already an invite reward.
  if (
    isInviteRewardOrder(order) &&
    (!inviterId || !inviteeId) &&
    relations &&
    typeof relations === "object"
  ) {
    if (inviteeId && relations[inviteeId]) {
      inviterId =
        inviterId || normalizeApiUserId(relations[inviteeId].inviter_id);
    } else if (inviteeId) {
      /* keep invitee; inviter may stay null */
    }
  }

  if (rail === "invitee_first_topup" || key.startsWith("invitee_first_topup:")) {
    inviteeId = inviteeId || normalizeApiUserId(order?.userId);
    role = role || "invitee_first_topup";
    if (!inviterId && relations && inviteeId && relations[inviteeId]) {
      inviterId = normalizeApiUserId(relations[inviteeId].inviter_id);
    }
  }
  if (rail === "first_topup_bonus") {
    role = role || "first_topup_bonus";
  }

  return { inviterId, inviteeId, role };
}

/**
 * @param {string|null} id
 * @param {Map<string, object>} userMap
 */
function userBrief(id, userMap) {
  if (!id) return null;
  const u = userMap.get(String(id));
  if (!u) {
    return { id: String(id), username: null, email: null };
  }
  return {
    id: String(u.id ?? id),
    username: u.username != null ? String(u.username) : null,
    email: u.email != null ? String(u.email) : null,
  };
}

/**
 * Enrich finance orders for Admin ops.
 * @param {object[]} orders
 * @param {{
 *   fetchUser?: (id: string) => Promise<object|null>,
 *   relations?: Record<string, object>|null,
 * }} [opts]
 * @returns {Promise<object[]>}
 */
export async function enrichAdminOrders(orders, opts = {}) {
  const list = Array.isArray(orders) ? orders : [];
  const fetchUser = opts.fetchUser || defaultFetchUser;
  const relations =
    opts.relations !== undefined ? opts.relations : await defaultRelations();

  const ids = new Set();
  for (const o of list) {
    const uid = normalizeApiUserId(o.userId);
    if (uid) ids.add(uid);
    const parties = resolveInviteParties(o, relations);
    if (parties.inviterId) ids.add(parties.inviterId);
    if (parties.inviteeId) ids.add(parties.inviteeId);
  }

  /** @type {Map<string, object>} */
  const userMap = new Map();
  await Promise.all(
    [...ids].map(async (id) => {
      try {
        const u = await fetchUser(id);
        if (u) userMap.set(String(id), u);
      } catch {
        /* leave missing */
      }
    })
  );

  return list.map((o) => {
    const apiId = normalizeApiUserId(o.userId);
    const user = userBrief(apiId, userMap);
    const rail = String(o.rail || "");
    const partiesRaw = resolveInviteParties(o, relations);
    const related =
      BONUS_RAILS.has(rail) || rail === "first_topup_bonus"
        ? findRelatedPaidOrder(o, list)
        : o.relatedOrderId
          ? list.find((x) => String(x.id) === String(o.relatedOrderId)) || null
          : null;

    const from = userBrief(partiesRaw.inviterId, userMap);
    const to = userBrief(partiesRaw.inviteeId, userMap);
    // Never show invite labels on ordinary paid top-ups.
    const showParties =
      isInviteRewardOrder(o) &&
      (Boolean(partiesRaw.inviterId && partiesRaw.inviteeId) ||
        (/^invite_tier/i.test(String(partiesRaw.role || rail)) &&
          Boolean(partiesRaw.inviterId)));

    const enriched = {
      ...o,
      userId: o.userId || (apiId ? `cd_uid_${apiId}` : o.userId),
      user_id: apiId,
      user,
      username: user?.username || null,
      email: user?.email || null,
      relatedOrderId: o.relatedOrderId || related?.id || null,
      relatedOrder: related
        ? {
            id: related.id,
            rail: related.rail,
            deep: related.deep,
            createdAt: related.createdAt,
            packLabel: related.packLabel,
            status: related.status,
          }
        : null,
    };

    if (showParties && (from || to)) {
      const isTier = /^invite_tier/i.test(String(partiesRaw.role || rail));
      let label = null;
      if (isTier) {
        label = from?.username || from?.id
          ? `階梯 · 邀請人 ${from?.username || from?.id}`
          : null;
      } else if (from || to) {
        label = `${from?.username || from?.id || "?"} → ${to?.username || to?.id || "?"}`;
      }
      enriched.parties = {
        role: partiesRaw.role,
        fromUserId: partiesRaw.inviterId,
        toUserId: partiesRaw.inviteeId,
        from,
        to,
        label,
      };
      if (!enriched.inviterId && partiesRaw.inviterId) {
        enriched.inviterId = partiesRaw.inviterId;
      }
      if (!enriched.inviteeId && partiesRaw.inviteeId) {
        enriched.inviteeId = partiesRaw.inviteeId;
      }
    }

    return enriched;
  });
}

/**
 * Filter enriched orders by username / email / user id / order id.
 * @param {object[]} orders
 * @param {string} keyword
 */
export function filterOrdersByKeyword(orders, keyword) {
  const q = String(keyword || "").trim().toLowerCase();
  if (!q) return orders;
  return orders.filter((o) => {
    const hay = [
      o.id,
      o.userId,
      o.user_id,
      o.username,
      o.email,
      o.user?.username,
      o.user?.email,
      o.user?.id,
      o.relatedOrderId,
      o.parties?.label,
      o.parties?.from?.username,
      o.parties?.to?.username,
      o.parties?.from?.email,
      o.parties?.to?.email,
      o.inviterId,
      o.inviteeId,
      o.note,
      o.packLabel,
      o.rail,
    ]
      .filter(Boolean)
      .map((x) => String(x).toLowerCase());
    return hay.some((h) => h.includes(q));
  });
}
