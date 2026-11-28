/**
 * Server entitlements for 命中換存 3 日免計卡.
 * Data: CD_PAY_DATA_DIR/free-cards.json (VPS: /opt/cachedeep/opcpay-sidecar/data).
 *
 * Record: { id, inviterUserId, inviteeUserId, status, grantedAt, claimBy,
 *           activatedAt, endsAt, rewardType }
 * status: held | active | used | expired
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { dataDir } from "./env.js";
import {
  readInviteProgram,
  REWARD_CACHE_HIT_FREE_3D,
  REWARD_REBATE_5,
} from "./invite-program.js";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function cardsPath() {
  return path.join(dataDir(), "free-cards.json");
}

function readStore() {
  try {
    if (!fs.existsSync(cardsPath())) {
      return { cards: [], rebates: [], grants: {}, rebatesApplied: {}, updatedAt: null };
    }
    const raw = JSON.parse(fs.readFileSync(cardsPath(), "utf8"));
    return {
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      rebates: Array.isArray(raw.rebates) ? raw.rebates : [],
      grants: raw.grants && typeof raw.grants === "object" ? raw.grants : {},
      rebatesApplied:
        raw.rebatesApplied && typeof raw.rebatesApplied === "object"
          ? raw.rebatesApplied
          : {},
      updatedAt: raw.updatedAt || null,
    };
  } catch {
    return { cards: [], rebates: [], grants: {}, rebatesApplied: {}, updatedAt: null };
  }
}

function writeStore(store) {
  ensureDir(path.dirname(cardsPath()));
  const next = {
    ...store,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${cardsPath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, cardsPath());
  return next;
}

/** Normalize pay session id / numeric New API id → string New API user id. */
export function toNewApiUserId(payOrApiId) {
  const raw = String(payOrApiId ?? "").trim();
  if (/^\d+$/.test(raw)) return raw;
  const m = /^cd_uid_(\d+)$/i.exec(raw);
  if (m) return m[1];
  return null;
}

function daysFrom(iso, days) {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + Number(days));
  return d.toISOString();
}

function grantKey(inviteeUserId) {
  return `invite-card:${inviteeUserId}`;
}

/** Lookup idempotent grant record for an invitee (if any). */
export function grantForInvitee(inviteeUserId) {
  const id = toNewApiUserId(inviteeUserId);
  if (!id) return null;
  const store = readStore();
  return store.grants[grantKey(id)] || null;
}

/**
 * Expire held cards past claimBy; mark active cards past endsAt as used.
 * Mutates store in memory; caller writes.
 */
export function refreshCardStatuses(store, now = new Date()) {
  const t = now.getTime();
  for (const card of store.cards) {
    if (card.status === "held" && card.claimBy && new Date(card.claimBy).getTime() < t) {
      card.status = "expired";
    }
    if (card.status === "active" && card.endsAt && new Date(card.endsAt).getTime() < t) {
      card.status = "used";
    }
  }
  return store;
}

/**
 * Grant reward to inviter when invitee's cumulative **paid** top-up first
 * crosses threshold. Idempotent via grants[`invite-card:<inviteeId>`].
 * When `requireCross` is true (API-118/119 ship), only grants if
 * paidBeforeDeep < threshold ≤ paidAfterDeep — no legacy backfill.
 *
 * @param {{
 *   inviteeUserId: string|number,
 *   inviterUserId: string|number|null,
 *   cumulativeDeep: number,
 *   paidBeforeDeep?: number,
 *   paidAfterDeep?: number,
 *   requireCross?: boolean,
 *   deepThisTopup?: number,
 *   program?: object,
 * }} opts
 */
export function grantOnFirstTopup(opts) {
  const program = opts.program || readInviteProgram();
  const inviteeUserId = toNewApiUserId(opts.inviteeUserId);
  if (!inviteeUserId) {
    return { ok: false, error: "invalid_invitee" };
  }
  // Kyle D3 / API-201: no new invite-card grants unless explicitly enabled
  if (program.hitCardEnabled !== true) {
    return {
      ok: false,
      error: "hit_card_disabled",
      code: "INVITE_HIT_CARD_DISABLED",
      inviteeUserId,
    };
  }
  const inviterUserId = toNewApiUserId(opts.inviterUserId);
  if (!inviterUserId || inviterUserId === inviteeUserId) {
    return { ok: false, error: "no_inviter", inviteeUserId };
  }

  const threshold = Number(program.minTopupDeep) || 50;
  const cumulative =
    opts.paidAfterDeep != null
      ? Number(opts.paidAfterDeep) || 0
      : Number(opts.cumulativeDeep) || 0;
  if (cumulative < threshold) {
    return {
      ok: false,
      error: "below_threshold",
      cumulativeDeep: cumulative,
      minTopupDeep: threshold,
    };
  }

  const key = grantKey(inviteeUserId);
  const store = refreshCardStatuses(readStore());
  if (store.grants[key]) {
    return {
      ok: true,
      already: true,
      grant: store.grants[key],
      card: store.cards.find((c) => c.id === store.grants[key].cardId) || null,
      rebate: store.rebates.find((r) => r.id === store.grants[key].rebateId) || null,
    };
  }

  // No backfill: skip if already over threshold before this settle.
  if (opts.requireCross) {
    const before =
      opts.paidBeforeDeep != null
        ? Number(opts.paidBeforeDeep) || 0
        : cumulative - (Number(opts.deepThisTopup) || 0);
    if (!(before < threshold && cumulative >= threshold)) {
      return {
        ok: false,
        error: "not_crossing",
        paidBeforeDeep: before,
        paidAfterDeep: cumulative,
        minTopupDeep: threshold,
      };
    }
  }

  const rewardType =
    program.activeType === REWARD_REBATE_5
      ? REWARD_REBATE_5
      : REWARD_CACHE_HIT_FREE_3D;
  const now = new Date().toISOString();

  if (rewardType === REWARD_REBATE_5) {
    const deepThis = Number(opts.deepThisTopup) || 0;
    const rebateDeep =
      Math.round(
        ((deepThis > 0 ? deepThis : threshold) *
          (Number(program.rebatePercent) || 5)) /
          100 *
          100
      ) / 100;
    const rebate = {
      id: `rebate_${randomUUID().slice(0, 12)}`,
      inviterUserId,
      inviteeUserId,
      rewardType,
      grantedAt: now,
      rebateDeep,
      rebatePercent: Number(program.rebatePercent) || 5,
      status: "granted",
    };
    store.rebates.unshift(rebate);
    store.grants[key] = {
      at: now,
      rewardType,
      rebateId: rebate.id,
      inviteeUserId,
      inviterUserId,
    };
    writeStore(store);
    return { ok: true, already: false, rebate, grant: store.grants[key] };
  }

  const card = {
    id: `fc_${randomUUID().slice(0, 12)}`,
    inviterUserId,
    inviteeUserId,
    status: "held",
    grantedAt: now,
    claimBy: daysFrom(now, program.unusedExpiresDays || 180),
    activatedAt: null,
    endsAt: null,
    rewardType: REWARD_CACHE_HIT_FREE_3D,
  };
  store.cards.unshift(card);
  store.grants[key] = {
    at: now,
    rewardType: REWARD_CACHE_HIT_FREE_3D,
    cardId: card.id,
    inviteeUserId,
    inviterUserId,
  };
  writeStore(store);
  return { ok: true, already: false, card, grant: store.grants[key] };
}

/** Cards owned by inviter (New API id or pay session id). */
export function listForUser(userId) {
  const apiId = toNewApiUserId(userId);
  if (!apiId) return [];
  const store = refreshCardStatuses(readStore());
  writeStore(store); // persist expiry transitions
  return store.cards.filter((c) => String(c.inviterUserId) === apiId);
}

export function listRebatesForUser(userId) {
  const apiId = toNewApiUserId(userId);
  if (!apiId) return [];
  const store = readStore();
  return store.rebates.filter((r) => String(r.inviterUserId) === apiId);
}

export function getCard(cardId) {
  const store = refreshCardStatuses(readStore());
  return store.cards.find((c) => c.id === cardId) || null;
}

/**
 * Activate a held card for the owner. Sets active window of N days.
 */
export function activate(cardId, userId) {
  const apiId = toNewApiUserId(userId);
  if (!apiId) return { ok: false, error: "invalid_user" };
  const program = readInviteProgram();
  const store = refreshCardStatuses(readStore());
  const card = store.cards.find((c) => c.id === cardId);
  if (!card) return { ok: false, error: "not_found" };
  if (String(card.inviterUserId) !== apiId) {
    return { ok: false, error: "forbidden" };
  }
  if (card.status === "expired") {
    return { ok: false, error: "expired", card };
  }
  if (card.status === "used") {
    return { ok: false, error: "used", card };
  }
  if (card.status === "active") {
    return { ok: true, already: true, card };
  }
  if (card.status !== "held") {
    return { ok: false, error: "invalid_status", card };
  }
  if (card.claimBy && new Date(card.claimBy).getTime() < Date.now()) {
    card.status = "expired";
    writeStore(store);
    return { ok: false, error: "expired", card };
  }
  const now = new Date().toISOString();
  card.status = "active";
  card.activatedAt = now;
  card.endsAt = daysFrom(now, program.activeWindowDays || 3);
  writeStore(store);
  return { ok: true, already: false, card };
}

/** Active windows for post-credit job. */
export function listActiveWindows(now = new Date()) {
  const store = refreshCardStatuses(readStore(), now);
  writeStore(store);
  return store.cards.filter((c) => c.status === "active");
}

/** Mark expired active windows as used (also done in refresh). */
export function markUsedIfEnded(cardId) {
  const store = refreshCardStatuses(readStore());
  const card = store.cards.find((c) => c.id === cardId);
  if (!card) return null;
  writeStore(store);
  return card;
}

/**
 * Idempotent rebate ledger for post-credit (per consume log id).
 * Pass `force: true` to overwrite (e.g. pending → credited).
 * @returns {{ already: boolean, entry?: object }}
 */
export function markRebateApplied(logId, entry = {}) {
  const store = readStore();
  const key = String(logId);
  const force = Boolean(entry.force || entry.storeForce);
  if (store.rebatesApplied[key] && !force) {
    return { already: true, entry: store.rebatesApplied[key] };
  }
  const { force: _f, storeForce: _s, ...rest } = entry;
  store.rebatesApplied[key] = {
    ...(store.rebatesApplied[key] || {}),
    ...rest,
    at: new Date().toISOString(),
  };
  writeStore(store);
  return { already: false, entry: store.rebatesApplied[key] };
}

export function getRebateApplied(logId) {
  const store = readStore();
  return store.rebatesApplied[String(logId)] || null;
}

export function wasRebateApplied(logId) {
  return Boolean(getRebateApplied(logId));
}

/** Full rebate ledger map (logId → entry) for Admin forgone rollup. */
export function listRebatesApplied() {
  const store = readStore();
  return { ...(store.rebatesApplied || {}) };
}

/**
 * True if user currently has an active free-card window (for console 免計 chip).
 */
export function userHasActiveCard(userId, now = new Date()) {
  const apiId = toNewApiUserId(userId);
  if (!apiId) return false;
  const store = refreshCardStatuses(readStore(), now);
  return store.cards.some(
    (c) =>
      String(c.inviterUserId) === apiId &&
      c.status === "active" &&
      c.endsAt &&
      new Date(c.endsAt).getTime() > now.getTime()
  );
}

export function publicCard(card) {
  if (!card) return null;
  return {
    id: card.id,
    inviterUserId: card.inviterUserId,
    inviteeUserId: card.inviteeUserId,
    status: card.status,
    grantedAt: card.grantedAt,
    claimBy: card.claimBy,
    activatedAt: card.activatedAt,
    endsAt: card.endsAt,
    rewardType: card.rewardType,
  };
}

/** New API: 1 Deep = 50_000 quota (QUOTA_PER_USD * 0.1). */
const QUOTA_PER_DEEP = 50000;

/**
 * Deep the inviter has earned from one invitee (rebate Deep + free-card rebates).
 * 命中卡 itself is not Deep — card status is returned separately.
 *
 * @param {string|number} inviteeUserId
 * @returns {{
 *   earnedDeep: number,
 *   rebateDeep: number,
 *   cardRebateDeep: number,
 *   rewardType: string|null,
 *   cardId: string|null,
 *   cardStatus: string|null,
 *   rewarded: boolean,
 * }}
 */
export function earningsFromInvitee(inviteeUserId) {
  const id = toNewApiUserId(inviteeUserId);
  const empty = {
    earnedDeep: 0,
    rebateDeep: 0,
    cardRebateDeep: 0,
    rewardType: null,
    cardId: null,
    cardStatus: null,
    rewarded: false,
  };
  if (!id) return empty;
  const store = refreshCardStatuses(readStore());
  const grant = store.grants[grantKey(id)];
  if (!grant) return empty;

  let rebateDeep = 0;
  let cardRebateDeep = 0;
  let cardId = grant.cardId || null;
  let cardStatus = null;

  if (grant.rebateId) {
    const rebate = store.rebates.find((r) => r.id === grant.rebateId);
    rebateDeep = Number(rebate?.rebateDeep) || 0;
  }
  if (cardId) {
    const card = store.cards.find((c) => c.id === cardId);
    cardStatus = card?.status || null;
    for (const entry of Object.values(store.rebatesApplied || {})) {
      if (!entry || entry.status !== "credited") continue;
      if (String(entry.cardId || "") !== String(cardId)) continue;
      const q = Number(entry.hitQuota) || 0;
      if (q > 0) cardRebateDeep += q / QUOTA_PER_DEEP;
    }
    cardRebateDeep = Math.round((cardRebateDeep + Number.EPSILON) * 100) / 100;
  }

  const earnedDeep =
    Math.round((rebateDeep + cardRebateDeep + Number.EPSILON) * 100) / 100;
  return {
    earnedDeep,
    rebateDeep,
    cardRebateDeep,
    rewardType: grant.rewardType || null,
    cardId,
    cardStatus,
    rewarded: true,
  };
}

function emptyEarnings() {
  return {
    earnedDeep: 0,
    rebateDeep: 0,
    cardRebateDeep: 0,
    rewardType: null,
    cardId: null,
    cardStatus: null,
    rewarded: false,
  };
}

/**
 * Sum invite earnings for an inviter across invitee ids.
 * @param {string|number} inviterUserId
 * @param {Array<string|number>} inviteeIds
 */
export function inviteEarningsSummary(inviterUserId, inviteeIds = []) {
  const apiId = toNewApiUserId(inviterUserId);
  const store = readStore();
  let totalEarnedDeep = 0;
  let cardsHeld = 0;
  let cardsActive = 0;
  let cardsUsed = 0;
  const byInvitee = {};
  for (const raw of inviteeIds) {
    const id = toNewApiUserId(raw) || String(raw || "").trim();
    if (!id) continue;
    const g = store.grants[grantKey(id)];
    if (g && apiId && String(g.inviterUserId) !== apiId) {
      byInvitee[id] = emptyEarnings();
      continue;
    }
    const row = earningsFromInvitee(id);
    if (row.rewarded) {
      if (row.cardStatus === "held") cardsHeld += 1;
      else if (row.cardStatus === "active") cardsActive += 1;
      else if (row.cardStatus === "used") cardsUsed += 1;
      totalEarnedDeep += row.earnedDeep;
    }
    byInvitee[id] = row;
  }
  totalEarnedDeep =
    Math.round((totalEarnedDeep + Number.EPSILON) * 100) / 100;
  return {
    totalEarnedDeep,
    cardsHeld,
    cardsActive,
    cardsUsed,
    byInvitee,
  };
}
