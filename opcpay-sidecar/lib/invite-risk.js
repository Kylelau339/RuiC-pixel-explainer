/**
 * Phase 1 invite risk rules (Agent3).
 * Decisions: allow | deny | delay | review.
 * Never blocks payment; used on bind / qualify / payout gates.
 */
import { createHash } from "node:crypto";
import { normalizeEmailCanonical } from "./gmail-normalize.js";
import {
  readInviteLadderStore,
  withInviteLadderStore,
  allocId,
  utcDay,
  utcWeek,
} from "./invite-ladder-store.js";
import { lookupSignupInvite } from "./signup-invite.js";

const IP_WINDOW_MS = Number(process.env.CD_INVITE_RISK_IP_WINDOW_MS || 3600e3);
const DEVICE_WINDOW_MS = Number(
  process.env.CD_INVITE_RISK_DEVICE_WINDOW_MS || 86400e3
);
const IP_BIND_MAX = Number(process.env.CD_INVITE_RISK_IP_BIND_MAX || 5);
const DEVICE_BIND_MAX = Number(process.env.CD_INVITE_RISK_DEVICE_BIND_MAX || 3);

export function isOpsSignupInviteCode(code) {
  return Boolean(lookupSignupInvite(code));
}

/**
 * @param {string} emailA
 * @param {string} emailB
 */
export function sameCanonicalEmail(emailA, emailB) {
  const a = normalizeEmailCanonical(emailA);
  const b = normalizeEmailCanonical(emailB);
  if (!a || !b || !a.includes("@") || !b.includes("@")) return false;
  return a === b;
}

/**
 * Stable fingerprint for pay instrument when available (hashed).
 * @param {string|null|undefined} raw
 */
export function hashPayFingerprint(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  return createHash("sha256").update(`cd-pay-fp:${s}`).digest("hex").slice(0, 32);
}

/**
 * Evaluate bind risk. Does not persist — caller records decision.
 * @param {{
 *   inviteeId: string,
 *   inviterId: string,
 *   inviteeEmail?: string,
 *   inviterEmail?: string,
 *   ip?: string,
 *   deviceId?: string,
 *   payFingerprint?: string,
 *   code?: string,
 *   now?: number,
 * }} input
 */
export function evaluateBindRisk(input = {}) {
  const reasons = [];
  let score = 0;
  const inviteeId = String(input.inviteeId || "");
  const inviterId = String(input.inviterId || "");
  const now = Number(input.now) || Date.now();

  if (!inviteeId || !inviterId) {
    return {
      decision: "deny",
      score: 100,
      reasons: ["missing_ids"],
      code: "INVITE_RISK_REJECTED",
    };
  }

  if (inviteeId === inviterId) {
    return {
      decision: "deny",
      score: 100,
      reasons: ["self_uid"],
      code: "INVITE_SELF_INVITE",
    };
  }

  if (input.code && isOpsSignupInviteCode(input.code)) {
    return {
      decision: "deny",
      score: 100,
      reasons: ["ops_signup_code_not_relation"],
      code: "INVITE_CODE_INVALID",
    };
  }

  if (
    input.inviteeEmail &&
    input.inviterEmail &&
    sameCanonicalEmail(input.inviteeEmail, input.inviterEmail)
  ) {
    reasons.push("same_canonical_email");
    score += 80;
  }

  const store = readInviteLadderStore();
  const ip = String(input.ip || "").trim();
  if (ip) {
    const recent = (store.graph.ip_binds || []).filter(
      (r) => r.ip === ip && now - Number(r.at_ms || 0) <= IP_WINDOW_MS
    );
    if (recent.length >= IP_BIND_MAX) {
      reasons.push("ip_bind_burst");
      score += 50;
    }
    const samePair = recent.some(
      (r) => r.inviter_id === inviterId && r.invitee_id !== inviteeId
    );
    if (samePair && recent.length >= 3) {
      reasons.push("ip_inviter_cluster");
      score += 25;
    }
  }

  const deviceId = String(input.deviceId || "").trim();
  if (deviceId) {
    const recent = (store.graph.device_binds || []).filter(
      (r) =>
        r.device_id === deviceId &&
        now - Number(r.at_ms || 0) <= DEVICE_WINDOW_MS
    );
    if (recent.length >= DEVICE_BIND_MAX) {
      reasons.push("device_bind_burst");
      score += 60;
    }
  }

  const fp = hashPayFingerprint(input.payFingerprint);
  if (fp) {
    const hits = (store.graph.pay_fingerprints || []).filter(
      (r) => r.fp === fp
    );
    const otherUsers = new Set(
      hits.map((r) => String(r.user_id)).filter((id) => id && id !== inviteeId)
    );
    if (otherUsers.has(inviterId)) {
      reasons.push("pay_fingerprint_self_pair");
      score += 90;
    } else if (otherUsers.size >= 3) {
      reasons.push("pay_fingerprint_fanout");
      score += 40;
    }
  }

  if (score >= 80) {
    return {
      decision: "deny",
      score,
      reasons,
      code: "INVITE_RISK_REJECTED",
    };
  }
  if (score >= 45) {
    return {
      decision: "delay",
      score,
      reasons,
      code: "INVITE_RISK_PENDING",
    };
  }
  if (score >= 25) {
    return {
      decision: "review",
      score,
      reasons,
      code: "INVITE_RISK_PENDING",
    };
  }
  return { decision: "allow", score, reasons, code: null };
}

/**
 * Persist a risk_decision row.
 */
export function recordRiskDecision({
  subject,
  action,
  score,
  reasons,
  decision,
}) {
  return withInviteLadderStore((store) => {
    const row = {
      id: allocId(store),
      subject: String(subject || ""),
      action: String(action || "bind"),
      score: Number(score) || 0,
      reasons: Array.isArray(reasons) ? reasons : [],
      decision: String(decision || "allow"),
      at: new Date().toISOString(),
    };
    store.risk_decisions.unshift(row);
    if (store.risk_decisions.length > 2000) {
      store.risk_decisions.length = 2000;
    }
    return row;
  });
}

/**
 * Record graph edges after a bind attempt (success or pending).
 */
export function recordBindGraph({
  inviteeId,
  inviterId,
  ip,
  deviceId,
  payFingerprint,
}) {
  return withInviteLadderStore((store) => {
    const at_ms = Date.now();
    const day = utcDay();
    if (ip) {
      store.graph.ip_binds.push({
        ip: String(ip),
        invitee_id: String(inviteeId),
        inviter_id: String(inviterId),
        at_ms,
        day,
      });
      if (store.graph.ip_binds.length > 5000) {
        store.graph.ip_binds = store.graph.ip_binds.slice(-4000);
      }
    }
    if (deviceId) {
      store.graph.device_binds.push({
        device_id: String(deviceId),
        invitee_id: String(inviteeId),
        inviter_id: String(inviterId),
        at_ms,
        day,
      });
      if (store.graph.device_binds.length > 5000) {
        store.graph.device_binds = store.graph.device_binds.slice(-4000);
      }
    }
    const fp = hashPayFingerprint(payFingerprint);
    if (fp) {
      store.graph.pay_fingerprints.push({
        fp,
        user_id: String(inviteeId),
        at_ms,
        day,
      });
      if (store.graph.pay_fingerprints.length > 5000) {
        store.graph.pay_fingerprints = store.graph.pay_fingerprints.slice(-4000);
      }
    }
    return { ok: true };
  });
}

/** Daily/weekly reward budget fuse (payout pause only). */
export function getBudgetState() {
  const store = readInviteLadderStore();
  return { ...store.budget };
}

/**
 * @param {number} amountDeep
 * @param {{ dayCap?: number, weekCap?: number }} caps
 */
export function checkBudgetFuse(amountDeep, caps = {}) {
  const dayCap = Number(caps.dayCap ?? process.env.CD_INVITE_BUDGET_DAY_DEEP) || 500;
  const weekCap =
    Number(caps.weekCap ?? process.env.CD_INVITE_BUDGET_WEEK_DEEP) || 2000;
  const store = readInviteLadderStore();
  const day = utcDay();
  const weekKey = utcWeek();
  let dayDeep = store.budget.day === day ? Number(store.budget.day_deep) || 0 : 0;
  let weekDeep =
    store.budget.week === weekKey ? Number(store.budget.week_deep) || 0 : 0;

  if (store.budget.fused) {
    return {
      ok: false,
      code: "INVITE_BUDGET_FUSE",
      fused: true,
      day_deep: dayDeep,
      week_deep: weekDeep,
    };
  }
  const nextDay = dayDeep + Number(amountDeep || 0);
  const nextWeek = weekDeep + Number(amountDeep || 0);
  if (nextDay > dayCap || nextWeek > weekCap) {
    return {
      ok: false,
      code: "INVITE_BUDGET_FUSE",
      fused: false,
      would_fuse: true,
      day_deep: dayDeep,
      week_deep: weekDeep,
      dayCap,
      weekCap,
    };
  }
  return { ok: true, day_deep: dayDeep, week_deep: weekDeep, dayCap, weekCap };
}

export function addBudgetSpend(amountDeep, { fuse = false, reason = null } = {}) {
  return withInviteLadderStore((store) => {
    const day = utcDay();
    const week = utcWeek();
    if (store.budget.day !== day) {
      store.budget.day = day;
      store.budget.day_deep = 0;
    }
    if (store.budget.week !== week) {
      store.budget.week = week;
      store.budget.week_deep = 0;
    }
    store.budget.day_deep =
      (Number(store.budget.day_deep) || 0) + Number(amountDeep || 0);
    store.budget.week_deep =
      (Number(store.budget.week_deep) || 0) + Number(amountDeep || 0);
    if (fuse) {
      store.budget.fused = true;
      store.budget.fused_at = new Date().toISOString();
      store.budget.fuse_reason = reason || "cap";
    }
    return { ...store.budget };
  });
}

export function clearBudgetFuse() {
  return withInviteLadderStore((store) => {
    store.budget.fused = false;
    store.budget.fused_at = null;
    store.budget.fuse_reason = null;
    return { ...store.budget };
  });
}

/**
 * Read bind-failure cooldown without incrementing.
 */
export function getBindFailureState(key, { windowMs = 900e3, max = 8 } = {}) {
  const id = String(key || "unknown");
  const store = readInviteLadderStore();
  const now = Date.now();
  const row = store.bind_failures[id];
  if (!row || now - Number(row.window_start_ms || 0) > windowMs) {
    return { ok: true, count: 0, limited: false, retryAfterSec: 0 };
  }
  const limited = Number(row.count) >= max;
  return {
    ok: !limited,
    count: Number(row.count) || 0,
    limited,
    retryAfterSec: limited
      ? Math.max(
          1,
          Math.ceil((Number(row.window_start_ms) + windowMs - now) / 1000)
        )
      : 0,
  };
}

/**
 * Bind failure counter for anti-enumeration cooldown.
 */
export function noteBindFailure(key, { windowMs = 900e3, max = 8 } = {}) {
  const id = String(key || "unknown");
  return withInviteLadderStore((store) => {
    const now = Date.now();
    let row = store.bind_failures[id];
    if (!row || now - Number(row.window_start_ms || 0) > windowMs) {
      row = { count: 0, window_start_ms: now };
    }
    row.count += 1;
    store.bind_failures[id] = row;
    const limited = row.count >= max;
    return {
      ok: !limited,
      count: row.count,
      limited,
      retryAfterSec: limited
        ? Math.max(
            1,
            Math.ceil((Number(row.window_start_ms) + windowMs - now) / 1000)
          )
        : 0,
    };
  });
}

export function clearBindFailures(key) {
  return withInviteLadderStore((store) => {
    delete store.bind_failures[String(key || "")];
    return { ok: true };
  });
}
