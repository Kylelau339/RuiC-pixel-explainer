/**
 * Pass-project purchase intents, redeem receipts, and entitlements.
 * Separate files from the Deep point ledger so a pass key can never settle Deep.
 */
import path from "node:path";
import { dataDir } from "./env.js";
import { readLedger as readJson, viewLedger, writeLedger as writeJson } from "./pass-ledger-file.js";

function intentsPath() {
  return path.join(dataDir(), "pass-intents.json");
}

function redeemsPath() {
  return path.join(dataDir(), "pass-redeems.json");
}

function entitlementsPath() {
  return path.join(dataDir(), "pass-entitlements.json");
}

function ordersPath() {
  return path.join(dataDir(), "pass-orders.json");
}

function ledgerPath() {
  return path.join(dataDir(), "passes.json");
}

function eventsPath() {
  return path.join(dataDir(), "pass-events.json");
}

function intentKey(userId, idempotencyKey) {
  return `${userId}::${idempotencyKey}`;
}

export function getPassIntent(userId, idempotencyKey) {
  const data = viewLedger(intentsPath(), { intents: {} });
  return data.intents?.[intentKey(userId, idempotencyKey)] || null;
}

export function savePassIntent(intent) {
  const data = readJson(intentsPath(), { intents: {} });
  data.intents = data.intents || {};
  const key = intentKey(intent.userId, intent.idempotencyKey);
  data.intents[key] = { ...(data.intents[key] || {}), ...intent };
  data.updatedAt = new Date().toISOString();
  writeJson(intentsPath(), data);
  return data.intents[key];
}

export function listUnsettledPassIntents(userId, { maxAgeMs } = {}) {
  const data = viewLedger(intentsPath(), { intents: {} });
  const now = Date.now();
  return Object.values(data.intents || {}).filter((intent) => {
    if (userId && intent.userId !== userId) return false;
    if (intent.paid || intent.kind === "redeem") return false;
    if (maxAgeMs && intent.createdAt) {
      const age = now - Date.parse(intent.createdAt);
      if (Number.isFinite(age) && age > maxAgeMs) return false;
    }
    return true;
  });
}

export function listAllUnsettledPassIntents({ maxAgeMs } = {}) {
  return listUnsettledPassIntents(null, { maxAgeMs });
}

/** Intents marked paid whose sale row never landed. */
export function listPaidPassIntentsMissingSale(userId) {
  const data = viewLedger(intentsPath(), { intents: {} });
  const paid = new Set(
    listPassLedger().filter((row) => row.paidAt).map((row) => intentKey(row.userId, row.purchaseKey))
  );
  return Object.values(data.intents || {}).filter((intent) => {
    if (!intent.paid || !intent.userId || !intent.idempotencyKey) return false;
    if (userId && intent.userId !== userId) return false;
    return !paid.has(intentKey(intent.userId, intent.idempotencyKey));
  });
}

export function getPassRedeem(userId, idempotencyKey) {
  const data = viewLedger(redeemsPath(), { redeems: {} });
  return data.redeems?.[intentKey(userId, idempotencyKey)] || null;
}

export function savePassRedeem(redeem) {
  const data = readJson(redeemsPath(), { redeems: {} });
  data.redeems = data.redeems || {};
  const key = intentKey(redeem.userId, redeem.idempotencyKey);
  data.redeems[key] = { ...(data.redeems[key] || {}), ...redeem };
  data.updatedAt = new Date().toISOString();
  writeJson(redeemsPath(), data);
  return data.redeems[key];
}

export function listEntitlements(userId) {
  const data = viewLedger(entitlementsPath(), { byUser: {} });
  const rows = data.byUser?.[userId];
  return Array.isArray(rows) ? rows.slice() : [];
}

export function getEntitlementByRedeemKey(userId, idempotencyKey) {
  return (
    listEntitlements(userId).find((row) => row.redeemKey === idempotencyKey) || null
  );
}

export function saveEntitlement(entitlement) {
  const data = readJson(entitlementsPath(), { byUser: {} });
  data.byUser = data.byUser || {};
  const rows = Array.isArray(data.byUser[entitlement.userId])
    ? data.byUser[entitlement.userId]
    : [];
  const idx = rows.findIndex(
    (row) =>
      row.id === entitlement.id || row.redeemKey === entitlement.redeemKey
  );
  if (idx >= 0) rows[idx] = { ...rows[idx], ...entitlement };
  else rows.push(entitlement);
  data.byUser[entitlement.userId] = rows;
  data.updatedAt = new Date().toISOString();
  writeJson(entitlementsPath(), data);
  return idx >= 0 ? rows[idx] : entitlement;
}

/**
 * The entitlement in force for a user. A queued card window stays out of
 * view until its own validFrom, so the running window keeps serving /v1.
 */
export function latestEntitlement(userId, nowMs = Date.now()) {
  const rows = listEntitlements(userId).filter((row) => {
    if (row.revoked) return false;
    if (row.queued && Date.parse(row.validFrom || "") > nowMs) return false;
    return true;
  });
  if (!rows.length) return null;
  return rows.reduce((best, row) => {
    if (!best) return row;
    return Date.parse(row.validUntil || 0) >= Date.parse(best.validUntil || 0)
      ? row
      : best;
  }, null);
}

export function appendPassOrder(order) {
  const data = readJson(ordersPath(), { orders: [] });
  const orders = Array.isArray(data.orders) ? data.orders : [];
  if (
    orders.some(
      (row) =>
        row.id === order.id ||
        (row.idempotencyKey &&
          row.idempotencyKey === order.idempotencyKey &&
          row.userId === order.userId)
    )
  ) {
    return orders.find(
      (row) =>
        row.id === order.id ||
        (row.idempotencyKey === order.idempotencyKey && row.userId === order.userId)
    );
  }
  orders.unshift(order);
  writeJson(ordersPath(), { orders, updatedAt: new Date().toISOString() });
  return order;
}

export function listPassOrders(userId) {
  const data = viewLedger(ordersPath(), { orders: [] });
  const orders = Array.isArray(data.orders) ? data.orders : [];
  return orders.filter((row) => row.userId === userId);
}

export function listPassLedger() {
  const data = viewLedger(ledgerPath(), { passes: [] });
  return Array.isArray(data.passes) ? data.passes.slice() : [];
}

export function getPassLedger(id) {
  return listPassLedger().find((row) => row.id === id) || null;
}

export function getPassLedgerByPurchase(userId, idempotencyKey) {
  return (
    listPassLedger().find(
      (row) => row.userId === userId && row.purchaseKey === idempotencyKey
    ) || null
  );
}

export function savePassLedger(record) {
  const data = readJson(ledgerPath(), { passes: [] });
  const passes = Array.isArray(data.passes) ? data.passes : [];
  const idx = passes.findIndex((row) => row.id === record.id);
  if (idx >= 0) {
    const prev = passes[idx];
    if (prev.userId && record.userId && prev.userId !== record.userId) {
      const err = new Error("pass_ledger_user_mismatch");
      err.code = "pass_ledger_user_mismatch";
      throw err;
    }
    passes[idx] = { ...prev, ...record, userId: prev.userId || record.userId };
  } else {
    passes.unshift(record);
  }
  writeJson(ledgerPath(), { passes, updatedAt: new Date().toISOString() });
  return idx >= 0 ? passes[idx] : record;
}

export function listPassEntitlementUsers() {
  const data = viewLedger(entitlementsPath(), { byUser: {} });
  return Object.keys(data.byUser || {});
}

function cardsPath() {
  return path.join(dataDir(), "pass-cards.json");
}

export function listPassCards(userId) {
  const data = viewLedger(cardsPath(), { cards: [] });
  const cards = Array.isArray(data.cards) ? data.cards : [];
  return userId ? cards.filter((card) => card.userId === userId) : cards.slice();
}

export function getPassCard(id) {
  return listPassCards().find((card) => card.id === id) || null;
}

/** Insert new cards only. An existing card id is never overwritten here. */
export function insertPassCards(cards) {
  if (!cards.length) return [];
  const data = readJson(cardsPath(), { cards: [] });
  const rows = Array.isArray(data.cards) ? data.cards : [];
  const known = new Set(rows.map((card) => card.id));
  const added = cards.filter((card) => !known.has(card.id));
  if (!added.length) return [];
  writeJson(cardsPath(), { cards: [...rows, ...added], updatedAt: new Date().toISOString() });
  return added;
}

export function updatePassCard(id, patch) {
  const data = readJson(cardsPath(), { cards: [] });
  const rows = Array.isArray(data.cards) ? data.cards : [];
  const idx = rows.findIndex((card) => card.id === id);
  if (idx < 0) return null;
  rows[idx] = { ...rows[idx], ...patch, id, userId: rows[idx].userId };
  writeJson(cardsPath(), { cards: rows, updatedAt: new Date().toISOString() });
  return rows[idx];
}

export function appendPassEvent(event) {
  const data = readJson(eventsPath(), { events: [] });
  const events = Array.isArray(data.events) ? data.events : [];
  events.unshift({
    id: event.id || `passevt_${Date.now()}_${events.length}`,
    at: event.at || new Date().toISOString(),
    ...event,
  });
  writeJson(eventsPath(), {
    events: events.slice(0, 2000),
    updatedAt: new Date().toISOString(),
  });
  return events[0];
}

export function listPassEvents({ passId, userId } = {}) {
  const data = viewLedger(eventsPath(), { events: [] });
  const events = Array.isArray(data.events) ? data.events : [];
  return events.filter((row) => {
    if (passId && row.passId !== passId) return false;
    if (userId && row.userId !== userId) return false;
    return true;
  });
}

/** Drop abandoned unpaid checkouts that are older than the retention window. */
export function prunePassStore(nowMs = Date.now(), keepMs = 30 * 24 * 60 * 60 * 1000) {
  const cutoff = nowMs - keepMs;
  const old = (iso) => {
    const at = Date.parse(iso || "");
    return Number.isFinite(at) && at < cutoff;
  };
  let removed = 0;
  const intents = readJson(intentsPath(), { intents: {} });
  for (const [key, intent] of Object.entries(intents.intents || {})) {
    if (intent?.paid || intent?.lastTransaction?.status === "PAID" || !old(intent?.createdAt)) continue;
    if (getPassLedgerByPurchase(intent.userId, intent.idempotencyKey)?.paidAt) continue;
    delete intents.intents[key];
    removed += 1;
  }
  if (removed) writeJson(intentsPath(), intents);
  const ledger = readJson(ledgerPath(), { passes: [] });
  const passes = Array.isArray(ledger.passes) ? ledger.passes : [];
  const kept = passes.filter((row) => row.paidAt || row.redeemedAt || !old(row.createdAt));
  if (kept.length !== passes.length) {
    removed += passes.length - kept.length;
    writeJson(ledgerPath(), { passes: kept, updatedAt: new Date(nowMs).toISOString() });
  }
  return removed;
}
