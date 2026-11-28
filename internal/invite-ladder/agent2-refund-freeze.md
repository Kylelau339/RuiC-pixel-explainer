---
cursor:
  subagentId: "bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e"
---

# Phase 1 refund / revoke freeze path (Agent2)

**Contracts:** `docs/invite-ladder/rules.md` §6, `events.md` `invite.qualification_revoked`, `idempotency.md` `invite_revoke_qual:<qualificationId>`

## Entry

`freezeQualificationOnRefund({ inviteeId | qualificationId | orderId, cause, provisional? })` in `lib/invite-qualify.js`.

Call sites (Phase 1 design — wire when refund listener lands):

1. OPCPay refund notify / Admin mark refunded → `cause: "refund"`
2. Risk revoke → `cause: "risk"`
3. Admin revoke → `cause: "admin"`

## Steps

1. Claim idempotency `invite_revoke_qual:<qualificationId>`
2. Set `qualification_event.status` → `frozen` (provisional) or `revoked` (confirmed)
3. All ledger rows with that `qualification_id` in `posted|pending|failed` → `frozen`
4. Recount `tier_progress.success_count` (qualified only)
5. If count drops below 3/5/10 and `tier_N_at` is set → freeze that tier ledger row; **never clear `tier_N_at`**
6. Enqueue `invite.qualification_revoked`
7. Return `clawback.code = INVITE_CLAWBACK_MANUAL` — ops reverse New API quota by hand (Phase 2+ may auto-debit)

## Non-goals Phase 1

- No automatic `debitNewApiDeep`
- No payment settle replay
- No re-fire of tiers after count recovers (anti-hole)
