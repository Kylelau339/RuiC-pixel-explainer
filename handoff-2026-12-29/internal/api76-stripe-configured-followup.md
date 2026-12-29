---
cursor:
  subagentId: "bc-3d3b547b-dfae-5c32-be99-8f54035b56fe"
---

# API-76 follow-up — Stripe keys loaded → configured true

## Result

| Check | Outcome |
|-------|---------|
| sk / pk / whsec present | **PRESENT** (after format fix) |
| `configured` / `stripe_ready` | **true** / **true** |
| Credits Coming soon | **removed** when configured (label: 信用卡 · 託管結帳) |
| Dry Checkout | **OK** — session created for 30 Deep @ $3.09; hosted URL returned; no charge completed |

## What was wrong initially

Kyle had filled keys, but lines were **space-separated** (`STRIPE_SECRET_KEY <value>`) instead of `KEY=value`. Sidecar `loadEnvFile` only parses `=`, so secret/publishable stayed unloaded; only `STRIPE_WEBHOOK_SECRET=…` was valid.

Normalized in place on VPS (backup: `stripe.env.bak-pre-normalize`). Secret kind: **`rk_live`** (restricted) + `pk_live` + `whsec`. No values logged.

## Sidecar

- Recreated after normalize → status true.
- First dry Checkout failed: account Managed Payments required product `tax_code`.
- Fix: Checkout `managed_payments.enabled=false` + digital `tax_code` on product_data; redeployed; dry Checkout succeeded (`cs_live_…` URL host `checkout.stripe.com`).

## Screenshots

- `/cursor/stores/self/media/console/stripe-configured-status-api.png`
- `/cursor/stores/self/media/console/stripe-configured-status.png` (copy)
- `/cursor/stores/self/media/console/stripe-configured-credits-rail.png`

## Docs

Updated `docs/stripe-integration.md` (format + live true + managed_payments) and `docs/vps-live.md`.
