---
cursor:
  subagentId: "bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e"
---

# Agent2 status — Invite pay + ledger (API-201)

**Agent:** bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e  
**Updated:** 2026-11-28 13:40 Asia/Taipei  
**Status:** READY FOR REVIEW (overlay + smoke; no VPS deploy this gate)

## Gate

Unblocked after Agent1 `docs/invite-ladder/FREEZE.md` + orchestrator `contracts_frozen: true`.

## Delivered

| Piece | Path |
|-------|------|
| Qualify + ledger + tiers + refund freeze | `internal/opcpay-sidecar/lib/invite-qualify.js` |
| settlePaid overlay | `internal/opcpay-sidecar/lib/store.js` |
| Hit-card NEW grants OFF | `internal/opcpay-sidecar/lib/free-cards.js` (`hitCardEnabled !== true`) |
| Program defaults (≥30, tiers, hitCard false) | `internal/opcpay-sidecar/lib/invite-program.js` + `internal/config/invite-program.json` |
| Smoke | `internal/opcpay-sidecar/scripts/smoke-invite-ladder.mjs` → `SMOKE_OK` |
| Refund freeze design | `internal/invite-ladder/agent2-refund-freeze.md` |
| Shared store (Agent3) | `lib/invite-ladder-store.js` / `lib/invite-outbox.js` (read/write, not owned) |

## Behavior (frozen contracts)

- Success gate: paid cumulative first cross **≥30** (OPCPay+Stripe only)
- Dual **+5** keys: `invite_success_inviter:<inviteeId>`, `invite_success_invitee:<inviteeId>`
- Tiers **3/5/10** → +10/+20/+50 via `invite_tier:<inviterId>:N` (lifetime once; anti-hole)
- Organic `first_topup_bonus` **≥50 +10** retained (separate min)
- Legacy `invitee_first_topup` **not** used for new grants
- Hit-card: **no new** `invite-card:*` grants
- Refund Phase 1: `freezeQualificationOnRefund` → qual revoked/frozen + ledger `frozen` + `INVITE_CLAWBACK_MANUAL` (no auto New API debit)

## Out of scope (other agents)

- Bind / risk graph / summary mint — Agent3 (`invite-ladder.js`)
- Console three-column UI — Agent4
- Quality suite ownership — Agent5
- VPS deploy — not this gate (SSH key present at `internal/ssh/cachedeep-vps` for later)

## Smoke

```text
node scripts/smoke-invite-ladder.mjs
→ SMOKE_OK (cross-30, dual+5, idempotent, tier3, hit-card OFF, refund freeze anti-hole)
```

## Merge notes

See `merge-log.md`. Agent2 does **not** own `invite-ladder.js` (Agent3 bind/summary). Pay/ledger lives in `invite-qualify.js`.

## Bugbot / security follow-up (2026-11-28 13:45 Asia/Taipei)

Fixed on branch after PR #9 review:

1. New API credit tag = unique `idempotency_key` (not shared reason)
2. `rewardsEnabled`/budget fuse → still write `qualification_event` (payout pause only)
3. Exclusive lockfile on invite-ladder JSON + honor `in_flight` claims
4. Failed ledger rows retryable (key left claimed / steal on failed)
5. Refund freeze does not claw still-valid tier rewards via `qualification_id`

Smoke re-run: `SMOKE_OK` (keep-tier + drop-tier + pause-qualifies).
