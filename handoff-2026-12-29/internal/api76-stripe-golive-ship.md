---
cursor:
  subagentId: "bc-3d3b547b-dfae-5c32-be99-8f54035b56fe"
---

# API-76 — Stripe go-live +3% / 3.4% fee lock

## Verdict

| Item | Status |
|------|--------|
| `configured` | **false** (blocker: VPS keys) |
| Price formula | **locked + deployed** · Checkout = `deep × 0.1 × 1.03` |
| Admin cost 3.4% | **locked + deployed** · fee/net on `rail=stripe` |
| Coming soon | **correctly retained** until keys |
| FE enable gate | Unchanged: `configured` / `stripe_ready` → Stripe label「信用卡 · 託管結帳」 |

## VPS secrets (no values)

| Env | Present? |
|-----|----------|
| `STRIPE_SECRET_KEY` | **ABSENT** |
| `STRIPE_PUBLISHABLE_KEY` | **ABSENT** |
| `STRIPE_WEBHOOK_SECRET` | **PRESENT** |

File: `/opt/cachedeep/secrets/stripe.env` (chmod 600). Live `GET https://cachedeep.com/api/pay/stripe/status` → `configured:false` with packs already showing charge USD (3.09 / 5.15 / 10.30 / 51.50 / 103.00).

## Deploy stamps

| Piece | Stamp |
|-------|-------|
| Sidecar | `cachedeep-opcpay` rebuilt 2026-11-17 ~00:15Z (finance + stripe charge markup) |
| Frontend live | `frontend-next-20261117-001512-api73` (includes stripe-golive locks; parallel API-73 cutover after our `001358`) |
| Our FE build | `frontend-next-20261117-001358` (still on disk for rollback) |

## Code / docs touched

- `internal/frontend-template/volt/finance-constants.js` (+ mirror `cachedeep-web/public/volt/`)
- `internal/opcpay-sidecar/lib/{finance,stripe,store}.js` + webhook gross fallback in `server.js`
- Console Credits: charged USD on Stripe summary/CTA; Coming soon until configured
- Admin Finance locknote / KPI fee copy → 3.4% + ×1.03
- Docs: `docs/stripe-integration.md`, `docs/finance-opcpay.md`, `docs/vps-live.md`
- Prefs: Stripe price/cost locks + live-path charge/fee lines

## Screenshots

- `/cursor/stores/self/media/console/stripe-golive-status-api.png`
- `/cursor/stores/self/media/console/stripe-golive-credits-coming-soon.png`
- `/cursor/stores/self/media/console/stripe-golive-admin-finance-note.png`

## Blocker — Kyle must fill keys (no paste into chat)

1. Rotate any live keys that were ever pasted in chat.
2. Stripe Dashboard → API keys → copy `sk_live_…` + `pk_live_…` onto VPS only.
3. Edit `/opt/cachedeep/secrets/stripe.env` (keep existing webhook secret; endpoint `https://cachedeep.com/api/stripe/webhook`).
4. `cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --force-recreate`
5. Confirm `curl -s https://cachedeep.com/api/pay/stripe/status` → `configured: true`
6. Credits Stripe rail enables automatically; smoke Checkout session create (no need to complete a real charge).

Do **not** invent keys. Do **not** paste secret values into chat/store.
