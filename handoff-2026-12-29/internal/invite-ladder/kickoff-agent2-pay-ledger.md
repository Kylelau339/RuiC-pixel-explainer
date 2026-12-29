# Kickoff — Agent2 Pay + Ledger (API-201)

**Agent:** bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e  
**Task:** API-201  
**Parent:** API-198  
**Gate:** **UNBLOCKED** — `contracts_frozen: true` (2026-11-28 13:28 Asia/Taipei)  
**Parallel with:** Agent3  
**Contracts:** `docs/invite-ladder/` (+ `FREEZE.md`)

## Mission

Phase 1 overlay on `internal/opcpay-sidecar`: qualify on settlePaid (≥30), dual +5 rewards, tier 3/5/10, ledger states, outbox, idempotency. Honor Kyle locks.

## Wait for

- `internal/invite-ladder/contracts/FREEZE.md`
- OpenAPI + idempotency-keys + rules-freeze

## Kyle locks

- Bind before first top-up (bind itself is Agent3; you enforce qualify only if relation exists and not revoked).
- Rewards never expire / non-transferable (ledger metadata + credit reason).
- **No new hit-card grants** — remove/disable `invite-card` grant path from settle; do not leave a zero-threshold hack.

## Scope (after unblock)

- Threshold 30 via existing paidCumulativeDeep helpers.
- Keys: `invite_success_inviter:<inviteeId>`, `invite_success_invitee:<inviteeId>`, `invite_tier:<inviterId>:3|5|10`.
- Retain organic `first_topup_bonus` ≥50 +10.
- Phase 1 refund: freeze ledger + human; no auto New API clawback.
- Overlay-only; SSH key at `internal/ssh/cachedeep-vps` only if deploy authorized later (not this gate).

## Done when

PR + store note `internal/invite-ladder/agent2-status.md`; merge adjudicated by orchestrator (no self-merge across agent boundaries).

## Out of scope

Console three-column UI, risk graph beyond settle hooks, quality suite ownership.
