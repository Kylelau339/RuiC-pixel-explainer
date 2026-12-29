---
cursor:
  subagentId: "bc-5f9e0814-dc4a-5c12-ab33-d06d67fa3ca7"
---

# API-162 — Free redeem audit (internal)

Updated: 2026-11-27 Asia/Taipei · VPS `root@83.229.125.201` · diagnose only (no ship)

User-facing: [`docs/free-redeem-audit.md`](../docs/free-redeem-audit.md)

## Sources checked

| Source | Path / query |
|--------|----------------|
| Finance orders | `/opt/cachedeep/opcpay-sidecar/data/orders.json` |
| Shared promos | `/opt/cachedeep/opcpay-sidecar/data/promos.json` |
| Credit ledger | `/opt/cachedeep/opcpay-sidecar/data/credits.json` (`creditedKeys`) |
| New API users / redemptions / logs | `/opt/cachedeep/new-api/data/one-api.db` |
| Code rules | `internal/opcpay-sidecar/lib/promo.js`, `store.js` `recordRedeemOrder` |

No secrets dumped (emails partially redacted; hex redemption key truncated in working notes).

## Owner of the four Admin orders

All four `ord_redeem_*` rows → **`userId: cd_uid_77`** → New API **`id=77`**, username **`xmidusa`**, email `xm***@outlook.com`.

| Field | Value |
|-------|--------|
| created_at | 2026-11-27T11:25:56Z (19:25:56 Asia/Taipei) |
| inviter_id | 0 |
| role | 1 (user) |
| request_count (at audit) | 113 |
| quota / used_quota | 1231376 / 93624 |
| Sidecar `users.cd_uid_77.deep` | 16.5 (welcome + 3 shared promos only; New API one-shot not in sidecar creditDeep ledger) |

## Per-order grant trace

Times: Asia/Taipei (UTC+8).

### 1. `ord_redeem_mwyxcb1i` — 10 Deep — 19:54:56

| | |
|--|--|
| `redeemCode` | `1bcb1abd…a858` (32-char New API key) |
| Path | Console fell through shared promo → New API topup; sidecar `recordRedeemOrder` |
| New API | `redemptions.id=7`, name `cd`, quota **500000** (= 10 Deep), status used (3) |
| Created by | user_id **3** `kylelau339` (role 100) |
| Log | `Topped up ＄1.000000 with a redemption code, code ID 7` |
| Idempotency | `redeem:cd_uid_77:<CODE>` (order-level); one-shot key dies globally after use |

### 2. `ord_redeem_mwyzeeo7` — 5 Deep — 20:52:33

| | |
|--|--|
| Code | **FEIYU666** |
| Path | `POST /api/pay/redeem` → `grantPromoRedeem` |
| Promo row | API108 smoke; deep 5; max_uses 100; used_count 8 (at audit); **active** |
| creditedKeys | `promo:FEIYU666:77` @ 12:52:33Z |
| New API log | `Increased user quota by 250000` |
| Duplicate? | No — only one key for uid 77 |

### 3. `ord_redeem_mwyzfi0c` — 5 Deep — 20:53:24

| | |
|--|--|
| Code | **KYLE108** |
| Promo row | API108 P0; deep 5; max_uses 100; used_count 3; **active** |
| creditedKeys | `promo:KYLE108:77` |
| Duplicate? | No |

### 4. `ord_redeem_mwyzfqy4` — 5 Deep — 20:53:36

| | |
|--|--|
| Code | **CD108LIVE** |
| Promo row | P0 live; deep 5; max_uses 50; used_count 2; **active** |
| creditedKeys | `promo:CD108LIVE:77` |
| Duplicate? | No |

### Related non-order grant

| Key | Deep | When (Taipei) |
|-----|------|----------------|
| `welcome:77` | 1.5 | 19:25:56 |
| `first_topup_bonus:77` | — | absent |
| `invitee_first_topup:77` | — | absent |
| FEIYU6767 signup welcome | — | no (welcome was 1.5, not 5) |

## Once-per-account enforcement

Working as designed: **once per `(code, user)`**, not once across all shared promos.

| Code | Distinct accounts that redeemed (creditedKeys) | Includes 77? |
|------|-----------------------------------------------|--------------|
| FEIYU666 | 8 | yes |
| KYLE108 | 3 | yes |
| CD108LIVE | 2 | yes |

No double `promo:<SAME>:<77>` keys. Re-redeem same code → `already_redeemed` (409).

## Abuse vs legit

| Question | Answer |
|----------|--------|
| Same shared promo redeemed twice by one account? | **No** |
| Code bug / missing idempotency? | **No** |
| Welcome / FEIYU6767 / first-topup / invitee mis-fired? | **No** (only default welcome 1.5) |
| Why free Deep? | Stacked **welcome + 3 live smoke shared promos + 1 Kyle-minted New API one-shot** = **26.5 Deep** |
| Classification | **Legit under locked rules**; **ops leak** = smoke codes left active + shareable admin one-shot |

Not shipping a code fix: stacking different codes is the locked API-108 product behavior. Clear multi-use-of-same-code hole was **not** found.

## Options for Kyle

1. **Revoke** `FEIYU666`, `KYLE108`, `CD108LIVE` in Admin (immediate; no clawback).
2. Leave product rules; improve ops hygiene (short-lived test codes / low `max_uses` / revoke after smoke).
3. Product change (new task): lifetime shared-promo cap or max free Deep from promos.
4. Manual clawback on uid 77 if desired (New API quota) — separate from revoke.

## Related prior work

- API-108 shared promo once-per-account — `internal/api108-shared-promo-ship.md`
- API-107 welcome 1.5 — `internal/api107-welcome-deep-ship.md`
- API-111 FEIYU6767 signup +5 — not used by this account
- API-118 / API-119 paid ≥50 bonuses — not triggered (no paid rails)
