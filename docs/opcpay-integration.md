# OPCPay (一人付) Deep top-up

Server-only Alipay top-up for CacheDeep. API key never goes to the browser, git, or logs.

## Secrets

| Path | Variable | Notes |
|------|----------|-------|
| `/opt/cachedeep/secrets/opcpay.env` | `opcpay_api_key` | chmod 600; npm package env name is exact |
| `/opt/cachedeep/secrets/opcpay-session.env` | `CD_PAY_SESSION_SECRET` | HttpOnly pay-session HMAC; chmod 600 |
| `/opt/cachedeep/secrets/opcpay-pass.env` | `opcpay_pass_api_key` | 通行證 count project only. Do not reuse `opcpay_api_key`. Unset → pass checkout disabled. Passes also stay off until `CD_PASS_ENABLED` is set on the sidecar and the routing proxy |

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
5. The routing proxy asks the sidecar to admit each relay request when `CD_PASS_ENABLED` is on. The sidecar enforces window expiry and the plan's `hard_usd` cap, holds temporary quota for the request, and refunds the consume log matched by `x-oneapi-request-id` / `logs.request_id`. This does not set GroupRatio 0.
6. The OPCPay refund and consume-reversal APIs stay closed — do not call them. An unused card may be refunded: an operator returns the money outside the sidecar and records it with `POST /api/pay/admin/passes/refund-card`, which voids the card. A `REFUNDED` `transactionQuery` also voids that purchase's unused cards. Activated, queued, and expired cards are not refundable. If OPCPay reports a refund for an activated card, its window keeps running and a `refund_after_activation` event is logged for an admin to review. If a refund arrives while an activation is unconfirmed, the sidecar never consumes again. It delivers the window if the original consume succeeded, voids the card only if that consume explicitly failed, and otherwise leaves the card pending.
7. If `opcpay_pass_api_key` is unset or `CD_PASS_ENABLED` is off on the sidecar, pass routes return `pass_not_configured`, the customer console hides the pass section, and the 積分包 checkout is unchanged. The pass key can therefore be installed before launch.
8. After `transactionQuery` is `PAID`, sidecar appends a finance order with `product=pass` and `deep=0`. It does not call `settlePaid`. The admin console's 通行證 page reads `GET /api/pay/admin/passes/summary`, `/passes`, `/passes/:id`, and `/passes/order-card/:orderId`. These routes, and the pass writes, accept only the console token and refuse forwarded requests. Finance KPIs ignore `product=pass`. Refunding a pass order in the console also voids that order's card when the card is still unused; an activated card is reported and left running.

9. Card activation is the only way to start a window. The legacy `POST /api/pay/pass/redeem` route was removed. `/pass/plans`, `/pass/product`, and `/pass/capabilities` require a pay session. Admin grants queue behind a running card.

### Pass admission and billing

- `/v1/*` and `/v1beta/models/*` POST requests can use a pass. Other relay routes (`/mj`, `/suno`, `/pg`, `/kling`, `/jimeng`, and the rest) take a PAYG lease, so they cannot spend an open pass hold, and `pass_only` keys are refused there.
- Keys are read the way New API reads them (`Authorization`, `x-api-key`, `x-goog-api-key`, `?key=`, `mj-api-secret`, websocket protocol). A `-suffix` is ignored everywhere.
- If the sidecar is unreachable, everyone without an active pass continues as PAYG. `pass_only` keys and users listed in `pass-active-users.json` wait up to `CD_PASS_OUTAGE_WAIT_MS` for it to return, then get 503 with `Retry-After`. They do not fall back to PAYG, because that would charge Deep for usage the pass covers and could spend the temporary quota of a pass request that is still open. While the breaker is open the proxy checks the sidecar's `/health` in the background and admits again as soon as it answers.
- Failed upstream requests release their hold. Failed settlements are retried by the proxy and by the sidecar.
- Requests are always sent with the key the client used. Limited tokens: with `CD_PASS_TOKEN_DB_PATH`, `remain_quota` is raised for the request and restored afterwards. Without it, the key's own limit applies and pass usage counts toward it.
- `multipliers.eco_served_by_1214` (default `true`) charges eco at the 1214 multiplier.
- The pool budget is `pool.total_7d_credits_usd` when set, else the sum of `pool.channels[<id>].credits_7d` over the active OpenDesign channels in `CD_UPSTREAM_CHANNELS_STATUS`. A channel missing from the map counts as Go. When the snapshot is missing or older than 24 hours, every channel in the map counts. Usage of channels that are not counted is left out. No active channel means no budget, so passes are refused. The admin console copies each account's tier and credits into `pool.channels` when they change.
- Budget and usage are in Coding Plan credits (official face × multiplier). A Go Plus account has 20 per 7 days, which OpenDesign advertises as $74 of Eco face value at 0.27×. A Go account has 15, plus 5 per 5 hours. Kimi costs 0.42.
- Tiers were checked read-only on 2026-12-28. Channels 1 and 2 hit `Plan concurrency limit exceeded (20)` and their 402s reset after several days, so they are Go Plus. Channels 4, 5 and 6 peaked at exactly 10 concurrent successful requests, channel 5 was refused with `Plan concurrency limit exceeded (10)`, and on 2026-12-03 all three hit 402s that reset within 5 hours, so they are Go. Their channel names say Go Plus, which is wrong. The seed map is 1 and 2 Go Plus, 4, 5 and 6 Go, so the 7-day budget is 2 × 20 + 3 × 15 = 85.
- The 5-hour window is `pool.total_5h_credits_usd` when set, else the sum of `credits_5h` over the counted Go accounts. It limits passes only while every counted account has a 5-hour window, or when a total is set. While a Go Plus account is active, the window shows the Go accounts' usage and does not block, because Go Plus usage is not held to 5 hours.
- The usage scan is saved to `pass-pool-scan.json`. After a restart it is used until the first refresh finishes.

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `CD_PASS_ENABLED` | routing proxy and sidecar | off | Turns on passes. While off, the proxy never calls the sidecar, and the sidecar refuses pass checkout, recovery, and pool refresh even when the pass key is set. Set it on both services. |
| `CD_PASS_SIDECAR_URL` | routing proxy | `http://127.0.0.1:8790` | Sidecar base URL for admission and settlement. |
| `CD_PASS_INTERNAL_SECRET` | both | unset | Shared secret for `/internal/pass/*` between containers. Set the same value on both services. Once set it is required even from loopback, and forwarded requests are always refused. |
| `CD_PAY_DATA_DIR` | both | `/opt/cachedeep/opcpay-sidecar/data` on the proxy | Pay data directory. The proxy reads `pass-billing-modes.json` and `pass-active-users.json` from it. |
| `CD_PASS_ADMIT_TIMEOUT_MS` | routing proxy | `4000` | Admission timeout. |
| `CD_PASS_BREAKER_FAILURES` | routing proxy | `3` | Consecutive sidecar failures that open the circuit breaker. |
| `CD_PASS_BREAKER_COOLDOWN_MS` | routing proxy | `5000` | Longest time the breaker stays open before one trial request. |
| `CD_PASS_BREAKER_PROBE_MS` | routing proxy | `500` | Interval of the background health check while the breaker is open. |
| `CD_PASS_OUTAGE_WAIT_MS` | routing proxy | `5000` | How long a protected request waits for the sidecar before 503. `0` refuses at once. |
| `CD_PASS_SETTLE_RETRY_MS` | routing proxy | `2000` | Base delay for retrying failed settle and release calls. |
| `CD_PASS_TOKEN_DB_PATH` | routing proxy and sidecar | unset | Path to the New API SQLite database, used to top up and restore `remain_quota` on limited tokens. The proxy needs write access; the sidecar reads it to check token ownership. |
| `CD_ROUTING_PROXY_URL` | sidecar | `http://127.0.0.1:8788` | Routing proxy used for token ownership and token quota. |
| `CD_PASS_POOL_REFRESH_MS` | sidecar | `60000` | Background refresh interval for pool usage. |
| `CD_PASS_POOL_STALE_MS` | sidecar | `900000` | Age after which pool usage counts as unmeasured. |
| `CD_PASS_ORPHAN_GRACE_MS` | sidecar | `120000` | Wait after a restart before recovering a hold the proxy has not settled. |
| `CD_PASS_USAGE_RETENTION_DAYS` | sidecar | `35` | Days of pass usage kept (minimum 31). |

## Out of scope

- Putting API key values in docs or preferences
