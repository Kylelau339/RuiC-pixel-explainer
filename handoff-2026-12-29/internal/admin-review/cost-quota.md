---
cursor:
  subagentId: "bc-5c9963b3-3580-5741-9b8c-1e68fbeae7da"
---

# Admin console cost and upstream quota review

Review of PR [#48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48), branch `cursor/admin-one-console-3c78` at `43f34bf`. Live data was read from the VPS on 2026-12-28 around 15:50 HKT. Nothing was pushed, commented, or changed on the VPS.

## Verdict

The console's −$152.85 profit is wrong in four ways.

1. **Credits are treated as cash.** `face × multiplier` is the amount of OpenDesign Coding Plan credit consumed. The cash spend is the subscription fee plus any API wallet top-ups.
2. **Internal usage dominates.** Owner and ops accounts account for about 91% of 30-day usage and 92% of the reported sell value.
3. **The live 1214 mapping is ignored.** Since 2026-12-22 07:29 HKT every request goes upstream to `deepseek-v4.1-flash-1214`, but the console still prices by the internal Flash/Eco route at 0.5 and 0.27.
4. **The quota budget is 3.7× too large.** The $74 Plus window is expressed in Eco-equivalent face value. In the units produced by `face × multiplier`, the Plus window holds 20 credits.

OpenDesign officially has no public quota API. The best automatic estimate uses the corrected budget, each account's own reset time, the 402 exhaustion errors already in the logs, and calibration against snapshots and exhaustion events.

## 1. Audit findings

### 1.1 Credits counted as cash

- `/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js:29-33` (`costOf`) returns `flashFace × 0.5 + ecoFace × 0.27`.
- `/agent/repos/RuiC-pixel-explainer/admin-console/src/finance.js:116-117` reports that sum as `upstreamUsd` and subtracts it from revenue.
- `/agent/repos/RuiC-pixel-explainer/admin-console/src/finance.js:103-105,133` computes the subscription cost separately (`plans.proratedUsd`) and never uses it in profit.
- The same credit figure is shown as cost or margin in `/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/finance.js:14-18,35,54-56`, `/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/overview.js:16-22`, `/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/upstream.js:98-104,175-176,209`, and `/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/customers.js:46`.

OpenDesign states that these amounts are model usage credits, not cash ([model credits](https://open-design.ai/model-credits/)).

### 1.2 Internal usage mixed with customer usage

`/agent/repos/RuiC-pixel-explainer/admin-console/src/ledger.js:208-249` (`usageBuckets`) groups only by hour, channel, and route, so `/agent/repos/RuiC-pixel-explainer/admin-console/src/finance.js:82` sums every user. `/agent/repos/RuiC-pixel-explainer/admin-console/src/finance.js:108` also adds internal balances to customer liability.

The internal set used here is the existing ops protect list `{3, 10, 43, 72, 77}` from `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api221-test-account-cleanup.md`, plus users with `role >= 10` (175, 176). A role check alone would miss 10, 43, 72, and 77, which have role 1.

Recomputed for the console's 30-day window (2026-11-29 00:00 HKT to 2026-12-28 ~15:50 HKT):

| Group | Requests | Face | Console credits | Corrected credits | Sell value |
|---|---:|---:|---:|---:|---:|
| Internal | 37,028 | $389.14 | 155.56 | 152.07 | $117.15 |
| Customer | 8,154 | $38.43 | 14.23 | 14.64 | $9.70 |
| Total | 45,182 | $427.57 | 169.78 | 166.71 | $126.85 |

- `kylelau340` (uid 10) alone is about 84% of usage. Its balance comes from manual quota increases.
- Internal balances are about $216 of the roughly $240 reported as customer liability. Customer balances are about $24, of which about $10.4 is paid Deep.
- All four paid orders in the window are from customers: ¥113.8 for 170 Deep, which is $16.99 at 6.7 CNY/USD.

### 1.3 The 1214 mapping is ignored

All five live channels map both `deepseek-v4.1-flash` and `deepseek-v4.1-flash-eco` to `deepseek-v4.1-flash-1214`. The console reads that mapping in `/agent/repos/RuiC-pixel-explainer/admin-console/src/ledger.js:102` but only displays it. Costing uses `response_model.requested_model` at `/agent/repos/RuiC-pixel-explainer/admin-console/src/ledger.js:215-216`, and the multipliers are fixed in `/agent/repos/RuiC-pixel-explainer/admin-console/src/config.js:17-18`.

Each consume log since 2026-12-22 records the model actually sent upstream in `other.upstream_model_name` and `other.response_model.upstream_model`. The live scrub trigger only rewrites `logs.model_name`.

| Route since 1214 | Requests | Face | Console credits | At 0.42 |
|---|---:|---:|---:|---:|
| Internal eco route | 3,576 | $8.34 | 2.25 | 3.50 |
| Flash route | 2,121 | $11.19 | 5.59 | 4.70 |

The net 30-day difference is small only because the two errors offset and most of the window predates 1214.

0.42 is the right default. The [model-credits table](https://open-design.ai/model-credits/) lists 0.42× for 1214, and the [pricing table](https://open-design.ai/pricing/) agrees: 80 credits ÷ 0.42 ≈ $190 of monthly 1214 usage on Plus. The [router model page](https://router.open-design.ai/models/deepseek-v4-1-flash-1214/) FAQ still says 0.5×, so keep the value editable.

PR [#47](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/47) has the same routing mistake. Its `opcpay-sidecar/lib/pass-cost.js` picks 0.27 for any name ending in `-eco`, and `opcpay-sidecar/lib/pass-engine-config.js` keeps the 74-credit budget. Copying 0.42 alone is not enough.

### 1.4 The $74 budget is in the wrong unit

OpenDesign's headline window figures are Eco-equivalent face values. The [billing help](https://open-design.ai/help/billing/) says Plus allows $74 of Eco or $40 of standard Flash per 7 days, and Go allows $55 or $30 per 7 days and $18 or $10 per 5 hours. The pricing page's off-peak row gives the exact 1× budget: $71.43, $95.24, $214.29, and $357.14 of face at 0.21× equal 15, 20, 45, and 75 credits per week.

| Plan | Headline 7-day | Actual 7-day credits | Actual 5-hour credits | Monthly credits | 1214 face per 7 days |
|---|---:|---:|---:|---:|---:|
| Go | $55 | 15 | 5 | 60 | $35.7 |
| Go Plus | $74 | 20 | none | 80 | $47.6 |
| Go Pro | $107 | 45 | none | 180 | $107.1 |
| Go Max | $178 | 75 | none | 300 | $178.6 |

Live exhaustion events match these budgets:

| Channel | Exhausted (HKT) | Window | Credits used in that window |
|---|---|---|---:|
| 1 | 12-03 16:32 | 7-day | 20.1 |
| 2 | 11-26 06:30 | 7-day | 20.3 |
| 2 | 12-03 22:50 | 7-day | 22.5 |
| 4 | 12-03 23:44 | 5-hour | 5.4 |
| 4 | 12-05 09:09 | 7-day | 16.2 |
| 5 | 12-04 00:33 | 5-hour | 6.3 |
| 5 | 12-08 01:08 | 7-day | 16.7 |
| 6 | 12-04 01:05 | 5-hour | 6.0 |

Channel 1's 11-28 exhaustion at 27.8 credits included API wallet spend after its 11-26 snapshot showed 0% and $9.53 PAYG.

Channels 4, 5, and 6 are labeled Go Plus but behave like **Go**: they hit a 5-hour limit, and their `/v1/models` lists contain 21 models, against 78 on channel 1 and 90 on channel 2. Channel 2 lists Pro-only models but exhausted near 20 credits. Kyle should confirm each account's tier and actual fee.

### 1.5 Other accounting gaps

- **Window reset is not applied.** `/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js:122-140` keeps subtracting from the snapshot after `windowResetsAt` and only warns. `windowDays` is stored and never used.
- **No estimate without a snapshot.** Four of five accounts show nothing.
- **Overflow is invisible.** `paygUsd` and `resetCards` are stored but unused (`/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js:287-288`). OpenDesign spends Coding Plan, then member bonus credits, then the API wallet automatically.
- **Subscription cost is approximate.** Every account defaults to $14. The proration ignores start dates and expiry. Channel 1's key has been unchanged since November and its recorded expiry was 2026-12-15, yet it still serves traffic. Current public Plus pricing is $16 for the first month and $20 on renewal; $14 is the annual equivalent.
- **Sell value is not revenue.** `usage.sellUsd` includes free Deep and internal usage.
- **Grants are incomplete.** `/agent/repos/RuiC-pixel-explainer/admin-console/src/finance.js:64-79` counts only non-payment orders and `welcome:` keys. Invite rewards, manual quota additions, and free-card rebates are missed, and grants are shown at face value with no cost.
- **Old logs without model stats default to Flash.** 1,288 requests ($22.33 face) fall in hours missing from `perf_metrics`. `/opt/cachedeep/data/route-mix/` covers all of them.
- **FX.** CNY revenue uses the display rate 6.7 CNY/USD. PR #47 uses 7.2. Use one operator-set settlement rate for finance.
- **Refunds.** A refunded order is removed entirely, including its fee. Stripe usually keeps the processing fee.
- **Future pass traffic.** If PR #47 ships, pass orders (`product=pass`) will enter revenue, and pass usage will appear as sell value even though the Deep charge is credited back.

## 2. Correct formulas

Notation: `face` is official peak value, `(miss × 0.30 + hit × 0.006 + output × 1.20) / 1e6`. OpenDesign charges DeepSeek at a flat rate all day, so peak face is correct for every hour. `credits = face × m(upstreamModel)`.

### Cash cost

```
cash_cost(period)      = Σ subscription payments paid in period
                       + Σ API wallet top-ups paid in period
amortized_cost(period) = Σ over accounts: fee × overlap(period, billing cycle) / cycle length
                       + wallet_spend(period)
cash_profit            = revenue − fees − amortized_cost
```

Use recorded payments for cash flow and `amortized_cost` for the profit headline. `wallet_spend` is `face × walletRate(upstreamModel)` for usage after the plan is exhausted: 0.20 for 1214 and Flash, 0.35 for Eco, 1.00 for Eco 1214. Member bonus credits are included in the subscription and add no cash cost.

### Allocated per-request cost

```
capacity(account)  = 4 × weekly_credits(account)          # Plus 80, Go 60
unit(account)      = monthly_fee(account) / capacity(account)
request_cost(r)    = credits(r) × unit(account(r))
                   + wallet_spend(r)                       # only the overflow share
```

At $14 for Plus, `unit` is $0.175 per credit, so 1214 costs $0.0735 per $1 of face and Eco costs $0.047.

Also report the realized view, which reconciles to cash:

```
realized_unit      = amortized_cost(period) / Σ credits(period)
idle_cost          = amortized_cost − Σ request_cost       # capacity paid for but unused
```

Use `request_cost` for pricing and margin decisions and `realized_unit` for reconciling the period.

### Customer-only margin

Track each customer's wallet as funding lots in arrival order. A paid lot carries `net_per_usd = (gross − fee) / credited_usd`. Free lots carry 0.

```
recognized_revenue = Σ paid-lot consumption × net_per_usd(lot)
customer_cost      = Σ request_cost over customer requests
customer_margin    = recognized_revenue − customer_cost
paid_margin        = recognized_revenue − Σ request_cost funded by paid lots
```

Internal usage is excluded from both sides and shown on its own line as `internal_cost = Σ request_cost over internal requests`.

### Free and promo cost

```
free_credit_cost = Σ request_cost funded by free lots, grouped by source
                   (welcome, signup invite, promo, redeem, first-top-up, invite rewards, manual grants)
cache_free_cost  = Σ (hit × 0.006 / 1e6) × m × unit
                   over paid-funded requests with cache_ratio = 0
zero_price_cost  = Σ request_cost for customer requests with group_ratio = 0 or quota = 0
trial_cost       = Σ request_cost for extension-trial tokens
rebate_cost      = free-card rebates, treated as new free lots
promo_cost       = free_credit_cost + cache_free_cost + zero_price_cost + trial_cost
```

`cache_free_cost` counts only the paid-funded share so it is not counted twice. Keep the existing forgone-revenue figure as a separate memo line.

### What the corrected view shows for 30 days

Assuming $14 per account and $0.175 per credit. Actual fees and tiers are unconfirmed.

| Line | Amount |
|---|---:|
| Cash revenue | $16.99 |
| Fees | $0.17 |
| Subscription cost, 5 × $14 | $70.00 |
| Cash profit | −$53.18 |
| Recognized customer revenue | $6.67 |
| Customer allocated cost | $2.56 |
| Customer margin | $4.11 |
| Paid-funded cost | $1.68 |
| Promo cost (welcome $0.58, other free $0.30, cache-free $0.12) | $1.00 |
| Internal allocated cost | $26.61 |
| Idle capacity | $40.83 |

If channels 4–6 are Go at $10, subscription cost is $58 and cash profit is −$41.18.

Customer usage is profitable per request, but the business is loss-making because internal usage consumes most of the capacity and customers buy little. Customer usage in the last 30 days was about 15 credits, less than one Plus week. Channels 5 and 6 have been almost idle since 2026-12-08.

Off-peak is the thin case. Customers paid $0.22 per $1 of face off-peak and $0.44 at peak. Wallet overflow at 0.20 leaves almost no off-peak margin.

## 3. Can OpenDesign report remaining quota?

No documented way exists.

| Source | Result |
|---|---|
| [Router troubleshooting docs](https://router.open-design.ai/docs/troubleshooting/) | States that a public quota-query API and per-key aggregation are not available and are on the roadmap. Usage is viewed in the Cloud Console. |
| [Billing docs](https://router.open-design.ai/docs/billing/) | Describes wallets and rules only. No billing or usage endpoint. |
| [Text API docs](https://router.open-design.ai/docs/text-models/) | Documents `/chat/completions`, `/responses`, `/v1/messages`, and media discovery only. |
| `/v1/models` on all five channels | Returns model capabilities and a coarse `metadata.cost` label. No balance or multiplier. |
| Response headers | One 1-token completion on channel 1 returned only Cloudflare headers and `x-request-id`. |
| Completion body | `usage` has token counts only, with no cost or balance. |

Third-party tools read quota through undocumented control-plane endpoints with a separate control key or browser cookie. The inference keys on the VPS cannot use them. I did not call them, and they should stay out of the console unless OpenDesign documents them.

Two legitimate signals are available from traffic the console already sees:

- **Exhaustion errors.** HTTP 402 `insufficient_balance` carries `Coding Plan quota resets at <ISO time>` in `logs.content` for `type = 5`. The raw body has `error.details.coding_plan_exhausted` and `error.details.reset_at`.
- **Retried failures.** When a 402 is retried successfully on another channel, it survives only in the successful log's `other.admin_info.request_policy[]` with `channel_id`, `status`, and `error_code`. 27 such logs exist.

`deepseek-v4.1-flash-eco` and `deepseek-v4.1-flash-eco-1214` are listed again on all five channels. I did not send a completion to either. If Eco works again, mapping the eco route back to it would cut that traffic's credit use by 36%. Eco 1214 has no published Coding Plan multiplier.

## 4. Automatic quota estimate

### Per-account window reset

- Store `tier`, `weeklyCredits`, optional `fiveHourCredits`, and `resetAnchor` per account.
- Learn `resetAnchor` from, in order: the latest 402 `reset_at` more than 5 hours ahead, a snapshot's `windowResetsAt`, or an operator-entered subscription start.
- Compute the current window as `start = anchor + floor((now − anchor) / 7d) × 7d`. OpenDesign resets every 7 days from subscription activation.
- Replace the anchor when a new observation disagrees by more than 10 minutes. Channel 2's anchor moved from 12-01 19:44 to 12-03 08:22 HKT.
- `remaining = budget × baselinePct − k × credits(since baseline)`, where baseline is the latest snapshot inside the current window, or 100% at `start`.
- For Go, also track a 5-hour window. If a 402 `reset_at` is within 5 hours, anchor to it; otherwise use a rolling 5-hour sum. Show the lower of the two remaining values.
- With no anchor, use a rolling 7-day sum and mark the estimate low-confidence.

Current windows from observed anchors:

| Channel | Assumed tier | Next reset (HKT) | Used | Remaining |
|---|---|---|---:|---:|
| 1 | Plus | 12-29 19:54 | 2.78 / 20 | 86% |
| 2 | Plus | 12-31 08:22 | 1.86 / 20 | 91% |
| 4 | Go | 12-31 22:30 | 1.13 / 15 | 92% |
| 5 | Go | 12-31 23:29 | 0 / 15 | 100% |
| 6 | Go | 01-01 00:28 | 0 / 15 | 100% |

Channel 6's anchor is inferred from its 5-hour reset.

### Exhaustion detection

Scan new logs every minute from a stored cursor.

| Signal | Action |
|---|---|
| `type = 5` with `error_code = insufficient_balance` or status 402 | Mark the account exhausted, set remaining to 0, store `reset_at`. |
| `request_policy[]` entry with `error_code = insufficient_balance` | Same, for that entry's `channel_id`. |
| `channels.other_info.status_reason` containing 402 or `insufficient_balance` | Same. |
| Reaper log `chN probe_http=402 ... reset_at` | Store `reset_at`. |
| Successful consume log on that channel after exhaustion | Clear exhaustion. If before `reset_at`, flag a possible reset card or top-up. |
| `tier_limit_exceeded`, 429, `workspace_billing_scope_unavailable`, 5xx | Ignore for quota. |

A 402 means the plan, bonus credits, and wallet are all empty. If an account has wallet balance, overflow happens silently, so raise an `overflow` warning when the estimate reaches 0 while successful requests continue, and price that usage at the wallet rate.

### Automatic recalibration

Keep a per-account factor `k`, default 1.

- **Two snapshots in one window.** If the drop is at least 10 points, `sample = (pct1 − pct2) / 100 × budget / credits(t1, t2)`.
- **Exhaustion.** If the window began at a known baseline and no wallet or bonus balance was recorded, `sample = budget × baselinePct / credits(baseline, exhaustion)`.
- **Survival.** If `k × credits` exceeds the budget and the account keeps serving with no recorded wallet, lower `k` so usage equals the budget.
- Update `k = clamp(0.7 × k + 0.3 × sample, 0.5, 2)`. Discard samples outside 0.3–3 as likely external use, a reset card, or a key swap. Channel 1 briefly carried channel 2's key during a 12-02 test.
- Reset `k` and the anchor when the channel key changes.
- Show confidence from the number and age of samples. Replace the blanket 36-hour stale alert with a low-confidence alert.

## 5. Fixes

### Cost model

1. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/config.js:17-20`.** Replace the two multipliers and `plusWindowUsd` with a model table and a tier table:
   - `deepseek-v4.1-flash-1214`: 0.42 plan, 0.20 wallet
   - `deepseek-v4.1-flash`: 0.5 plan, 0.20 wallet
   - `deepseek-v4.1-flash-eco`: 0.27 plan, 0.35 wallet
   - `deepseek-v4.1-flash-eco-1214`: 1.0 plan until confirmed, 1.0 wallet
   - Tiers: Go 15 / 5, Plus 20, Pro 45, Max 75.
   Add `financeCnyPerUsd` and `internalUserIds`.
2. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/ledger.js:208-249`.** Group by `user_id` and by the upstream model `COALESCE(upstream_model_name, response_model.upstream_model)`. Return `credits` per bucket. Fall back to the route only for logs before 2026-12-22, and fill missing `perf_metrics` hours from route-mix (`/agent/repos/RuiC-pixel-explainer/admin-console/src/network.js:66-91`).
3. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js:29-51`.** Rename `costOf` to `creditsOf` and add `allocatedCost(bucket, account)`.
4. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js:54-105,202-264`.** Add tier, per-model multipliers, weekly and 5-hour credits, billing start, and a payment list. Migrate the stored `upstream` doc so existing 0.5 and 74 values are replaced.
5. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/actions.js:53-62`.** Warn when a mapping targets a model with no multiplier.

### Finance

6. **New `/agent/repos/RuiC-pixel-explainer/admin-console/src/funding.js`.** Build funding lots from `credits.json` `creditedKeys`, `orders.json`, `free-cards.json`, `invite-ladder.json`, and unmatched `type = 1` quota additions. Treat a credit as paid when its key matches a paid order's `idempotencyKey`. Replay consumption in order and cache the result in the console store.
7. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/finance.js:34-144`.** Return `cash`, `customer`, `internal`, `promo`, and `idle` sections using section 2. Exclude internal users from revenue, grants, and liability. Split daily rows the same way. Keep Stripe fees on refunds. Route `product=pass` orders and `pass-usage.jsonl` usage to a separate pass line.
8. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/app.js:115-143,167-260`.** Pass the new fields to the overview, exclude internal users from customer totals, add an internal-account toggle, and show allocated cost on the customer page.
9. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/actions.js:111-120`.** Record manual balance changes in the console store so they become free lots.
10. **`/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/finance.js` and `/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/overview.js`.** Lead with cash profit and customer margin. Label credit figures as credits. Add internal and promo cards.

### Quota

11. **New `/agent/repos/RuiC-pixel-explainer/admin-console/src/quota.js`.** Implement section 4 and persist anchors, exhaustion state, `k`, and the log cursor in the console store.
12. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js:114-160`.** Replace `estimate` with the quota module output, including `resetsAt`, `confidence`, and `state`.
13. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/app.js:156-159,476-491,602-613`.** Reset calibration on key change, add `exhausted` and `overflow` alerts, and run the quota scan every 60 seconds.
14. **`/agent/repos/RuiC-pixel-explainer/admin-console/src/notify.js:3-10,47` and `/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/notifications.js:4`.** Add the new alert rules.
15. **`/agent/repos/RuiC-pixel-explainer/admin-console/public/assets/pages/upstream.js`.** Show tier, current window, reset time, confidence, and allocated cost. Add a model-multiplier editor and a payment entry form.
16. **Optional VPS follow-up, not done here.** Have `/opt/cachedeep/scripts/od-channel-health-reaper.sh` write `reset_at` into `other_info`, which `/opt/cachedeep/scripts/od-channels-status.py:67` already reads. The reaper log has no timestamps and is only tailed by `/agent/repos/RuiC-pixel-explainer/admin-console/src/network.js:192-196`.

### Tests

17. **`/agent/repos/RuiC-pixel-explainer/admin-console/test/console.test.js:88-125` and `/agent/repos/RuiC-pixel-explainer/admin-console/test/fixture.js`.** Update the finance and quota expectations. Add cases for an eco-routed log sent to 1214, internal exclusion, funding-lot splitting, window rollover, 402 detection from both log types, and calibration.

## Decisions for Kyle

- Confirm the tier and actual monthly fee of each of the five accounts.
- Confirm the internal account list.
- Decide whether to keep five upstream accounts given current customer usage.
- Decide whether to restore Eco routing now that Eco is listed again.
- Update the locked $74 window and 0.5 multiplier in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md` and `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/plans/admin-one-console.plan.md`.

## Addendum: Eco completion check

At 2026-12-28 15:53 HKT, one non-streaming completion was sent directly to OpenDesign with each live channel's key. The prompt was `Reply with: pong` with `max_tokens` 64. Live mapping was not changed.

| Channel | Model id | HTTP status | Latency | Reply |
|---|---|---:|---:|---|
| 1 | `deepseek-v4.1-flash-eco` | 200 | 1,347 ms | `pong` |
| 2 | `deepseek-v4.1-flash-eco` | 200 | 1,390 ms | `pong` |
| 4 | `deepseek-v4.1-flash-eco` | 200 | 1,504 ms | `pong` |
| 5 | `deepseek-v4.1-flash-eco` | 200 | 1,438 ms | `pong` |
| 6 | `deepseek-v4.1-flash-eco` | 200 | 1,392 ms | `pong` |

Every response returned the same model id and finished normally. This supersedes the earlier note that Eco had not been tested. `deepseek-v4.1-flash-eco-1214` is also listed and was not tested. One short request per channel does not show how Eco performs under load, and Eco disappeared once before on 2026-12-22.

## Addendum: Eco 1214, multipliers, and image input

At 2026-12-28 15:53 HKT, `deepseek-v4.1-flash-eco-1214` was probed the same way as Eco. Live mapping was not changed.

| Channel | Model id | HTTP status | Latency | Reply |
|---|---|---:|---:|---|
| 1 | `deepseek-v4.1-flash-eco-1214` | 200 | 1,433 ms | `pong` |
| 2 | `deepseek-v4.1-flash-eco-1214` | 200 | 1,322 ms | `pong` |
| 4 | `deepseek-v4.1-flash-eco-1214` | 200 | 1,296 ms | `pong` |
| 5 | `deepseek-v4.1-flash-eco-1214` | 200 | 1,433 ms | `pong` |
| 6 | `deepseek-v4.1-flash-eco-1214` | 200 | 1,393 ms | `pong` |

Every response returned the same model id and finished normally.

### Coding Plan multipliers

From the official [model-credits page](https://open-design.ai/model-credits/), read 2026-12-28:

| Model id | Multiplier |
|---|---|
| `deepseek-v4.1-flash-1214` | 0.42× |
| `deepseek-v4.1-flash-eco` | 0.27× on Go, Plus, Pro, and Max |
| `deepseek-v4.1-flash-eco-1214` | Not listed |

The page names models by display name and calls the current multipliers limited-time promotional rates. The [Eco 1214 router page](https://router.open-design.ai/models/deepseek-v4-1-flash-eco-1214/) bills it at the full official list price of $0.30 / $1.20 / $0.006 per 1M tokens and gives no Coding Plan multiplier. Keep Eco 1214 out of routing until its multiplier is known.

### Image input

Both Eco ids accepted an image in a live test, although their listings say otherwise.

| Model id | `/v1/models` input on all five channels | Router page | Live image test on channel 1 |
|---|---|---|---|
| `deepseek-v4.1-flash-eco` | text only | Text + Image | HTTP 200, 2,584 ms, answered `Red` |
| `deepseek-v4.1-flash-eco-1214` | text only | Text only | HTTP 200, 1,640 ms, answered `Red` |

The test sent one 64×64 solid red PNG per model and asked for its color. Both responses counted 226 prompt tokens. Because the API listing marks both as text-only, keep image requests on `deepseek-v4.1-flash-1214`, which lists image input.

## Addendum: Eco cost confirmation and Kimi K3.2 Flash Eco

Checked 2026-12-28 around 16:05 HKT. Live mapping and the VPS were not changed.

### Eco versus 1214

On the Coding Plan, `deepseek-v4.1-flash-eco` costs 35.7% less than `deepseek-v4.1-flash-1214` for the same tokens (0.27× against 0.42×). On the pay-as-you-go API wallet the order reverses and Eco costs 75% more.

| | `deepseek-v4.1-flash-eco` | `deepseek-v4.1-flash-1214` |
|---|---:|---:|
| Coding Plan multiplier | 0.27× | 0.42× |
| Official face per 1M (input / output / cache read) | $0.30 / $1.20 / $0.006 | $0.30 / $1.20 / $0.006 |
| Coding Plan credits per 1M | 0.081 / 0.324 / 0.00162 | 0.126 / 0.504 / 0.00252 |
| API wallet price per 1M | $0.105 / $0.42 / $0.0021 | $0.06 / $0.24 / $0.0012 |
| Go: est. requests per 7 days / monthly usage | 266,933 / $220 | 173,333 / $140 |
| Go Plus | 359,270 / $290 | 231,190 / $190 |
| Go Pro | 805,653 / $660 | 520,000 / $425 |
| Go Max | 1,344,373 / $1,110 | 866,666 / $710 |

Sources: [model-credits](https://open-design.ai/model-credits/), [pricing](https://open-design.ai/pricing/), [Eco router page](https://router.open-design.ai/models/deepseek-v4-1-flash-eco/), [1214 router page](https://router.open-design.ai/models/deepseek-v4-1-flash-1214/).

The pricing page publishes no per-token price. Its monthly usage figures are face value and match the multipliers: 80 Plus credits ÷ 0.42 ≈ $190, and ÷ 0.27 ≈ $296. The 1214 router FAQ still says 0.5×, which disagrees with both model-credits and pricing, so 0.42× is used here. OpenDesign calls these multipliers limited-time promotional rates and says Eco may respond more slowly. The 0.21× off-peak row in the page source is hidden and expired.

### Our cost per request

Averages come from live consume logs between 2026-12-22 07:29 HKT and this check. Cash uses the $0.175 per credit assumption from section 2. The comparison holds token counts fixed.

| Traffic | Requests | Face per request | 1214 credits | Eco credits | 1214 cost | Eco cost | Sell value |
|---|---:|---:|---:|---:|---:|---:|---:|
| All, simple-text route | 3,591 | $0.002324 | 0.000976 | 0.000627 | $0.000171 | $0.000110 | $0.000604 |
| All, full route | 2,121 | $0.005276 | 0.002216 | 0.001424 | $0.000388 | $0.000249 | $0.001692 |
| All traffic | 5,712 | $0.003420 | 0.001436 | 0.000923 | $0.000251 | $0.000162 | $0.001008 |
| Customers, simple-text route | 1,631 | $0.002744 | 0.001152 | 0.000741 | $0.000202 | $0.000130 | $0.000584 |
| Customers, all traffic | 2,327 | $0.002978 | 0.001251 | 0.000804 | $0.000219 | $0.000141 | $0.000627 |

Restoring Eco on the simple-text route would have saved 1.25 credits, about $0.22, over those six days. To restore it, set `"deepseek-v4.1-flash-eco": "deepseek-v4.1-flash-eco"` in `model_mapping` on channels 1, 2, 4, 5, and 6 and restart `new-api`. The routing proxy already sends simple text to that ability. If usage ever spills onto the API wallet, an average request costs $0.001197 on Eco against $0.000684 on 1214.

### Kimi K3.2 Flash Eco

OpenDesign lists it as `kimi-k3.2-flash-eco`.

- **Multiplier:** 0.42×, the same as 1214. The standard `kimi-k3.2-flash` is 0.6×.
- **Price:** API wallet $0.30 input, $1.20 output, $0.006 cache read, $0.30 cache write per 1M tokens.
- **Image support:** yes. The [router page](https://router.open-design.ai/models/kimi-k3-2-flash-eco/) and `/v1/models` on all five channels list text, image, and video input. No image was sent.
- **Plans:** the pricing page lists it only on Go and Go Plus (173,333 and 231,190 estimated requests per 7 days; $140 and $190 monthly usage) and shows dashes for Go Pro and Go Max. The router page claims every plan including Pro, Max, and Ultra. Treat Go and Go Plus as confirmed.
- **Limits:** `/v1/models` reports 1,048,000 context, a 232,000-token context budget, and 32,000 max output tokens. Reasoning defaults to high. The only listed supported parameters are `reasoning` and `include_reasoning`.

Each live channel listed the id and answered one completion at 16:03 HKT, using the same `Reply with: pong` prompt and `max_tokens` 64.

| Channel | Model id | HTTP status | Latency | Reply |
|---|---|---:|---:|---|
| 1 | `kimi-k3.2-flash-eco` | 200 | 5,208 ms | `pong` |
| 2 | `kimi-k3.2-flash-eco` | 200 | 3,452 ms | `pong` |
| 4 | `kimi-k3.2-flash-eco` | 200 | 3,985 ms | `pong` |
| 5 | `kimi-k3.2-flash-eco` | 200 | 3,344 ms | `pong` |
| 6 | `kimi-k3.2-flash-eco` | 200 | 4,350 ms | `pong` |

Every response returned `kimi-k3.2-flash-eco` and finished normally. Each counted 111 prompt tokens and 23–31 completion tokens. Latency was about three times the DeepSeek Eco probes. At 0.42× it saves nothing against 1214, so the useful role is a backup route.

### Adding Kimi behind `deepseek-v4.1-flash`

Use an internal New API ability named `deepseek-v4.1-flash-alt-eco`. The `-eco` suffix is already hidden by the proxy's `/v1/models` filter, the response `model` scrub, the client-request rejection, both log scrub triggers, `/opt/cachedeep/scripts/od-channels-status.py`, and the customer console's `publicFacingModelName`. The neutral name also keeps "kimi" out of `quota_data` and the `x-cd-upstream-model` header.

#### New API

Apply to `/opt/cachedeep/new-api/data/one-api.db` for channels 1, 2, 4, 5, and 6:

1. Back up the database with `sqlite3 one-api.db ".backup <path>"`.
2. Add the billing ratios by merging into the existing JSON maps: `ModelRatio` 0.15, `CompletionRatio` 4, and `CacheRatio` equal to the current value for `deepseek-v4.1-flash` (0 today). Without `ModelRatio`, New API rejects the model.
3. Set `channels.models` to `deepseek-v4.1-flash,deepseek-v4.1-flash-eco,deepseek-v4.1-flash-alt-eco`.
4. Merge `"deepseek-v4.1-flash-alt-eco": "kimi-k3.2-flash-eco"` into each channel's `model_mapping`, leaving the other two entries as they are.
5. Copy the 20 existing Eco ability rows: `INSERT OR REPLACE INTO abilities ("group", model, channel_id, enabled, priority, weight, tag) SELECT "group", 'deepseek-v4.1-flash-alt-eco', channel_id, enabled, priority, weight, tag FROM abilities WHERE model = 'deepseek-v4.1-flash-eco';`
6. Restart `new-api` so its channel and option caches reload, then send one test completion to the new ability on `127.0.0.1:3001`.

Do this in SQLite. Saving a channel in the New API UI rebuilds its abilities from `channels.priority`, and channel 1 (10) and channel 2 (1) currently have ability priority 0. The channel-add scripts copy `models` and `model_mapping` from the template channel, so new accounts inherit the ability. No token has model limits enabled.

New API disables a whole channel on 401, 402, 403, or 407. If OpenDesign ever refuses Kimi with 403, that account would also stop serving DeepSeek. Keep Kimi only on Go and Go Plus accounts.

#### Routing proxy

Edit the live copy at `/opt/cachedeep/routing-proxy/server.js`, which differs from the repository's `main`.

- **Constants (line 70):** add `ALT_MODEL = "deepseek-v4.1-flash-alt-eco"` and `KIMI_ECO = "kimi-k3.2-flash-eco"`.
- **Mode:** read `CD_ALT_MODE` from `docker-compose.yml` with values `off` (default), `fallback`, and `share`. Add `CD_ALT_SHARE_PCT`, default 0.
- **Eligibility:** allow Kimi only for text requests with no `tools`, `tool_choice`, `functions`, `response_format`, or `reasoning_effort`; estimated input of at most 150,000 tokens; and `max_tokens` or `max_completion_tokens` absent or at most 32,000. Estimate input from the whole request body, counting each CJK character as one token and other text at four characters per token. About 12% of recent requests exceeded 232,000 prompt tokens.
- **`share` mode:** in `handleChat` (line 1359), after `mapUpstreamModel`, switch an eligible `text_full` request to `ALT_MODEL` when a hash of `accountKey` falls below `CD_ALT_SHARE_PCT`. Hashing by account keeps each customer's prompt cache on one model. Leave `text_simple` on Eco and `vision` on Flash.
- **Switching models:** make `upstreamModel` and `rewriteBody` reassignable and add a helper that rebuilds the body and `content-length`. The stream retries at lines 1734 and 1978 then reuse the model that succeeded.
- **Retry on the other model:** right after the first `fetchUpstreamWithRetry` (line 1434), before any client headers, switch once if the response is 404, 500, 502, 503, or 504, or reports `model_not_found` or no available channel. In `fallback` mode switch from either DeepSeek ability to `ALT_MODEL` when eligible. In `share` mode switch from `ALT_MODEL` back to `PUBLIC_MODEL`, and also do so on 400. Skip customer quota and auth failures, 402, and 520–524. A 402 means the shared account budget is empty, so another model on the same accounts will not help.
- **Scrubbing:** in `scrubEcoModelText` (line 467), replace `ALT_MODEL` and `KIMI_ECO` with `PUBLIC_MODEL` before the existing `ECO_MODEL` replacement. Apply the same replacement to the error detail in `softUnavailableError` (line 982), which currently does not scrub model ids. In `filterModelsPayload` (line 435), keep only `PUBLIC_MODEL`.
- **Response header:** set `x-cd-upstream-model` (line 1472) to `PUBLIC_MODEL`. Caddy passes this header to clients today. Route-mix logging keeps the real internal id.
- **Other paths:** reject internal ids in the `/v1/responses` and `/v1/completions` passthrough (line 2263) and for `GET /v1/models/<internal id>`.
- **Deploy:** `docker compose up -d --build` in `/opt/cachedeep/routing-proxy`. Roll back by setting `CD_ALT_MODE=off`.

#### Billing and reporting

- `/opt/cachedeep/opcpay-sidecar/lib/site-config.js:160`: add `ALT_MODEL` to `desired` so toggling the cache-hit promo updates it, and add the same key to `/opt/cachedeep/config/billing-override.json`.
- Cost code that treats any `-eco` name as 0.27× would undercount Kimi. Key the multiplier on `logs.other.upstream_model_name` and map `kimi-k3.2-flash-eco` to 0.42 in `/opt/cachedeep/opcpay-sidecar/lib/providers.js:303`, `/agent/repos/RuiC-pixel-explainer/admin-console/src/ledger.js:197,215`, and `opcpay-sidecar/lib/pass-cost.js:23` on PR #47.
- Report the Kimi route separately in `/opt/cachedeep/opcpay-sidecar/lib/route-mix.js:67`, `user-usage.js:35`, and `admin-usage-board.js:49`.
- Mirror the changes in PR #46's `internal/routing-proxy/lib/model-ids.js` and `internal/ops/od-channels/od-upstream-models.py`.
- `logs.other` stores `upstream_model_name`. Confirm with a customer session that `/api/log/self` does not return it before enabling Kimi.
