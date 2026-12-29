# Stripe Checkout — Deep packs

Hosted Stripe Checkout for CacheDeep Deep packs. Parallel to OPCPay Alipay. Server-only secrets.

## Security (critical)

| Path | Variables | Notes |
|------|-----------|-------|
| `/opt/cachedeep/secrets/stripe.env` | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | chmod 600; template in `internal/opcpay-sidecar/stripe.env.template` |

- **Never** put secret or webhook values in chat, prefs, git, ship notes, or frontend.
- **Never** `NEXT_PUBLIC_` for the secret key. Publishable key is optional (Checkout uses server session URL).
- If live keys were pasted in chat: **rotate them in Stripe Dashboard** and rewrite `stripe.env` on the VPS only.

## Pricing (locked)

| Item | Formula |
|------|---------|
| Ledger face | `deep × 0.1` USD (1 Deep = $0.10 New API) |
| USD face (+3%) | `deep × 0.1 × 1.03` |
| **Checkout charge (HKD)** | `USD face × HKD_PER_USD` with locked **`HKD_PER_USD = 7.8`** |
| Deep credited | Pack Deep (**not** reduced) |
| Admin rail cost | **3.4%** of Stripe **HKD** gross charged |

| Deep | Ledger USD | USD face (+3%) | Checkout HKD (×7.8) |
|------|------------|----------------|---------------------|
| 10 | $1.00 | $1.03 | **HK$8.03** |
| 30 | $3.00 | $3.09 | HK$24.10 |
| 50 | $5.00 | $5.15 | HK$40.17 |
| 100 | $10.00 | $10.30 | HK$80.34 |
| 500 | $50.00 | $51.50 | HK$401.70 |

OPCPay CNY packs remain the Alipay rail (incl. **10 Deep · ¥7.8**). Stripe Checkout is **HKD presentment** (never CNY). FX **7.8** is locked (near HKD peg), not live FX.

## Payment methods (Checkout)

| Method | How enabled |
|--------|-------------|
| Card (+ Apple Pay / Google Pay where available) | `payment_method_types` includes `card`; `managed_payments.enabled=false` |
| **WeChat Pay** | `wechat_pay` + `payment_method_options.wechat_pay.client=web` on **HKD** sessions |

This Stripe account accepts WeChat for **`hkd` / `cny` only** — HKD presentment enables WeChat. Dashboard: keep WeChat Pay enabled; leave Managed Payments off for digital Deep Checkout.

Helpers: `stripeChargeUsd` / `STRIPE_FEE_RATE` in `volt/finance-constants.js` and sidecar `lib/finance.js`.

## Flow

1. Console Credits → pick Deep pack → select **Stripe** (enabled only when secrets present).
2. `POST /api/pay/stripe/checkout` (pay session required) → hosted Checkout Session `mode=payment` at charge USD.
3. Metadata: `userId`, `deep`, `packId`, `rail=stripe`, `chargeUsd`, `ledgerUsd` (+ matching PaymentIntent metadata).
4. Redirect to `session.url`.
5. Webhook `checkout.session.completed` → same `settlePaid` / New API wallet credit / finance order as OPCPay (`rail=stripe`, USD gross = amount charged, fee 3.4%).
6. Optional: Checkout `invoice_creation` for receipt + Dashboard branding; Checkout also emails receipt.

Page return (`?pay=stripe_return`) is **not** payment proof — webhook settles.

## Sidecar routes

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/pay/stripe/status` | `{ configured, packs, pricing }` — no secrets; pack `usd` = charge |
| POST | `/api/pay/stripe/checkout` | Creates session; returns `{ url, usd, charge_usd, ledger_usd }` |
| POST | `/api/stripe/webhook` | Raw body + `Stripe-Signature` |
| POST | `/api/pay/stripe/webhook` | Same handler (alternate) |
| GET | `/api/pay/pending-purchases` | Unsettled intents include `rail: stripe\|opcpay` (Credits order history must not force OPCPay) |
| GET | `/api/pay/health` | Includes `stripe.configured` |

Source: `internal/opcpay-sidecar/` · VPS `/opt/cachedeep/opcpay-sidecar`.

## Caddy

`handle /api/stripe*` and existing `/api/pay*` → `127.0.0.1:8790`.

Dashboard webhook URL: `https://cachedeep.com/api/stripe/webhook`  
Events: at least `checkout.session.completed`.

## Empty secrets → Coming soon

If `STRIPE_SECRET_KEY` or `STRIPE_WEBHOOK_SECRET` is empty:

- `GET /stripe/status` → `configured: false`
- Checkout returns 503 `stripe_not_configured`
- Credits paywall Stripe button stays **Coming soon** (no admin/ops secret-path note on customer UI)
- Do **not** invent keys

## `stripe.env` format (critical)

Must be **`KEY=value`** lines (Docker/`loadEnvFile` ignores space-separated `KEY value`).

```bash
STRIPE_SECRET_KEY=sk_live_…   # or rk_live_… restricted key with Checkout permission
STRIPE_PUBLISHABLE_KEY=pk_live_…
STRIPE_WEBHOOK_SECRET=whsec_…
```

chmod 600. Never paste values into chat/store/git.

## Live status (2026-11-17)

After Kyle filled keys + format normalize + sidecar recreate:

- `GET https://cachedeep.com/api/pay/stripe/status` → **`configured: true`**, **`stripe_ready: true`**
- Credits Stripe rail label: **信用卡 · 託管結帳** (Coming soon removed when configured)
- Dry Checkout session create OK (30 Deep → `$3.09`, hosted Checkout URL returned; no charge completed)
- Checkout sessions set `managed_payments.enabled=false` (digital Deep credit; account had Managed Payments tax_code requirement)

## Enable / reload

1. Ensure `/opt/cachedeep/secrets/stripe.env` has all three keys as `KEY=value` (chmod 600).
2. `cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --force-recreate`
3. Confirm `curl -s https://cachedeep.com/api/pay/stripe/status` → `configured: true`.

Webhook URL: `https://cachedeep.com/api/stripe/webhook` (livemode endpoint id `we_1UcPCYIg55fv62Eyxd61Bv2D`).

## Ops notes

- OPCPay Alipay remains the parallel rail (1% CNY).
- Admin Finance merges sidecar orders (both rails); Stripe fee/net use locked 3.4% of charged gross.
- Restricted secret keys (`rk_live_…`) work if they include Checkout Session create permission.
