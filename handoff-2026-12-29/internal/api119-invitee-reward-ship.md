---
cursor:
  subagentId: "bc-df10333f-081c-5e34-b5ed-e51b14482a6b"
---

# Ship: API-119 — Invitee +5 + Invite UI earnings

Updated: 2026-11-19 (UTC) · **COMPLETE** (with API-118)

## Goal

Same ≥50 **paid** cumulative gate as inviter 命中卡: invitee gets **+5 Deep** once (`invitee_first_topup:<uid>`). Inviter card unchanged. Console Invite shows both-side rules **and** per-invitee / total Deep earned by the inviter.

## Locked rules

| Rule | Detail |
|------|--------|
| Trigger | Invitee paid cumulative first crosses ≥ 50 |
| Invitee | +5 Deep once |
| Inviter | 命中換存卡 (unchanged) |
| Stack | +10 (API-118) + +5 (this) + inviter card |
| No inviter | No +5 |
| Backfill | None |
| Gmail normalize | Already live (no change) |

## Sidecar

| Piece | Path / detail |
|-------|----------------|
| Grant | `lib/invitee-topup-reward.js` |
| Inviter gate | `grantOnFirstTopup({ requireCross, paidBefore/After })` — paid-only |
| Earnings | `earningsFromInvitee` / `inviteEarningsSummary` in `lib/free-cards.js` |
| `GET /invitees` | `earnedDeep`, `cardStatus`, `paidCumulativeDeep`, `earnings.totalEarnedDeep` |
| Program | `inviteeBonusDeep: 5`, `firstTopupBonusDeep: 10` |

**Earnings semantics:** 命中卡 is not Deep — UI shows card status; Deep sum = rebate_5 `rebateDeep` + free-card post-credit rebates (`hitQuota`→Deep) attributed to that invitee’s card.

## Console Invite (書面語)

| Element | Copy / behavior |
|---------|-----------------|
| Promise | 「分享邀請碼，雙方皆有獎勵」— friend ≥50 paid → you 命中卡; friend +5; everyone first ≥50 also +10; 試用與兌換碼不計入 |
| Earnings bar | 邀請累計獲得 (sum Deep) + 命中換存卡 count |
| Per friend | Status +「為你帶來 X Deep」or「獎勵為命中換存卡（非 Deep）」 |
| Credits | Brief first-top-up +10 note under welcome line |

## Deploy

| Item | Value |
|------|-------|
| Sidecar | Rebuilt healthy with API-118 |
| FE stamp | `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` |
| Cache bust | `?v=api118-119` (console.css / console-app.js) |
| Caddy | reload only |

## Smoke

| Check | Result |
|-------|--------|
| Dry script on VPS | `SMOKE_OK` (cross / no-backfill / held card earnings 0 Deep) |
| `GET /invite-program` | `inviteeBonusDeep:5` `firstTopupBonusDeep:10` |
| `GET /invitees` (uid 10) | 1 invitee, `earnedDeep:0`, `earnings.totalEarnedDeep:0`, program fields present |
| Live HTML | `inviteEarningsBar` +「分享邀請碼，雙方皆有獎勵」 |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api118-119-invite-panel.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api118-119-invite-panel.webp`

Structure render of shipped Invite markup (live CSS). Agent browser had no console login; sample earnings numbers in the shot are illustrative — live `/invitees` returns real totals (currently 0 until grants fire).

## Prefs

`preferences.md` already locks first-paid ≥50 bonuses (2026-11-19).

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/invitee-topup-reward.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/free-cards.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api119-invitee-reward-ship.md`
- Sibling: `internal/api118-first-topup-bonus-ship.md`
