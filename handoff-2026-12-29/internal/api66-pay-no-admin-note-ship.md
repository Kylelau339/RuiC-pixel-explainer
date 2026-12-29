---
cursor:
  subagentId: "bc-298eb599-153d-57e4-ae47-90e62db3c329"
---

# Ship: API-66 hide Stripe Admin note on paywall

Updated: 2026-11-16 (UTC) · **COMPLETE**

## What shipped

Customer「選擇付款方式」no longer shows VPS/ops Stripe setup copy.

| Surface | Before | After |
|---------|--------|-------|
| Stripe rail `title` | `即將推出（Admin：填寫 …/stripe.env）` | `即將推出` |
| Stripe label | Coming soon | Coming soon (unchanged) |
| `#payStripeAdminNote` | Visible when Stripe disabled | Removed from markup |
| Flash if Stripe clicked while disabled | `Stripe 尚未啟用（Admin 需填寫 stripe.env）。` | `Stripe 即將推出。` |

Stripe stays disabled / Coming soon until `/api/pay/stripe/status` reports `configured: true`. No secret names or paths in customer UI.

## Proof

| File | Shows |
|------|--------|
| `/cursor/stores/self/media/frontend/api66-pay-no-admin-note.png` | Live `#payMethodStep`: 支付寶 + Stripe Coming soon; no Admin note |

Live checks: HTML/JS lack `payStripeAdminNote`, `Admin：`, `stripe.env`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.  
`GET /api/pay/stripe/status` → `configured: false` (expected).

## Deploy

| Target | Note |
|--------|------|
| Frontend | VPS `frontend-live` (atomic cutover via `deploy-vps.sh`; later parallel FE stamp may supersede — scrub verified still present) |
| Build | template → `/tmp/cachedeep-web-src` Next export → `OUT_DIR=/tmp/cachedeep-web/out` |

## Source

- `/cursor/stores/self/internal/frontend-template/console.html`
- `/cursor/stores/self/internal/frontend-template/volt/console-app.js`
- Ported via `internal/cachedeep-web` (`public/volt/`, `lib/generated/console.json`)

## Out of scope

Enabling Stripe keys; Admin Finance rail copy. No GitHub repo on this Project — store + VPS only (no PR).
