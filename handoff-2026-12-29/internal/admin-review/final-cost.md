---
cursor:
  subagentId: "bc-5c9963b3-3580-5741-9b8c-1e68fbeae7da"
---

# Final cost review of PR #48

PR [#48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48) at `2ff6714`, which now includes the Kimi rollout from #49. Paths are relative to the repository root at that commit.

All six blockers in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-review/recheck-cost.md` are fixed in code. One deployment instruction still needs correcting before rollout (finding 1). The other findings are improvements to pricing reliability, cost history, and quota estimates.

## Recheck status

| Recheck blocker | Status | Where |
|---|---|---|
| 1. Clones treated as separate accounts | Fixed | `admin-console/src/ledger.js:117-145`, `admin-console/src/usage.js:89-111`, `admin-console/src/upstream.js:127-135,166,211-222,297,402`, `admin-console/src/quota.js:152-218`, `admin-console/src/app.js:258` |
| 2. Channel operations on one half of the pair | Fixed | `admin-console/src/actions.js:26-54,85-94,96-99,161,186,201-202,254-290,397`, `admin-console/src/app.js:296-303`, `admin-console/src/membership.js:200` |
| 3. Two owners of Kimi pricing | Fixed | `admin-console/src/models.js:33-62,81-86,237,403-414`, `admin-console/src/usage.js:176-183`, `admin-console/public/assets/pages/pricing.js:32` |
| 4. Cache-hit promo excluded Kimi | Fixed | `admin-console/src/models.js:50`, `opcpay-sidecar/lib/site-config.js:162`, `admin-console/README.md:40` |
| 5. Console Kimi rollout conflicted with #49 | Fixed | `admin-console/src/models.js:37-62,166-171,200,420-421`, `internal/routing-proxy/lib/runtime.js:30,62` |
| 6. Deployments overwrote each other | Fixed in code | `internal/routing-proxy/server.js:1588-1596`, `opcpay-sidecar/lib/pricing.js:689`, `internal/ops/od-channels/od-channel-health-reaper.sh:88-97,157-164`. See finding 1 for the instructions. |

Verification: 40 admin-console tests, 20 routing-proxy tests, and the sidecar's console-model and Kimi tests pass. Against live data, the 30-day report shows revenue $16.99, fees $0.17, subscription cost $62.35, profit −$45.54, customer recognized revenue $6.67 against $3.00 cost, and internal cost $30.10. Kimi clones do not exist on the VPS yet, so clone behavior was checked from the code and tests only.

## Findings, by impact

### High

1. **The Kimi deploy steps omit files this branch now imports.** `admin-console/README.md:62` says to follow `docs/kimi-public-model.md` with this branch's files when Kimi is not live yet. `docs/kimi-public-model.md:41` copies `pricing.js` and `site-config.js` without `opcpay-sidecar/lib/console-models.js`, and `docs/kimi-public-model.md:43` copies the proxy's `server.js` without `internal/routing-proxy/lib/runtime.js` and `newapi-identity.js`. Either service would fail to start. List the full file sets in the Kimi doc, or deploy the README's file sets first.

2. **A failed campaign rollback can leave the promotional price live.** The sidecar saves `pricing.json` and `site.json` even when the New API sync fails (`opcpay-sidecar/server.js:1976-1991,2436-2456`). On the next retry, `admin-console/src/campaigns.js:101-125` sees the restored value in the file and skips it, so the campaign is marked ended while New API still bills the old ratio. The same happens when the rollback after a failed start hits that sync error (`admin-console/src/campaigns.js:151-153`). The window timer does not retry a failed `PUT /api/pricing`, and nothing retries `CacheRatio`. Re-sync whenever `billing_hook.last_error` is set, and have the sidecar retry failed syncs.

3. **Membership tier prices lag the pricing window.** Tier group ratios are recomputed from `default` only on the console's 60-second tick (`admin-console/src/membership.js:70-72,179-189`, `admin-console/src/app.js:1008`). At each peak or off-peak switch, tier customers pay the previous window's ratio for up to a minute. For Kimi and other flat-priced models, whose `ModelRatio` has already moved, that is double or half the intended price. If the console is stopped, tiers stay on the old ratio indefinitely. Store each tier's discount in the sidecar and write tier ratios in the same `GroupRatio` update as `default` (`opcpay-sidecar/lib/pricing.js:670-675`).

4. **Cost history is rewritten by later edits and deletions.**
   - Every past request is costed with today's multipliers, monthly fee, and tier (`admin-console/src/upstream.js:86-93,225-239`). Changing a fee or multiplier restates all earlier profit.
   - Deleting a channel unlinks its account (`admin-console/src/actions.js:272-273`). That account's past usage is then costed at the first account's rate, and its subscription keeps accruing.
   - Deleting an account (`admin-console/src/upstream.js:441-445`) or a retired custom model (`admin-console/src/models.js:358-368`) removes the inputs used to cost its history.
   - Keep dated fee and multiplier changes, remember the channel an account was linked to, archive the account when its channel is deleted, and keep pricing data for models that have usage.

### Medium

5. **Wallet overflow cost is unreliable.** `admin-console/src/quota.js:272-310` counts overflow only in a window that has its own snapshot with a wallet balance, starts counting from that snapshot, and does not cap the spend at the recorded balance. Recorded wallet top-ups (`admin-console/src/upstream.js:447-457`) are never used. Carry the latest wallet balance across windows, cap overflow at it, and add wallet spend to the daily series (`admin-console/src/finance.js:198-202`).

6. **Several quota calibration cases are missed.**
   - A 5-hour exhaustion marks the whole week as calibrated, so the later weekly exhaustion on channels 4 and 5 was ignored (`admin-console/src/quota.js:130-133`). Key the guard on window kind and start.
   - Exhaustion seen only through a retry has no reset time and never calibrates (`admin-console/src/quota.js:122-129,185-190`). Calibrate when the reset time arrives later.
   - Channel 1 has no samples because its legacy snapshot from 2026-11-26 recorded a $9.53 wallet (`admin-console/src/quota.js:110-113`, `admin-console/src/upstream.js:194-205`). It stays low confidence and is emailed every 12 hours (`admin-console/src/app.js:811-812`). Ignore stale legacy snapshots and send that reminder less often.
   - A manually entered reset time is ignored once any 402 or snapshot anchor exists (`admin-console/src/quota.js:97-103`). Let the newest source win.
   - After a reset card or early recovery, the estimate stays at 0% and reports overflow (`admin-console/src/quota.js:140-146,320-339`). Start a new baseline at the recovery time.
   - After a rekey or quota reset, usage from before the reset still counts against the new account (`admin-console/src/quota.js:242-244,321-325`). Clamp the start to `c.since`.

7. **The pricing pages compare credits with dollars.** The price grids put upstream credits beside sell prices in USD (`admin-console/public/assets/pages/pricing.js:150,161,165`, `admin-console/public/assets/pages/models.js:68,97`), which makes a profitable price look like a loss. `costHelper` already sends tiers and the monthly fee (`admin-console/src/app.js:691`) but nothing uses them. Show cash cost per 1M tokens using the accounts' actual unit cost, and the resulting margin for peak and off-peak.

8. **Fixed-ratio groups double Kimi's price off-peak without warning.** The group table and dialog show only the DeepSeek price (`admin-console/public/assets/pages/pricing.js:35-43,177-181`). Show the Kimi and flat-model price for each fixed group in both windows. Membership tier groups are also editable there and are overwritten on the next tick; mark them as managed.

9. **Refunds are applied inconsistently to recognized revenue.** `admin-console/src/funding.js:39-42` scales down the whole lot's value, and the matching balance debit then removes quota from the oldest lot (`admin-console/src/funding.js:106,159`). A partial refund with a debit therefore understates recognized revenue. Remove the debited quota from that order's lot and keep the remaining lot at full value. Membership also counts partially refunded orders in full (`admin-console/src/membership.js:36-40`).

10. **Operators can change prices and cost inputs that owners otherwise control.** An operator can move a customer or token into a cheaper group (`admin-console/src/actions.js:325-329,550-554`), edit fees and multipliers, and delete accounts (`admin-console/src/app.js:275-286`). Require the owner role for billing-group changes and for edits that change reported cost.

11. **Go accounts are seeded at the $14 Plus fee.** `admin-console/src/upstream.js:186,420` uses one fee for every tier, and changing the tier leaves the fee unchanged (`admin-console/public/assets/pages/upstream.js:30,33`). Give each tier a default fee. Channel 1 also carries an expired 2026-12-15 end date from the legacy list (`admin-console/src/upstream.js:187`).

### Low

12. **New Kimi clones are enabled without a test.** `admin-console/src/actions.js:46-54,236-237` enables the clone as soon as the DeepSeek tests pass. Test the clone first, and skip or warn for Pro and Max accounts, where Kimi Eco availability is unconfirmed.

13. **Deleted customers' usage is counted as customer usage with no funding.** 355 requests from 39 deleted users in the last 30 days land in `unfunded` (`admin-console/src/funding.js:78-81`, `admin-console/src/finance.js:183-188`). Replay deleted users too, or report them separately.

14. **Usage before a later top-up is never recognized.** When a new paid lot covers an earlier overdraft, that amount is dropped from recognized revenue (`admin-console/src/funding.js:161,176`).

15. **The quota card mixes the 5-hour and weekly windows.** The percentage can be the 5-hour value while the credits and reset time beside it are weekly (`admin-console/src/quota.js:340,355-360`, `admin-console/public/assets/pages/upstream.js:103,136-138`). Label which window is limiting.

16. **Bonus credits are never consumed.** `bonusCredits` disables calibration permanently and is re-added every week (`admin-console/src/quota.js:112,292`).

17. **The route chart leaves out Kimi.** `admin-console/src/network.js:91` and `admin-console/public/assets/pages/models.js:130` have no `kimi` series, although `total` includes it. Per-channel latency also lists clones separately (`admin-console/src/network.js:136,150`).

18. **Unknown upstream models use the discounted 0.42× rate.** `admin-console/src/upstream.js:37-39` says unknown models never inherit a discounted rate but returns 0.42. Use 1× or the highest known rate until one is set.

19. **Period comparisons are offset.** For "today", the previous period is the hours just before midnight (`admin-console/src/finance.js:237-240`). Compare with the same time span on the previous day, week, or month.

20. **Smaller reporting gaps.**
    - The flash and Eco split includes trial and pass usage that the customer total excludes (`admin-console/src/finance.js:158`).
    - Pack mix counts refunded Deep (`admin-console/src/finance.js:127`).
    - The orders summary drops partially refunded orders entirely (`admin-console/src/app.js:498,502`).
    - Per-model finance has no margin percentage or cache-free forgone amount (`admin-console/src/finance.js:301-305`).
    - `manual_credits` is read but never written, so manual grant notes are lost (`admin-console/src/funding.js:71-73`).
    - Membership accepts 40-character group names that the sidecar rejects above 32 (`admin-console/src/membership.js:115`, `opcpay-sidecar/server.js:3939`).
    - The pass sync sends the combined percentage and only updates when a reset time changes (`admin-console/src/passes.js:151-163`).
