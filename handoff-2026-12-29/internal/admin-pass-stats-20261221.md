---
cursor:
  subagentId: "bc-82786d90-42c9-5a00-830b-47612fd6f2a3"
---

# Admin visibility for day-card / month-card passes

Date: 2026-12-21 (Asia/Hong_Kong). Diagnosis only. No code change, no PR, no deploy, no secrets.

Product in scope: a **次数包** voucher (OPCPay `QUANTITY` / `quota_unit=COUNT`) redeemed into a CacheDeep time window (day card or month card). Platform findings are in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/payment-card-plans-20261221.md`. This note is only how the admin console would see that product.

Source of truth for the live-shaped admin: git `main` of `Kylelau339/RuiC-pixel-explainer` at `cd7b2fc`. Store copies under `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/` and `internal/opcpay-sidecar/` are older and were not used as the panel map. Count-pack checkout is on another worker’s branch; this note does not describe or change that branch. No open PR for that checkout was present when branches and open PRs were listed.

## 1. What the admin console already shows

Admin UI: `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/admin/index.html`, client `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/admin.js`, live fetch helper `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/admin-live.js` (`payAdminFetch` → `/api/pay/admin/*`). Gate: New API role ≥ 10 (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/admin-gate.js`). Sidecar routes live in `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js`. Caddy sends `/api/pay*` and `/api/admin*` to the sidecar (`/agent/repos/RuiC-pixel-explainer/caddy/Caddyfile`).

There is no pass, count-pack, redeem-time, window, or remaining-count surface anywhere in this console.

### Payments and orders — Finance tab

| Panel | API | What it counts |
| --- | --- | --- |
| KPI strip | `GET /api/pay/admin/orders` | Month-to-date **paid** rows only. Gross, fee, net split CNY vs HKD and never summed. Deep sold = sum of `deep`. USD ledger = Deep × 0.1. |
| Revenue / fee-vs-net charts | same feed, client-side | Last 14 days, **paid** gross/fee/net per day, one presentment currency. |
| Pack mix | same | Paid Deep summed into the five locked Deep SKUs (10 / 30 / 50 / 100 / 500). Any other `deep` value is ignored. |
| Orders table + drawer | same, enriched by `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/admin-orders-enrich.js` | id, time, username/email, pack label, gross, fee, net, Deep, USD ledger, status, rail, invite/first-top-up link. Drawer repeats those fields plus note, pack id, currency. Filters: All / OPCPay / Stripe, plus client search. |
| User drawer「此用戶訂單」 | `GET /api/pay/admin/users/:id/orders` | Same store, filtered to that user: id, Deep, gross, status, rail. |

Order rows are written only after settlement. OPCPay purchase writes an **intent** first (`data/intents.json`). A finance row is appended to `data/orders.json` only when `transactionQuery` returns `PAID` and `settlePaid` credits Deep (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js`). Stripe does the same from `checkout.session.completed`. `settlePaid` refuses a SKU it cannot map to Deep (`cannot_resolve_deep_from_sku`).

Rows that do land in `orders.json`: `rail` `opcpay` or `stripe` (paid Deep), `redeem` (gross 0), `first_topup_bonus`, `invitee_first_topup`, invite-ladder reasons. `paidCumulativeDeep` counts only paid `opcpay`/`stripe` rows with `deep > 0`. First-top-up and invite card grants use that paid-Deep snapshot inside `settlePaid`.

Admin Finance does **not** list: unsettled intents, `PENDING` / `UNKNOWN`, console「已逾時」(`expired` is a 30-minute UI state, not a sidecar order status), consume calls, or OPCPay `access()` balances. `POST /api/pay/transaction/query` documents `REFUNDED`, but no sidecar refund route writes a refunded order. Console order mapping in `toConsoleOrder` can display `refunded` / `expired` if such a row existed; the live Finance feed is almost entirely `paid`.

`POST /api/pay/consume` is a customer session route. It saves a `CONSUME_INTENT` and returns the OPCPay result. It does not append a finance order and Admin has no consume list.

### Usage

| Panel | API | What it counts |
| --- | --- | --- |
| 數據看板 | `GET /api/pay/admin/usage` → `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/admin-usage-board.js` | New API consume logs (`type=2`) for 24h / 7d / 30d. Each row: time, user, model (flash / internal eco), prompt+completion tokens, cache-hit billed Deep, request Deep, latency. Pages of 100. Username filter. No request total beyond the log page `total`. No failure rows. |
| User drawer 用量紀錄 | `GET /api/pay/admin/users/:id/usage` → `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/user-usage.js` | Same consume logs for one user: request count, tokens, spent Deep, cache hit/miss rows and tokens, hit rate, flash vs eco split, last 100 rows (cap 40 pages). |
| Ops 內部路由 | `GET /api/admin/route-mix` → `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/route-mix.js` | Site-wide flash/eco request and token mix, estimated upstream burn vs pack face, cache-hit forgone Deep. Not per pass. |
| Ops 平均快取命中率 | same route-mix family | `cache_tokens ÷ prompt_tokens` for day / week. |

Usage boards only see requests that New API logged as consume. A gateway refusal (expired pass, consume failure, 403 quota) does not appear. Logs also have no pass id, so a user’s wallet traffic and pass traffic cannot be separated after the fact.

Customer API traffic is `api.cachedeep.com/v1` → routing proxy → New API (`/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/README.md`). Sidecar `POST /api/pay/consume` is not on that path. Any pass window that must cover API keys has to be enforced and logged on the proxy or New API, then shown in Admin.

### Users

| Panel | API | What it counts |
| --- | --- | --- |
| 用戶 table | `GET /api/pay/admin/users` | New API users: id, username, email, group, remaining Deep (`quota`), used Deep (`used_quota`), status, role. Search, status filter, paging. |
| User drawer | `GET /api/pay/admin/users/:id` plus usage and orders | Profile, Deep balance, used Deep, edit group/quota, credit/debit, enable/disable. `orders_count` is the finance-order count, not a pass count. `pay_user_id` is `cd_uid_<id>` (`publicUser` in `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/newapi.js`). |

Users show wallet Deep. They do not show OPCPay remaining counts, an active window, or pass sales.

### Nearby panels that are not a pass ledger

- **邀請** shows 命中換存卡 billing job status and a manual run (`GET|POST /api/pay/admin/free-card-billing`). Cards themselves (`held` / `active` / `used` / `expired`, `activatedAt`, `endsAt`) live in `data/free-cards.json` and are listed to the customer session (`GET /api/pay/free-cards`), not as an Admin card table. That product is a 3-day cache-hit rebate after an invitee top-up (`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/free-card-billing.md`). It is a useful shape (grant, activate, window, expiry job) and a different entitlement.
- **兌換碼** is Deep promo codes and New API one-shot codes, not count vouchers.
- **Ops** 服務狀態 and detectors cover routing, New API, OPCPay, Caddy, OD concurrency, account pool. `GET /api/pay/admin/status` includes `settle_recover` and `page_return_is_not_paid`. None of this knows a second OPCPay project.
- **活動 / 通知 / Vault** remain stubs.

## 2. What a pass product must record

Two clocks must both be stored. Alipay stores a count balance. CacheDeep stores the day or month window. Admin needs both, or leftover counts and “expired but still usable on the platform” cannot be explained.

Record these events. Each row needs CacheDeep user id, OPCPay `user_id` (`cd_uid_<n>`), and the purchase idempotency key.

| Fact | Why Admin needs it | Where it can live |
| --- | --- | --- |
| Purchase intent | Buyer opened checkout; page return is not proof | Intent store, visible to Admin (today intents are customer-only) |
| Paid confirmation | `transactionQuery` status `PAID`, trade no, confirmed time. Not the callback URL | Finance order, once paid |
| SKU | `sku_id`, display name, `quota_amount` (counts sold), day vs month window rule | Finance order + pass ledger |
| CNY amount | Gross, 1% fee, net. Pass price is not a Deep pack price | Finance order (`currency=CNY`, `deep=0`) |
| OPCPay user | `cd_uid_<n>` plus New API id, username, email | Same enrich path as Finance orders |
| Redeem time | When the voucher was consumed / activated and the window started | Pass ledger |
| Window start / end | Our `valid_from` / `valid_until`. Count SKUs have no platform `valid_until` | Pass ledger |
| Consume id | OPCPay consume idempotency key, status, `confirmed`. Delivery requires `SUCCEEDED` | Pass ledger consume events |
| Remaining counts | Platform `total` / `used` / `remaining` at pay, at redeem, and at window end. Query is not a deduction | Pass ledger snapshot + live re-query on the detail view |
| Expired | Our clock ended. Also record leftover `remaining` still held by Alipay | Pass ledger status |
| Usage during the window | Requests, tokens, cache hit/miss, Deep-equivalent cost, flash/eco, while `valid_from` ≤ t < `valid_until` | Join New API logs to the window; store pass id on the gate decision if possible |
| Failures | Pay unknown, settle failure, redeem/consume failure, service given without consume, consume without service, upstream failure, refusal after expiry, leftover counts after expiry | Pass event log. Today Admin has no failure feed for payments or usage |

Also record, because support will be asked: rail/project id (count project, not the live point project), stacking decision if the user buys again, whether the activation consume was 1 ticket or 1 per request, and the last `access()` snapshot time.

Do **not** run a pass through current `settlePaid`. That path requires Deep, credits the wallet, and can fire first-top-up / invite bonuses from paid Deep. A pass order must keep `deep=0` and must not add to `paidCumulativeDeep`. `paidCumulativeDeep` already ignores `deep <= 0`, so a zero-Deep paid row would not move invite totals — but only if settlement never calls `settlePaid`.

## 3. Screens and APIs to add

Reuse the existing order table for **sales money**. Add a **pass ledger** for entitlement, redeem, counts, window, usage, and failures. Finance KPIs today assume Deep packs; a pass sale dropped into that feed without a product flag would inflate CNY gross and paid-order count while pack mix ignored it.

### Reuse

- Append one paid sale row to `orders.json` after `transactionQuery` is `PAID`, with `product=pass`, `skuId`, `packLabel` (日卡 / 月卡), `gross` CNY, fee 1%, `deep=0`, `usdLedger=0`, idempotency key, trade no, user id. Finance enrich can attach username/email unchanged.
- Keep OPCPay 1% fee math in `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/finance.js`.
- Keep user identity mapping (`cd_uid_` ↔ New API id) and the user drawer order list.
- Keep 數據看板 and per-user usage as the token source. Filter those logs to the pass window when showing pass usage. Do not treat Deep spent as the pass cost if the pass is unmetered on the wallet; show tokens and request counts, and label wallet Deep separately.
- Do not reuse 兌換碼, 命中換存卡, or invite rails as the pass record. Those credit Deep or rebate cache hits.

### New ledger (required)

`orders.json` cannot hold redeem time, window, consume id, remaining counts, expiry with leftover counts, in-window usage, or failures. Add a sidecar store, for example `data/passes.json` plus `data/pass-events.json`, keyed by pass id and purchase idempotency key.

Suggested Admin APIs, all behind the existing admin gate:

| API | Returns |
| --- | --- |
| `GET /api/pay/admin/passes/summary` | Sales count and CNY gross/fee/net by SKU (day / month) for today and month-to-date; paid-not-redeemed; active now; expired today; leftover counts on expired passes; failure counts by kind. |
| `GET /api/pay/admin/passes` | List with filters `status` (`intent`, `paid_unredeemed`, `active`, `expired`, `failed`), SKU, user, date. Columns: user, SKU, CNY, paid at, redeemed at, window, consume id, remaining, status. |
| `GET /api/pay/admin/passes/:id` | Full record: purchase, both user ids, redeem, window, consume attempts, remaining snapshots, usage totals inside the window, failure events. |
| `GET /api/pay/admin/users/:id` (extend) | Current pass status, window end, remaining counts, so the user drawer can show it next to Deep. |

### Screens

Add one Admin tab, **通行證**, rather than overloading Finance pack mix:

1. **Sales.** Day-card and month-card counts and CNY net, today and month-to-date. Separate from Deep sold. Finance can also show the paid sale rows if the orders table gains a product column and the KPI strip excludes `product=pass` from Deep sold (already true if `deep=0`) and from the Deep pack-mix chart.
2. **Redemptions.** Paid but not redeemed, redeemed, redeem failures. Columns: redeem time, consume id, consume result, window start/end.
3. **Active passes.** Who is inside a window now, time left, remaining counts, usage so far (requests, tokens).
4. **Expired.** Window end, leftover `remaining`, whether service was refused after the clock.
5. **Failures.** Pay not confirmed, consume not `SUCCEEDED`, upstream failure after consume, refusal after expiry.
6. **User drawer.** Active pass, window, remaining counts, and a link to that user’s pass usage. Keep the existing Deep and order blocks.

Finance rail filter today is All / OPCPay / Stripe. A count-pack project is still OPCPay, so sales should also filter by product, not only by rail. Until the new project exists, these screens have nothing to show; the APIs should return empty lists, not Deep-pack rows.

Usage during the window should be computed when the pass detail is opened, from New API logs for that username between `valid_from` and `valid_until`, and stored as a snapshot so a later log retention gap does not erase the support view. The global 數據看板 should gain an optional pass badge only after the gateway writes the pass id onto the request; until then, window-filtered usage on the pass detail is enough.

## 4. Gaps

- **No refund API.** OPCPay capabilities on this rail are `refund=false` and `consumption_reversal=false` (see the payment-card note). Sidecar has no payment refund route. Admin cannot mark a pass refunded from the platform, and a successful count consume cannot be given back. Support needs a manual process, and the pass ledger should record “refund requested / not available” rather than inventing a refunded sale.
- **Page return is not payment proof.** `/console?tab=credits&pay=return` and any future pass return URL only mean the browser came back. Admin must treat a pass as sold only after `transactionQuery` returns `PAID` (settle-recover already re-queries unsettled intents for 24 hours). A return without `PAID` must stay in the intent / failure list, not in sales.
- **New project key is not set.** Live CacheDeep is one OPCPay client, `opcpay_api_key`, on the point project (`QUANTITY` / POINT, five Deep SKUs). A 次数包 project needs its own key and client. Until that key is configured, Admin cannot query count `product()`, `access()`, or `remaining`, and pass checkout cannot settle. Do not point the current Deep settle path at a count SKU.
- Related, already true today: Admin does not list unsettled intents or consume results; usage boards omit refusals; `POST /api/pay/consume` is not on `api.cachedeep.com/v1`; leftover counts after our clock stay visible on the OPCPay side unless we consume them, and that consume cannot be reversed.

## Sources

- `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/admin/index.html`
- `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/admin.js`
- `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/admin-live.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/finance.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/admin-orders-enrich.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/admin-usage-board.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/user-usage.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/settle-recover.js`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/free-cards.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/finance-opcpay.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/opcpay-integration.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/free-card-billing.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/payment-card-plans-20261221.md`
