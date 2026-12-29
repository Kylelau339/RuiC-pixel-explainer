# Anti-abuse — promo redeem / invite / welcome grants (API-165)

Scope: sidecar **shared promo**, **signup invite**, **welcome Deep**, **first-topup / invitee** bonuses. FE placeholders scrubbed only where they leaked real or fake codes. Auth/session (API-166) and signup OTP (API-164) are out of scope.

## Locked rules (unchanged)

| Grant | Idempotency | Notes |
|-------|-------------|--------|
| Welcome 1 Deep | `welcome:<uid>` | FEIYU6767 signup invite **replaces** amount (same key) |
| Shared promo | `promo:<CODE>:<uid>` | Once per account **per code**; `max_uses` global; stacking different codes allowed |
| First paid ≥50 | `first_topup_bonus:<uid>` | +10; OPCPay+Stripe only |
| Invitee first ≥50 | `invitee_first_topup:<uid>` | +5; needs inviter |
| Admin credit | none | Operator path; no customer idempotency |

Kyle decision (2026-11-27 Asia/Taipei): **do not revoke** `FEIYU666` / `KYLE108` / `CD108LIVE` yet — leave active; harden exposure.

## Leak vector (confirmed)

Primary public exposure of a **real smoke code string**:

- Live Admin HTML (`https://cachedeep.com/admin/`) loads **without** login (gate is client-side). Create-form placeholder was **`feiyu666`** → same string as active shared promo `FEIYU666`.

Secondary / supporting:

- Console redeem placeholder taught fake examples `LAUNCH1 / CACHEDEEP5 / WELCOME` (not the smoke trio; still bad hygiene).
- API-108 ship screenshots + internal ship notes name all three smoke codes (Cursor store / ops; **not** served as raw files on `cachedeep.com` — those paths SPA-fallback to homepage HTML).
- GitHub public search: **no hits**.
- `GET /api/pay/admin/promos` unauthenticated → **401** (was already gated).
- uid **77** (`xmidusa`) redeemed all three smoke codes within ~1 minute (Asia/Taipei 20:52–20:53) → had a list, not slow guessing. `FEIYU666` alone is explainable from Admin placeholder; `KYLE108` / `CD108LIVE` likely from ops screenshot / ship note / Admin list share (not a public list API).

Full case write-up: [free-redeem-audit.md](./free-redeem-audit.md). Internal: `internal/api165-anti-abuse-redeem.md`.

## Hardening shipped (VPS)

| Change | Detail |
|--------|--------|
| Placeholder scrub | Admin `YOURCODE`; console `輸入兌換碼` (live `frontend-live` + store mirrors) |
| Promo race | Sync `creditedKeys` claim **before** `creditNewApiDeep` await (blocks concurrent double credit) |
| Redeem response | Failures no longer echo `used_count` / `max_uses` / ledger; success promo row is code/deep/status only |
| Admin list | Still role ≥10 only; unauth remains 401 |
| Smoke codes | **Still active** (per Kyle) |

Backup: `/opt/cachedeep/backups/api165-20261127-131346/` on VPS.

## Residual risk

1. Smoke codes remain **active** with high `max_uses` — anyone who already learned the strings can still redeem once each.
2. Product still allows **stacking** different shared promos (locked API-108 behavior) until Kyle picks a lifetime cap.
3. Admin HTML remains publicly downloadable (gate is SPA); only placeholders scrubbed — never put real codes in HTML.
4. Admin `POST …/users/:id/credit` has **no** customer-facing idempotency (by design).
5. Welcome / first-topup paths still use “New API then ledger” (same race class as pre-fix promo); promo path is the one hardened here.
6. Optional later: auto-revoke tags for `smoke`/`test` promos; lifetime shared-promo cap; redact smoke codes from store screenshots.

## Related

- API-162 diagnose: [free-redeem-audit.md](./free-redeem-audit.md)
- API-108 shared promo: [shared-promo-redeem-plan.md](./shared-promo-redeem-plan.md)
- Prefs: welcome / FEIYU6767 / shared promo / first-topup locks
