/**
 * Admin pass ledger views. Empty lists when the count project has no rows.
 * Live remaining counts are re-queried only when opcpay_pass_api_key is set.
 */
import { passApiKey, passConfigured, passSwitchedOn } from "./pass-config.js";
import { createPassClient } from "./pass-client.js";
import {
  getPassLedger,
  listEntitlements,
  listPassEvents,
  listPassLedger,
  savePassLedger,
} from "./pass-store.js";
import { annotatePassProduct, createPassService, evaluatePassGate } from "./pass-service.js";
import { cardEntitlement, publicPassCard, syncPassCards } from "./pass-cards.js";
import { appendPassAudit, readPassEngineConfig } from "./pass-engine-config.js";
import { resolvePayUserId } from "./session.js";
import { getUserById } from "./newapi.js";
import { listAllUserConsumeLogs, mapUsageRow } from "./user-usage.js";

function dayStart(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function monthStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function inRange(iso, start) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) && t >= start.getTime();
}

/** The card that best describes a sale: running, then queued, then waiting. */
function leadCard(cards) {
  for (const status of ["active", "queued", "unused", "expired", "refunded"]) {
    const matches = cards.filter((card) => card.status === status);
    if (!matches.length) continue;
    if (status === "queued") return matches.sort((a, b) => String(a.valid_from).localeCompare(String(b.valid_from)))[0];
    if (status === "expired") return matches.sort((a, b) => String(b.valid_until).localeCompare(String(a.valid_until)))[0];
    return matches[0];
  }
  return null;
}

export function passStatus(row, nowMs = Date.now(), cards = null) {
  if (!row) return "intent";
  if (row.status === "failed") return "failed";
  if (!row.paidAt) return row.status === "failed" ? "failed" : "intent";
  if (row.refundedAt && !row.redeemedAt) return "refunded";
  const lead = Array.isArray(cards) && cards.length ? leadCard(cards) : null;
  if (lead) return lead.status === "unused" ? "paid_unredeemed" : lead.status;
  if (!row.redeemedAt) return "paid_unredeemed";
  const until = Date.parse(row.validUntil || "");
  if (Number.isFinite(until) && nowMs >= until) return "expired";
  const from = Date.parse(row.validFrom || "");
  if (Number.isFinite(from) && nowMs < from) return "queued";
  return "active";
}

function publicPass(row, nowMs = Date.now(), cards = []) {
  const status = passStatus(row, nowMs, cards);
  const lead = cards.length ? leadCard(cards) : null;
  const window = lead?.valid_until ? lead : null;
  return {
    id: row.id,
    user_id: row.userId,
    sku_id: row.skuId || null,
    display_name: row.displayName || null,
    quota_amount: row.quotaAmount ?? null,
    gross_cny: row.grossCny ?? null,
    fee_cny: row.feeCny ?? null,
    net_cny: row.netCny ?? null,
    purchase_key: row.purchaseKey || null,
    trade_no: row.tradeNo || null,
    paid_at: row.paidAt || null,
    redeemed_at: row.redeemedAt || null,
    valid_from: window?.valid_from || row.validFrom || null,
    valid_until: window?.valid_until || row.validUntil || null,
    consume_id: row.consumeId || null,
    consume_status: row.consumeStatus || null,
    remaining_at_pay: row.remainingAtPay || null,
    remaining_at_redeem: row.remainingAtRedeem || null,
    remaining_at_expiry: row.remainingAtExpiry || null,
    usage_used: row.usageUsed ?? 0,
    status,
    product: "pass",
  };
}

function salesBucket(rows, start) {
  const paid = rows.filter((row) => row.paidAt && inRange(row.paidAt, start));
  const bySku = {};
  let gross = 0;
  let fee = 0;
  let net = 0;
  for (const row of paid) {
    const key = row.skuId || "unknown";
    if (!bySku[key]) {
      bySku[key] = {
        sku_id: key,
        display_name: row.displayName || key,
        count: 0,
        gross_cny: 0,
        fee_cny: 0,
        net_cny: 0,
      };
    }
    bySku[key].count += 1;
    bySku[key].gross_cny += Number(row.grossCny || 0);
    bySku[key].fee_cny += Number(row.feeCny || 0);
    bySku[key].net_cny += Number(row.netCny || 0);
    gross += Number(row.grossCny || 0);
    fee += Number(row.feeCny || 0);
    net += Number(row.netCny || 0);
  }
  return {
    count: paid.length,
    gross_cny: Math.round(gross * 100) / 100,
    fee_cny: Math.round(fee * 100) / 100,
    net_cny: Math.round(net * 100) / 100,
    by_sku: Object.values(bySku),
  };
}

export function buildPassSummary(now = new Date()) {
  const rows = listPassLedger();
  const nowMs = now.getTime();
  const today = dayStart(now);
  const month = monthStart(now);
  const failures = {};
  for (const event of listPassEvents()) {
    if (
      event.kind === "pay_unknown" ||
      event.kind === "consume_failed" ||
      event.kind === "consume_unconfirmed" ||
      event.kind === "refused_after_expiry"
    ) {
      failures[event.kind] = (failures[event.kind] || 0) + 1;
    }
  }
  const cards = cardsBySale(rows, nowMs);
  const statusOf = (row) => passStatus(row, nowMs, cards.get(row.id));
  const expired = rows.filter((row) => statusOf(row) === "expired");
  return {
    ok: true,
    configured: passConfigured(),
    key_present: Boolean(passApiKey()),
    switched_on: passSwitchedOn(),
    env: "opcpay_pass_api_key",
    today: salesBucket(rows, today),
    month: salesBucket(rows, month),
    paid_unredeemed: rows.filter((row) => statusOf(row) === "paid_unredeemed").length,
    active: rows.filter((row) => statusOf(row) === "active").length,
    queued: rows.filter((row) => statusOf(row) === "queued").length,
    refunded: rows.filter((row) => statusOf(row) === "refunded").length,
    expired_today: expired.filter((row) =>
      inRange(leadCard(cards.get(row.id) || [])?.valid_until || row.validUntil, today)
    ).length,
    leftover_counts_on_expired: expired.reduce((sum, row) => {
      const remaining = Number(
        row.remainingAtExpiry?.remaining ?? row.remainingAtRedeem?.remaining ?? 0
      );
      return sum + (Number.isFinite(remaining) ? remaining : 0);
    }, 0),
    failures,
  };
}

/** Cards grouped by sale id, synced once per user. */
function cardsBySale(rows, nowMs) {
  const config = readPassEngineConfig();
  const bySale = new Map();
  const users = new Set(rows.filter((row) => row.paidAt && row.userId).map((row) => row.userId));
  for (const userId of users) {
    const cards = syncPassCards(userId);
    const entitlements = listEntitlements(userId);
    for (const card of cards) {
      const list = bySale.get(card.passId) || [];
      list.push(publicPassCard(card, cardEntitlement(card, entitlements), nowMs, config));
      bySale.set(card.passId, list);
    }
  }
  return bySale;
}

export function listAdminPasses(query = {}) {
  const nowMs = Date.now();
  const status = String(query.status || "").trim();
  const sku = String(query.sku || query.sku_id || "").trim();
  const user = String(query.user || query.user_id || "").trim().toLowerCase();
  const from = query.from ? Date.parse(query.from) : null;
  const to = query.to ? Date.parse(query.to) : null;
  const ledger = listPassLedger();
  const cards = cardsBySale(ledger, nowMs);
  const rows = ledger
    .map((row) => {
      const own = cards.get(row.id) || [];
      return { ...publicPass(row, nowMs, own), cards: own };
    })
    .filter((row) => (status ? row.status === status : true))
    .filter((row) => (sku ? row.sku_id === sku : true))
    .filter((row) =>
      user ? String(row.user_id || "").toLowerCase().includes(user) : true
    )
    .filter((row) => {
      const stamp = Date.parse(row.paid_at || row.redeemed_at || "");
      if (from && (!Number.isFinite(stamp) || stamp < from)) return false;
      if (to && (!Number.isFinite(stamp) || stamp > to)) return false;
      return true;
    });
  return { ok: true, passes: rows, count: rows.length };
}

async function usageInWindow(userId, validFrom, validUntil) {
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  if (!/^\d+$/.test(apiId) || !validFrom || !validUntil) {
    return { ok: false, error: "window_missing" };
  }
  try {
    const user = await getUserById(apiId);
    if (!user?.username) return { ok: false, error: "user_missing" };
    const logs = await listAllUserConsumeLogs({
      username: user.username,
      startTimestamp: Math.floor(Date.parse(validFrom) / 1000),
      endTimestamp: Math.floor(Date.parse(validUntil) / 1000),
    });
    if (!logs.ok) return { ok: false, error: logs.error || "usage_unavailable" };
    const rows = (logs.items || []).map(mapUsageRow).filter(Boolean);
    return {
      ok: true,
      requests: rows.length,
      tokens: rows.reduce((sum, row) => sum + Number(row.tokens || 0), 0),
      cache_hit_tokens: rows.reduce((sum, row) => sum + Number(row.cache_tokens || 0), 0),
      cache_miss_tokens: rows.reduce((sum, row) => sum + Number(row.miss_tokens || 0), 0),
      flash: rows.filter((row) => row.route === "flash").length,
      eco: rows.filter((row) => row.route === "eco").length,
      wallet_deep: rows.reduce((sum, row) => sum + Number(row.deep || 0), 0),
      note: "Wallet Deep is listed separately. Pass window usage is request and token counts.",
    };
  } catch (e) {
    return { ok: false, error: e.message || "usage_unavailable" };
  }
}

export async function getAdminPass(id) {
  const row = getPassLedger(id);
  if (!row) return null;
  const nowMs = Date.now();
  let liveRemaining = null;
  if (passConfigured()) {
    try {
      const access = await createPassClient().access(row.userId, 1);
      liveRemaining = {
        at: new Date().toISOString(),
        total: access?.total ?? null,
        used: access?.used ?? null,
        remaining: access?.remaining ?? null,
      };
    } catch (e) {
      liveRemaining = { error: e.code || e.message || "access_failed" };
    }
  }
  let usage = row.usageSnapshot || null;
  if (row.validFrom && row.validUntil) {
    const fresh = await usageInWindow(row.userId, row.validFrom, row.validUntil);
    if (fresh.ok) {
      usage = { ...fresh, snapped_at: new Date().toISOString() };
      savePassLedger({ id: row.id, usageSnapshot: usage });
    } else if (!usage) {
      usage = fresh;
    }
  }
  const cards = row.paidAt
    ? syncPassCards(row.userId)
        .filter((card) => card.passId === row.id)
        .map((card) => publicPassCard(card, cardEntitlement(card), nowMs))
    : [];
  return {
    ok: true,
    pass: {
      ...publicPass(getPassLedger(id) || row, nowMs, cards),
      cards,
      live_remaining: liveRemaining,
      live_remaining_note: passConfigured()
        ? null
        : "opcpay_pass_api_key is unset; live remaining count query did not run.",
      usage,
      events: listPassEvents({ passId: row.id }),
      refund: cards.some((card) => card.refundable) ? "unused_cards_only" : "not_available",
    },
  };
}

/** The card a pass finance order paid for, with its current state. Null when the order is not a pass sale. */
export function passOrderCard(order) {
  if (order?.product !== "pass") return null;
  const userId = `cd_uid_${String(order.userId || "").replace(/^cd_uid_/, "")}`;
  const key = order.purchaseKey || String(order.idempotencyKey || "").replace(`pass:${userId}:`, "");
  const sale = key ? listPassLedger().find((row) => row.userId === userId && row.purchaseKey === key) : null;
  if (!sale) return { user_id: userId, card: null };
  const nowMs = Date.now();
  const cards = syncPassCards(userId).filter((card) => card.passId === sale.id);
  const card = cards[0] ? publicPassCard(cards[0], cardEntitlement(cards[0]), nowMs) : null;
  return { user_id: userId, pass_id: sale.id, card };
}

/** Void one unused card after an operator refunds it. Never calls OPCPay refund. */
export async function refundAdminCard({ userId, cardId, reason, actor }) {
  const id = resolvePayUserId(userId);
  if (!id) {
    const err = new Error("user_id_invalid");
    err.status = 400;
    throw err;
  }
  const result = await createPassService({}).refundCard({
    userId: id,
    cardId: String(cardId || ""),
    actor,
    reason,
  });
  if (!result.already) appendPassAudit({ actor, action: "refund_card", userId: id, cardId });
  return result;
}

export function userPassSummary(apiUserId) {
  const payUserId = `cd_uid_${String(apiUserId).replace(/^cd_uid_/, "")}`;
  const rows = listPassLedger().filter((row) => row.userId === payUserId);
  const nowMs = Date.now();
  const cards = cardsBySale(rows, nowMs);
  const statusOf = (row) => passStatus(row, nowMs, cards.get(row.id));
  const active = rows.find((row) => statusOf(row) === "active") || null;
  const latest = rows[0] || null;
  const lead = active ? leadCard(cards.get(active.id) || []) : null;
  const ent = lead ? listEntitlements(payUserId).find((row) => row.cardId === lead.id) : null;
  const window = ent || active;
  const gate = window
    ? evaluatePassGate(
        { ...window, userId: payUserId },
        nowMs
      )
    : null;
  return {
    pay_user_id: payUserId,
    status: active ? "active" : latest ? statusOf(latest) : "none",
    valid_until: window?.validUntil || latest?.validUntil || null,
    remaining_counts:
      active?.remainingAtRedeem?.remaining ??
      latest?.remainingAtPay?.remaining ??
      null,
    usage_used: gate?.usage_used ?? 0,
    usage_pct: gate?.usage_pct ?? 0,
    pass_id: active?.id || latest?.id || null,
    gate,
  };
}

/** Live OPCPay SKUs an admin can map to a plan. Null when they cannot be read. */
export async function livePassOptions(client = createPassClient()) {
  if (!client) return null;
  try {
    return annotatePassProduct(await client.product()).charging_options.map((opt) => ({
      sku_id: opt.sku_id,
      display_name: opt.display_name,
      price: opt.price,
      quota_amount: opt.quota_amount,
    }));
  } catch {
    return null;
  }
}

/** The console operator named by a console request, else the New API admin. */
export function passActor(body, me) {
  const by = String(body?.by || "").trim().slice(0, 80);
  return by ? `console:${by}` : me?.username || String(me?.id || "admin");
}
