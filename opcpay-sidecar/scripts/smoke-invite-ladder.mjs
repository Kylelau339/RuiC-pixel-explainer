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
  inviteCrossingOutboxKey,
  processPendingCrossingQualifyOutboxes,
  pickInviterAfterResolve,
  STALE_CLAIM_MS,
} = await import("../lib/invite-qualify.js");
const {
  readInviteLadderStore,
  mutateInviteLadderLocked,
} = await import("../lib/invite-ladder-store.js");
const {
  findOutboxByIdempotencyKey,
  syncStateForInviter,
  nextUtcMidnightIso,
} = await import("../lib/invite-outbox.js");
const { runSettleRecoverOnce } = await import("../lib/settle-recover.js");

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
const freezeKeep = await freezeQualificationOnRefund({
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
const freezeDrop = await freezeQualificationOnRefund({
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

// Crash leftover reserved → ambiguous (never re-call non-idempotent add_quota)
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
    at: old,
  };
  store.credited_keys = store.credited_keys || {};
  store.credited_keys[staleKey] = {
    status: "reserved",
    owner: "old-owner",
    tag: staleKey,
    at: old,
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
globalThis.__inviteNewApiCalls = 0;
const recovered = await grantLadderReward({
  userId: staleInvitee,
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: staleKey,
  relationId: null,
  qualificationId: null,
});
assert(
  recovered.ok === false &&
    recovered.error === "INVITE_CREDIT_AMBIGUOUS" &&
    recovered.needs_manual === true,
  "crash leftover reserved → needs_manual (no re-credit)"
);
assert(
  readInviteLadderStore().credited_keys?.[staleKey]?.status === "ambiguous",
  "crash leftover promoted to ambiguous"
);
assert(
  globalThis.__inviteNewApiCalls === 0,
  "crash leftover never calls New API"
);
assert(STALE_CLAIM_MS <= 1000, "smoke uses short STALE_CLAIM_MS");

// Parallel grants: exclusive lock → exactly one New API call, both succeed (posted/already)
const freshKey = inviteSuccessInviteeKey("303");
globalThis.__inviteNewApiCalls = 0;
process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS = "80";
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
delete process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS;
assert(
  [c1, c2].every((r) => r.ok === true),
  "parallel grants: both ok (posted then already / wait on lock)"
);
assert(
  globalThis.__inviteNewApiCalls === 1,
  "parallel grants: exactly one New API call"
);
assert(
  readInviteLadderStore().credited_keys[freshKey]?.status === "done",
  "parallel grants: single done credit tag"
);
assert(
  readInviteLadderStore().ledger.filter((l) => l.idempotency_key === freshKey)
    .length === 1,
  "parallel grants: single ledger row"
);

// Timeout → ambiguous; next settle must NOT re-call add_quota
const hangKey = inviteSuccessInviteeKey("304");
{
  process.env.CD_INVITE_CREDIT_TIMEOUT_MS = "50";
  process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS = "3000";
  process.env.CD_INVITE_STALE_CLAIM_MS = String(STALE_CLAIM_MS);
  const fresh = await import(
    `../lib/invite-qualify.js?timeout_smoke=${Date.now()}`
  );
  globalThis.__inviteNewApiCalls = 0;
  const timed = await fresh.grantLadderReward({
    userId: "304",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: hangKey,
    relationId: null,
    qualificationId: null,
  });
  assert(
    timed.ok === false && timed.error === "INVITE_CREDIT_AMBIGUOUS",
    "hung credit → ambiguous (not failed retry)"
  );
  assert(
    readInviteLadderStore().credited_keys[hangKey]?.status === "ambiguous",
    "timeout marks reservation ambiguous"
  );
  const callsAfterTimeout = globalThis.__inviteNewApiCalls;
  delete process.env.CD_INVITE_SMOKE_MOCK_CREDIT_HANG_MS;
  const afterTimeout = await fresh.grantLadderReward({
    userId: "304",
    amount: 5,
    reason: "invite_success_invitee",
    idempotencyKey: hangKey,
    relationId: null,
    qualificationId: null,
  });
  assert(
    afterTimeout.ok === false &&
      afterTimeout.error === "INVITE_CREDIT_AMBIGUOUS" &&
      afterTimeout.needs_manual === true,
    "after ambiguous, next settle skips New API (needs_manual)"
  );
  assert(
    globalThis.__inviteNewApiCalls === callsAfterTimeout,
    "ambiguous path never re-issues add_quota"
  );
  delete process.env.CD_INVITE_CREDIT_TIMEOUT_MS;
}

// Post-fetch HTTP failure → ambiguous (never failed+retry)
const httpFailKey = inviteSuccessInviteeKey("305");
process.env.CD_INVITE_SMOKE_MOCK_CREDIT_FAIL = "1";
const httpFail = await grantLadderReward({
  userId: "305",
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: httpFailKey,
  relationId: null,
  qualificationId: null,
});
delete process.env.CD_INVITE_SMOKE_MOCK_CREDIT_FAIL;
assert(
  httpFail.ok === false &&
    httpFail.error === "INVITE_CREDIT_AMBIGUOUS" &&
    httpFail.needs_manual === true,
  "post-fetch HTTP fail → ambiguous needs_manual"
);
assert(
  readInviteLadderStore().credited_keys[httpFailKey]?.status === "ambiguous",
  "post-fetch fail marks ambiguous (not failed)"
);
const httpFailRetry = await grantLadderReward({
  userId: "305",
  amount: 5,
  reason: "invite_success_invitee",
  idempotencyKey: httpFailKey,
  relationId: null,
  qualificationId: null,
});
assert(
  httpFailRetry.ok === false && httpFailRetry.needs_manual === true,
  "post-fetch ambiguous never retries add_quota"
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
const revFreeze = await freezeQualificationOnRefund({
  inviteeId: "501",
  cause: "refund",
});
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

// Lock timeout on settlePaid: no local credit, no settled/PAID (webhook must retry)
const { settlePaid, saveIntent, getCreditBalance, getIntent } = await import(
  "../lib/store.js"
);
const { acquireInviteLadderLockAsync } = await import(
  "../lib/invite-ladder-store.js"
);
const lockHolder = await acquireInviteLadderLockAsync({ timeoutMs: 2_000 });
process.env.CD_INVITE_FENCE_LOCK_WAIT_MS = "250";
const lockBusyKey = `smoke_lock_busy_${Date.now()}`;
saveIntent({
  userId: "cd_uid_901",
  idempotencyKey: lockBusyKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const lockBusySettle = await settlePaid({
  userId: "cd_uid_901",
  idempotencyKey: lockBusyKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_FENCE_LOCK_WAIT_MS;
lockHolder.release();
assert(
  lockBusySettle.ok === false &&
    lockBusySettle.error === "in_flight" &&
    lockBusySettle.retryable === true &&
    lockBusySettle.settled === false &&
    lockBusySettle.credit == null,
  "lock timeout settle → in_flight, no local credit"
);
assert(
  getIntent("cd_uid_901", lockBusyKey)?.settled !== true &&
    getIntent("cd_uid_901", lockBusyKey)?.status !== "PAID",
  "lock timeout does not mark intent settled/PAID"
);
assert(
  (getCreditBalance("cd_uid_901")?.deep || 0) === 0,
  "lock timeout skips local wallet credit"
);
assert(
  readInviteLadderStore().credited_keys[`opcpay:901:${lockBusyKey}`] == null,
  "lock timeout never marks fence done/reserved"
);

// Round-14: qualify lock fail AFTER wallet — still PAID; crossing outbox pending
writeProgram({ rewardsEnabled: true, dailySuccessCapPerInviter: 50 });
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
process.env.CD_INVITE_SMOKE_QUALIFY_LOCK_FAIL = "1";
const qualFailKey = `smoke_qual_lock_${Date.now()}`;
saveIntent({
  userId: "cd_uid_912",
  idempotencyKey: qualFailKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const qualFailSettle = await settlePaid({
  userId: "cd_uid_912",
  idempotencyKey: qualFailKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
assert(
  qualFailSettle.ok === true &&
    qualFailSettle.settled === true &&
    qualFailSettle.inviteLadder?.retryable === true &&
    qualFailSettle.inviteLadder?.error === "in_flight",
  "qualify lock fail → PAID with invite retryable in_flight"
);
assert(
  getIntent("cd_uid_912", qualFailKey)?.settled === true &&
    getIntent("cd_uid_912", qualFailKey)?.status === "PAID",
  "qualify lock fail still marks PAID (Round-14)"
);
assert(
  readInviteLadderStore().credited_keys[`opcpay:912:${qualFailKey}`]?.status ===
    "done",
  "wallet fence stays done after qualify lock fail"
);
assert(
  (getCreditBalance("cd_uid_912")?.deep || 0) === 30,
  "local credit kept after qualify lock fail (fenced done)"
);
assert(
  !readInviteLadderStore().qualifications["912"],
  "qualification not recorded on qualify lock fail"
);
const qualFailOrderId = qualFailSettle.order?.id;
assert(
  findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("912", qualFailOrderId)
  )?.status === "pending",
  "crossing qualify outbox pending after qualify lock fail"
);
delete process.env.CD_INVITE_SMOKE_QUALIFY_LOCK_FAIL;
// Round-15: recover via processPendingCrossingQualifyOutboxes (real drain path)
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
// Clear next_run_at so due scanner picks it up immediately
{
  const pendingCross = findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("912", qualFailOrderId)
  );
  if (pendingCross?.status === "pending") {
    const { markOutboxRetryAt } = await import("../lib/invite-outbox.js");
    markOutboxRetryAt(pendingCross.id, "smoke_force_due", new Date(0).toISOString(), {
      countAttempt: false,
    });
  }
}
const drain = await processPendingCrossingQualifyOutboxes({
  limit: 10,
  program: readInviteProgram(),
});
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
assert(
  drain.processed >= 1 && drain.results.some((r) => r.ok),
  "recover qualify via processPendingCrossingQualifyOutboxes"
);
assert(
  readInviteLadderStore().qualifications["912"]?.status === "qualified",
  "recover records ≥30 qualification"
);
assert(
  findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("912", qualFailOrderId)
  )?.status === "done",
  "crossing outbox marked done after recover payouts"
);
assert(
  readInviteLadderStore().credited_keys[`opcpay:912:${qualFailKey}`]?.status ===
    "done",
  "recover keeps single paid fence done (no second reserve)"
);
// 30 paid + invitee +5 ladder reward (not a second paid SKU credit)
assert(
  (getCreditBalance("cd_uid_912")?.deep || 0) === 35,
  "recover: paid 30 + invitee +5, not double paid SKU"
);

// Retry after order already appended must not double-count paid crossing
const { listOrders } = await import("../lib/store.js");
const dupKey = `smoke_dup_paid_${Date.now()}`;
saveIntent({
  userId: "cd_uid_920",
  idempotencyKey: dupKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
const firstDup = await settlePaid({
  userId: "cd_uid_920",
  idempotencyKey: dupKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
assert(firstDup.ok === true, "first settle for dup-count test ok");
assert(
  firstDup.paidBeforeDeep === 0 && firstDup.paidAfterDeep === 30,
  "first settle crossing 0→30"
);
const ordersAfterFirst = listOrders().filter(
  (o) => o.idempotencyKey === dupKey && o.status === "paid"
);
assert(ordersAfterFirst.length === 1, "single paid order after first settle");
// Force unsettled + re-settle (simulates recover after order write)
saveIntent({
  ...getIntent("cd_uid_920", dupKey),
  settled: false,
  status: "PENDING",
});
const secondDup = await settlePaid({
  userId: "cd_uid_920",
  idempotencyKey: dupKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
assert(secondDup.ok === true, "second settle with existing order ok");
assert(
  secondDup.paidBeforeDeep === 0 && secondDup.paidAfterDeep === 30,
  "existing order: paidBefore/After still 0→30 (no double-add)"
);
assert(
  listOrders().filter((o) => o.idempotencyKey === dupKey && o.status === "paid")
    .length === 1,
  "still a single paid order after retry"
);

// Round-14: pending_risk → PAID + crossing outbox; invite retryable
mutateInviteLadderLocked((store) => {
  store.relations["930"] = {
    id: "rel_smoke_risk",
    invitee_id: "930",
    inviter_id: "88",
    status: "pending_risk",
    bound_at: new Date().toISOString(),
  };
});
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
const riskKey = `smoke_risk_${Date.now()}`;
saveIntent({
  userId: "cd_uid_930",
  idempotencyKey: riskKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const riskSettle = await settlePaid({
  userId: "cd_uid_930",
  idempotencyKey: riskKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
assert(
  riskSettle.ok === true &&
    riskSettle.settled === true &&
    riskSettle.inviteLadder?.retryable === true &&
    riskSettle.inviteLadder?.reason === "pending_risk",
  "pending_risk → PAID with invite retryable"
);
assert(
  getIntent("cd_uid_930", riskKey)?.settled === true &&
    getIntent("cd_uid_930", riskKey)?.status === "PAID",
  "pending_risk still marks PAID (Round-14)"
);
assert(
  findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("930", riskSettle.order?.id)
  )?.status === "pending",
  "pending_risk leaves crossing outbox pending"
);

// Organic ≥50 independent of invite retryable (snapshot path)
const organicKey = `smoke_organic_${Date.now()}`;
saveIntent({
  userId: "cd_uid_940",
  idempotencyKey: organicKey,
  deep: 50,
  gross: 5,
  rail: "opcpay",
  chargingOption: { price: 5 },
  status: "PENDING",
  settled: false,
});
mutateInviteLadderLocked((store) => {
  store.relations["940"] = {
    id: "rel_smoke_organic",
    invitee_id: "940",
    inviter_id: "88",
    status: "pending_risk",
    bound_at: new Date().toISOString(),
  };
});
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
const organicSettle = await settlePaid({
  userId: "cd_uid_940",
  idempotencyKey: organicKey,
  deep: 50,
  gross: 5,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
assert(
  organicSettle.ok === true &&
    organicSettle.settled === true &&
    organicSettle.firstTopupBonus?.ok === true,
  "organic ≥50 bonus posts even when invite pending_risk"
);
assert(
  organicSettle.inviteLadder?.reason === "pending_risk",
  "organic settle still reports invite pending_risk"
);

// Security MEDIUM: revoked qual blocks grantLadderReward under lock
const blockedGrant = await grantLadderReward({
  userId: "55",
  amount: 5,
  reason: "invite_success_inviter",
  idempotencyKey: `smoke_blocked_qual_${Date.now()}`,
  relationId: null,
  qualificationId: freezeKeep.qualification.id,
});
assert(
  blockedGrant.ok === false &&
    blockedGrant.error === "INVITE_QUAL_ALREADY_REVOKED",
  "grantLadderReward re-checks revoked qualification under lock"
);

// Round-15: pause leaves crossing outbox recoverable (not done)
writeProgram({ rewardsEnabled: false });
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
const pauseCrossKey = `smoke_pause_cross_${Date.now()}`;
saveIntent({
  userId: "cd_uid_950",
  idempotencyKey: pauseCrossKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const pauseCrossSettle = await settlePaid({
  userId: "cd_uid_950",
  idempotencyKey: pauseCrossKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
assert(pauseCrossSettle.settled === true, "pause settle still PAID");
assert(
  findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("950", pauseCrossSettle.order?.id)
  )?.status === "pending",
  "pause leaves crossing outbox pending (recoverable)"
);

// Round-15: daily cap schedules next UTC midnight (not dead same day)
writeProgram({ dailySuccessCapPerInviter: 1, rewardsEnabled: true });
process.env.CD_INVITE_SMOKE_INVITER_ID = "77";
const capCrossKey = `smoke_cap_cross_${Date.now()}`;
// Cap already used by 401 earlier; force a due crossing for 960
mutateInviteLadderLocked((store) => {
  store.relations["960"] = {
    id: "rel_smoke_cap960",
    invitee_id: "960",
    inviter_id: "77",
    status: "active",
    bound_at: new Date().toISOString(),
  };
});
const { enqueueCrossingQualifyOutbox } = await import("../lib/invite-qualify.js");
const { markOutboxRetryAt } = await import("../lib/invite-outbox.js");
const capObx = enqueueCrossingQualifyOutbox({
  inviteeId: "960",
  orderId: "ord_cap_cross_960",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  deep: 30,
  idempotencyKey: capCrossKey,
  inviterId: "77",
});
assert(capObx?.id, "cap crossing outbox enqueued");
markOutboxRetryAt(capObx.id, "smoke_force_due", new Date(0).toISOString(), {
  countAttempt: false,
});
const capDrain = await processPendingCrossingQualifyOutboxes({
  limit: 5,
  program: readInviteProgram(),
});
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
const capRow = findOutboxByIdempotencyKey(
  inviteCrossingOutboxKey("960", "ord_cap_cross_960")
);
assert(
  capDrain.results.some((r) => r.out?.error === "INVITE_DAILY_CAP"),
  "scanner sees INVITE_DAILY_CAP"
);
assert(capRow?.status === "pending", "daily cap keeps crossing pending");
assert(
  capRow?.next_run_at &&
    String(capRow.next_run_at) >= nextUtcMidnightIso().slice(0, 10),
  "daily cap next_run_at is next UTC day"
);
assert(capRow?.status !== "dead", "daily cap does not dead-letter same day");

// Round-15: settle-recover tick drains crossing outboxes
writeProgram({ rewardsEnabled: true, dailySuccessCapPerInviter: 50 });
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
const recoverObx = enqueueCrossingQualifyOutbox({
  inviteeId: "970",
  orderId: "ord_recover_970",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  deep: 30,
  idempotencyKey: `smoke_recover_${Date.now()}`,
  inviterId: null,
});
mutateInviteLadderLocked((store) => {
  store.relations["970"] = {
    id: "rel_smoke_970",
    invitee_id: "970",
    inviter_id: "88",
    status: "active",
    bound_at: new Date().toISOString(),
  };
});
markOutboxRetryAt(recoverObx.id, "smoke_force_due", new Date(0).toISOString(), {
  countAttempt: false,
});
const recoverTick = await runSettleRecoverOnce();
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
assert(
  recoverTick.ok === true &&
    (recoverTick.crossing_processed >= 1 ||
      recoverTick.crossingRecover?.processed >= 1),
  "settle-recover drains crossing qualify outboxes"
);
assert(
  findOutboxByIdempotencyKey(inviteCrossingOutboxKey("970", "ord_recover_970"))
    ?.status === "done",
  "settle-recover marks crossing done after payouts"
);
assert(
  readInviteLadderStore().qualifications["970"]?.status === "qualified",
  "settle-recover records qualification via crossing drain"
);

// Round-16: soft holds must not dead-letter after many scans
writeProgram({ rewardsEnabled: false });
process.env.CD_INVITE_SMOKE_INVITER_ID = "88";
const holdObx = enqueueCrossingQualifyOutbox({
  inviteeId: "980",
  orderId: "ord_hold_980",
  paidBeforeDeep: 0,
  paidAfterDeep: 30,
  deep: 30,
  idempotencyKey: `smoke_hold_${Date.now()}`,
  inviterId: "88",
});
mutateInviteLadderLocked((store) => {
  store.relations["980"] = {
    id: "rel_smoke_980",
    invitee_id: "980",
    inviter_id: "88",
    status: "active",
    bound_at: new Date().toISOString(),
  };
});
const { markOutboxHold } = await import("../lib/invite-outbox.js");
for (let i = 0; i < 12; i++) {
  markOutboxRetryAt(holdObx.id, "smoke_force_due", new Date(0).toISOString(), {
    countAttempt: false,
  });
  await processPendingCrossingQualifyOutboxes({
    limit: 5,
    program: readInviteProgram(),
  });
}
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
const holdRow = findOutboxByIdempotencyKey(
  inviteCrossingOutboxKey("980", "ord_hold_980")
);
assert(holdRow?.status === "pending", "pause soft-hold stays pending after 12 scans");
assert(holdRow?.status !== "dead", "pause soft-hold never dead-letters");
assert(
  (Number(holdRow?.attempts) || 0) < 8,
  "soft-hold does not advance attempts toward MAX_ATTEMPTS"
);

// Round-17: confirmed organic ≥30 clears crossing outbox (no infinite soft-hold)
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
process.env.CD_INVITE_SMOKE_ORGANIC_IDS = "990";
writeProgram({ rewardsEnabled: true, dailySuccessCapPerInviter: 50 });
const organicTermKey = `smoke_organic_term_${Date.now()}`;
saveIntent({
  userId: "cd_uid_990",
  idempotencyKey: organicTermKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const organicTerm = await settlePaid({
  userId: "cd_uid_990",
  idempotencyKey: organicTermKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_ORGANIC_IDS;
assert(organicTerm.ok === true && organicTerm.settled === true, "organic settle PAID");
assert(
  organicTerm.inviteLadder?.reason === "organic" &&
    organicTerm.inviteLadder?.retryable === false,
  "organic invite ladder is terminal ineligible"
);
assert(
  findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("990", organicTerm.order?.id)
  )?.status === "done",
  "organic crossing outbox marked done (not pending forever)"
);
assert(
  !readInviteLadderStore().qualifications["990"],
  "organic does not record invite qualification"
);
// Hold row for 980 must still be pending (organic resolve must not starve/clear others)
assert(
  findOutboxByIdempotencyKey(inviteCrossingOutboxKey("980", "ord_hold_980"))
    ?.status === "pending",
  "organic settle does not clear other soft-held crossing outboxes"
);

// Round-18a: local relation present + remote inviter_id 0 → still grants
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
process.env.CD_INVITE_SMOKE_ORGANIC_IDS = "991"; // remote returns null
mutateInviteLadderLocked((store) => {
  store.relations["991"] = {
    id: "rel_smoke_991",
    invitee_id: "991",
    inviter_id: "88",
    status: "active",
    bound_at: new Date().toISOString(),
  };
});
writeProgram({ rewardsEnabled: true, dailySuccessCapPerInviter: 50 });
const localRelKey = `smoke_local_rel_${Date.now()}`;
saveIntent({
  userId: "cd_uid_991",
  idempotencyKey: localRelKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const localRelSettle = await settlePaid({
  userId: "cd_uid_991",
  idempotencyKey: localRelKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_ORGANIC_IDS;
assert(localRelSettle.settled === true, "local-rel settle PAID");
assert(
  localRelSettle.inviteLadder?.ok === true &&
    readInviteLadderStore().qualifications["991"]?.status === "qualified",
  "local relation + remote 0 still grants dual ladder"
);
assert(
  localRelSettle.inviteLadder?.inviter_source === "local_relation" ||
    localRelSettle.inviteLadder?.inviter_id === "88" ||
    localRelSettle.inviteLadder?.inviterGrant?.ok === true,
  "grant used local relation when remote inviter is 0"
);

// Round-18c: empty getUserById → soft-hold (not organic done)
process.env.CD_INVITE_SMOKE_EMPTY_USER_IDS = "992";
const emptyUserKey = `smoke_empty_user_${Date.now()}`;
saveIntent({
  userId: "cd_uid_992",
  idempotencyKey: emptyUserKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const emptyUserSettle = await settlePaid({
  userId: "cd_uid_992",
  idempotencyKey: emptyUserKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
delete process.env.CD_INVITE_SMOKE_EMPTY_USER_IDS;
assert(emptyUserSettle.settled === true, "empty-user settle still PAID");
assert(
  emptyUserSettle.inviteLadder?.retryable === true &&
    emptyUserSettle.inviteLadder?.reason === "resolve_inviter_failed",
  "empty getUserById soft-holds (not terminal organic)"
);
assert(
  findOutboxByIdempotencyKey(
    inviteCrossingOutboxKey("992", emptyUserSettle.order?.id)
  )?.status === "pending",
  "empty user leaves crossing outbox pending"
);

// Round-19: pending_risk + remote inviter_id 0 → soft-hold (not organic done);
// after activate → grant dual +5
delete process.env.CD_INVITE_SMOKE_INVITER_ID;
process.env.CD_INVITE_SMOKE_ORGANIC_IDS = "993";
mutateInviteLadderLocked((store) => {
  store.relations["993"] = {
    id: "rel_smoke_993",
    invitee_id: "993",
    inviter_id: "88",
    status: "pending_risk",
    bound_at: new Date().toISOString(),
  };
});
writeProgram({ rewardsEnabled: true, dailySuccessCapPerInviter: 50 });
const riskHoldKey = `smoke_risk_hold_${Date.now()}`;
saveIntent({
  userId: "cd_uid_993",
  idempotencyKey: riskHoldKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
  chargingOption: { price: 3 },
  status: "PENDING",
  settled: false,
});
const riskHoldSettle = await settlePaid({
  userId: "cd_uid_993",
  idempotencyKey: riskHoldKey,
  deep: 30,
  gross: 3,
  rail: "opcpay",
});
assert(riskHoldSettle.settled === true, "pending_risk settle still PAID");
assert(
  riskHoldSettle.inviteLadder?.retryable === true &&
    riskHoldSettle.inviteLadder?.reason === "pending_risk",
  "pending_risk + remote 0 soft-holds (not organic)"
);
const riskCrossKey = inviteCrossingOutboxKey("993", riskHoldSettle.order?.id);
assert(
  findOutboxByIdempotencyKey(riskCrossKey)?.status === "pending",
  "pending_risk leaves crossing outbox pending"
);
// Activate relation → drain grants
mutateInviteLadderLocked((store) => {
  if (store.relations["993"]) store.relations["993"].status = "active";
});
{
  const pendingCross = findOutboxByIdempotencyKey(riskCrossKey);
  if (pendingCross?.status === "pending") {
    markOutboxRetryAt(
      pendingCross.id,
      "smoke_force_due",
      new Date(0).toISOString(),
      { countAttempt: false }
    );
  }
}
const riskDrain = await processPendingCrossingQualifyOutboxes({
  limit: 5,
  program: readInviteProgram(),
});
delete process.env.CD_INVITE_SMOKE_ORGANIC_IDS;
assert(
  riskDrain.results.some((r) => r.ok),
  "after activate, crossing drain grants"
);
assert(
  readInviteLadderStore().qualifications["993"]?.status === "qualified",
  "after risk clears, ≥30 qualification recorded"
);
assert(
  findOutboxByIdempotencyKey(riskCrossKey)?.status === "done",
  "after grant, crossing outbox marked done"
);

// API-244: payload alone must NOT invent inviter when remote confirms organic
{
  const payloadOnly = pickInviterAfterResolve("994", null, "88");
  assert(
    payloadOnly.kind === "organic" && !payloadOnly.inviterId,
    "payload-only with remote inviter_id≤0 is organic (never invent)"
  );
  mutateInviteLadderLocked((store) => {
    store.relations["995"] = {
      id: "rel_smoke_995",
      invitee_id: "995",
      inviter_id: "88",
      status: "active",
      bound_at: new Date().toISOString(),
    };
  });
  const localStill = pickInviterAfterResolve("995", null, "77");
  assert(
    localStill.kind === "inviter" &&
      localStill.inviterId === "88" &&
      localStill.source === "local_relation",
    "local active bind still wins when remote is 0 (payload ignored)"
  );
}

console.log("SMOKE_OK", tmp);
