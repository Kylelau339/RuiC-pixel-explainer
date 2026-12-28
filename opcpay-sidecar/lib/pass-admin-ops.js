/**
 * Admin grant / pause / extend / revoke and reset-card register.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { dataDir } from "./env.js";
import { latestEntitlement, saveEntitlement, appendPassEvent } from "./pass-store.js";
import { readPassEngineConfig, planById, windowMs, appendPassAudit } from "./pass-engine-config.js";
import { resolvePayUserId } from "./session.js";
import { reflowQueuedCards } from "./pass-cards.js";

function resetPath() {
  return path.join(dataDir(), "pass-reset-cards.json");
}

function readResets() {
  try {
    return JSON.parse(fs.readFileSync(resetPath(), "utf8"));
  } catch {
    return { cards: [] };
  }
}

function writeResets(data) {
  fs.mkdirSync(path.dirname(resetPath()), { recursive: true });
  fs.writeFileSync(resetPath(), JSON.stringify(data, null, 2));
}

function utcMonth(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

export function registerResetCard({ owner, note, actor }) {
  const config = readPassEngineConfig();
  const ownerId = String(owner || "").trim();
  if (!ownerId) {
    const err = new Error("owner_required");
    err.status = 400;
    throw err;
  }
  const data = readResets();
  const month = utcMonth();
  const used = (data.cards || []).filter((card) => card.owner === ownerId && card.utc_month === month).length;
  const max = config.pool.reset_cards_per_owner_utc_month;
  if (used >= max) {
    const err = new Error("reset_card_limit");
    err.status = 409;
    err.body = { ok: false, error: "reset_card_limit", used, max, utc_month: month };
    throw err;
  }
  const card = {
    id: `reset_${randomUUID().slice(0, 8)}`,
    owner: ownerId,
    utc_month: month,
    note: String(note || "").slice(0, 200),
    cost_usd: config.reset_card_cost_usd,
    at: new Date().toISOString(),
  };
  data.cards = data.cards || [];
  data.cards.push(card);
  writeResets(data);
  appendPassAudit({ actor, action: "reset_card", owner: ownerId, id: card.id });
  return { ok: true, card, used: used + 1, max };
}

export function listResetCards() {
  return readResets().cards || [];
}

function requireUser(userId) {
  const id = resolvePayUserId(userId);
  if (!id) {
    const err = new Error("user_id_invalid");
    err.status = 400;
    throw err;
  }
  return id;
}

export function grantPass({ userId, planId, actor }) {
  const id = requireUser(userId);
  const config = readPassEngineConfig();
  const plan = planById(config, planId);
  if (!plan) {
    const err = new Error("plan_not_found");
    err.status = 404;
    throw err;
  }
  const ms = windowMs(plan.window);
  const now = Date.now();
  const ent = saveEntitlement({
    id: `passent_admin_${randomUUID().slice(0, 12)}`,
    userId: id,
    redeemKey: `admin_${randomUUID().slice(0, 12)}`,
    planId: plan.id,
    skuId: plan.sku_id,
    displayName: plan.name,
    validFrom: new Date(now).toISOString(),
    validUntil: new Date(now + ms).toISOString(),
    windowMs: ms,
    usageCap: 200,
    usageUsed: 0,
    paused: false,
    source: "admin_grant",
    createdAt: new Date(now).toISOString(),
  });
  reflowQueuedCards(id, now);
  appendPassEvent({ userId: id, kind: "admin_grant", planId: plan.id });
  appendPassAudit({ actor, action: "grant", userId: id, planId: plan.id });
  return { ok: true, entitlement: ent };
}

export function pausePass({ userId, paused, actor }) {
  const id = requireUser(userId);
  const ent = latestEntitlement(id);
  if (!ent) {
    const err = new Error("no_pass");
    err.status = 404;
    throw err;
  }
  if (ent.revoked) {
    const err = new Error("pass_revoked");
    err.status = 409;
    throw err;
  }
  const next = saveEntitlement({ ...ent, paused: paused !== false });
  appendPassAudit({ actor, action: next.paused ? "pause" : "resume", userId: id });
  return { ok: true, entitlement: next };
}

export function extendPass({ userId, hours, actor }) {
  const id = requireUser(userId);
  const ent = latestEntitlement(id);
  const add = Number(hours);
  if (!ent || ent.revoked || !(add > 0) || add > 24 * 366) {
    const err = new Error("extend_invalid");
    err.status = 400;
    throw err;
  }
  const until = Date.parse(ent.validUntil || "") || Date.now();
  const next = saveEntitlement({
    ...ent,
    validUntil: new Date(Math.max(until, Date.now()) + add * 3600 * 1000).toISOString(),
  });
  reflowQueuedCards(id);
  appendPassAudit({ actor, action: "extend", userId: id, hours: add });
  return { ok: true, entitlement: next };
}

export function revokePass({ userId, actor }) {
  const id = requireUser(userId);
  const ent = latestEntitlement(id);
  if (!ent) {
    const err = new Error("no_pass");
    err.status = 404;
    throw err;
  }
  const next = saveEntitlement({
    ...ent,
    validUntil: new Date().toISOString(),
    paused: true,
    revoked: true,
  });
  reflowQueuedCards(id);
  appendPassAudit({ actor, action: "revoke", userId: id });
  return { ok: true, entitlement: next };
}
