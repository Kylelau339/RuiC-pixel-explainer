/**
 * Recurring invite top-up commission ledger (SQLite, atomic, micro-Deep precision).
 * File: <dataDir>/invite-commission.db (override: CD_INVITE_COMMISSION_DB).
 *
 * Units: 1 Deep = 10,000 microDeep (integer arithmetic, zero float drift).
 * Reference USD display: 1 Deep = $0.10 ledger face value.
 * Privacy: inviter-facing lists never expose invitee email, raw ID, IP, or device hash.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "./env.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep, isPreflightCreditError } from "./newapi.js";
import { readInviteLadderStore } from "./invite-ladder-store.js";
import { readInviteProgram, REWARD_REBATE_COMMISSION } from "./invite-program.js";

export const MICRO_PER_DEEP = 10_000;
export const USD_PER_DEEP = 0.1;
export const PASS_CNY_PER_DEEP = 0.66;

const cachedDbs = new Map();

export function inviteCommissionDbPath() {
  return (
    process.env.CD_INVITE_COMMISSION_DB ||
    path.join(dataDir(), "invite-commission.db")
  );
}

export function deepToMicro(deep) {
  const n = Number(deep);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * MICRO_PER_DEEP);
}

export function microToDeep(micro, decimals = 2) {
  const n = Number(micro) || 0;
  const f = 10 ** decimals;
  return Math.round((n / MICRO_PER_DEEP) * f) / f;
}

export function microToUsd(micro, decimals = 2) {
  const n = Number(micro) || 0;
  const f = 10 ** decimals;
  return Math.round(((n / MICRO_PER_DEEP) * USD_PER_DEEP) * f) / f;
}

export function anonFriendTag(inviterId, inviteeId) {
  const salt = process.env.CD_INVITE_TAG_SALT || "cd-invite-friend-v1";
  const h = createHash("sha256")
    .update(`${salt}:${String(inviterId)}:${String(inviteeId)}`)
    .digest("hex")
    .slice(0, 4)
    .toUpperCase();
  return `好友 #${h}`;
}

export function openInviteCommissionDb(filePath = inviteCommissionDbPath()) {
  const resolved = path.resolve(filePath);
  const existing = cachedDbs.get(resolved);
  if (existing) return existing;
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const db = new DatabaseSync(resolved);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS invite_commissions (
      id TEXT PRIMARY KEY,
      inviter_id TEXT NOT NULL,
      invitee_id TEXT NOT NULL,
      source_order_id TEXT NOT NULL UNIQUE,
      source_kind TEXT NOT NULL DEFAULT 'topup',
      gross_micro INTEGER NOT NULL,
      rebate_percent REAL NOT NULL,
      commission_micro INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      available_at INTEGER NOT NULL,
      claim_id TEXT,
      note TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ic_inviter_status
      ON invite_commissions(inviter_id, status, available_at);
    CREATE INDEX IF NOT EXISTS idx_ic_inviter_invitee
      ON invite_commissions(inviter_id, invitee_id, status);
    CREATE TABLE IF NOT EXISTS invite_claims (
      id TEXT PRIMARY KEY,
      inviter_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      amount_micro INTEGER NOT NULL,
      commission_count INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_flight',
      newapi_note TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_icl_inviter
      ON invite_claims(inviter_id, created_at DESC);
  `);
  cachedDbs.set(resolved, db);
  return db;
}

export function closeInviteCommissionDbs() {
  for (const db of cachedDbs.values()) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
  cachedDbs.clear();
}

function getBoundRelationsForInviter(inviterId, ladderStore = readInviteLadderStore()) {
  const id = String(inviterId || "");
  const out = [];
  for (const [inviteeKey, rel] of Object.entries(ladderStore.relations || {})) {
    if (!rel) continue;
    const status = String(rel.status || "");
    if (status !== "active" && status !== "bound") continue;
    if (String(rel.inviter_id) !== id) continue;
    out.push({
      invitee_id: String(rel.invitee_id || inviteeKey),
      status,
      bound_at: rel.created_at || rel.bound_at || null,
    });
  }
  return out;
}

/**
 * Record an idempotent commission entry for a settled paid order.
 * Excludes self-invites, invalid amounts, bonus/free rows, duration expiry, and per-invitee caps.
 */
export function recordCommissionForOrder(opts = {}) {
  const program = opts.program || readInviteProgram();
  if (program.activeType !== REWARD_REBATE_COMMISSION && !opts.force) {
    return { ok: false, skipped: true, reason: "mode_inactive" };
  }
  if (program.rewardsEnabled === false && !opts.force) {
    return { ok: false, skipped: true, reason: "rewards_disabled" };
  }

  const sourceKind = opts.sourceKind === "pass" ? "pass" : "topup";
  if (sourceKind === "pass" && program.rebateIncludePasses === false) {
    return { ok: false, skipped: true, reason: "passes_excluded" };
  }

  const inviterId = toNewApiUserId(opts.inviterId) || String(opts.inviterId || "").trim();
  const inviteeId = toNewApiUserId(opts.inviteeId) || String(opts.inviteeId || "").trim();
  if (!inviterId || !inviteeId || inviterId === inviteeId) {
    return { ok: false, skipped: true, reason: "invalid_parties" };
  }

  const orderId = String(opts.orderId || "").trim().slice(0, 128);
  if (!orderId) {
    return { ok: false, skipped: true, reason: "missing_order_id" };
  }

  const percent = Number(opts.rebatePercent ?? program.rebatePercent);
  if (!Number.isFinite(percent) || percent <= 0) {
    return { ok: false, skipped: true, reason: "zero_rate" };
  }

  const baseDeep =
    sourceKind === "pass" && opts.baseDeep == null && Number(opts.grossCny) > 0
      ? Number(opts.grossCny) / PASS_CNY_PER_DEEP
      : Number(opts.baseDeep);
  const grossMicro = deepToMicro(baseDeep);
  if (grossMicro <= 0) {
    return { ok: false, skipped: true, reason: "zero_amount" };
  }

  const nowMs = Number(opts.nowMs) || Date.now();

  // Duration window check (relative to relation bind timestamp when > 0)
  const durationDays = Number(program.rebateDurationDays) || 0;
  if (durationDays > 0 && opts.boundAt) {
    const boundMs = Date.parse(opts.boundAt);
    if (Number.isFinite(boundMs) && nowMs - boundMs > durationDays * 86_400_000) {
      return { ok: false, skipped: true, reason: "duration_expired" };
    }
  }

  const db = opts.db || openInviteCommissionDb(opts.dbPath);

  const existing = db
    .prepare("SELECT * FROM invite_commissions WHERE source_order_id = ?")
    .get(orderId);
  if (existing) {
    return {
      ok: true,
      already: true,
      commission: formatCommissionRow(existing),
    };
  }

  // Round to nearest 0.01 Deep (100 microDeep) only when >= 0.0001; keep micro precision for sub-cent fairness
  let commissionMicro = Math.round((grossMicro * percent) / 100);
  if (commissionMicro <= 0) {
    return { ok: false, skipped: true, reason: "below_precision" };
  }

  // Optional per-invitee lifetime cap
  const capDeep = Number(program.rebateCapPerInviteeDeep) || 0;
  if (capDeep > 0) {
    const capMicro = deepToMicro(capDeep);
    const used = db
      .prepare(
        "SELECT COALESCE(SUM(commission_micro), 0) AS total FROM invite_commissions WHERE inviter_id = ? AND invitee_id = ? AND status NOT IN ('reversed')"
      )
      .get(inviterId, inviteeId).total;
    const left = Math.max(0, capMicro - Number(used || 0));
    if (left <= 0) {
      return { ok: false, skipped: true, reason: "invitee_cap_reached" };
    }
    if (commissionMicro > left) commissionMicro = left;
  }

  const holdHours = Math.max(0, Number(program.rebateHoldHours) || 0);
  const availableAt = nowMs + Math.round(holdHours * 3_600_000);
  const id = `ic_${randomUUID().slice(0, 12)}`;
  const note = String(opts.note || `${sourceKind}:${percent}%`).slice(0, 160);

  const info = db
    .prepare(
      `INSERT OR IGNORE INTO invite_commissions
       (id, inviter_id, invitee_id, source_order_id, source_kind, gross_micro, rebate_percent, commission_micro, status, available_at, claim_id, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?, ?, ?)`
    )
    .run(
      id,
      inviterId,
      inviteeId,
      orderId,
      sourceKind,
      grossMicro,
      percent,
      commissionMicro,
      availableAt,
      note,
      nowMs,
      nowMs
    );

  const row = db
    .prepare("SELECT * FROM invite_commissions WHERE source_order_id = ?")
    .get(orderId);
  return {
    ok: true,
    already: info.changes === 0,
    commission: formatCommissionRow(row),
  };
}

function formatCommissionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    inviter_id: row.inviter_id,
    invitee_id: row.invitee_id,
    source_order_id: row.source_order_id,
    source_kind: row.source_kind,
    gross_deep: microToDeep(row.gross_micro, 2),
    gross_usd: microToUsd(row.gross_micro, 2),
    rebate_percent: Number(row.rebate_percent),
    commission_deep: microToDeep(row.commission_micro, 4),
    commission_usd: microToUsd(row.commission_micro, 4),
    commission_micro: Number(row.commission_micro),
    status: row.status,
    available_at: new Date(Number(row.available_at)).toISOString(),
    claim_id: row.claim_id || null,
    note: row.note || "",
    created_at: new Date(Number(row.created_at)).toISOString(),
  };
}

/**
 * Reverse commission on refund or admin clawback.
 * Pending rows become 'reversed'. Already-claimed rows become 'clawback_needed'.
 */
export function reverseCommissionByOrder(orderId, reason = "refund", opts = {}) {
  const key = String(orderId || "").trim();
  if (!key) return { ok: false, error: "missing_order_id" };
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const nowMs = Number(opts.nowMs) || Date.now();
  const row = db
    .prepare("SELECT * FROM invite_commissions WHERE source_order_id = ?")
    .get(key);
  if (!row) return { ok: false, error: "not_found" };
  return reverseRow(db, row, reason, nowMs);
}

export function reverseCommissionById(id, reason = "admin_reverse", opts = {}) {
  const key = String(id || "").trim();
  if (!key) return { ok: false, error: "missing_id" };
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const nowMs = Number(opts.nowMs) || Date.now();
  const row = db
    .prepare("SELECT * FROM invite_commissions WHERE id = ?")
    .get(key);
  if (!row) return { ok: false, error: "not_found" };
  return reverseRow(db, row, reason, nowMs);
}

function reverseRow(db, row, reason, nowMs) {
  if (row.status === "reversed" || row.status === "clawback_needed") {
    return { ok: true, already: true, status: row.status, commission: formatCommissionRow(row) };
  }
  const nextStatus = row.status === "claimed" || row.status === "claiming" ? "clawback_needed" : "reversed";
  const note = `${row.note ? `${row.note} | ` : ""}${nextStatus}:${String(reason).slice(0, 80)}`.slice(0, 200);
  db.prepare(
    "UPDATE invite_commissions SET status = ?, note = ?, updated_at = ? WHERE id = ?"
  ).run(nextStatus, note, nowMs, row.id);
  const updated = db.prepare("SELECT * FROM invite_commissions WHERE id = ?").get(row.id);
  return { ok: true, already: false, status: nextStatus, commission: formatCommissionRow(updated) };
}

/**
 * Aggregated commission summary for console /overview card & /invite page.
 */
export function getCommissionSummary(inviterId, opts = {}) {
  const id = toNewApiUserId(inviterId) || String(inviterId || "").trim();
  const program = opts.program || readInviteProgram();
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const nowMs = Number(opts.nowMs) || Date.now();

  const agg = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'pending' AND available_at <= ? THEN commission_micro ELSE 0 END), 0) AS pending_micro,
        COALESCE(SUM(CASE WHEN status = 'pending' AND available_at > ? THEN commission_micro ELSE 0 END), 0) AS holding_micro,
        COALESCE(SUM(CASE WHEN status = 'claiming' THEN commission_micro ELSE 0 END), 0) AS claiming_micro,
        COALESCE(SUM(CASE WHEN status = 'claimed' THEN commission_micro ELSE 0 END), 0) AS claimed_micro,
        COALESCE(SUM(CASE WHEN status IN ('pending','claiming','claimed') THEN commission_micro ELSE 0 END), 0) AS lifetime_micro,
        COUNT(DISTINCT CASE WHEN status IN ('pending','claiming','claimed') THEN invitee_id END) AS paid_invitees_from_db
       FROM invite_commissions
       WHERE inviter_id = ?`
    )
    .get(nowMs, nowMs, id);

  const boundRels = getBoundRelationsForInviter(id, opts.ladderStore);
  const uniqueInvitees = new Set(boundRels.map((r) => r.invitee_id));
  const dbPaidRows = db
    .prepare(
      "SELECT DISTINCT invitee_id FROM invite_commissions WHERE inviter_id = ? AND status IN ('pending','claiming','claimed')"
    )
    .all(id);
  for (const r of dbPaidRows) uniqueInvitees.add(String(r.invitee_id));

  const pendingMicro = Number(agg.pending_micro || 0);
  const holdingMicro = Number(agg.holding_micro || 0);
  const claimingMicro = Number(agg.claiming_micro || 0);
  const claimedMicro = Number(agg.claimed_micro || 0);
  const lifetimeMicro = Number(agg.lifetime_micro || 0);
  const minClaimDeep = Number(program.rebateMinClaimDeep) || 0.01;
  const minClaimMicro = deepToMicro(minClaimDeep);

  return {
    pending_deep: microToDeep(pendingMicro, 2),
    pending_usd: microToUsd(pendingMicro, 2),
    pending_micro: pendingMicro,
    holding_deep: microToDeep(holdingMicro, 2),
    holding_usd: microToUsd(holdingMicro, 2),
    claiming_deep: microToDeep(claimingMicro, 2),
    claimed_deep: microToDeep(claimedMicro, 2),
    claimed_usd: microToUsd(claimedMicro, 2),
    lifetime_deep: microToDeep(lifetimeMicro, 2),
    lifetime_usd: microToUsd(lifetimeMicro, 2),
    invited_count: uniqueInvitees.size,
    paid_invited_count: Number(agg.paid_invitees_from_db || 0),
    rebate_percent: Number(program.rebatePercent) || 5,
    min_claim_deep: minClaimDeep,
    hold_hours: Math.max(0, Number(program.rebateHoldHours) || 0),
    include_passes: program.rebateIncludePasses !== false,
    invitee_bonus_deep: Math.max(0, Number(program.rebateInviteeBonusDeep) || 0),
    can_claim: pendingMicro >= minClaimMicro && minClaimMicro > 0,
  };
}

/** Public inviter-safe commission ledger (strict allowlist — no email/raw IDs). */
export function listCommissionEvents(inviterId, opts = {}) {
  const id = toNewApiUserId(inviterId) || String(inviterId || "").trim();
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const limit = Math.min(50, Math.max(1, Number(opts.limit) || 20));
  const offset = Math.max(0, Number(opts.offset) || 0);
  const nowMs = Number(opts.nowMs) || Date.now();

  const total = db
    .prepare("SELECT COUNT(*) AS n FROM invite_commissions WHERE inviter_id = ?")
    .get(id).n;
  const rows = db
    .prepare(
      "SELECT * FROM invite_commissions WHERE inviter_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
    )
    .all(id, limit, offset);

  return {
    total: Number(total || 0),
    items: rows.map((r) => {
      let displayStatus = r.status;
      if (r.status === "pending" && Number(r.available_at) > nowMs) displayStatus = "holding";
      return {
        id: r.id,
        friend_label: anonFriendTag(id, r.invitee_id),
        source_kind: r.source_kind,
        gross_deep: microToDeep(r.gross_micro, 2),
        gross_usd: microToUsd(r.gross_micro, 2),
        rebate_percent: Number(r.rebate_percent),
        commission_deep: microToDeep(r.commission_micro, 2),
        commission_usd: microToUsd(r.commission_micro, 2),
        status: displayStatus,
        available_at: new Date(Number(r.available_at)).toISOString(),
        created_at: new Date(Number(r.created_at)).toISOString(),
      };
    }),
  };
}

/** Public inviter-safe friend list (strict allowlist — no email/raw IDs). */
export function listInvitedFriends(inviterId, opts = {}) {
  const id = toNewApiUserId(inviterId) || String(inviterId || "").trim();
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const limit = Math.min(50, Math.max(1, Number(opts.limit) || 20));
  const offset = Math.max(0, Number(opts.offset) || 0);

  const boundRels = getBoundRelationsForInviter(id, opts.ladderStore);
  const byInvitee = new Map();
  for (const r of boundRels) {
    byInvitee.set(r.invitee_id, {
      invitee_id: r.invitee_id,
      bound_at: r.bound_at,
      order_count: 0,
      commission_micro: 0,
      paid: false,
    });
  }

  const stats = db
    .prepare(
      `SELECT invitee_id,
              COUNT(*) AS order_count,
              COALESCE(SUM(CASE WHEN status IN ('pending','claiming','claimed') THEN commission_micro ELSE 0 END), 0) AS commission_micro,
              MIN(created_at) AS first_order_at
       FROM invite_commissions
       WHERE inviter_id = ? AND status IN ('pending','claiming','claimed')
       GROUP BY invitee_id`
    )
    .all(id);

  for (const s of stats) {
    const key = String(s.invitee_id);
    const cur = byInvitee.get(key) || {
      invitee_id: key,
      bound_at: new Date(Number(s.first_order_at)).toISOString(),
      order_count: 0,
      commission_micro: 0,
      paid: false,
    };
    cur.order_count = Number(s.order_count || 0);
    cur.commission_micro = Number(s.commission_micro || 0);
    cur.paid = cur.order_count > 0;
    byInvitee.set(key, cur);
  }

  const all = [...byInvitee.values()].sort((a, b) => {
    const ta = a.bound_at ? Date.parse(a.bound_at) : 0;
    const tb = b.bound_at ? Date.parse(b.bound_at) : 0;
    return tb - ta;
  });

  return {
    total: all.length,
    items: all.slice(offset, offset + limit).map((f) => ({
      friend_label: anonFriendTag(id, f.invitee_id),
      bound_at: f.bound_at || null,
      status: f.paid ? "paid" : "bound",
      order_count: f.order_count,
      commission_deep: microToDeep(f.commission_micro, 2),
      commission_usd: microToUsd(f.commission_micro, 2),
    })),
  };
}

/**
 * Atomically transfer all mature pending commissions into the inviter's Deep balance.
 * Double-click safe via unique idempotencyKey + SQLite IMMEDIATE claiming lock.
 */
export async function claimPendingCommissions(opts = {}, deps = {}) {
  const inviterId = toNewApiUserId(opts.inviterId) || String(opts.inviterId || "").trim();
  const idempotencyKey = String(opts.idempotencyKey || "").trim().slice(0, 128);
  if (!inviterId) return { ok: false, http: 400, error: "invalid_user" };
  if (!idempotencyKey) return { ok: false, http: 400, error: "missing_idempotency_key" };

  const program = opts.program || readInviteProgram();
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const nowMs = Number(opts.nowMs) || Date.now();
  const minClaimDeep = Number(program.rebateMinClaimDeep) || 0.01;
  const minClaimMicro = deepToMicro(minClaimDeep);

  let claim;
  let rowIds = [];

  db.exec("BEGIN IMMEDIATE");
  try {
    const prior = db
      .prepare("SELECT * FROM invite_claims WHERE idempotency_key = ?")
      .get(idempotencyKey);
    if (prior) {
      db.exec("COMMIT");
      if (prior.inviter_id !== inviterId) {
        return { ok: false, http: 409, error: "idempotency_key_conflict" };
      }
      if (prior.status === "succeeded") {
        return {
          ok: true,
          already: true,
          amount_deep: microToDeep(prior.amount_micro, 2),
          amount_usd: microToUsd(prior.amount_micro, 2),
          claim_id: prior.id,
        };
      }
      if (prior.status === "in_flight") {
        return { ok: false, http: 409, error: "claim_in_flight", retryable: true };
      }
      return { ok: false, http: 409, error: "claim_previously_failed", message: prior.error || "前次轉入失敗，請重新發起。" };
    }

    const mature = db
      .prepare(
        "SELECT id, commission_micro FROM invite_commissions WHERE inviter_id = ? AND status = 'pending' AND available_at <= ?"
      )
      .all(inviterId, nowMs);
    const totalMicro = mature.reduce((sum, r) => sum + Number(r.commission_micro || 0), 0);
    if (mature.length === 0 || totalMicro <= 0) {
      db.exec("ROLLBACK");
      return { ok: false, http: 400, error: "nothing_to_claim", message: "目前沒有可轉入的待使用收益。" };
    }
    if (totalMicro < minClaimMicro) {
      db.exec("ROLLBACK");
      return {
        ok: false,
        http: 400,
        error: "below_min_claim",
        min_claim_deep: minClaimDeep,
        pending_deep: microToDeep(totalMicro, 2),
        message: `需滿 ${minClaimDeep} Deep 才能轉入餘額。`,
      };
    }

    const claimId = `icl_${randomUUID().slice(0, 12)}`;
    const newApiNote = `invite_claim:${claimId}`;
    rowIds = mature.map((r) => r.id);
    db.prepare(
      `INSERT INTO invite_claims
       (id, inviter_id, idempotency_key, amount_micro, commission_count, status, newapi_note, error, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, 'in_flight', ?, NULL, ?, NULL)`
    ).run(claimId, inviterId, idempotencyKey, totalMicro, rowIds.length, newApiNote, nowMs);

    const upd = db.prepare(
      "UPDATE invite_commissions SET status = 'claiming', claim_id = ?, updated_at = ? WHERE id = ?"
    );
    for (const rid of rowIds) upd.run(claimId, nowMs, rid);

    claim = { id: claimId, amountMicro: totalMicro, newApiNote };
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    return { ok: false, http: 500, error: err.message || "claim_tx_failed" };
  }

  const amountDeep = microToDeep(claim.amountMicro, 4);
  const creditRemote = deps.creditNewApi || creditNewApiDeep;
  let remote;
  try {
    remote = await creditRemote(inviterId, amountDeep, claim.newApiNote);
  } catch (e) {
    remote = { ok: false, error: e.message || "network_error", preflight: false };
  }

  const doneMs = Number(opts.nowMs) || Date.now();
  if (!remote?.ok) {
    if (isPreflightCreditError(remote)) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare(
          "UPDATE invite_claims SET status = 'failed', error = ?, completed_at = ? WHERE id = ?"
        ).run(String(remote?.error || "preflight_failed"), doneMs, claim.id);
        db.prepare(
          "UPDATE invite_commissions SET status = 'pending', claim_id = NULL, updated_at = ? WHERE claim_id = ? AND status = 'claiming'"
        ).run(doneMs, claim.id);
        db.exec("COMMIT");
      } catch {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* ignore */
        }
      }
      return {
        ok: false,
        http: 502,
        error: remote?.error || "credit_failed",
        message: "餘額轉入失敗，收益已保留，請稍後重試。",
      };
    }
    // Ambiguous network timeout — keep in_flight to guarantee no double credit
    db.prepare("UPDATE invite_claims SET error = ? WHERE id = ?").run(
      String(remote?.error || "ambiguous_timeout"),
      claim.id
    );
    return {
      ok: false,
      http: 502,
      error: "claim_ambiguous",
      retryable: false,
      claim_id: claim.id,
      message: "轉入結果確認中，請勿重複送出，稍後重新整理或聯絡客服。",
    };
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE invite_claims SET status = 'succeeded', completed_at = ? WHERE id = ?"
    ).run(doneMs, claim.id);
    db.prepare(
      "UPDATE invite_commissions SET status = 'claimed', updated_at = ? WHERE claim_id = ?"
    ).run(doneMs, claim.id);
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    return { ok: false, http: 500, error: err.message || "finalize_failed", claim_id: claim.id };
  }

  // Mirror into local sidecar wallet ledger (best-effort; remote New API already credited)
  const recordLocal = deps.recordLocalCredit;
  if (recordLocal) {
    await recordLocal({ inviterId, amountDeep, claimId: claim.id, idempotencyKey });
  } else {
    try {
      const { creditDeep, appendOrder } = await import("./store.js");
      const localKey = `invite_claim:${claim.id}`;
      const credit = creditDeep(`cd_uid_${inviterId}`, amountDeep, localKey);
      if (!credit.already) {
        appendOrder({
          id: `ord_${claim.id}`.slice(0, 64),
          createdAt: new Date(doneMs).toISOString(),
          packId: null,
          packLabel: `邀請返傭轉入 ${microToDeep(claim.amountMicro, 2)} Deep`,
          deep: amountDeep,
          gross: 0,
          fee: 0,
          net: 0,
          usdLedger: microToUsd(claim.amountMicro, 2),
          feeRate: 0,
          currency: "USD",
          rail: "invite_commission_claim",
          status: "paid",
          note: claim.newApiNote,
          userId: `cd_uid_${inviterId}`,
          idempotencyKey: localKey,
          tradeNo: null,
          skuId: null,
          checkoutSessionId: null,
        });
      }
    } catch {
      /* remote credit already succeeded */
    }
  }

  return {
    ok: true,
    already: false,
    claim_id: claim.id,
    amount_deep: microToDeep(claim.amountMicro, 2),
    amount_usd: microToUsd(claim.amountMicro, 2),
    commission_count: rowIds.length,
  };
}

/** Admin overview snapshot for pricing/invites tab. */
export function adminCommissionOverview(opts = {}) {
  const db = opts.db || openInviteCommissionDb(opts.dbPath);
  const nowMs = Number(opts.nowMs) || Date.now();
  const limit = Math.min(100, Math.max(1, Number(opts.limit) || 40));

  const totals = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'pending' AND available_at <= ? THEN commission_micro ELSE 0 END), 0) AS pending_micro,
        COALESCE(SUM(CASE WHEN status = 'pending' AND available_at > ? THEN commission_micro ELSE 0 END), 0) AS holding_micro,
        COALESCE(SUM(CASE WHEN status = 'claiming' THEN commission_micro ELSE 0 END), 0) AS claiming_micro,
        COALESCE(SUM(CASE WHEN status = 'claimed' THEN commission_micro ELSE 0 END), 0) AS claimed_micro,
        COALESCE(SUM(CASE WHEN status = 'reversed' THEN commission_micro ELSE 0 END), 0) AS reversed_micro,
        COALESCE(SUM(CASE WHEN status = 'clawback_needed' THEN commission_micro ELSE 0 END), 0) AS clawback_micro,
        COUNT(*) AS row_count
       FROM invite_commissions`
    )
    .get(nowMs, nowMs);

  const rows = db
    .prepare("SELECT * FROM invite_commissions ORDER BY created_at DESC LIMIT ?")
    .all(limit)
    .map(formatCommissionRow);

  const claims = db
    .prepare("SELECT * FROM invite_claims ORDER BY created_at DESC LIMIT ?")
    .all(limit)
    .map((c) => ({
      id: c.id,
      inviter_id: c.inviter_id,
      amount_deep: microToDeep(c.amount_micro, 2),
      commission_count: Number(c.commission_count),
      status: c.status,
      error: c.error || null,
      created_at: new Date(Number(c.created_at)).toISOString(),
      completed_at: c.completed_at ? new Date(Number(c.completed_at)).toISOString() : null,
    }));

  return {
    totals: {
      pending_deep: microToDeep(totals.pending_micro, 2),
      holding_deep: microToDeep(totals.holding_micro, 2),
      claiming_deep: microToDeep(totals.claiming_micro, 2),
      claimed_deep: microToDeep(totals.claimed_micro, 2),
      reversed_deep: microToDeep(totals.reversed_micro, 2),
      clawback_needed_deep: microToDeep(totals.clawback_micro, 2),
      row_count: Number(totals.row_count || 0),
    },
    commissions: rows,
    claims,
  };
}
