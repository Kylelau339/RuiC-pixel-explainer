/**
 * Invite ladder service (Agent3): codes, bind, summary, tier progress helpers.
 * Qualify/ledger posting is Agent2 — this module exposes read + bind surfaces.
 */
import { randomBytes, createHash } from "node:crypto";
import { toNewApiUserId } from "./free-cards.js";
import { paidCumulativeDeep } from "./store.js";
import { readInviteProgram } from "./invite-program.js";
import { lookupSignupInvite } from "./signup-invite.js";
import {
  readInviteLadderStore,
  withInviteLadderStore,
  allocId,
} from "./invite-ladder-store.js";
import {
  evaluateBindRisk,
  recordRiskDecision,
  recordBindGraph,
  noteBindFailure,
  getBindFailureState,
  clearBindFailures,
  isOpsSignupInviteCode,
} from "./invite-risk.js";
import { checkAuthRateLimit } from "./auth-rate-limit.js";
import { syncStateForInviter } from "./invite-outbox.js";

export const TIER_THRESHOLDS = Object.freeze([3, 5, 10]);
export const TIER_REWARDS = Object.freeze({ 3: 10, 5: 20, 10: 50 });

/**
 * Feature flags for console / summary gate.
 * @param {ReturnType<typeof readInviteProgram>} [program]
 */
export function inviteFeatureFlags(program) {
  const p = program || readInviteProgram();
  return {
    inviteLadderUiEnabled:
      p.inviteLadderUiEnabled !== false && p.rewardsEnabled !== false,
    hitCardEnabled: false,
    rewardsEnabled: p.rewardsEnabled !== false,
    successMinDeep: Number(p.successMinDeep) || 30,
    dailySuccessCapPerInviter: Number(p.dailySuccessCapPerInviter) || 5,
    grayscalePercent: Math.min(
      100,
      Math.max(0, Number(p.grayscalePercent) || 100)
    ),
  };
}

/**
 * Server route helper — OpenAPI InviteSummaryResponse shape only.
 * Prefers high-entropy sidecar token; falls back to New API aff alias mapping.
 * @param {{ inviterId: string, inviteToken?: string }} opts
 */
export function buildInviteSummary(opts = {}) {
  const inviterId = toNewApiUserId(opts.inviterId) || String(opts.inviterId || "");
  const affAlias = String(opts.inviteToken || "").trim();
  const ensured = ensureInviteCodeForUser(inviterId, {
    affAlias: affAlias && !lookupSignupInvite(affAlias) ? affAlias : undefined,
  });
  if (!ensured.ok) {
    return {
      ok: true,
      success_count: 0,
      next_tier_remaining: 3,
      invite_link: "",
      sync_state: "error",
    };
  }
  const store = readInviteLadderStore();
  const success_count = successCountForInviter(inviterId, store);
  let sync_state = syncStateForInviter(inviterId);
  if (sync_state === "ready") {
    sync_state = syncStateForUser(inviterId, store);
  }
  return {
    ok: true,
    success_count,
    next_tier_remaining: nextTierRemaining(success_count),
    invite_link: buildInviteLink(ensured.code.code),
    sync_state,
  };
}

const INVITE_HOSTS = new Set(["cachedeep.com", "www.cachedeep.com"]);

function publicInviteOrigin() {
  const raw = String(
    process.env.CD_INVITE_PUBLIC_ORIGIN || "https://cachedeep.com"
  ).replace(/\/$/, "");
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && !/localhost|127\.0\.0\.1/.test(u.hostname)) {
      return "https://cachedeep.com";
    }
    if (
      !INVITE_HOSTS.has(u.hostname) &&
      !/localhost|127\.0\.0\.1/.test(u.hostname)
    ) {
      return "https://cachedeep.com";
    }
    return `${u.protocol}//${u.host}`;
  } catch {
    return "https://cachedeep.com";
  }
}

/** High-entropy invite token (~144 bit). */
export function mintInviteToken() {
  return `tok_${randomBytes(18).toString("base64url")}`;
}

export function nextTierRemaining(successCount) {
  const n = Math.max(0, Number(successCount) || 0);
  for (const t of TIER_THRESHOLDS) {
    if (n < t) return t - n;
  }
  return 0;
}

export function successCountForInviter(inviterId, store = readInviteLadderStore()) {
  const id = toNewApiUserId(inviterId) || String(inviterId || "");
  const tp = store.tier_progress[id];
  if (tp && Number.isFinite(Number(tp.success_count))) {
    return Math.max(0, Number(tp.success_count));
  }
  let count = 0;
  for (const q of Object.values(store.qualifications || {})) {
    if (String(q.inviter_id) !== id) continue;
    if (String(q.status) === "qualified") count += 1;
  }
  return count;
}

export function syncStateForUser(userId, store = readInviteLadderStore()) {
  const id = toNewApiUserId(userId) || String(userId || "");
  const pending = (store.ledger || []).some(
    (row) =>
      String(row.user_id) === id &&
      (row.status === "pending" || row.status === "failed")
  );
  const pendingOutbox = (store.outbox || []).some(
    (e) =>
      e.status === "pending" &&
      (String(e.payload?.inviter_id) === id ||
        String(e.payload?.user_id) === id)
  );
  if (pending || pendingOutbox) return "syncing";
  return "ready";
}

/**
 * Ensure owner has an active high-entropy invite code (+ optional aff alias).
 * @param {string|number} ownerUserId
 * @param {{ affAlias?: string }} opts
 */
export function ensureInviteCodeForUser(ownerUserId, opts = {}) {
  const owner = toNewApiUserId(ownerUserId) || String(ownerUserId || "");
  if (!owner) return { ok: false, error: "invalid_user" };

  return withInviteLadderStore((store) => {
    let existing = Object.values(store.codes).find(
      (c) =>
        String(c.owner_user_id) === owner && String(c.status) === "active"
    );
    if (!existing) {
      const id = allocId(store);
      const code = mintInviteToken();
      existing = {
        id,
        code,
        owner_user_id: owner,
        created_at: new Date().toISOString(),
        status: "active",
        entropy_version: 1,
      };
      store.codes[code] = existing;
      store.code_by_alias[code.toLowerCase()] = code;
    }
    const aff = String(opts.affAlias || "").trim();
    if (aff && !lookupSignupInvite(aff)) {
      const key = aff.toLowerCase();
      const mapped = store.code_by_alias[key];
      if (!mapped) {
        store.code_by_alias[key] = existing.code;
      }
    }
    return { ok: true, code: existing };
  });
}

/**
 * Resolve code or ?invite= token → invite_code row.
 */
export function resolveInviteCode(raw) {
  const input = String(raw || "").trim();
  if (!input || input.length < 6) return null;
  if (isOpsSignupInviteCode(input)) return null;
  const store = readInviteLadderStore();
  const direct = store.codes[input];
  if (direct && direct.status === "active") return direct;
  const alias = store.code_by_alias[input.toLowerCase()];
  if (alias && store.codes[alias]?.status === "active") {
    return store.codes[alias];
  }
  return null;
}

export function buildInviteLink(codeOrToken) {
  const token = String(codeOrToken || "").trim();
  if (!token) return "";
  return `${publicInviteOrigin()}/console/?invite=${encodeURIComponent(token)}`;
}

/**
 * Console summary — only OpenAPI business fields (+ ok).
 */
export function getInviteSummary(userId) {
  const id = toNewApiUserId(userId);
  if (!id) {
    return {
      ok: false,
      http: 400,
      error: { code: "FORBIDDEN", message: "無效的使用者" },
    };
  }
  try {
    const ensured = ensureInviteCodeForUser(id);
    if (!ensured.ok) {
      return {
        ok: false,
        http: 500,
        error: {
          code: "INVITE_LINK_UNAVAILABLE",
          message: "載入失敗，請重試",
        },
      };
    }
    const store = readInviteLadderStore();
    const success_count = successCountForInviter(id, store);
    const next_tier_remaining = nextTierRemaining(success_count);
    const invite_link = buildInviteLink(ensured.code.code);
    const sync_state = syncStateForUser(id, store);
    return {
      ok: true,
      success_count,
      next_tier_remaining,
      invite_link,
      sync_state,
    };
  } catch {
    return {
      ok: false,
      http: 500,
      error: {
        code: "INVITE_SUMMARY_UNAVAILABLE",
        message: "載入失敗，請重試",
      },
    };
  }
}

function bodyHasRewardPollution(body) {
  if (!body || typeof body !== "object") return true;
  const banned = [
    "amount",
    "amount_deep",
    "reward",
    "rewards",
    "deep",
    "bonus",
    "tier",
    "success_count",
    "inviter_id",
    "invitee_id",
  ];
  return banned.some((k) => Object.prototype.hasOwnProperty.call(body, k));
}

/**
 * Bind invitee to inviter code (Kyle D1: pre-first-paid only).
 */
export function bindInvite({
  inviteeId,
  body,
  ip,
  deviceId,
  payFingerprint,
  inviteeEmail,
  inviterEmail,
  captchaOk = true,
  bindSource = "bind_api",
  clientIdempotencyKey = null,
}) {
  const invitee = toNewApiUserId(inviteeId);
  if (!invitee) {
    return {
      ok: false,
      http: 401,
      error: { code: "AUTH_REQUIRED", message: "請先登入" },
    };
  }

  if (!captchaOk) {
    return {
      ok: false,
      http: 400,
      error: { code: "INVITE_CAPTCHA_FAILED", message: "驗證失敗，請重試" },
    };
  }

  if (bodyHasRewardPollution(body)) {
    return {
      ok: false,
      http: 400,
      error: { code: "INVITE_BODY_INVALID", message: "請求格式無效" },
    };
  }

  const rawCode = String(body?.code || body?.token || "").trim();
  if (!rawCode || (!body?.code && !body?.token)) {
    return {
      ok: false,
      http: 400,
      error: { code: "INVITE_BODY_INVALID", message: "請求格式無效" },
    };
  }
  if (body?.code && body?.token && String(body.code) !== String(body.token)) {
    return {
      ok: false,
      http: 400,
      error: { code: "INVITE_BODY_INVALID", message: "請求格式無效" },
    };
  }

  // Rate limit per invitee + IP (anti-enum)
  const rlUser = checkAuthRateLimit("invite_bind_user", invitee, {
    max: Number(process.env.CD_INVITE_BIND_USER_MAX || 10),
    windowSec: Number(process.env.CD_INVITE_BIND_USER_WINDOW_SEC || 3600),
  });
  if (!rlUser.ok) {
    return {
      ok: false,
      http: 429,
      error: { code: "RATE_LIMITED", message: "請求過於頻繁，請稍後再試" },
      retryAfterSec: rlUser.retryAfterSec,
    };
  }
  if (ip) {
    const rlIp = checkAuthRateLimit("invite_bind_ip", ip, {
      max: Number(process.env.CD_INVITE_BIND_IP_MAX || 30),
      windowSec: Number(process.env.CD_INVITE_BIND_IP_WINDOW_SEC || 3600),
    });
    if (!rlIp.ok) {
      return {
        ok: false,
        http: 429,
        error: { code: "RATE_LIMITED", message: "請求過於頻繁，請稍後再試" },
        retryAfterSec: rlIp.retryAfterSec,
      };
    }
  }

  const failKey = `${ip || "noip"}:${invitee}`;
  const enumOpts = {
    windowMs: Number(process.env.CD_INVITE_ENUM_WINDOW_MS || 900e3),
    max: Number(process.env.CD_INVITE_ENUM_MAX || 8),
  };
  const failState = getBindFailureState(failKey, enumOpts);
  if (failState.limited) {
    return {
      ok: false,
      http: 429,
      error: { code: "RATE_LIMITED", message: "請求過於頻繁，請稍後再試" },
      retryAfterSec: failState.retryAfterSec,
    };
  }

  const rejectInvalid = () => {
    noteBindFailure(failKey, enumOpts);
    return {
      ok: false,
      http: 404,
      error: { code: "INVITE_CODE_INVALID", message: "邀請碼無效" },
    };
  };

  if (isOpsSignupInviteCode(rawCode)) {
    return rejectInvalid();
  }

  // Kyle D1 — bind window closed after any paid Deep
  const paid = paidCumulativeDeep(invitee);
  if (paid > 0) {
    return {
      ok: false,
      http: 400,
      error: {
        code: "INVITE_BIND_WINDOW_CLOSED",
        message: "已完成首次儲值，無法再綁定邀請",
      },
    };
  }

  const codeRow = resolveInviteCode(rawCode);
  if (!codeRow) {
    return rejectInvalid();
  }

  const inviter = String(codeRow.owner_user_id);
  if (inviter === invitee) {
    recordRiskDecision({
      subject: `user:${invitee}`,
      action: "bind",
      score: 100,
      reasons: ["self_uid"],
      decision: "deny",
    });
    return {
      ok: false,
      http: 400,
      error: { code: "INVITE_SELF_INVITE", message: "無法綁定自己的邀請碼" },
    };
  }

  // Natural idempotency: invite_bind:<inviteeId>
  const naturalKey = `invite_bind:${invitee}`;
  const reqHash = createHash("sha256")
    .update(JSON.stringify({ code: codeRow.code, invitee, inviter }))
    .digest("hex")
    .slice(0, 32);

  const existingRel = readInviteLadderStore().relations[invitee];
  if (existingRel) {
    if (String(existingRel.status) === "revoked") {
      return {
        ok: false,
        http: 400,
        error: {
          code: "INVITE_RELATION_REVOKED",
          message: "邀請關係已撤銷，無法重新綁定",
        },
      };
    }
    if (String(existingRel.inviter_id) === inviter) {
      clearBindFailures(failKey);
      return {
        ok: true,
        status: "already",
        inviter_id: inviter,
      };
    }
    return {
      ok: false,
      http: 400,
      error: {
        code: "INVITE_ALREADY_BOUND",
        message: "已綁定其他邀請人",
      },
    };
  }

  // Client idempotency conflict check
  if (clientIdempotencyKey) {
    const store = readInviteLadderStore();
    const httpKey = `http_bind:${clientIdempotencyKey}`;
    const prior = store.idempotency[httpKey];
    if (prior?.status === "completed" && prior.request_hash !== reqHash) {
      return {
        ok: false,
        http: 409,
        error: {
          code: "INVITE_IDEMPOTENCY_CONFLICT",
          message: "冪等鍵衝突",
        },
      };
    }
    if (prior?.status === "completed" && prior.response_hash) {
      try {
        const parsed = JSON.parse(prior.response_hash);
        return { ok: true, ...parsed };
      } catch {
        /* fall through */
      }
    }
  }

  const risk = evaluateBindRisk({
    inviteeId: invitee,
    inviterId: inviter,
    inviteeEmail,
    inviterEmail,
    ip,
    deviceId,
    payFingerprint,
    code: rawCode,
  });
  recordRiskDecision({
    subject: `user:${invitee}`,
    action: "bind",
    score: risk.score,
    reasons: risk.reasons,
    decision: risk.decision,
  });

  if (risk.decision === "deny") {
    const code = risk.code || "INVITE_RISK_REJECTED";
    const http = code === "INVITE_SELF_INVITE" ? 400 : 403;
    return {
      ok: false,
      http,
      error: {
        code,
        message:
          code === "INVITE_SELF_INVITE"
            ? "無法綁定自己的邀請碼"
            : "暫時無法完成綁定",
      },
    };
  }

  const status =
    risk.decision === "allow" ? "active" : "pending_risk";

  const result = withInviteLadderStore((store) => {
    if (store.relations[invitee]) {
      const rel = store.relations[invitee];
      if (String(rel.inviter_id) === inviter) {
        return { ok: true, status: "already", inviter_id: inviter };
      }
      return {
        ok: false,
        http: 400,
        error: {
          code: "INVITE_ALREADY_BOUND",
          message: "已綁定其他邀請人",
        },
      };
    }

    // Forbid rebind if any qualification exists
    if (store.qualifications[invitee]) {
      return {
        ok: false,
        http: 400,
        error: {
          code: "INVITE_BIND_WINDOW_CLOSED",
          message: "已完成首次儲值，無法再綁定邀請",
        },
      };
    }

    const relationId = allocId(store);
    const relation = {
      id: relationId,
      invitee_id: invitee,
      inviter_id: inviter,
      code_id: codeRow.id,
      code: codeRow.code,
      bound_at: new Date().toISOString(),
      bind_source: bindSource,
      status,
    };
    store.relations[invitee] = relation;

    store.idempotency[naturalKey] = {
      key: naturalKey,
      namespace: "invite_bind",
      status: "completed",
      request_hash: reqHash,
      response_hash: JSON.stringify({
        status: status === "pending_risk" ? "pending_risk" : "bound",
        relation_id: relationId,
      }),
      created_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    };

    if (clientIdempotencyKey) {
      const httpKey = `http_bind:${clientIdempotencyKey}`;
      store.idempotency[httpKey] = {
        key: httpKey,
        namespace: "http_bind",
        status: "completed",
        request_hash: reqHash,
        response_hash: JSON.stringify({
          status: status === "pending_risk" ? "pending_risk" : "bound",
          relation_id: relationId,
        }),
        created_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      };
    }

    store.outbox.push({
      id: allocId(store),
      type: "invite.bound",
      payload: {
        relation_id: relationId,
        invitee_id: invitee,
        inviter_id: inviter,
        code_id: codeRow.id,
        bind_source: bindSource,
        status,
      },
      status: "done",
      attempts: 1,
      next_run_at: new Date().toISOString(),
      last_error: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Ensure tier_progress row exists for inviter
    if (!store.tier_progress[inviter]) {
      store.tier_progress[inviter] = {
        inviter_id: inviter,
        success_count: 0,
        tier_3_at: null,
        tier_5_at: null,
        tier_10_at: null,
        updated_at: new Date().toISOString(),
      };
    }

    return {
      ok: true,
      status: status === "pending_risk" ? "pending_risk" : "bound",
      inviter_id: inviter,
      relation_id: relationId,
    };
  });

  if (result.ok) {
    clearBindFailures(failKey);
    recordBindGraph({
      inviteeId: invitee,
      inviterId: inviter,
      ip,
      deviceId,
      payFingerprint,
    });
  }

  return result;
}

/** Read-only helpers for Agent2 / admin. */
export function getRelation(inviteeId) {
  const id = toNewApiUserId(inviteeId) || String(inviteeId || "");
  return readInviteLadderStore().relations[id] || null;
}

export function getTierProgress(inviterId) {
  const id = toNewApiUserId(inviterId) || String(inviterId || "");
  const store = readInviteLadderStore();
  return (
    store.tier_progress[id] || {
      inviter_id: id,
      success_count: successCountForInviter(id, store),
      tier_3_at: null,
      tier_5_at: null,
      tier_10_at: null,
    }
  );
}

/**
 * Public program payload matching OpenAPI InviteProgram (+ legacy fields).
 */
export function publicInviteProgram() {
  const p = readInviteProgram();
  return {
    successMinDeep: Number(p.successMinDeep) || 30,
    perFriendInviterDeep: Number(p.perFriendInviterDeep) || 5,
    perFriendInviteeDeep: Number(p.perFriendInviteeDeep) || 5,
    tiers: {
      "3": Number(p.tiers?.["3"] ?? p.tiers?.[3]) || 10,
      "5": Number(p.tiers?.["5"] ?? p.tiers?.[5]) || 20,
      "10": Number(p.tiers?.["10"] ?? p.tiers?.[10]) || 50,
    },
    hitCardEnabled: false,
    rewardsEnabled: p.rewardsEnabled !== false,
    dailySuccessCapPerInviter: Number(p.dailySuccessCapPerInviter) || 5,
    organicFirstTopupBonusEnabled: p.organicFirstTopupBonusEnabled !== false,
    organicFirstTopupMinDeep: 50,
    organicFirstTopupDeep: Number(p.firstTopupBonusDeep) || 10,
    // Legacy fields for existing admin/console until Agent4 cuts over
    activeType: p.activeType,
    minTopupDeep: Number(p.successMinDeep) || 30,
    minTopupUsd: (Number(p.successMinDeep) || 30) * 0.1,
    unusedExpiresDays: p.unusedExpiresDays,
    activeWindowDays: p.activeWindowDays,
    rebatePercent: p.rebatePercent,
    rebateMinClaimDeep: Number(p.rebateMinClaimDeep ?? 0.01),
    rebateHoldHours: Number(p.rebateHoldHours ?? 0),
    rebateIncludePasses: p.rebateIncludePasses !== false,
    rebateCapPerInviteeDeep: Number(p.rebateCapPerInviteeDeep ?? 0),
    rebateDurationDays: Number(p.rebateDurationDays ?? 0),
    rebateInviteeBonusDeep: Number(p.rebateInviteeBonusDeep ?? 0),
    inviteeBonusDeep: Number(p.perFriendInviteeDeep) || 5,
    firstTopupBonusDeep: Number(p.firstTopupBonusDeep) || 10,
    rewardDeepNeverExpire: true,
    rewardDeepNonTransferable: true,
    inviteLadderUiEnabled: p.inviteLadderUiEnabled !== false,
    grayscalePercent: Math.min(
      100,
      Math.max(0, Number(p.grayscalePercent) || 100)
    ),
    updated_at: p.updated_at || null,
  };
}
