# Invitee first top-up reward (+5 Deep) — API-116

Plan only (no ship / no VPS deploy). Sibling: [`first-topup-bonus-plan.md`](./first-topup-bonus-plan.md) (API-115). Existing inviter reward: [`free-card-billing.md`](./free-card-billing.md).

## Goal

Keep today’s inviter reward: when an **invitee**’s first cumulative **paid** top-up reaches **≥ 50 Deep**, the **inviter** gets a 命中換存卡 (`invite-card:<inviteeId>`).

**New:** on the **same trigger**, the **invitee** also gets **+5 Deep** once. Formal Chinese console Invite copy updated to mention both sides.

## Chosen trigger (locked for this plan)

**Same gate as inviter card + API-115:** invitee’s cumulative **paid** Deep (OPCPay + Stripe only) first crosses **≥ 50**.

| Alternative | Why not (default) |
|-------------|-------------------|
| Invitee’s **any** first paid top-up (e.g. 30 pack) → +5 | Splits messaging: inviter still waits for 50 while invitee already got +5; harder Credits/Invite copy; easier low-pack abuse loops |
| Same ≥ 50 paid cumulative | One story:「好友首充滿 50 Deep」→ inviter card **and** invitee +5; aligns with API-115 +10 |

Welcome 1.5 / `FEIYU6767` 5 / redeem codes never satisfy the gate (paid rails only). See API-115 paid-cumulative note — reuse the same `paidCumulativeDeep` helper.

## Product rules

| Rule | Detail |
|------|--------|
| Who | Invitee must have a resolvable `inviter_id` (New API aff); no self-invite |
| Trigger | First time invitee **paid cumulative ≥ 50 Deep** (same settle as inviter card grant) |
| Invitee reward | **+5 Deep** once |
| Inviter reward | Unchanged 命中換存卡 / rebate program (`grantOnFirstTopup`) |
| Idempotency | `creditedKeys["invitee_first_topup:<inviteeUserId>"]` |
| No clawback | Grant sticks even if invitee later refunds at rail (ops handle rare refunds manually) |
| No inviter → no +5 | If `resolveInviterId` empty / error, skip invitee +5 (and existing card grant already no-ops) |
| Organic (no invite) users | No +5; they can still get API-115 +10 when paid ≥ 50 |

## Interaction with API-115 (+10)

| Case | Result (default) |
|------|------------------|
| Organic user crosses paid ≥ 50 | **+10** only (`first_topup_bonus`) |
| Invited user crosses paid ≥ 50 | **+10** (API-115) **+ +5** (API-116) = **+15** bonus Deep on that settle, plus inviter 命中卡 |
| Stacking policy | **Stack** (default). Separate keys → clear caps: +10 once/account, +5 once/invitee |
| Exclusive alternative | If Kyle prefers exclusive: invited users get +5 only (skip +10) or +10 only (skip +5) — **not recommended**; weaker invitee pitch |

Caps stay per-key; no further global “max bonus Deep” unless Kyle adds one later.

## Where in sidecar

| Piece | Path / hook |
|-------|-------------|
| Grant helper | Extend `lib/free-cards.js` **or** new `lib/invitee-topup-reward.js` called from `settlePaid` |
| Hook | `lib/store.js` `settlePaid`, same block as `grantOnFirstTopup`, after paid cumulative ≥ threshold and inviter resolved |
| Credit | `creditNewApiDeep(inviteeId, 5, "invitee_first_topup")` + `creditedKeys` |
| Inviter path | Keep `grantOnFirstTopup` / `invite-card:<inviteeId>` unchanged |
| Program config | Optional `inviteeBonusDeep: 5` on `/opt/cachedeep/config/invite-program.json` (default 5); not required if constant in code for v1 |
| Public program API | `GET /api/pay/invite-program` may expose `inviteeBonusDeep` + `minTopupDeep` for console copy |

```text
settlePaid
  → … pack credit …
  → if paidCumulativeDeep ≥ 50:
       grantOnFirstTopup → inviter 命中卡          [keep]
       grantInviteeFirstTopupReward → invitee +5  [NEW]
       grantFirstTopupBonus → account +10         [API-115, any user]
```

Order of the three grants inside the block is flexible; each must be independently idempotent.

## Abuse posture (Gmail normalize already live)

| Control | Status |
|---------|--------|
| Gmail / googlemail canonical at register | **Live** (`lib/gmail-normalize.js`) — blocks `.` / `+tag` farm for welcome |
| Once-per-invitee keys | `invite-card:<id>` + `invitee_first_topup:<id>` + `first_topup_bonus:<id>` |
| Paid-only gate | Welcome / signup-invite / promo cannot fake the 50 |
| Remaining risk | Non-Gmail multi-account + real paid ≥ 50 still earns rewards (accepted cost of invite program; no new KYC in scope) |
| Clawback | Out of scope; ops can disable aff / ban accounts manually |

## Console Invite UI copy (書面語)

Update Invite panel promise (today roughly「好友註冊並首充 ≥ 50 Deep，你即獲命中換存…」):

**Recommended zh:**

- 「好友使用你的邀請碼註冊，並首次累計儲值滿 50 Deep：你獲得命中換存卡；對方另獲 5 Deep。試用與兌換碼不計入儲值。」
- Inviter card column unchanged aside from threshold wording if needed.
- Invitee list empty state can stay; optional status chip「已達首充」when grant exists.

**EN (`lang=en`):**

- “When a friend signs up with your code and reaches 50 Deep in paid top-ups, you get a cache-hit free card and they get +5 Deep. Trials and redeem codes don’t count.”

Credits order line for invitee:「邀請首充獎勵 +5 Deep」.

Do not add Admin jargon on the Invite tab.

## Acceptance tests

1. Invitee registers with inviter `aff_code`; paid cumulative 0 → no card, no +5, no +10.
2. Invitee paid 30 → still below; nothing grants.
3. Invitee second paid crosses ≥ 50 → **inviter** gets held 命中卡; **invitee** +5 once; **invitee** also +10 (API-115 stack); keys all set.
4. Double settle / recover → all three idempotent (`already`).
5. Organic (no inviter) crosses 50 → +10 only; no +5; no card.
6. Welcome / FEIYU6767 / promo alone never trigger +5.
7. Stripe rail crossing 50 behaves like OPCPay.
8. Invite program public/GET reflects copy inputs (`minTopupDeep`, optional `inviteeBonusDeep`).
9. Console Invite panel shows updated 書面語 (zh) and no Cantonese colloquialisms.

## Out of scope

- VPS deploy / FE ship (plan only)
- Changing card lifecycle (held / 3-day / rebate_5)
- Clawback on refund
- Backfill invitees who already crossed 50 before ship (default **no**; same as API-115)
- New anti-fraud beyond existing Gmail normalize
- Changing API-115 amount or gate

## Open decisions for Kyle (≤3)

1. **Stack vs exclusive with API-115:** default **stack** (+10 and +5). Prefer exclusive instead?
2. **Trigger:** confirm **≥ 50 paid cumulative** (this plan) vs “any first paid top-up → +5”?
3. **Legacy invitees already ≥ 50 paid:** no backfill (default), or grant +5 on next paid settle if key missing?
