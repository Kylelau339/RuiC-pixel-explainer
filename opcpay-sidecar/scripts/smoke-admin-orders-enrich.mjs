/**
 * Smoke: Admin order enrichment — related first-topup + invite parties (no New API).
 */
import assert from "node:assert/strict";
import {
  findRelatedPaidOrder,
  resolveInviteParties,
  enrichAdminOrders,
  filterOrdersByKeyword,
} from "../lib/admin-orders-enrich.js";

const paid = {
  id: "ord_opc_purchase_sibling",
  createdAt: "2026-11-20T10:00:00.000Z",
  userId: "cd_uid_184",
  rail: "opcpay",
  status: "paid",
  deep: 50,
  packLabel: "50 Deep",
  inviteCrossingSnapshot: {
    paidBeforeDeep: 0,
    paidAfterDeep: 50,
  },
};

const bonus = {
  id: "ord_ftb_184",
  createdAt: "2026-11-20T10:00:01.000Z",
  userId: "cd_uid_184",
  rail: "first_topup_bonus",
  status: "paid",
  deep: 10,
  packLabel: "首充獎勵 +10 Deep",
  idempotencyKey: "first_topup_bonus:184",
};

const inviteInviter = {
  id: "ord_il_9",
  createdAt: "2026-11-21T10:00:00.000Z",
  userId: "cd_uid_55",
  rail: "invite_success_inviter",
  status: "paid",
  deep: 5,
  idempotencyKey: "invite_success_inviter:184",
};

const related = findRelatedPaidOrder(bonus, [bonus, paid]);
assert.equal(related?.id, "ord_opc_purchase_sibling");

// Later top-up must not steal the related link
const laterPaid = {
  id: "ord_opc_later",
  createdAt: "2026-11-20T10:05:00.000Z",
  userId: "cd_uid_184",
  rail: "opcpay",
  status: "paid",
  deep: 30,
};
assert.equal(
  findRelatedPaidOrder(bonus, [laterPaid, bonus, paid])?.id,
  "ord_opc_purchase_sibling"
);
assert.equal(
  findRelatedPaidOrder(bonus, [laterPaid, bonus]),
  null,
  "no prior paid → no related"
);

const parties = resolveInviteParties(inviteInviter, {
  "184": { invitee_id: "184", inviter_id: "55" },
});
assert.equal(parties.inviterId, "55");
assert.equal(parties.inviteeId, "184");

// Ordinary OPCPAY must not get invite labels from relations
const ordinaryParties = resolveInviteParties(paid, {
  "184": { invitee_id: "184", inviter_id: "55" },
});
assert.equal(ordinaryParties.inviterId, null);
assert.equal(ordinaryParties.inviteeId, null);

const tierOrder = {
  id: "ord_il_tier",
  userId: "cd_uid_55",
  rail: "invite_tier_3",
  idempotencyKey: "invite_tier:55:3",
  parties: { role: "invite_tier_3", fromUserId: "55", toUserId: "184" },
  inviteeId: "184",
};
const tierParties = resolveInviteParties(tierOrder, {
  "184": { invitee_id: "184", inviter_id: "55" },
});
assert.equal(tierParties.inviterId, "55");
assert.equal(tierParties.inviteeId, null, "tier not bound to one friend");

const users = {
  "184": { id: 184, username: "buyer184", email: "buyer184@example.com" },
  "55": { id: 55, username: "inviter55", email: "inviter55@example.com" },
};

const enriched = await enrichAdminOrders([bonus, paid, inviteInviter], {
  fetchUser: async (id) => users[String(id)] || null,
  relations: { "184": { invitee_id: "184", inviter_id: "55" } },
});

const ftb = enriched.find((o) => o.id === "ord_ftb_184");
assert.equal(ftb.username, "buyer184");
assert.equal(ftb.email, "buyer184@example.com");
assert.equal(ftb.relatedOrderId, "ord_opc_purchase_sibling");
assert.equal(ftb.user_id, "184");
assert.equal(ftb.parties, undefined, "bonus row has related, not invite parties");

const paidEnriched = enriched.find((o) => o.id === "ord_opc_purchase_sibling");
assert.equal(paidEnriched.parties, undefined, "ordinary paid has no invite label");

const inv = enriched.find((o) => o.id === "ord_il_9");
assert.equal(inv.parties?.from?.username, "inviter55");
assert.equal(inv.parties?.to?.username, "buyer184");
assert.match(String(inv.parties?.label || ""), /inviter55/);

const filtered = filterOrdersByKeyword(enriched, "buyer184");
assert.ok(filtered.some((o) => o.id === "ord_ftb_184"));
assert.ok(filtered.some((o) => o.id === "ord_il_9"));

console.log("smoke-admin-orders-enrich: OK");
