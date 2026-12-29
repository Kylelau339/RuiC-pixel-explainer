---
cursor:
  subagentId: "bc-1bad5ebe-0948-5c91-8e4c-866612733a0d"
---

# API-67 + API-68 — Credits paywall Stripe note + Alipay settle

Updated: 2026-11-16 (UTC) · **SHIPPED**

## Verdict

- **API-67:** Customer Credits paywall no longer shows Admin/VPS/`stripe.env` ops copy. Stripe stays **Coming soon**.
- **API-68:** Root cause of “paid but balance 0” was FE `refreshFromApi` wiping `orders: []`, so Alipay return never resumed `transactionQuery` → `settlePaid`. Fixed + recovered Kyle’s PAID intent.

## Root cause (API-68)

1. Purchase created local pending order + poll.
2. Alipay callback reloaded console → `mapSelfToConsoleUser` forced `orders: []` → `save()` erased pending.
3. Poll never resumed → rail status stayed PAID at OPCPay, never settled to New API.
4. Live refresh every 8s also rebuilt pack tiles (`載入 Deep 包…`) → flicker; pending row flashed then vanished.

## Live recovery

| Item | Result |
|------|--------|
| Intent | `purchase_mwjcz6ar_0deyqaf9` (`cd_uid_10` / kylelau340) |
| OPCPay | `PAID` (already paid at rail) |
| `settlePaid` | ok · +30 Deep · New API quota credited |
| New API | user 10 quota `1500000` (= 30 Deep) |

## Fixes

### Frontend (`internal/frontend-template/` → ported `cachedeep-web`)

- Remove `payStripeAdminNote` + path/secret titles; Stripe title `即將推出`.
- Preserve/merge `orders` across `refreshFromApi`.
- `sessionStorage` pending poll + `GET /api/pay/pending-purchases` hydrate/resume.
- Pack tiles: load once; selection-only updates (no rebuild flicker).
- Order status formal zh: `pending` → **確認中**, `paid` → **已付款**.
- On PAID: settle UI then `refreshFromApi` for wallet truth.
- Cache-bust `?v=api68-01`.

### Sidecar (`internal/opcpay-sidecar/`)

- `publicStripeStatus()` → `{configured, stripe_ready, packs…}` (no env/path leaks).
- Checkout 503 message: generic coming-soon (no `stripe.env` / key names).
- `GET /pending-purchases` for session user.
- `lib/settle-recover.js` — periodic PAID-but-unsettled recovery (2 min).

## Deploy

| Target | Stamp / note |
|--------|----------------|
| Frontend | `/opt/cachedeep/frontend-next-20261116-144308` ← `frontend-live` |
| Caddy | recreated (symlink bind-mount) |
| Sidecar | rebuilt image + recreate (`settle_recover_started`) |

Live checks:

- `GET /api/pay/stripe/status` → `configured:false`, `stripe_ready:false`, no `*_present` fields
- `POST /api/pay/stripe/checkout` (unconfigured) → `stripe_not_configured` + generic message
- Console HTML: no `payStripeAdminNote` / Admin VPS copy

## Proof screenshots

| File | Shows |
|------|--------|
| `/cursor/stores/self/media/frontend/api67-credits-no-admin-note.png` | 選擇付款方式 · Stripe Coming soon · no admin note |
| `/cursor/stores/self/media/frontend/api68-credits-pay-step.png` | same pay step |
| `/cursor/stores/self/media/frontend/api68-credits-balance.png` | Credits balance + packs |
| `/cursor/stores/self/media/frontend/api68-credits-orders.png` | orders area |

## Source paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-payments.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/store.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/stripe.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/settle-recover.js` (new)
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/stripe-integration.md` (Coming soon wording)

## Notes

- No GitHub repo on this Project — store + VPS only (no PR).
- Smoke user `cdapi68shot` created for screenshots only; session artifacts scrubbed from `/tmp`.
- Ask Kyle to hard-refresh console (`?v=api68-01`); balance for paid Alipay should already show **30 Deep**.
