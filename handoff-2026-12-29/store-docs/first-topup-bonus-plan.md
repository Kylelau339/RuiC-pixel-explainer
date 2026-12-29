# First top-up bonus (+10 Deep) — API-115

Plan only (no ship / no VPS deploy). Sibling: [`invitee-first-topup-reward-plan.md`](./invitee-first-topup-reward-plan.md) (API-116).

## Goal

When an account’s **first cumulative paid top-up** reaches **≥ 50 Deep**, grant **+10 Deep** once per account. Paid rails only (OPCPay + Stripe). Welcome / signup-invite / redeem codes do **not** count toward the gate and do **not** grant this bonus.

## Product rules

| Rule | Detail |
|------|--------|
| Gate | Cumulative **paid** Deep (OPCPay + Stripe `settlePaid` only) first crosses **≥ 50** |
| Reward | **+10 Deep** once per New API user |
| Idempotency | `creditedKeys["first_topup_bonus:<userId>"]` (same ledger pattern as `welcome:<userId>` / `promo:<CODE>:<userId>`) |
| Credit path | After successful paid settle → `creditNewApiDeep` with note `first_topup_bonus` |
| Rails | OPCPay `PAID` + Stripe `checkout.session.completed` (shared `settlePaid`) |
| Welcome 1.5 | Does **not** count toward 50; does **not** trigger grant |
| Signup `FEIYU6767` 5 Deep | Does **not** count / trigger (still uses `welcome:<userId>`) |
| Shared promo / New API redeem | Does **not** count / trigger (unless Kyle later prefers redeem-as-paid — default **no**) |
| Partial packs | e.g. 30 then 30 → grant on the settle that first makes paid cumulative ≥ 50 |
| Single pack ≥ 50 | e.g. 50 / 100 / 500 / 1000 → grant on that settle |
| Legacy already ≥ 50 paid | **No backfill** (default). Grant only on a future settle that crosses under the new code path; users who already crossed before ship get nothing unless Kyle opts into a one-shot backfill job |
| Clawback | None (same as promo revoke posture) |
| Stacking with API-116 | See sibling plan — **default stack** (+10 and invitee +5 can both fire) |

### Paid cumulative (important fix vs today’s invite helper)

Today `settlePaid` passes `credit.balanceDeep` into `grantOnFirstTopup`. That ledger also holds welcome / promo credits, so a user with welcome 1.5 + paid 50 could look “over” for the wrong reasons, and conversely paid-only math is what product wants.

**Recommend for API-115 (and invite grants):** compute `paidCumulativeDeep` = sum of Deep from finance orders with `status=paid` and `rail ∈ {opcpay, stripe}` for that user (aliases `cd_uid_<id>` / numeric id), **after** appending the current settle’s order. Do **not** use full `credits.json` balance. Optionally also add a helper `paidCumulativeDeep(userId)` next to `cumulativeTopupUsd` in `lib/store.js`.

## Where in sidecar

| Piece | Path / hook |
|-------|-------------|
| Grant helper | New `lib/first-topup-bonus.js` (or small section in `store.js`) — `grantFirstTopupBonus({ userId, paidCumulativeDeep })` |
| Hook | End of `settlePaid` in `lib/store.js`, **after** New API pack credit + order append, **alongside** existing `grantOnFirstTopup` (invite card) |
| Credit | Reuse `creditNewApiDeep` + `creditDeep` / `creditedKeys` durability |
| Recover path | `lib/settle-recover.js` already calls `settlePaid` → bonus inherits for free |
| Stripe | Same hook (Stripe webhook → `settlePaid`) |
| Config (optional) | Constants in module: `FIRST_TOPUP_BONUS_DEEP=10`, `FIRST_TOPUP_BONUS_MIN=50`; optional later site-config knobs — not required for v1 |
| Do **not** hook | `lib/welcome.js`, `lib/signup-invite.js`, `lib/promo.js`, redeem routes |

```text
settlePaid (opcpay | stripe)
  → creditDeep (pack)
  → appendOrder (rail paid)
  → creditNewApiDeep (pack)
  → grantOnFirstTopup (inviter 命中卡)          [existing]
  → grantFirstTopupBonus (+10 if paid cum ≥ 50) [NEW API-115]
  → grantInviteeFirstTopupReward (+5)           [NEW API-116, if invited]
```

## Admin / ops visibility

| Surface | Detail |
|---------|--------|
| Finance / orders | Append a ledger/order row when bonus credits (e.g. `method: first_topup_bonus` or note tag); Deep +10, gross 0, no rail fee |
| Health (optional) | No new secret required; optional counter in `GET /api/pay/health` later |
| Credits panel | Order history shows bonus line so support can see it |
| Announce | **Optional** — Admin announcement via existing `site.json` (書面語). Do not hard-require a launch bar |

## Console copy (書面語)

Credits / top-up helper (muted, formal Chinese):

- 「首次累計儲值滿 50 Deep，即贈 10 Deep（每位帳戶一次）。試用與兌換碼不計入。」
- Success toast / order line:「首充獎勵 +10 Deep」
- EN (if `lang=en`): “+10 Deep after your first paid top-up totaling 50 Deep (once per account).”

Do **not** put Admin/ops footnotes on public Credits UI.

## Acceptance tests

1. New user, welcome 1.5 only → no `first_topup_bonus` key; paid cumulative 0.
2. Register with `FEIYU6767` (5 Deep welcome) → no bonus.
3. Redeem shared promo (e.g. 5 Deep) → no bonus; paid cumulative unchanged.
4. First paid pack **30** Deep → no bonus; paid cumulative = 30.
5. Second paid pack **30** Deep → paid cumulative = 60 ≥ 50 → +10 once; key `first_topup_bonus:<id>` set; New API +10.
6. Retry settle / double poll / settle-recover → `already: true`, no second +10.
7. First paid pack **50** (or 100+) → +10 on that settle.
8. Stripe Checkout paid pack that crosses 50 → same as OPCPay.
9. User who already had paid cumulative ≥ 50 **before** ship → no automatic backfill; next paid settle does **not** grant either (threshold already crossed historically — see open decision if Kyle wants “grant on first settle after ship if never keyed”).
10. Invitee who also qualifies for API-116 → both bonuses can stack (per sibling default).

## Out of scope

- VPS deploy / FE ship in this ticket (plan only)
- Changing welcome amount or FEIYU6767
- Counting redeem codes as paid
- Clawback / revoke of already-granted +10
- Raising or lowering the 50 / 10 numbers without a new decision
- Global announcement mandatory enable
- Fixing historical invite-card `balanceDeep` semantics beyond documenting paid-only (implement paid cumulative for invite grant in same ship if cheap — recommended)

## Open decisions for Kyle (≤3)

1. **Legacy already ≥ 50 paid:** keep **no backfill** (default), or one-shot backfill job, or “grant on next paid settle if key missing even if already over 50”?
2. **Announce:** ship Credits copy only, or also flip a site announcement when live?
3. **Invite grant math:** while implementing paid cumulative for +10, also switch inviter 命中卡 gate from `balanceDeep` → paid-only? (**Recommend yes** — same definition of「首充」.)
