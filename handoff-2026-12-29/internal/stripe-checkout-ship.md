# Ship note — Stripe Checkout Deep packs

**Date:** 2026-11-16 (UTC)  
**Agent:** bc-7bd66ef7-a367-59e4-b917-8050d41ebe03  
**Task:** API-55  
**Stripe account:** CacheDeep `acct_1UcOpiIg55fv62Ey` (livemode)

## Done

- Sidecar: `GET /stripe/status`, `POST /stripe/checkout`, webhook raw body at `/api/stripe/webhook`
- Reused `settlePaid` / New API credit / finance `rail=stripe` (USD = deep × 0.1)
- Caddy `/api/stripe*` → sidecar
- FE deployed: pack → rail → Stripe redirect when `configured`; else **Coming soon** + Admin note
- Docs: `/cursor/stores/self/docs/stripe-integration.md`; prefs Stripe live path
- Live webhook endpoint created: `we_1UcPCYIg55fv62Eyxd61Bv2D` → `https://cachedeep.com/api/stripe/webhook`
- VPS `stripe.env`: `STRIPE_WEBHOOK_SECRET=SET`; **`STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` still EMPTY**

## Status now

`GET /api/pay/stripe/status` → `configured: false` → Credits Stripe stays **Coming soon** (correct until secret key filled).

## Kyle action required (security)

1. **Rotate** any LIVE secret/publishable keys that were pasted in chat (treat as leaked).
2. On VPS only, edit `/opt/cachedeep/secrets/stripe.env` — set rotated `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` (webhook secret already present; do not paste values into chat).
3. `cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --force-recreate`
4. Confirm `curl -s https://cachedeep.com/api/pay/stripe/status` → `configured: true` → Stripe button goes live.

## Never

- Secret values in prefs, ship notes, git, frontend, or `NEXT_PUBLIC_*`
- Inventing keys

## Parallel rail

OPCPay Alipay unchanged.

## Follow-up 2026-11-16 — pack badge contrast

- Fixed 100 Deep「推薦」black-on-black: badge is lime (`--volt-main`) + ink text; removed broad `.cd-pack-tile span` color override.
- FE redeployed (`console.css?v=pack-badge-01`).
