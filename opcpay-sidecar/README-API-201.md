# API-201 Invite ladder — pay + ledger overlay

Source of truth remains the Project store mirror:
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/`

This PR mirrors Agent2 overlay files for review. Live deploy is gated separately (SSH key available; not deployed in this gate).

## Key module

- `lib/invite-qualify.js` — settlePaid qualify (≥30 dual +5, tiers 3/5/10), idempotent ledger, refund freeze
- `lib/store.js` — settlePaid hooks ladder; organic ≥50 +10 retained; hit-card path gated OFF

Smoke: `CD_INVITE_SMOKE_MOCK_CREDIT=1 node scripts/smoke-invite-ladder.mjs`

## Credit concurrency (exactly-once residual)

New API `add_quota` is **not** idempotent. Sidecar mitigations:

1. Exclusive JSON lock across reserve → credit → done
2. Persist `credited_keys[tag]=reserved` to disk **before** calling New API
3. Timeout/abort/crash-after-reserve **and any post-fetch non-success** → `ambiguous` (never auto re-call `add_quota`; needs_manual). Only preflight (`invalid_args` / `no_admin_token`) may be definite `failed` + retry.
4. No GET+PUT quota fallback (that could double-mint)
5. Sync lock wait is fail-fast (≤5s, no stale unlink); credit/qualify/settle fence use async acquire + long wait + heartbeat
6. Paid SKU `settlePaid` New API credit uses the same exclusive lock + reserved/ambiguous fence
7. Lock timeout on paid fence: **no** local `creditDeep`, **no** settled/PAID — returns `ok:false` `in_flight` (webhook retries). Fence `done` only after New API success (never from local `already` alone).
8. Crossing SNAPSHOT + `appendOrder` under invite-ladder lock; durable `invite.qualify` crossing outbox. Existing order reuses frozen `inviteCrossingSnapshot` (never poison with later packs).
9. Round-14–16: wallet OK → snapshot+order → **PAID** (invite never blocks payment). Organic ≥50 uses snapshot and is independent of invite retryable. Crossing outbox stays pending until payouts succeed; `processPendingCrossingQualifyOutboxes` is wired into `settlePaid` + `settle-recover` (re-resolves inviter each scan; never terminal on transient `no_inviter`). Soft holds (`payout_paused` / `no_inviter` / `pending_risk` / `in_flight` / resolve miss / `INVITE_DAILY_CAP`) use `markOutboxHold` / `countAttempt:false` — never dead-letter from scan count. `grantLadderReward` re-checks qualification under lock; `freezeQualificationOnRefund` uses async long-wait lock.

**Long-term residual:** true exactly-once requires New API idempotent credit keys (or a verify-spend API). Until then, `ambiguous` rows need admin reconciliation.
