# Invite Ladder — Acceptance Cases

**Status:** FROZEN (API-200 · Agent 1)  
**Implements against:** [`rules.md`](./rules.md), [`openapi.yaml`](./openapi.yaml), [`events.md`](./events.md), [`idempotency.md`](./idempotency.md), [`ddl.sql`](./ddl.sql)

Pass/fail only. No production deploy required to mark freeze done; Agents 2–5 use these as test oracles.

Notation: Deep amounts are numeric; `paidCumulativeDeep` excludes welcome / FEIYU6767 / promo / ladder rewards.

---

## A. Bind window (Kyle D1)

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| A1 | New user, never paid | `POST bind` valid code | `200` `status=bound`; relation `active` (or `pending_risk`) |
| A2 | Bound user, never paid | `POST bind` same code | `200` `status=already` |
| A3 | Bound user, never paid | `POST bind` different code | `400` `INVITE_ALREADY_BOUND` |
| A4 | User has paid Deep > 0 (any pack settle) | `POST bind` | `400` `INVITE_BIND_WINDOW_CLOSED` |
| A5 | User paid then tries register-time bind | N/A late | Reject; no relation |
| A6 | Self code | `POST bind` | `400` `INVITE_SELF_INVITE` |
| A7 | Unknown code | `POST bind` | `404` `INVITE_CODE_INVALID` (no existence oracle beyond generic) |
| A8 | Body includes `amount` / reward fields | `POST bind` | `400` `INVITE_BODY_INVALID` |

---

## B. Success qualification (R1, R3)

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| B1 | Active relation; invitee buys 30 pack first paid | settlePaid | `qualification_event` qualified; inviter +5; invitee +5 |
| B2 | Active relation; invitee 20 then +10 (cross 30) | second settle | Qualify on crossing settle only; keys once |
| B3 | No relation; organic user crosses 30 | settle | No invite qualify; no invite +5 |
| B4 | Welcome 1.5 only | — | Not qualified |
| B5 | FEIYU6767 +5 only | — | Not qualified; no relation from code |
| B6 | Promo redeem only | — | Not qualified |
| B7 | Ladder reward Deep credited | — | Does not count toward paid cumulative |
| B8 | Test/internal account flag | settle ≥30 | No qualify; risk decision recorded |
| B9 | Relation `pending_risk` | settle ≥30 | No payout until `active` (or explicit delay policy); no silent double later without single qualify |
| B10 | Relation `revoked` | settle ≥30 | No qualify |

---

## C. Tier ladder (R2)

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| C1 | Inviter success_count 2→3 | 3rd friend qualifies | Inviter +5 (friend) **and** +10 (tier3); invitee +5 only |
| C2 | success_count 4→5 | 5th qualifies | +5 + tier5 +20 |
| C3 | success_count 9→10 | 10th qualifies | +5 + tier10 +50 |
| C4 | Tier3 already fired; count drops to 2 then back to 3 | revoke then new success | **No** second tier3; `tier_3_at` unchanged |
| C5 | Concurrent double-process of 3rd qualify | two workers | Single `invite_tier:<id>:3` credit |
| C6 | success_count ≥10 | summary | `next_tier_remaining=0` |

---

## D. Idempotency / concurrency (R6)

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| D1 | Same order settle twice | duplicate callback | One qualify; one pair +5 |
| D2 | Parallel settles same invitee crossing | race | One `invite_qualify:<inviteeId>` |
| D3 | Retry credit after New API 5xx | worker retry | Ledger ends `posted` once; no double Deep |
| D4 | Re-send admin compensate same key | POST twice | Same ledger; `already`/`posted` replay |
| D5 | Same compensate key different amount | POST | `409` `INVITE_IDEMPOTENCY_CONFLICT` |

---

## E. Refund / revoke

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| E1 | Qualified + both +5 posted | refund cause | Qual `revoked`/`frozen`; friend ledgers `frozen`; count−1 |
| E2 | Tier3 posted; revoke drops count 3→2 | revoke | Tier3 ledger `frozen`; `tier_3_at` **still set** |
| E3 | Double refund event | twice | Idempotent `INVITE_QUAL_ALREADY_REVOKED` |
| E4 | Phase 1 clawback | after freeze | Manual path; `INVITE_CLAWBACK_MANUAL`; no auto New API deduct required |

---

## F. Hit card OFF (Kyle D3)

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| F1 | `hitCardEnabled=false` (default) | invitee crosses 30 or 50 | **No** new `invite-card:*` |
| F2 | Invite program GET | — | `hitCardEnabled: false` |
| F3 | Legacy card exists | open Invite console | Card rack **not** shown |

---

## G. Reward Deep properties (Kyle D2)

| ID | Expect |
|----|--------|
| G1 | Posted invite rewards have no expiry field / job |
| G2 | No transfer/gift API accepts ladder Deep |
| G3 | Copy/protocol: 僅限平台額度、不可轉贈、永不過期 |

---

## H. Console summary (R4, R5)

| ID | Setup | Action | Expect |
|----|-------|--------|--------|
| H1 | Authed inviter | `GET summary` | Only `success_count`, `next_tier_remaining`, `invite_link`, `sync_state` (+`ok`) |
| H2 | Authed user | summary for other `user_id` query | Ignored/forbidden; never others’ data |
| H3 | `invite_link` | parse | HTTPS; host `cachedeep.com` or `www`; no reward query params forged by client |
| H4 | Pending credits | summary | `sync_state=syncing`; UI「同步中」; no ledger expand |
| H5 | Invite page | UI audit | No friend list, ranking, posters, reward stream, hit-card rack |

---

## I. Anti-abuse

| ID | Action | Expect |
|----|--------|--------|
| I1 | Rapid bind guesses | `429` `RATE_LIMITED` / cooldown |
| I2 | Enumerate codes | uniform invalid; no timing oracle requirement beyond rate limit |
| I3 | Same payment fingerprint self-pair | risk deny or delay |
| I4 | Inviter 6th success same UTC day (cap 5) | 6th blocked by `INVITE_DAILY_CAP`; prior 5 kept |

---

## J. Program / fallback

| ID | Setup | Expect |
|----|-------|--------|
| J1 | `rewardsEnabled=false` | Qual/events may record; **no** new posted rewards; resume can drain outbox |
| J2 | New API credit fail | Pack settle intact; ledger `failed`; summary syncing |
| J3 | Outbox consumer down | Rows stay `pending`; later scan completes without double pay |
| J4 | Organic ≥50 | `first_topup_bonus` +10 still works independent of invite |

---

## K. Migration / non-backfill

| ID | Expect |
|----|--------|
| K1 | No historical success_count backfill at Phase 1 enable |
| K2 | Old `invitee_first_topup:*` keys do not block new `invite_success_invitee:*` (separate keys); ops must not double-pay by running both grant paths for same crossing — **ladder path replaces invitee grant at ≥30**; disable old invitee grant helper when ladder ships |
| K3 | FEIYU6767 users never appear as invite successes |

---

## L. Admin

| ID | Expect |
|----|--------|
| L1 | Query role cannot call compensate → `403` `INVITE_COMPENSATE_FORBIDDEN` |
| L2 | Compensate without confirm → `409` `INVITE_CONFIRM_REQUIRED` |
| L3 | Successful compensate writes `audit_log` with redacted note |

---

## Sign-off checklist (freeze)

- [x] Kyle D1 bind-before-first-paid
- [x] Kyle D2 never-expire / non-transfer
- [x] Kyle D3 hit-card OFF from zero
- [x] State machines in rules.md
- [x] DDL in ddl.sql
- [x] OpenAPI in openapi.yaml
- [x] Event schemas + error codes in events.md
- [x] Idempotency keys in idempotency.md
- [x] Acceptance cases in this file
)
