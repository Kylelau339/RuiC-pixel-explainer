import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  openInviteCommissionDb,
  closeInviteCommissionDbs,
  recordCommissionForOrder,
  reverseCommissionByOrder,
  reverseCommissionById,
  getCommissionSummary,
  listCommissionEvents,
  listInvitedFriends,
  claimPendingCommissions,
  adminCommissionOverview,
} from "./invite-commission.js";

function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-ic-test-"));
  const dbPath = path.join(dir, "invite-commission.db");
  const db = openInviteCommissionDb(dbPath);
  const cleanup = () => {
    closeInviteCommissionDbs();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore Windows lock flake */
    }
  };
  return Promise.resolve()
    .then(() => fn(db, dbPath))
    .finally(cleanup);
}

const PROG = {
  activeType: "rebate_commission",
  rewardsEnabled: true,
  rebatePercent: 5,
  rebateMinClaimDeep: 1,
  rebateHoldHours: 0,
  rebateIncludePasses: true,
  rebateCapPerInviteeDeep: 0,
  rebateDurationDays: 0,
};

test("recurring commissions accumulate idempotently across topups and passes", async () => {
  await withTempDb((db) => {
    const r1 = recordCommissionForOrder({
      db,
      inviterId: "10",
      inviteeId: "20",
      orderId: "ord_1",
      sourceKind: "topup",
      baseDeep: 50,
      program: PROG,
      nowMs: 1_000_000,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.already, false);
    assert.equal(r1.commission.commission_deep, 2.5);

    // Duplicate settle is a no-op
    const r1dup = recordCommissionForOrder({
      db,
      inviterId: "10",
      inviteeId: "20",
      orderId: "ord_1",
      sourceKind: "topup",
      baseDeep: 50,
      program: PROG,
      nowMs: 1_001_000,
    });
    assert.equal(r1dup.ok, true);
    assert.equal(r1dup.already, true);

    // Second topup by same friend also earns 5%
    const r2 = recordCommissionForOrder({
      db,
      inviterId: "10",
      inviteeId: "20",
      orderId: "ord_2",
      sourceKind: "topup",
      baseDeep: 30,
      program: PROG,
      nowMs: 1_002_000,
    });
    assert.equal(r2.commission.commission_deep, 1.5);

    // Day card pass purchase earns 5% from CNY -> Deep equivalent (¥9.9 / 0.66 = 15 Deep → 0.75 Deep)
    const r3 = recordCommissionForOrder({
      db,
      inviterId: "10",
      inviteeId: "20",
      orderId: "pass_1",
      sourceKind: "pass",
      grossCny: 9.9,
      program: PROG,
      nowMs: 1_003_000,
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.commission.commission_deep, 0.75);

    const sum = getCommissionSummary("10", {
      db,
      program: PROG,
      nowMs: 1_004_000,
      ladderStore: { relations: { "20": { inviter_id: "10", invitee_id: "20", status: "active", created_at: "2026-12-01T00:00:00Z" } } },
    });
    assert.equal(sum.pending_deep, 4.75);
    assert.equal(sum.lifetime_deep, 4.75);
    assert.equal(sum.invited_count, 1);
    assert.equal(sum.paid_invited_count, 1);
    assert.equal(sum.can_claim, true);
  });
});

test("guards block self-invite, excluded passes, duration expiry, and enforce per-invitee cap", async () => {
  await withTempDb((db) => {
    assert.equal(
      recordCommissionForOrder({ db, inviterId: "10", inviteeId: "10", orderId: "self", baseDeep: 100, program: PROG }).reason,
      "invalid_parties"
    );
    assert.equal(
      recordCommissionForOrder({
        db,
        inviterId: "10",
        inviteeId: "21",
        orderId: "pass_off",
        sourceKind: "pass",
        grossCny: 19.9,
        program: { ...PROG, rebateIncludePasses: false },
      }).reason,
      "passes_excluded"
    );
    assert.equal(
      recordCommissionForOrder({
        db,
        inviterId: "10",
        inviteeId: "22",
        orderId: "expired",
        baseDeep: 100,
        boundAt: "2025-01-01T00:00:00Z",
        nowMs: Date.parse("2026-12-01T00:00:00Z"),
        program: { ...PROG, rebateDurationDays: 30 },
      }).reason,
      "duration_expired"
    );
    const capped = recordCommissionForOrder({
      db,
      inviterId: "10",
      inviteeId: "23",
      orderId: "cap_1",
      baseDeep: 500,
      program: { ...PROG, rebateCapPerInviteeDeep: 10 },
    });
    assert.equal(capped.commission.commission_deep, 10);
    assert.equal(
      recordCommissionForOrder({
        db,
        inviterId: "10",
        inviteeId: "23",
        orderId: "cap_2",
        baseDeep: 100,
        program: { ...PROG, rebateCapPerInviteeDeep: 10 },
      }).reason,
      "invitee_cap_reached"
    );
  });
});

test("hold hours, min claim, atomic double-claim protection, and preflight rollback", async () => {
  await withTempDb(async (db) => {
    const heldProg = { ...PROG, rebateHoldHours: 24, rebateMinClaimDeep: 2 };
    recordCommissionForOrder({ db, inviterId: "11", inviteeId: "31", orderId: "h1", baseDeep: 30, program: heldProg, nowMs: 10_000 });
    const sHold = getCommissionSummary("11", { db, program: heldProg, nowMs: 20_000, ladderStore: { relations: {} } });
    assert.equal(sHold.pending_deep, 0);
    assert.equal(sHold.holding_deep, 1.5);

    const matureNow = 10_000 + 25 * 3_600_000;
    const tooSmall = await claimPendingCommissions({ db, inviterId: "11", idempotencyKey: "k_small", program: heldProg, nowMs: matureNow });
    assert.equal(tooSmall.ok, false);
    assert.equal(tooSmall.error, "below_min_claim");

    recordCommissionForOrder({ db, inviterId: "11", inviteeId: "31", orderId: "h2", baseDeep: 30, program: heldProg, nowMs: 10_000 });

    // Preflight error rolls back claiming -> pending
    const fail = await claimPendingCommissions(
      { db, inviterId: "11", idempotencyKey: "k_fail", program: heldProg, nowMs: matureNow },
      { creditNewApi: async () => ({ ok: false, error: "no_admin_token", preflight: true }) }
    );
    assert.equal(fail.ok, false);
    assert.equal(getCommissionSummary("11", { db, program: heldProg, nowMs: matureNow, ladderStore: { relations: {} } }).pending_deep, 3);

    // Concurrent claims succeed exactly once
    let credits = 0;
    const creditStub = async (_uid, deep) => {
      credits += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { ok: true, deep };
    };
    const [c1, c2] = await Promise.all([
      claimPendingCommissions({ db, inviterId: "11", idempotencyKey: "k_win", program: heldProg, nowMs: matureNow }, { creditNewApi: creditStub, recordLocalCredit: async () => {} }),
      claimPendingCommissions({ db, inviterId: "11", idempotencyKey: "k_win", program: heldProg, nowMs: matureNow }, { creditNewApi: creditStub, recordLocalCredit: async () => {} }),
    ]);
    assert.equal(credits, 1);
    assert.equal([c1, c2].some((x) => x.ok), true);
    const replay = await claimPendingCommissions({ db, inviterId: "11", idempotencyKey: "k_win", program: heldProg, nowMs: matureNow }, { creditNewApi: creditStub, recordLocalCredit: async () => {} });
    assert.equal(replay.ok, true);
    assert.equal(replay.already, true);
    const after = getCommissionSummary("11", { db, program: heldProg, nowMs: matureNow, ladderStore: { relations: {} } });
    assert.equal(after.pending_deep, 0);
    assert.equal(after.claimed_deep, 3);
    assert.equal(after.lifetime_deep, 3);
  });
});

test("refund reversal, clawback_needed on claimed, and privacy allowlist", async () => {
  await withTempDb(async (db) => {
    const a = recordCommissionForOrder({ db, inviterId: "12", inviteeId: "41", orderId: "rev_1", baseDeep: 100, program: PROG, nowMs: 5_000 });
    const rev = reverseCommissionByOrder("rev_1", "refund", { db, nowMs: 6_000 });
    assert.equal(rev.ok, true);
    assert.equal(rev.status, "reversed");
    assert.equal(getCommissionSummary("12", { db, program: PROG, nowMs: 6_000, ladderStore: { relations: {} } }).pending_deep, 0);

    recordCommissionForOrder({ db, inviterId: "12", inviteeId: "42", orderId: "rev_2", baseDeep: 100, program: PROG, nowMs: 7_000 });
    await claimPendingCommissions(
      { db, inviterId: "12", idempotencyKey: "k_rev2", program: PROG, nowMs: 8_000 },
      { creditNewApi: async () => ({ ok: true }), recordLocalCredit: async () => {} }
    );
    const claw = reverseCommissionByOrder("rev_2", "chargeback", { db, nowMs: 9_000 });
    assert.equal(claw.status, "clawback_needed");

    const ledger = listCommissionEvents("12", { db, nowMs: 9_000 });
    assert.equal(ledger.total, 2);
    for (const item of ledger.items) {
      assert.equal("invitee_id" in item, false);
      assert.equal("inviter_id" in item, false);
      assert.match(item.friend_label, /^好友 #[0-9A-F]{4}$/);
    }

    const friends = listInvitedFriends("12", {
      db,
      ladderStore: {
        relations: {
          "43": { inviter_id: "12", invitee_id: "43", status: "active", created_at: "2026-12-30T00:00:00Z" },
        },
      },
    });
    assert.equal(friends.total, 1);
    assert.equal("invitee_id" in friends.items[0], false);
    assert.equal(friends.items[0].status, "bound");

    const admin = adminCommissionOverview({ db, nowMs: 9_000 });
    assert.equal(admin.totals.reversed_deep, 5);
    assert.equal(admin.totals.clawback_needed_deep, 5);
    assert.equal(reverseCommissionById(a.commission.id, "repeat", { db }).already, true);
  });
});
