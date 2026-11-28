---
cursor:
  subagentId: "bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e"
---

# Agent2 status — Invite pay + ledger (API-201)

**Agent:** bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e  
**Updated:** 2026-11-28 14:40 Asia/Taipei  
**Status:** READY FOR REVIEW (round-2 Bugbot/security fixes; smoke green)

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

## Round-2 review fixes (head after 3e19f72)

1. **Security MEDIUM** — `retryFailedPayoutsForQualification` re-checks budget fuse + rewards; no grant while fuse/paused; resume clears `payout_paused` and pays dual+tiers via `payQualificationRewards`
2. **Bugbot HIGH** — stale `claimed`+`pending` steal after `STALE_CLAIM_MS` (30s)
3. **Bugbot HIGH** — daily cap checked before `invite_qualify` claim; claim released on `INVITE_DAILY_CAP`
4. **Bugbot MEDIUM** — paused resume complete (fuse re-check, clear pause, tiers)
5. **Bugbot MEDIUM** — Phase A/C refuse overwrite of `frozen`/`reversed` ledger
6. **Bugbot MEDIUM** — revoked/frozen quals terminal (`INVITE_QUAL_ALREADY_REVOKED`); no revive

Smoke re-run: `SMOKE_OK` (resume, fuse honor, terminal revoke, frozen Phase C, stale steal, daily-cap claim release).

## Round-3 Bugbot (`be9a189` follow-up)

1. **HIGH** — no live steal of `claimed`+`pending`; abandon→`failed` after `STALE_CLAIM_MS` (default 120s, `claimed_at` only); steal only `failed` with fresh `owner_token` + clear `last_error_at`; Phase C single-winner via `owner_token`
2. **MEDIUM** — resume passes `outboxQualifyId` / `findOutboxByIdempotencyKey` + `markOutboxDone` so `syncStateForInviter` leaves syncing

Smoke: `SMOKE_OK` (abandon→steal, resume outbox done + sync ready).

## Round-4 Bugbot (`47800d2` follow-up)

1. **HIGH** — `credit_fences` single-winner (`inflight`/`done`/`failed`); never concurrent Phase B; abandon waits full STALE from `last_error_at` before failed steal; B.5 marks fence `done` immediately after New API (idempotent tag)
2. **HIGH** — `payQualificationRewards` only `markOutboxDone` when all grants ok; incomplete leaves outbox pending / syncing for later settle retry

Smoke: `SMOKE_OK` (abandon → wait STALE → steal; resume outbox done only when grants ok).

## Round-5 Bugbot (`4bb2021` follow-up)

1. **HIGH** — abandon never nulls live inflight fence owner; expire→wait STALE→steal; only fence owner moves inflight→done/failed; `credited_keys` idempotent tag skips duplicate New API
2. **MEDIUM** — terminal revoke/frozen marks `invite.qualify` outbox done (`markQualifyOutboxTerminal`) so sync leaves syncing

Smoke: `SMOKE_OK`.

## Round-6 Bugbot (`880e9b2` follow-up)

**HIGH** structural pre-reserve: before any `creditNewApiDeep`, lock + `credited_keys[tag]={reserved,owner}`; only reservation owner calls New API; success→done / fail→failed; fence `expired` ⇒ original waiter lost (no New API); stealer uses same gate. Smoke: concurrent expire+steal single winner.

Smoke: `SMOKE_OK`.

## Round-7 Security (`7a5c190` follow-up)

**HIGH** reserved never stealable (only failed/missing re-reservable). AbortController timeout via `CD_INVITE_CREDIT_TIMEOUT_MS` (default 60s); on timeout mark reservation+fence failed.
**MEDIUM** `completeCreditReservation` fail only when owner===us; never clobber done; clear own fence on reserved_other/credit_failed_fresh.

Smoke: reserved blocked; timeout→failed→steal once. `SMOKE_OK`.

## Round-8 Bugbot pivot (`b5830d1` follow-up)

Serialize full credit under exclusive JSON lock: reserve → creditNewApiDeep (AbortSignal) → ledger/credited_keys. Async lock acquire (no busy-spin). Crash = lock released → next settle continues. `newapi.js` AbortSignal in PR. Smoke: parallel grants → 1 New API. `SMOKE_OK`.

## Round-9 Security (`5a8a367` follow-up)

add_quota non-idempotent: flush `reserved` before New API; timeout/crash→`ambiguous` (never auto re-credit); LOCK_STALE_MS=CREDIT_TIMEOUT+30s; owner-token heartbeat; remove PUT fallback. Residual: true exactly-once needs New API idempotent keys.

Smoke: `SMOKE_OK`.

## Round-10 (`40da7bd` follow-up)

Post-fetch non-success → ambiguous; sync lock fail-fast ≤5s no stale unlink; settlePaid paid SKU under same fence. Smoke OK.
