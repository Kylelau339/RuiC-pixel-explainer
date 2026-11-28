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
  inviteSuccessInviterKey,
  inviteTierKey,
} = await import("../lib/invite-qualify.js");
const { readInviteLadderStore } = await import("../lib/invite-ladder-store.js");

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

// Pause payouts still records qualification
writeProgram({ rewardsEnabled: false });
const paused = await grantInviteLadderOnSettle({
  inviteeUserId: "201",
  inviterUserId: "55",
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

console.log("SMOKE_OK", tmp);
