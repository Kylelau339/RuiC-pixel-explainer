#!/usr/bin/env node
/**
 * Dry smoke for API-201 invite ladder (Agent2): ≥30 dual +5, tiers, idempotency,
 * hit-card OFF, refund freeze, pause-still-qualifies, Bugbot regressions.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-invite-ladder-"));
process.env.CD_PAY_DATA_DIR = tmp;
process.env.CD_INVITE_PROGRAM_PATH = path.join(tmp, "invite-program.json");
process.env.CD_INVITE_LADDER_PATH = path.join(tmp, "invite-ladder.json");
process.env.CD_INVITE_OUTBOX_PATH = path.join(tmp, "invite-outbox.json");
process.env.CD_INVITE_SMOKE_MOCK_CREDIT = "1";
process.env.CD_INVITE_STALE_CLAIM_MS = "50";

function writeProgram(extra = {}) {
  fs.writeFileSync(
    process.env.CD_INVITE_PROGRAM_PATH,
    JSON.stringify(
      {
        successMinDeep: 30,
        perFriendInviterDeep: 5,
        perFriendInviteeDeep: 5,
        tiers: { "3": 10, "5": 20, "10": 50 },
        hitCardEnabled: false,
        rewardsEnabled: true,
        dailySuccessCapPerInviter: 5,
        organicFirstTopupBonusEnabled: true,
        organicFirstTopupMinDeep: 50,
        organicFirstTopupDeep: 10,
        minTopupDeep: 30,
        ...extra,
      },
      null,
      2
    )
  );
}
writeProgram();

const { crossesPaidThreshold } = await import("../lib/first-topup-bonus.js");
const { grantOnFirstTopup } = await import("../lib/free-cards.js");
const { readInviteProgram } = await import("../lib/invite-program.js");
const {
  grantInviteLadderOnSettle,
  freezeQualificationOnRefund,
  grantLadderReward,
  inviteSuccessInviterKey,
  inviteSuccessInviteeKey,
  inviteTierKey,
  inviteQualifyKey,
  STALE_CLAIM_MS,
} = await import("../lib/invite-qualify.js");
const {
  readInviteLadderStore,
  mutateInviteLadderLocked,
} = await import("../lib/invite-ladder-store.js");
const {
  findOutboxByIdempotencyKey,
  syncStateForInviter,
} = await import("../lib/invite-outbox.js");

function assert(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log("ok:", msg);
}

const program = readInviteProgram();
assert(program.hitCardEnabled === false, "hitCardEnabled default false");
assert(program.successMinDeep === 30, "successMinDeep=30");
assert(
  crossesPaidThreshold({ paidBeforeDeep: 0, paidAfterDeep: 30, minDeep: 30 }),
  "0→30 crosses ≥30"
);
assert(
  !crossesPaidThreshold({ paidBeforeDeep: 0, paidAfterDeep: 20, minDeep: 30 }),
  "20 does not cross ≥30"
);

const hit = grantOnFirstTopup({
  inviteeUserId: "101",
  inviterUserId: "55",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  requireCross: true,
  program,
});
assert(
  hit.code === "INVITE_HIT_CARD_DISABLED" || hit.error === "hit_card_disabled",
  "hit-card new grants OFF"
);

const r1 = await grantInviteLadderOnSettle({
  inviteeUserId: "101",
  inviterUserId: "55",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_smoke_1",
  program: readInviteProgram(),
});
assert(r1.ok === true && !r1.already, "first qualify ok");
assert(r1.inviterGrant?.ok && r1.inviteeGrant?.ok, "dual +5 posted");
assert(r1.success_count === 1, "success_count=1");

const r1b = await grantInviteLadderOnSettle({
  inviteeUserId: "101",
  inviterUserId: "55",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_smoke_1_retry",
  program: readInviteProgram(),
});
assert(
  r1b.already === true || r1b.error_code === "INVITE_ALREADY_QUALIFIED",
  "idempotent qualify"
);

for (const invitee of ["102", "103", "104"]) {
  const r = await grantInviteLadderOnSettle({
    inviteeUserId: invitee,
    inviterUserId: "55",
    paidBeforeDeep: 0,
    paidAfterDeep: 30,
    orderId: `ord_smoke_${invitee}`,
    program: readInviteProgram(),
  });
  assert(r.ok, `qualify ${invitee}`);
}
const store = readInviteLadderStore();
assert(store.tier_progress["55"]?.tier_3_at, "tier_3_at set");
assert(
  store.ledger.some(
    (l) => l.idempotency_key === inviteTierKey("55", 3) && l.status === "posted"
  ),
  "tier 3 ledger posted"
);
assert(
  store.ledger.some(
    (l) =>
      l.idempotency_key === inviteSuccessInviterKey("101") &&
      l.status === "posted"
  ),
  "inviter +5 ledger posted"
);
assert(store.tier_progress["55"].success_count === 4, "success_count=4");

// Keep-tier: revoke one friend → count 3 → tier stays posted
const freezeKeep = freezeQualificationOnRefund({
  inviteeId: "101",
  cause: "refund",
  orderId: "ord_smoke_1",
});
assert(freezeKeep.ok, "refund freeze ok (keep tier)");
assert(freezeKeep.qualification.status === "revoked", "qual revoked");
assert(freezeKeep.clawback?.code === "INVITE_CLAWBACK_MANUAL", "Phase1 manual clawback");
assert(freezeKeep.frozen_ledger.length >= 2, "per-friend ledger rows frozen");
assert(
  !freezeKeep.frozen_ledger.some((r) =>
    String(r.reason || "").startsWith("invite_tier_")
  ),
  "per-friend freeze does not include tier rows"
);
assert(freezeKeep.success_count === 3, "success_count recount=3");
const afterKeep = readInviteLadderStore();
assert(afterKeep.tier_progress["55"]?.tier_3_at, "tier_3_at NOT cleared");
const tierRow = afterKeep.ledger.find(
  (l) => l.idempotency_key === inviteTierKey("55", 3)
);
assert(tierRow?.status === "posted", "tier reward stays posted when count still >=3");

// Drop below 3 → freeze tier ledger, never clear tier_3_at
const freezeDrop = freezeQualificationOnRefund({
  inviteeId: "102",
  cause: "refund",
});
assert(freezeDrop.ok, "freeze drop below tier");
assert(freezeDrop.success_count === 2, "success_count=2");
assert(
  freezeDrop.frozen_tiers.some((r) => r.idempotency_key === inviteTierKey("55", 3)),
  "tier ledger frozen when count < 3"
);
assert(
  readInviteLadderStore().tier_progress["55"]?.tier_3_at,
  "tier_3_at still set after drop (anti-hole)"
);

// Pause payouts still records qualification (fresh inviter for syncState assert)
writeProgram({ rewardsEnabled: false });
const paused = await grantInviteLadderOnSettle({
  inviteeUserId: "201",
  inviterUserId: "88",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_smoke_paused",
  program: readInviteProgram(),
});
assert(paused.ok && paused.payout_paused, "rewardsEnabled=false still ok with pause");
assert(
  paused.qualification?.status === "qualified",
  "qualification recorded while paused"
);
assert(
  readInviteLadderStore().qualifications["201"]?.payout_paused === true,
  "payout_paused persisted"
);
const pausedOutbox = findOutboxByIdempotencyKey(
  `${inviteQualifyKey("201")}:evt`
);
assert(
  pausedOutbox?.status === "pending",
  "paused qualify leaves invite.qualify outbox pending"
);
assert(
  syncStateForInviter("88") === "syncing",
  "syncState syncing while qualify outbox pending"
);

// Resume path: re-enable rewards → clear pause + dual grants + mark outbox done
writeProgram({ rewardsEnabled: true });
const resumed = await grantInviteLadderOnSettle({
  inviteeUserId: "201",
  inviterUserId: "88",
  paidBeforeDeep: 30,
  paidAfterDeep: 40, // not crossing — hits retry/resume path
  orderId: "ord_smoke_resume",
  program: readInviteProgram(),
});
assert(resumed.ok && !resumed.payout_paused, "resume pays when rewards re-enabled");
assert(resumed.inviterGrant?.ok && resumed.inviteeGrant?.ok, "resume dual +5");
assert(
  readInviteLadderStore().qualifications["201"]?.payout_paused !== true,
  "payout_paused cleared on resume"
);
assert(
  findOutboxByIdempotencyKey(`${inviteQualifyKey("201")}:evt`)?.status ===
    "done",
  "resume marks invite.qualify outbox done"
);
assert(
  syncStateForInviter("88") === "ready",
  "syncState ready after resume marks outbox done"
);

// Retry honors budget fuse — no grant while fused
mutateInviteLadderLocked((store) => {
  store.budget.fused = true;
  store.budget.fused_at = new Date().toISOString();
  store.budget.fuse_reason = "smoke";
});
const fusedRetry = await grantInviteLadderOnSettle({
  inviteeUserId: "201",
  inviterUserId: "88",
  paidBeforeDeep: 40,
  paidAfterDeep: 50,
  orderId: "ord_smoke_fuse",
  program: readInviteProgram(),
});
assert(
  fusedRetry.ok && fusedRetry.payout_paused === true,
  "retry respects budget fuse — no grant"
);
assert(
  fusedRetry.pause_reason === "INVITE_BUDGET_FUSE",
  "fuse pause reason"
);
mutateInviteLadderLocked((store) => {
  store.budget.fused = false;
  store.budget.fuse_reason = null;
});

// Terminal revoked — no revive to qualified
const revive = await grantInviteLadderOnSettle({
  inviteeUserId: "101",
  inviterUserId: "55",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_smoke_revive",
  program: readInviteProgram(),
});
assert(
  revive.ok === false && revive.error === "INVITE_QUAL_ALREADY_REVOKED",
  "revoked qual stays terminal"
);
assert(
  readInviteLadderStore().qualifications["101"]?.status === "revoked",
  "status remains revoked"
);

// Phase C must not overwrite frozen ledger
const frozenKey = inviteSuccessInviterKey("101");
const frozenBefore = readInviteLadderStore().ledger.find(
  (l) => l.idempotency_key === frozenKey
);
assert(frozenBefore?.status === "frozen", "101 inviter ledger frozen");
const phaseC = await grantLadderReward({
  userId: "55",
  amount: 5,
  reason: "invite_success_inviter",
  idempotencyKey: frozenKey,
  relationId: frozenBefore.relation_id,
  qualificationId: frozenBefore.qualification_id,
});
assert(
  phaseC.ok === false && phaseC.error === "INVITE_LEDGER_FROZEN",
  "Phase C refuses frozen overwrite"
);
assert(
  readInviteLadderStore().ledger.find((l) => l.idempotency_key === frozenKey)
    ?.status === "frozen",
  "frozen ledger unchanged"
);

// Stale claimed+pending: abandon → failed; immediate steal blocked; after STALE steal OK
const staleInvitee = "301";
const staleKey = inviteSuccessInviteeKey(staleInvitee);
mutateInviteLadderLocked((store) => {
  const old = new Date(Date.now() - STALE_CLAIM_MS - 1000).toISOString();
  store.idempotency[staleKey] = {
    key: staleKey,
    namespace: "invite_success_invitee",
    status: "claimed",
    response_hash: null,
    owner_token: "old-owner",
    created_at: old,
    claimed_at: old,
    last_error_at: null,
    completed_at: null,
  };
  store.credit_fences = store.credit_fences || {};
  store.credit_fences[staleKey] = {
    status: "inflight",
    owner_token: "old-owner",
    at: old, // stale fence — abandon allowed
  };
  store.ledger.push({
    id: 99001,
    user_id: staleInvitee,
    amount_deep: 5,
    reason: "invite_success_invitee",
    status: "pending",
    relation_id: null,
    qualification_id: null,
    idempotency_key: staleKey,
    created_at: old,
    updated_at: old,
  });
});
const abandoned = await grantLadderReward({
  userId: staleInvitee,
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: staleKey,
  relationId: null,
  qualificationId: null,
});
assert(
  abandoned.ok === false && abandoned.error === "needs_retry",
  "stale pending abandoned this turn (no credit)"
);
assert(
  readInviteLadderStore().ledger.find((l) => l.idempotency_key === staleKey)
    ?.status === "failed",
  "stale pending marked failed (abandon)"
);
const fenceAfterAbandon = readInviteLadderStore().credit_fences?.[staleKey];
assert(
  fenceAfterAbandon?.status === "expired" &&
    fenceAfterAbandon?.owner_token === "old-owner",
  "abandon expires inflight fence but keeps original owner_token"
);
const tooSoon = await grantLadderReward({
  userId: staleInvitee,
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: staleKey,
  relationId: null,
  qualificationId: null,
});
assert(
  tooSoon.ok === false &&
    (tooSoon.error === "in_flight" || tooSoon.error === "needs_retry"),
  "expired fence steal waits full STALE window"
);
await new Promise((r) => setTimeout(r, STALE_CLAIM_MS + 20));
const stolen = await grantLadderReward({
  userId: staleInvitee,
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: staleKey,
  relationId: null,
  qualificationId: null,
});
assert(stolen.ok === true, "after STALE, failed claim stolen and posted");
assert(
  readInviteLadderStore().ledger.find((l) => l.idempotency_key === staleKey)
    ?.status === "posted",
  "abandoned pending recovered to posted via delayed failed steal"
);
assert(
  readInviteLadderStore().credit_fences?.[staleKey]?.status === "done",
  "credit fence done after successful New API"
);
assert(
  readInviteLadderStore().credited_keys?.[staleKey]?.status === "done",
  "credited_keys records done New API tag"
);
assert(STALE_CLAIM_MS <= 1000, "smoke uses short STALE_CLAIM_MS");

// reserved is NEVER stealable (even if aged past STALE)
const raceKey = inviteSuccessInviteeKey("302");
mutateInviteLadderLocked((store) => {
  const old = new Date(Date.now() - STALE_CLAIM_MS - 1000).toISOString();
  store.idempotency[raceKey] = {
    key: raceKey,
    namespace: "invite_success_invitee",
    status: "claimed",
    response_hash: { status: "failed", error: "INVITE_CREDIT_ABANDONED" },
    owner_token: "orig-owner",
    created_at: old,
    claimed_at: old,
    last_error_at: old,
    completed_at: null,
  };
  store.credit_fences = store.credit_fences || {};
  store.credit_fences[raceKey] = {
    status: "expired",
    owner_token: "orig-owner",
    at: old,
    expired_at: old,
    reason: "INVITE_CREDIT_ABANDONED",
  };
  store.credited_keys = store.credited_keys || {};
  store.credited_keys[raceKey] = {
    status: "reserved",
    owner: "orig-owner",
    tag: raceKey,
    at: old, // aged — still not stealable
  };
  store.ledger.push({
    id: 99002,
    user_id: "302",
    amount_deep: 5,
    reason: "invite_success_invitee",
    status: "failed",
    last_error: "INVITE_CREDIT_ABANDONED",
    relation_id: null,
    qualification_id: null,
    idempotency_key: raceKey,
    created_at: old,
    updated_at: old,
  });
});
const blockedSteal = await grantLadderReward({
  userId: "302",
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: raceKey,
  relationId: null,
  qualificationId: null,
});
assert(
  blockedSteal.ok === false,
  "stealer blocked while reserved (even stale)"
);
assert(
  readInviteLadderStore().credited_keys[raceKey]?.status === "reserved" &&
    readInviteLadderStore().credited_keys[raceKey]?.owner === "orig-owner",
  "aged reserved never transferred"
);
const [a, b] = await Promise.all([
  grantLadderReward({
    userId: "302",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: raceKey,
    relationId: null,
    qualificationId: null,
  }),
  grantLadderReward({
    userId: "302",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: raceKey,
    relationId: null,
    qualificationId: null,
  }),
]);
assert(
  [a, b].every((r) => r.ok === false),
  "concurrent steals cannot take reserved tag"
);
assert(
  readInviteLadderStore().credited_keys[raceKey]?.status === "reserved",
  "reserved survives concurrent steal attempts"
);

// Timeout → mark failed → then steal succeeds once
const hangKey = inviteSuccessInviteeKey("304");
const prevHang = process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS;
const prevTimeout = process.env.CD_INVITE_CREDIT_TIMEOUT_MS;
process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS = "5000";
process.env.CD_INVITE_CREDIT_TIMEOUT_MS = "60";
// Re-import CREDIT_TIMEOUT_MS is baked at module load — hang uses signal.abort from
// runCreditWithTimeout which reads CREDIT_TIMEOUT_MS at call time... actually it's
// const at module load. Force hang shorter than default by using hang that respects
// AbortSignal from runCreditWithTimeout — but CREDIT_TIMEOUT_MS is already 60_000
// unless we set env BEFORE import. Smoke imported STALE with env set early.
// Workaround: call with short hang by setting env before dynamic import of qualify
// is already loaded. So instead simulate timeout path by marking failed after hang
// is impractical. Use direct mutate + grant after simulating waiter timeout outcome,
// PLUS a live hang test via reloading module.
{
  // Live timeout: dynamic re-import with short CREDIT_TIMEOUT_MS
  process.env.CD_INVITE_CREDIT_TIMEOUT_MS = "50";
  process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS = "3000";
  process.env.CD_INVITE_STALE_CLAIM_MS = String(STALE_CLAIM_MS);
  const fresh = await import(
    `../lib/invite-qualify.js?timeout_smoke=${Date.now()}`
  );
  const timed = await fresh.grantLadderReward({
    userId: "304",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: hangKey,
    relationId: null,
    qualificationId: null,
  });
  assert(
    timed.ok === false && timed.error === "INVITE_CREDIT_TIMEOUT",
    "hung credit times out"
  );
  assert(
    readInviteLadderStore().credited_keys[hangKey]?.status === "failed",
    "timeout marks reservation failed (stealable after STALE)"
  );
  assert(
    readInviteLadderStore().ledger.find((l) => l.idempotency_key === hangKey)
      ?.last_error === "INVITE_CREDIT_TIMEOUT",
    "ledger records INVITE_CREDIT_TIMEOUT"
  );
  // Still blocked until STALE after failed.at
  const tooSoonHang = await fresh.grantLadderReward({
    userId: "304",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: hangKey,
    relationId: null,
    qualificationId: null,
  });
  assert(
    tooSoonHang.ok === false,
    "failed reservation not stealable until STALE"
  );
  // Age failed reservation + fence
  mutateInviteLadderLocked((store) => {
    const aged = new Date(Date.now() - STALE_CLAIM_MS - 1000).toISOString();
    if (store.credited_keys[hangKey]) store.credited_keys[hangKey].at = aged;
    if (store.credit_fences[hangKey]) {
      store.credit_fences[hangKey].at = aged;
      store.credit_fences[hangKey].status = "failed";
    }
    const claim = store.idempotency[hangKey];
    if (claim) claim.last_error_at = aged;
  });
  process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS = "";
  const afterTimeout = await fresh.grantLadderReward({
    userId: "304",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: hangKey,
    relationId: null,
    qualificationId: null,
  });
  assert(afterTimeout.ok === true, "after timeout+STALE steal succeeds once");
  assert(
    readInviteLadderStore().credited_keys[hangKey]?.status === "done",
    "post-timeout steal ends done"
  );
}
if (prevHang == null) delete process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS;
else process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS = prevHang;
if (prevTimeout == null) delete process.env.CD_INVITE_CREDIT_TIMEOUT_MS;
else process.env.CD_INVITE_CREDIT_TIMEOUT_MS = prevTimeout;

// Fresh dual parallel grant — single winner via reserve
const freshKey = inviteSuccessInviteeKey("303");
const [c1, c2] = await Promise.all([
  grantLadderReward({
    userId: "303",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: freshKey,
    relationId: null,
    qualificationId: null,
  }),
  grantLadderReward({
    userId: "303",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: freshKey,
    relationId: null,
    qualificationId: null,
  }),
]);
assert(
  [c1, c2].filter((r) => r.ok).length >= 1,
  "fresh parallel: at least one ok"
);
assert(
  readInviteLadderStore().credited_keys[freshKey]?.status === "done",
  "fresh parallel: single done reservation"
);

// Terminal revoke clears pending qualify outbox (sync leaves syncing)
writeProgram({ rewardsEnabled: false });
const pauseRev = await grantInviteLadderOnSettle({
  inviteeUserId: "501",
  inviterUserId: "99",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_smoke_rev_pause",
  program: readInviteProgram(),
});
assert(pauseRev.ok && pauseRev.payout_paused, "pause qualify for revoke outbox test");
assert(
  findOutboxByIdempotencyKey(`${inviteQualifyKey("501")}:evt`)?.status ===
    "pending",
  "qualify outbox pending before revoke"
);
const revFreeze = freezeQualificationOnRefund({ inviteeId: "501", cause: "refund" });
assert(revFreeze.ok, "revoke paused qualification");
assert(
  findOutboxByIdempotencyKey(`${inviteQualifyKey("501")}:evt`)?.status ===
    "done",
  "terminal revoke marks invite.qualify outbox done"
);
assert(
  syncStateForInviter("99") === "ready",
  "syncState ready after terminal revoke clears qualify outbox"
);

// Daily cap deny releases invite_qualify claim (no permanent in_flight)
writeProgram({ dailySuccessCapPerInviter: 1, rewardsEnabled: true });
// inviter 77 has 0; first OK, second hits cap
const cap1 = await grantInviteLadderOnSettle({
  inviteeUserId: "401",
  inviterUserId: "77",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_cap_1",
  program: readInviteProgram(),
});
assert(cap1.ok, "first under daily cap ok");
const cap2 = await grantInviteLadderOnSettle({
  inviteeUserId: "402",
  inviterUserId: "77",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_cap_2",
  program: readInviteProgram(),
});
assert(cap2.error === "INVITE_DAILY_CAP", "second hits INVITE_DAILY_CAP");
assert(
  !readInviteLadderStore().idempotency[inviteQualifyKey("402")],
  "invite_qualify claim released on cap deny"
);
// Cap raised — previously denied invitee can qualify (claim was released)
writeProgram({ dailySuccessCapPerInviter: 5, rewardsEnabled: true });
const capRetry = await grantInviteLadderOnSettle({
  inviteeUserId: "402",
  inviterUserId: "77",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  orderId: "ord_cap_2b",
  program: readInviteProgram(),
});
assert(capRetry.ok === true, "after claim release, qualify succeeds when cap allows");

console.log("SMOKE_OK", tmp);
