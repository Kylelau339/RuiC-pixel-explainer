---
cursor:
  subagentId: "bc-df10333f-081c-5e34-b5ed-e51b14482a6b"
---

# Ship: API-118 — First top-up +10 Deep

Updated: 2026-11-19 (UTC) · **COMPLETE** (with API-119)

## Goal

When an account’s **first cumulative paid** top-up crosses **≥ 50 Deep**, grant **+10 Deep** once (`first_topup_bonus:<uid>`). Paid rails only. **No legacy backfill.**

## Locked rules

| Rule | Detail |
|------|--------|
| Gate | `paidCumulativeDeep` (OPCPay + Stripe `settlePaid` orders) first crosses ≥ 50 |
| Reward | +10 Deep once |
| Idempotency | `creditedKeys["first_topup_bonus:<userId>"]` |
| Excluded | Welcome 1.5 / FEIYU6767 / redeem / other bonuses |
| Backfill | **None** — `requireCross` / `crossesPaidThreshold(before, after)` |
| Stack | With API-119 invitee +5 when invited |

## Code

| Piece | Path |
|-------|------|
| Helper | `internal/opcpay-sidecar/lib/first-topup-bonus.js` |
| Paid sum | `paidCumulativeDeep()` in `lib/store.js` |
| Hook | End of `settlePaid` → `grantFirstTopupBonus` |
| Order line | `rail=first_topup_bonus` ·「首充獎勵 +10 Deep」 |
| Smoke | `scripts/smoke-first-topup-bonuses.mjs` |

## Deploy

| Item | Value |
|------|-------|
| VPS | `root@83.229.125.201` `/opt/cachedeep/opcpay-sidecar` |
| Rebuild | `docker compose up -d --build` → `cachedeep-opcpay` **healthy** |
| Health | `https://cachedeep.com/api/pay/health` ok |
| FE | Credits muted note; console stamp `?v=api118-119` on live frontend |

## Smoke (no real charge)

| Check | Result |
|-------|--------|
| welcome+promo | paid cumulative **0** |
| paid 30 | cumulative 30 · no cross |
| paid 30+30 | cumulative 60 · **crosses** |
| already ≥50 before settle | `not_crossing` (no backfill) |
| Live `GET /invite-program` | `firstTopupBonusDeep: 10` |

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/first-topup-bonus.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/store.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/scripts/smoke-first-topup-bonuses.mjs`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api118-first-topup-bonus-ship.md`
- Sibling: `internal/api119-invitee-reward-ship.md`
