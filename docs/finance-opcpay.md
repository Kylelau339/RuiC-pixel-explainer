# Admin Finance — OPCPay + Stripe + Deep packs

Durable finance lock for CacheDeep **Admin** (not customer console). Charts and orders aggregate from a rail-agnostic order list.

## Locked rates

| Item | Value |
|------|-------|
| OPCPay fee | JSAPI **0.6%** + Instant **0.4%** = **1.0%** of CNY gross |
| OPCPay net | `gross × 0.99` (`OPCPAY_FEE_RATE = 0.01`) |
| Stripe Checkout charge | `deep × 0.1 × 1.03` USD (`STRIPE_CUSTOMER_MARKUP = 1.03`) |
| Stripe Admin cost | **3.4%** of Stripe gross charged (`STRIPE_FEE_RATE = 0.034`) |
| Stripe net | `gross − fee` (gross = amount charged with +3%) |
| Deep credited | Pack Deep (**not** reduced by markup or fee) |
| Deep ledger | **1 Deep = 0.1 USD** (New API USD under the hood) |
| CNY review | **~0.67 CNY / Deep** monthly (`CNY_PER_DEEP`); not live FX |

## Deep packs (碳基圈 listing, max 5)

| Deep | CNY (OPCPay/Alipay) | Stripe charge USD (`deep×0.1×1.03`) |
|------|---------------------|--------------------------------------|
| 10 | **7.8** | **$1.03** |
| 30 | 20 | $3.09 |
| 50 | 33.5 | $5.15 |
| 100 | 66 | $10.30 |
| 500 | 330 | $51.50 |

Packs are sell SKUs; slight CNY/Deep variance on tiers is intentional listing price.
**10 Deep · ¥7.8** is OPCPay/Alipay only — Stripe Checkout stays **USD only** (never charge CNY on Stripe). Removed **1000 Deep** to keep the 5-SKU platform limit.

## Order economics

```text
OPCPay:
  gross (CNY paid) → fee = gross × 0.01 → net = gross − fee
  Deep credited = pack Deep
  USD ledger = Deep × 0.1

Stripe:
  charge (USD) = Deep × 0.1 × 1.03
  fee = charge × 0.034
  net = charge − fee
  Deep credited = pack Deep
  USD ledger = Deep × 0.1
```

Helper: `orderEconomics(gross, deep, { rail, currency })` in `internal/frontend-template/volt/finance-constants.js` (mirrored in sidecar `lib/finance.js`).

## Multi-rail schema

| Field | Notes |
|-------|--------|
| `rail` | `opcpay` \| `stripe` |
| `currency` | CNY (OPCPay) or USD (Stripe) |
| Fee model | Per-rail; OPCPay = 1.0%; Stripe = **3.4%** of gross charged |
| Status | `paid` / `pending` / `refunded` |

Admin Finance filters: **All / OPCPay / Stripe**. Do not hardcode Alipay-only types into the order schema.

## Admin UI (v1)

| Surface | Contents |
|---------|----------|
| KPI strip | MTD gross, MTD fee, MTD net, Deep sold, implied USD ledger |
| Charts | Revenue over time (gross/day); cost vs net; pack mix (Deep by SKU) |
| Orders table | id/time, pack, gross, fee, net, Deep, USD ledger, status, rail |
| Detail drawer | Same breakdown on row click |
| Data | Live `GET /api/pay/admin/orders` merged with local mock/manual feed |

UI: `internal/frontend-template/admin.html` → **Finance** tab (`#finance`).

Live OPCPay top-up: [`opcpay-integration.md`](./opcpay-integration.md).  
Stripe Checkout: [`stripe-integration.md`](./stripe-integration.md).

## Out of scope

- Tax invoicing
- OPCPay payment-success webhook (not offered; poll `transactionQuery`)
