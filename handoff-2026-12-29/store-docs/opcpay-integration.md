# OPCPay (一人付) Deep top-up

Server-only Alipay top-up for CacheDeep. API key never goes to the browser, git, or logs.

## Secrets

| Path | Variable | Notes |
|------|----------|-------|
| `/opt/cachedeep/secrets/opcpay.env` | `opcpay_api_key` | chmod 600; npm package env name is exact |
| `/opt/cachedeep/secrets/opcpay-session.env` | `CD_PAY_SESSION_SECRET` | HttpOnly pay-session HMAC; chmod 600 |

Do not put the key in Cursor vault UI, frontend, or chat. Rotate if a transcript may have been exposed.

## Sidecar

| Item | Value |
|------|-------|
| Source mirror | `internal/opcpay-sidecar/` |
| VPS path | `/opt/cachedeep/opcpay-sidecar` |
| Runtime | Docker Compose · Node 20 · `opcpay@^0.3.5` |
| Bind | `127.0.0.1:8790` (host) |
| Public | `https://cachedeep.com/api/pay/*` and `https://api.cachedeep.com/pay/*` |

```bash
cd /opt/cachedeep/opcpay-sidecar
docker compose up -d --build
docker compose exec opcpay-sidecar node scripts/discover-product.mjs
```

## Capability-first flow

1. `GET /api/pay/product` → live packs (do not invent SKUs).
2. Console login → `POST /api/pay/session` `{username}` → server mints `user_id` cookie.
3. Insufficient Deep → `POST /api/pay/purchase` with `sku_id` + idempotency key → Alipay `purchase_url`.
4. **Page / callback return is not paid.**
5. Poll `POST /api/pay/transaction/query` every **≥15s** with the same key.
6. Status: `PAID` / `PENDING` / `REFUNDED` / `UNKNOWN` (`UNKNOWN` ≠ unpaid).
7. On `PAID`: credit Deep ledger (**1 Deep = 0.1 USD**) + append admin finance order (`rail: opcpay`, fee 1%, net = gross × 0.99).
8. `POST /api/pay/consume` only for quota spend; same idempotency key on retry/timeout.

## Confirmation TTL (「確認中」)

| Knob | Value | Where |
|------|------:|-------|
| Customer poll / UI TTL | **30 minutes** from purchase `createdAt` | FE `OPC_CONFIRM_TTL_MS`; sidecar `CONFIRM_UI_TTL_MS` |
| Poll interval | ≥15s | `POLL_MIN_MS` (~120 polls max within 30m) |
| Pending-purchases age-out | **30 minutes** | `GET /pending-purchases` omits older unsettled intents |
| Order label after TTL | **已逾時** (`expired`) | Not stuck on 確認中; copy does **not** claim unpaid |
| settle-recover window | **24 hours** | Still credits late `PAID` rails after UI TTL |

On TTL: stop poll, clear `sessionStorage` pending job, set order `expired`. Message (書面語): confirmation timed out — refresh or contact support if already paid. Reload must not resurrect stale「確認中」.

## Live packs (discovered 2026-11-15)

`product()` returned QUANTITY / POINT packs matching locked Deep SKUs:

| Deep | CNY | sku_id |
|------|-----|--------|
| 10 | 7.80 | `S0806000217873345` |
| 30 | 20.00 | `S0806000214843932` |
| 50 | 33.50 | `S0806000214843933` |
| 100 | 66.00 | `S0806000214843934` |
| 500 | 330.00 | `S0806000214843935` |

(API-234: Kyle deleted **1000 Deep** in OPCPay Dashboard and reused that **same 5-SKU slot** as **10 Deep · ¥7.8** (`S0806000217873345`). App/sidecar only align `DEEP_PACKS` / mapping — **do not create a new OPCPay product slot**.)

`capabilities.transaction_query` and `consumption` are **true**. Snapshot: `internal/opcpay-sidecar/data/product-discovery.json`.

## Console

- Credits tab loads live packs from `/api/pay/product`.
- Buy opens an **in-console Alipay modal**: offline QR of `purchase_url` / `purchase_qr_code`, plus「在支付寶打開」and HTTPS「開啟付款頁」. Never navigate the current tab to `alipays://` (desktop blank/black screen).
- Callback prefers `/console?tab=credits&pay=return`. Status line reminds that return ≠ paid.
- Poll updates order to `paid` and credits local + server Deep ledger.

## Admin finance

- Live feed: `GET /api/pay/admin/orders` (JSON under sidecar `data/orders.json`).
- Admin Finance tab merges live OPCPay rows into the rail-agnostic order list.
- Fee model: see [`finance-opcpay.md`](./finance-opcpay.md).

## Related

- Stripe Checkout (parallel rail): [`stripe-integration.md`](./stripe-integration.md)

## Out of scope

- Putting API key values in docs or preferences
