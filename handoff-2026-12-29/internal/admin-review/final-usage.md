---
cursor:
  subagentId: "bc-a5e8d978-bb75-50e5-a60b-5fdfd20f15c4"
---

# Final usage review of PR #48

[PR #48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48) at `2ff6714`, used in Chrome at 1440×900 as the owner `kyle` on 28 Dec 2026, 17:11–17:20 HKT. The VPS and the PR were left untouched. Paths are relative to `admin-console/` at `2ff6714`.

The local stack had writes and background jobs on and two-factor sign-in off. It used the real sidecar pricing, promo, refund, finance, holiday, and model modules, the real log-scrub triggers, and a stateful stand-in for New API and the routing gateway. The data covered five OpenDesign accounts with Kimi clones, about 90 users, 30 days of roughly 13,000 requests, five days of Kimi traffic, a 25-minute outage three hours earlier, a 90-minute slowdown on channel 4, and a customer whose requests failed during the outage.

Every task in the day completed. The remaining problems are mostly about finding the right control, seeing the context behind a number, and getting from a symptom to the requests that caused it.

## Status of recheck-design.md

All five blockers in [recheck-design.md](recheck-design.md) are fixed.

| # | Earlier blocker | Result at `2ff6714` |
|---|---|---|
| 1 | Channel order flattens shared tiers | Fixed. Shared tiers stay grouped, `檢查變更` stays disabled until something moves, and the review listed only `#2 0 → -1` before applying (`public/assets/pages/upstream.js:289-331`). |
| 2 | Editing a scheduled campaign skips confirmation | Fixed. Editing warns that the campaign returns to draft and does so. Scheduling and starting a nonstandard ratio asks for the `unlocked_ratio` confirmation (`public/assets/pages/pricing.js:80`). |
| 3 | Batch selection is hidden or unverified | Fixed. Checkboxes survive sorting, the confirmation names each channel and its Kimi clone, and batch delete requires step-up (`public/assets/pages/upstream.js:365-372`, `src/app.js:305-310`). |
| 4 | Missing or incomplete reviews | Fixed. API key creation resolves the customer and lists every setting (`public/assets/pages/tokens.js:30-35`). With membership enabled, tier assignment and new tiers have reviews (`public/assets/pages/customers.js:50-54,129-131`). The refund review includes bonus reversal, and pass revocation is in the same review code (`public/assets/pages/orders.js:23-30`). Pass grants review the customer, the default plan, its window, and its cap (`public/assets/pages/passes.js:18-26`). |
| 5 | Missing upstream estimate disclaimer | Fixed. The accounts tab states that this is not OpenDesign's official balance and can read high when the account is used elsewhere (`public/assets/pages/upstream.js:156`). |

Passes are not served by this commit's sidecar, so the pass grant review was checked against a mocked passes response, and pass revocation on refund was checked in code.

## Findings, ranked by impact

### High

#### 1. Latency and outage symptoms cannot be traced to the requests behind them

The 90-minute slowdown on channel 4 barely shows up. `平均耗時` plots only an hourly average, and channel 4's 24-hour average stays green at 45.3 秒 (`public/assets/pages/network.js:97-102`). The latency bands, the outage in `近期異常`, and the rows in `錯誤分類` are not clickable (`public/assets/pages/network.js:80-84,93-95,103-106`). Logs cannot be sorted by duration, filtered to slow requests, or limited to a custom time window (`public/assets/pages/logs.js:25-51`, `src/app.js:621-624`). The log drawer also leaves out retries and stream failures, although the speed page counts both (`public/assets/pages/logs.js:4-22`, `src/network.js:120-141`).

Fix: add P95 to the latency chart and channel table, and link bands, incidents, and error groups to logs filtered by duration, time window, and error code.

#### 2. Refunds fail late and hide the balance being debited

The refund form shows only the principal debit. It omits the customer's balance and the combined total with bonuses (`public/assets/pages/orders.js:6-22`). An insufficient balance appears only after the review and the password prompt, and the error stays inside `驗證身分`, where the operator cannot change the refund (`public/assets/ui.js:85-90`, `src/refunds.js:54`). The review shows `CNY 66.00 → CNY 66.00` struck through and leaves out the reason. The warning that an OPCPay refund is only recorded appears only at that step (`public/assets/pages/orders.js:23-30`).

Fix: show the balance and total debit on the form, block an impossible debit before review, and return post-verification errors to the original form.

#### 3. Adding a new upstream account starts in the wrong place

The primary `新增帳號` button on the accounts tab only creates a bookkeeping record for an existing, unlinked channel. There is no key field and no pointer to the right flow (`public/assets/pages/upstream.js:22-47,157`). The working path is `渠道 → 新增渠道`, which has no review and no fields for expiry or reset time, so the new account starts as `重置時間未知` with low confidence and needs a second form (`public/assets/pages/upstream.js:264-287`). The result says `所有模型測試通過`, but the Kimi clone is enabled without a test (`src/actions.js:233-237`).

Fix: make `新增帳號` open the channel-and-account flow, include expiry and reset time, and test the Kimi clone before enabling it.

#### 4. Today's profit comparison and breakdown are misleading

`較上期` compares today so far with the same number of hours immediately before midnight. At 17:00 HKT that is yesterday from 07:00 to midnight, and the 7-day and month ranges are shifted the same way (`src/finance.js:236-241`, `src/util.js:115-127`, `public/assets/ui.js:168`). On the overview, `今日收入 $77.09 − 今日成本 $1.39` does not equal `今日淨利 $74.81` because fees are not shown (`public/assets/pages/overview.js:17-19`).

Fix: compare with the same hours of the previous day or period, and show fees on the overview.

#### 5. The routing chart leaves out Kimi

`路由分布` has no Kimi series, so 391 of the 2,911 requests in its own total are missing from the bars, while an empty `獨立模型` legend entry remains (`src/network.js:91`, `public/assets/pages/models.js:130`).

Fix: chart the `kimi` pool.

### Medium

#### 6. A low upstream account cannot be acted on where it is found

The account drawer has no way to lower priority or disable the channel, and the channel is plain text (`public/assets/pages/upstream.js:93-128`). The channel table and priority dialog show no remaining quota (`public/assets/pages/upstream.js:318-327,370-382`). There is no burn rate or projected exhaustion time. `本週期已用 1.71 點` sits next to 12.9% remaining without explaining that the snapshot set a lower baseline (`public/assets/pages/upstream.js:103-104`).

#### 7. Handling a complaint in the customer drawer is cramped

The drawer's log table reuses all nine log columns, so model names wrap over three lines and error text is cut off (`public/assets/pages/customers.js:93`). Channels appear only as `#1`, and there is no error count or error filter. Balance is visible only on the `資料` tab, and the email address has no copy or mail action (`public/assets/pages/customers.js:61-63,99-103`).

#### 8. Request counts disagree across pages without explanation

`今日客戶請求` showed 118 and opened logs showing 279, because logs include internal accounts (`public/assets/pages/overview.js:20`). Log totals also ignore the search box and type filter (`src/ledger.js:333-344`). `模型表現` showed 391 Kimi requests against 169 on the overview for the same week, with no label saying internal traffic is included (`public/assets/pages/models.js:120-127`).

#### 9. Kimi versus DeepSeek is split across pages and hard to compare

DeepSeek performance is split into two raw rows, `deepseek-v4.1-flash` and `deepseek-v4.1-flash-eco`, with no combined DeepSeek total and no link to logs (`public/assets/pages/models.js:120-127`). Revenue and margin for the same models live only on the finance and overview pages. The speed page has no per-model view, and Kimi's uptime is a single current-status pill with no history (`public/assets/pages/network.js:64`, `src/network.js:21-29`). Finance folds Kimi into `其他模型牌價` (`public/assets/pages/finance.js:49`, `public/assets/pages/customers.js:81`).

#### 10. Promo and redemption reviews drop fields left at their defaults

Creation reviews are diffs from the form defaults, so an unchanged name, count, or expiry disappears from the review (`public/assets/pages/pricing.js:85-107`, `public/assets/ui.js:537-542`). A promo code typed in lowercase is shown that way in review and then saved in uppercase. Promo codes have no expiry, no copy button, and no list of users, and a fully used code still reads `有效` (`public/assets/pages/pricing.js:228-233`).

#### 11. An active campaign is easy to miss and shows the wrong start time

`立即開始` keeps displaying the original future start time (`public/assets/pages/pricing.js:83,209`, `src/campaigns.js:128-136`). The pricing page shows an active-campaign banner only when the website badge is on, so a price change from a campaign looks like a manual deviation (`public/assets/pages/pricing.js:157`, `src/campaigns.js:141`). The campaign form has no price preview.

#### 12. Price changes give generic warnings and a second prompt

Changing only the off-peak ratio still warns that Kimi follows the new peak price and labels every row as new (`public/assets/pages/pricing.js:32`). The deviation check then arrives as a separate confirmation after review. The warning that public copy will not change has no follow-up, because that copy cannot be edited here (`public/assets/pages/pricing.js:171`). The group ratio preview covers only DeepSeek (`public/assets/pages/pricing.js:41`).

#### 13. Refunded orders leave confusing state behind

`取消退款紀錄` is offered on a completed refund and then fails with `已移動資金的退款不能取消` (`public/assets/pages/orders.js:60`). The reversed bonus still reads `已發放` in the customer's orders, and `相關贈送` shows `#8` although the username is available (`public/assets/pages/orders.js:48`, `src/finance.js:345,352-354`). The refund amount displays as `CNY 66` beside `CNY 66.00`.

#### 14. Order filters and totals do not line up

The `已付款` count excludes internal orders, but clicking it lists them (`src/app.js:498-502`, `public/assets/pages/orders.js:95`). Choosing a bonus rail such as `首充獎勵` under the default `付款訂單` returns nothing (`public/assets/pages/orders.js:85`). Pending payments show raw `STRIPE_CHECKOUT` or `INTENT` (`public/assets/pages/orders.js:45`). The CSV export has no refund columns and uses raw status and rail values (`src/app.js:509`).

#### 15. Kimi clones are scattered through monitoring

`各渠道表現` and the log channel filter list clones as `Kimi #4`, interleaved with their sources, so the operator has to remember which account #4 is (`public/assets/pages/network.js:100`, `public/assets/pages/logs.js:48`, `src/app.js:629`). Filtering logs by a source channel excludes its Kimi traffic. `渠道健康快照` ignores `kimi_channels` (`public/assets/pages/network.js:134-137`).

#### 16. Invite rewards and events show internal codes

The real ledger statuses `posted` and `frozen` are untranslated, and five of the six real outbox event types fall through as raw names (`public/assets/pages/pricing.js:7-9`). The outbox shows the invitee as `#id` and has no customer at all for reward events, which carry `user_id` (`src/app.js:704`, `public/assets/pages/pricing.js:258`).

#### 17. Audit entries are hard to read

New channels, promo codes, campaigns, price changes, and priority changes have no target. Detail fields use raw keys such as `offPeak` and `balanceDeep`, and nested values are JSON (`public/assets/pages/settings.js:30-46`). A confirmation prompt that the operator went on to accept is logged as `失敗`.

### Low

#### 18. Finance labels overlap

`上游成本` means amortized subscription cost in the headline and allocated usage cost in the tables (`public/assets/pages/finance.js:27,50`, `public/assets/pages/shared.js:97`). `期間實際付款` shows $0 without saying it counts only payments recorded by hand (`public/assets/pages/finance.js:39`). `實際上遊模型` is a typo (`public/assets/pages/shared.js:101`). Internal accounts are edited as raw IDs, and finance has no export (`public/assets/pages/finance.js:13`).

#### 19. The two model cards are not parallel

Only Kimi shows `快取免費中`, although DeepSeek's cache is also free and both price grids still list a cache price (`public/assets/pages/models.js:53,89`, `public/assets/pages/pricing.js:159-164`). `上游點數` is formatted with dollar signs (`public/assets/pages/shared.js:86-89`). Kimi's `調整售價` and the pricing page's `前往模型` point back and forth at each other. The Kimi card says clones are created by the deploy process, although this console now creates them too (`public/assets/pages/models.js:69`).

#### 20. Network and gateway details are raw or misplaced

Incidents show `completion_http_503`, and degraded incidents show no reason even though slowness causes them (`public/assets/pages/network.js:83`). Self-heal events are raw English, and the reaper's restart event has no time (`src/network.js:195-198`). Gateway retry conditions and routing reasons are raw codes, and `輸出 tokens 上限 0` reads as a zero limit (`public/assets/pages/routing.js:47-49`, `public/assets/pages/models.js:134`). Concurrency shows `3 / 20` while the gateway caps at 16 (`src/network.js:203-211`). Customer registration is buried in the retry policy form (`public/assets/pages/network.js:33,128`).

#### 21. Smaller upstream frictions

`確認方案與月費` applies in one click without showing what is confirmed (`public/assets/pages/upstream.js:101`). The snapshot form does not prefill the known expiry (`public/assets/pages/upstream.js:55`). The priority dialog can only split a channel downward, so making one channel the sole top tier takes several moves (`public/assets/pages/upstream.js:305-310,325`). Exhaustion sources `retry` and `channel` display in English (`public/assets/pages/upstream.js:5`, `src/quota.js:189,200`).

#### 22. Customer selection and membership

API key creation and pass grants still require typing a numeric customer ID, even from inside that customer's drawer (`public/assets/pages/tokens.js:13`, `public/assets/pages/passes.js:19`). Tier pills appear on customers while membership is off, with no hint on the list that they have no effect (`public/assets/pages/customers.js:202`). The tier assignment review shows the old discount as `—` (`public/assets/pages/customers.js:53`).

#### 23. Polish

- `清除篩選` does not appear after typing a search, because the filter bar is not redrawn (`public/assets/ui.js:380-387`).
- `累計消耗`, `7 天用量`, `剩餘額度`, and `已使用` have no Deep unit (`public/assets/pages/customers.js:205-206`, `public/assets/pages/tokens.js:69-70`).
- `最近付款` on the overview does not mark internal payments, and its rows cannot be opened (`public/assets/pages/overview.js:44-51`).
- The orders customer filter shows `客戶 #id`, and the reference number has no copy button (`public/assets/pages/orders.js:45,87`).
- Log durations use `96s` while other pages use `秒` (`public/assets/pages/logs.js:34`).
- The holiday review presents a date range as an old → new change (`public/assets/pages/pricing.js:141`).
- Recharge packs are read-only with no note saying so (`public/assets/pages/pricing.js:182-185`).
- Notification text uses a different date format from the rest of the console (`src/app.js:812`), and settings lists `model_pricing` untranslated (`public/assets/pages/settings.js:78`).
