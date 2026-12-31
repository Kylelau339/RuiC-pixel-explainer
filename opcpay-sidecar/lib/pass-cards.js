/**
 * 卡包: one card per paid purchase. A card waits unused until the customer
 * activates it. Windows live on the entitlement rows that /v1 enforces.
 */
import { createHash } from "node:crypto";
import {
  appendPassEvent,
  getEntitlementByRedeemKey,
  getPassCard,
  getPassLedger,
  insertPassCards,
  listEntitlements,
  listPassCards,
  listPassLedger,
  saveEntitlement,
  savePassLedger,
  updatePassCard,
} from "./pass-store.js";
import { planById, planChannel, planForSku, readPassEngineConfig, windowMs as planWindowMs } from "./pass-engine-config.js";
import { windowMsFromOption } from "./pass-config.js";
import { entitlementUsage, readUsageRows } from "./pass-usage-ledger.js";
import { computePassSavings } from "./pass-savings.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function digest(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

export function passCardId(passId, index) {
  return `card_${digest(`${passId}\0${index}`)}`;
}

export const CARD_CONSUME_PREFIX = "passact_";

/** Stable consume key per card, so every retry of one card is one consume. */
export function cardConsumeKey(card) {
  const attempt = Number(card.attempt || 0);
  return `${CARD_CONSUME_PREFIX}${digest(`${card.id}\0${attempt}`)}`;
}

export function kindForWindow(ms) {
  if (ms >= 28 * DAY_MS) return "month";
  if (ms >= 7 * DAY_MS) return "week";
  return "day";
}

export function cardPlan(card, config = readPassEngineConfig()) {
  const plan = planById(config, card.planId) || planForSku(config, card.skuId);
  const windowMs =
    (plan && planWindowMs(plan.window)) ||
    (Number(card.windowMs) > 0 ? Number(card.windowMs) : windowMsFromOption(null));
  return {
    plan: plan || null,
    windowMs,
    kind: plan?.kind || card.kind || kindForWindow(windowMs),
  };
}

function countOf(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** Counts one card spends when activated: the count its purchase credited. */
export function cardConsumeAmount(card) {
  if (card.consumeAmount != null) return countOf(card.consumeAmount);
  const siblings = listPassCards(card.userId).filter((row) => row.passId === card.passId);
  if (siblings.length > 1) return 1;
  return countOf(getPassLedger(card.passId)?.quotaAmount);
}

/** Save the one card of a paid sale. Repeating this never adds cards. */
export function issuePassCards(sale, config = readPassEngineConfig()) {
  if (!sale?.paidAt || !sale.userId || !sale.id) return [];
  const id = passCardId(sale.id, 0);
  if (getPassCard(id)) return [];
  const base = { skuId: sale.skuId || null, planId: sale.planId || null, windowMs: sale.windowMs || null };
  const { plan, windowMs, kind } = cardPlan(base, config);
  const added = insertPassCards([
    {
      id,
      userId: sale.userId,
      passId: sale.id,
      purchaseKey: sale.purchaseKey || null,
      index: 0,
      skuId: base.skuId,
      planId: plan?.id || null,
      kind,
      windowMs,
      consumeAmount: countOf(sale.quotaAmount),
      displayName: String(sale.displayName || "").trim() || plan?.name || null,
      paidAt: sale.paidAt,
      state: "unused",
      attempt: 0,
    },
  ]);
  if (added.length) {
    appendPassEvent({ passId: sale.id, userId: sale.userId, kind: "cards_issued", count: added.length });
  }
  return added;
}

export function cardEntitlement(card, entitlements = listEntitlements(card.userId)) {
  return (
    entitlements.find((row) => row.cardId === card.id) ||
    (card.consumeKey ? entitlements.find((row) => row.redeemKey === card.consumeKey) : null) ||
    null
  );
}

/** Bring a user's cards in line with paid sales and delivered windows. */
export function syncPassCards(userId) {
  const config = readPassEngineConfig();
  const sales = listPassLedger().filter((row) => row.userId === userId && row.paidAt);
  for (const sale of sales) issuePassCards(sale, config);
  const entitlements = listEntitlements(userId);
  const claimed = new Set(entitlements.map((row) => row.cardId).filter(Boolean));
  for (const card of listPassCards(userId)) {
    if (card.state === "activated") continue;
    const ent = cardEntitlement(card, entitlements);
    if (ent) {
      updatePassCard(card.id, {
        state: "activated",
        entitlementId: ent.id,
        consumeKey: ent.redeemKey,
        activatedAt: card.activatedAt || ent.createdAt || ent.validFrom,
      });
    }
  }
  // Sales redeemed before the 卡包 existed: attach their window to a card.
  for (const sale of sales) {
    if (!sale.redeemedAt || !sale.consumeId) continue;
    const ent = getEntitlementByRedeemKey(userId, sale.consumeId);
    if (ent?.cardId) continue;
    if (!ent) {
      const own = listPassCards(userId).filter((row) => row.passId === sale.id);
      if (own.some((row) => row.consumeKey === sale.consumeId)) continue;
      const card = own.find((row) => row.state === "unused");
      if (card) {
        updatePassCard(card.id, {
          state: "activated",
          consumeKey: sale.consumeId,
          activatedAt: sale.redeemedAt,
          legacyFrom: sale.validFrom || sale.redeemedAt,
          legacyUntil: sale.validUntil || null,
        });
      }
      continue;
    }
    const card = listPassCards(userId).find(
      (row) => row.passId === sale.id && row.state === "unused" && !claimed.has(row.id)
    );
    if (!card) continue;
    claimed.add(card.id);
    saveEntitlement({ ...ent, cardId: card.id });
    updatePassCard(card.id, {
      state: "activated",
      entitlementId: ent.id,
      consumeKey: ent.redeemKey,
      activatedAt: sale.redeemedAt,
    });
  }
  return listPassCards(userId);
}

/** When the next activated card may start: after every scheduled window. */
export function nextCardStart(userId, nowMs) {
  let start = nowMs;
  for (const row of listEntitlements(userId)) {
    if (row.revoked) continue;
    const until = Date.parse(row.validUntil || "");
    if (Number.isFinite(until) && until > start) start = until;
  }
  return start;
}

/** Keep queued windows back to back after an admin changes the running one. */
export function reflowQueuedCards(userId, nowMs = Date.now()) {
  const rows = listEntitlements(userId).filter((row) => !row.revoked);
  const queued = rows
    .filter((row) => row.queued && Date.parse(row.validFrom || "") > nowMs)
    .sort((a, b) => Date.parse(a.validFrom) - Date.parse(b.validFrom));
  if (!queued.length) return;
  let cursor = nowMs;
  for (const row of rows) {
    if (queued.includes(row)) continue;
    const until = Date.parse(row.validUntil || "");
    if (Number.isFinite(until) && until > cursor) cursor = until;
  }
  for (const row of queued) {
    const from = Date.parse(row.validFrom);
    const length = Date.parse(row.validUntil) - from;
    if (!(length > 0)) continue;
    if (from !== cursor) {
      const validFrom = new Date(cursor).toISOString();
      const validUntil = new Date(cursor + length).toISOString();
      saveEntitlement({ ...row, validFrom, validUntil });
      const sale = row.passId ? getPassLedger(row.passId) : null;
      if (sale && sale.consumeId === row.redeemKey) {
        savePassLedger({ id: sale.id, userId, validFrom, validUntil });
      }
    }
    cursor += length;
  }
}

function legacyWindow(card) {
  if (card.state !== "activated" || !card.legacyUntil) return null;
  return { validFrom: card.legacyFrom, validUntil: card.legacyUntil, planId: card.planId };
}

export function cardStatus(card, ent, nowMs) {
  if (card.state === "refunded") return "refunded";
  if (ent) {
    if (ent.revoked) return "expired";
    const from = Date.parse(ent.validFrom || "");
    const until = Date.parse(ent.validUntil || "");
    if (!Number.isFinite(until) || nowMs >= until) return "expired";
    if (Number.isFinite(from) && nowMs < from) return "queued";
    return "active";
  }
  if (card.state === "activated") return "expired";
  return "unused";
}

export function publicPassCard(card, entitlement, nowMs, config = readPassEngineConfig(), usageRows = undefined) {
  const ent = entitlement || legacyWindow(card);
  const status = cardStatus(card, ent, nowMs);
  const { plan, windowMs, kind } = cardPlan(ent ? { ...card, planId: ent.planId || card.planId } : card, config);
  const until = ent ? Date.parse(ent.validUntil || "") : NaN;
  const sale = card.passId ? getPassLedger(card.passId) : null;
  const paidCny = Number(sale?.grossCny ?? plan?.price_cny ?? 0);
  const savings =
    (status === "active" || status === "expired") && ent && plan && entitlement?.userId
      ? computePassSavings({
          usage: entitlementUsage(
            entitlement,
            plan.window,
            status === "expired" && Number.isFinite(until) ? Math.min(nowMs, until) : nowMs,
            usageRows
          ),
          paidCny,
          hardUsd: plan.hard_usd,
        })
      : null;
  return {
    id: card.id,
    status,
    kind,
    name: card.displayName || plan?.name || null,
    plan_id: plan?.id || null,
    sku_id: card.skuId || null,
    channel: plan ? planChannel(plan) : null,
    window_ms: ent?.windowMs || windowMs,
    paid_at: card.paidAt || null,
    paid_cny: paidCny > 0 ? paidCny : null,
    activated_at: card.activatedAt || null,
    valid_from: ent?.validFrom || null,
    valid_until: ent?.validUntil || null,
    remaining_ms: status === "active" ? Math.max(0, until - nowMs) : 0,
    paused: Boolean(ent?.paused),
    activating: card.state === "activating" && !ent,
    refundable: card.state === "unused" && !ent,
    savings,
  };
}

const STATUS_ORDER = { active: 0, queued: 1, unused: 2, expired: 3, refunded: 4 };

export function passPocket(userId, nowMs = Date.now()) {
  const config = readPassEngineConfig();
  const cards = syncPassCards(userId);
  const entitlements = listEntitlements(userId);
  const usageRows = readUsageRows();
  const list = cards
    .map((card) => publicPassCard(card, cardEntitlement(card, entitlements), nowMs, config, usageRows))
    .sort((a, b) => {
      const rank = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      if (rank) return rank;
      if (a.status === "queued") return String(a.valid_from).localeCompare(String(b.valid_from));
      if (a.status === "expired") return String(b.valid_until).localeCompare(String(a.valid_until));
      return String(a.paid_at).localeCompare(String(b.paid_at));
    });
  const counts = { unused: 0, active: 0, queued: 0, expired: 0, refunded: 0 };
  for (const card of list) counts[card.status] += 1;
  const next = nextCardStart(userId, nowMs);
  return {
    ok: true,
    now: new Date(nowMs).toISOString(),
    cards: list,
    counts,
    overlap_rule: "queue",
    next_start_at: new Date(next).toISOString(),
    next_is_queued: next > nowMs,
  };
}

export function markCardRefunded(card, { at, actor, reason }) {
  const saved = updatePassCard(card.id, {
    state: "refunded",
    refundedAt: at,
    refundActor: actor || null,
    refundReason: reason || null,
  });
  appendPassEvent({
    passId: card.passId,
    userId: card.userId,
    kind: "card_refunded",
    cardId: card.id,
    actor: actor || null,
    reason: reason || null,
  });
  const sale = getPassLedger(card.passId);
  const own = listPassCards(card.userId).filter((row) => row.passId === card.passId);
  if (sale && !sale.redeemedAt && own.every((row) => row.state === "refunded")) {
    savePassLedger({ id: sale.id, userId: card.userId, status: "refunded", refundedAt: at });
  }
  return saved;
}

export function noteRefundAfterActivation(card, at) {
  if (card.refundLoggedAt) return;
  updatePassCard(card.id, { refundSeenAt: card.refundSeenAt || at, refundLoggedAt: at });
  appendPassEvent({
    passId: card.passId,
    userId: card.userId,
    kind: "refund_after_activation",
    cardId: card.id,
  });
}

/** OPCPay reported the purchase refunded: void unused cards, keep activated ones. */
export function applySaleRefund(sale, at) {
  if (!sale?.paidAt) return;
  syncPassCards(sale.userId);
  for (const card of listPassCards(sale.userId)) {
    if (card.passId !== sale.id) continue;
    if (card.state === "unused") {
      markCardRefunded(card, { at, actor: "opcpay", reason: "transaction_refunded" });
    } else if (card.state === "activating" && !card.refundSeenAt) {
      // The outcome of the pending consume decides whether this card is voided.
      updatePassCard(card.id, { refundSeenAt: at });
    } else if (card.state === "activated") {
      noteRefundAfterActivation(card, at);
    }
  }
}

export function ownedPassCard(userId, cardId) {
  const card = getPassCard(cardId);
  return card && card.userId === userId ? card : null;
}
