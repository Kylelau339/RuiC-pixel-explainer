# OPCPay (一人付) Deep top-up

Server-only Alipay top-up for CacheDeep. API key never goes to the browser, git, or logs.

## Secrets

| Path | Variable | Notes |
|------|----------|-------|
| `/opt/cachedeep/secrets/opcpay.env` | `opcpay_api_key` | chmod 600; npm package env name is exact |
| `/opt/cachedeep/secrets/opcpay-session.env` | `CD_PAY_SESSION_SECRET` | HttpOnly pay-session HMAC; chmod 600 |
| `/opt/cachedeep/secrets/opcpay-pass.env` | `opcpay_pass_api_key` | 通行證 count project only. Do not reuse `opcpay_api_key`. Unset → pass checkout disabled |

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

## 通行證 (count pack)

Separate 一人付 project. Sidecar routes live under `/api/pay/pass/*` and use only `opcpay_pass_api_key`.

1. Query live `capabilities` and `product`. A plan is sold only when it is published in `pass-engine.json` and its `sku_id` exists in the live OPCPay product. The console shows the live OPCPay name and price. The default config maps `day_std` to A (`S0806000221850007`) and `day_fast` to B (`S0806000221850008`). To add a month card later, create the option in OPCPay, then set that `sku_id` on `month_std` (or a new plan) and publish it in Admin.
2. Purchase persists the business id, then opens Alipay. Page return is not paid.
3. Confirm with `transactionQuery` (`PAID` only). This does **not** call Deep `settlePaid`.
4. Each paid purchase becomes one unused card of that plan in the customer's 卡包 (`pass-cards.json`). Unused cards have no window and do not expire. Tapping 啟用 consumes the count that purchase credited (A uses 1, B uses 2) and starts that card's window from the mapped plan (`day` 24h, `month` 30d). Activation is keyed by card id on the server, so retries and double taps open one window. One card runs per account: a card activated while another window is scheduled is queued to start when the last scheduled window ends, with its own usage allowance.
5. CacheDeep enforces window expiry and a finite request cap (`CD_PASS_USAGE_CAP_REQUESTS`, safe default **200**). This does not set GroupRatio 0 and does not waive the Deep wallet.
6. The OPCPay refund and consume-reversal APIs stay closed — do not call them. An unused card may be refunded: an operator returns the money outside the sidecar and records it with `POST /api/pay/admin/passes/refund-card`, which voids the card. A `REFUNDED` `transactionQuery` also voids that purchase's unused cards. Activated, queued, and expired cards are not refundable. If OPCPay reports a refund for an activated card, its window keeps running and a `refund_after_activation` event is logged for an admin to review. If a refund arrives while an activation is unconfirmed, the sidecar never consumes again. It delivers the window if the original consume succeeded, voids the card only if that consume explicitly failed, and otherwise leaves the card pending.
7. If `opcpay_pass_api_key` is unset, pass routes return `pass_not_configured` and the 積分包 checkout is unchanged.
8. After `transactionQuery` is `PAID`, sidecar appends a finance order with `product=pass` and `deep=0`. It does not call `settlePaid`. Admin tab 通行證 reads `GET /api/pay/admin/passes/summary`, `/passes`, and `/passes/:id`. Finance KPIs and the Deep order table ignore `product=pass`.

## Out of scope

- Putting API key values in docs or preferences
