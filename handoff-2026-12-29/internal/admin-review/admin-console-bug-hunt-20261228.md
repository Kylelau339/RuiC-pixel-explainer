---
cursor:
  subagentId: "bc-3c08e586-3800-5100-9c33-2665d0be3c7f"
---

# Admin console bug hunt (read-only)

Line numbers refer to commit `3004d8f`. Paths are relative to `/agent/repos/RuiC-pixel-explainer/admin-console/`. Findings were verified by reading the code. No files in the repo were changed.

## Confirmed leads

1. **Deleted customer blocks membership cleanup** — `src/membership.js:239-259`
   `syncNow` only walks `ledger.users()`, which excludes soft-deleted users (`src/ledger.js:186`). A deleted customer's `s.managed` entry is never removed, so after membership is turned off line 259 never calls `pushTiers([])`, `console-tiers.json` keeps the old tiers, and `tick` (284) keeps syncing every minute. The stale entry also blocks renaming that tier's group (118).
   Fix: before the loop, drop `managed`, `origin`, and `assignments` entries whose user id is no longer in `ledger.users()`.

2. **Corrupt `refunds.json` reads as empty** — `src/finance.js:59`, `src/refunds.js:39`, `src/util.js:65-67`
   If `refunds.json` exists but cannot be parsed and nothing is cached, `readJsonFile` returns `{}`. Finance then ignores every sidecar refund, overstating revenue and membership paid totals, and refunded orders become `refundable` again. The local path's duplicate check is bypassed too. The sidecar's own reader (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/refunds.js:15-21`) has the same flaw and would overwrite the file on the next save.
   Fix: read `refunds.json` strictly (missing file means empty; unreadable existing file throws), and refuse `refunds.create` in that case. Apply the same strictness in the sidecar reader.

3. **Operator can replace an archived model's cost history** — `src/models.js:34`, `src/models.js:108`, `src/models.js:265`, `src/app.js:692`
   `normalize` only rejects names in the live list, and the owner check for cost changes only runs when `prev.name` exists. An operator can create a draft with an archived model's name, and `reindex` lets that draft replace the archived cost inputs for all past usage.
   Fix: in `normalize`, reject names present in `models_archived`, or inherit the archived `costHistory` plus a new entry and require owner permission.

## Other findings

4. **Model face-price history is ignored** — `src/usage.js:174` (also 162, 181)
   `faceTable` uses the current face price. `coster` (`src/upstream.js:282-285`) and `rowCredits` (`src/quota.js:51-52`) honor `costHistory` only for the multiplier, so editing a used model's face price rewrites historical credits and cost. The quota series cache (`src/quota.js:68`) also omits model pricing.
   Fix: resolve `pricing(r.model)` at `r.t` using the same `costHistory` lookup as `at()`, and include model pricing in the quota cache key.

5. **Viewers can see redeem and promo codes** — `src/app.js:507-509`, `src/app.js:562`
   `/customers/:id` returns unmasked redeem `reference` values and credit `key`s such as `promo:CODE:uid`, which the drawer shows (`public/assets/pages/customers.js:87`). `/orders` masks only `reference`, but the sidecar also writes the code into `note` as `兌換碼 CODE` (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js:137`), shown at `public/assets/pages/orders.js:74`.
   Fix: share one viewer-masking helper for order `reference` and `note`, use it in both routes, and mask promo/redeem credit keys for viewers.

6. **Clearing a tier's rate limit leaves the old limit** — `src/membership.js:213-214`
   When a tier has no limit and `ModelRequestRateLimitGroup.default` is unset, the previous tier entry stays live while the UI shows 預設 (`public/assets/pages/customers.js:161`).
   Fix: `else delete nextLimits[t.group]`.

7. **Group-restricted model marks other groups unserved** — `src/actions.js:72-74`
   `servedGroups` requires every active published model on every group. If a model is limited to some groups and attached to channels that only serve those groups, the other groups become unserved, which blocks customer group changes, token groups, and membership moves.
   Fix: require a custom model only for groups in its `groups` list (all groups when the list is empty).

8. **CSV export reports unpaid intents as net revenue** — `src/app.js:583`
   Intents have no `netUsd` (`src/finance.js:392-410`), so pending, expired, and voided intents export their gross as 淨額美元.
   Fix: export 0 for intents.

9. **Stale funding replay can classify a payment as manual** — `src/funding.js:147`
   The cache key omits `orders.json` and `credits.json`. The sidecar credits New API before appending the order, so a replay in that gap stores the credit as manual and keeps it until the next usage or adjustment log.
   Fix: add the modification stamps of `orders.json`, `credits.json`, `invite-ladder.json`, and `free-cards.json` to the key.

10. **Archived model overrides the live model's label and status** — `src/finance.js:304`, `src/finance.js:309`, `src/app.js:651`
    Archived entries come last, so a reused name is shown as 已刪除 with the old label in finance and model reports, and appears twice in the logs filter (`src/app.js:735`).
    Fix: drop archived entries whose name is live.

11. **Failed pass revocation is reported as success** — `public/assets/pages/orders.js:34`, `src/refunds.js:90`
    A failed revoke sets `passRevoked: false`, and the UI still toasts 已記錄退款.
    Fix: show an error toast when `r.passRevoked === false`.

12. **Local refund resolution drops the provider refund ID** — `src/refunds.js:111`
    The ID entered at `public/assets/pages/orders.js:85` is ignored for console-local refunds.
    Fix: save `providerRefundId: payload.providerRefundId ?? rec.providerRefundId`.

13. **Disabling an alert rule sends a false recovery** — `src/notify.js:51-53`, `src/app.js:947-978`
    `scan` omits alerts for disabled rules, and `conditions` treats that as recovery and sends 已恢復.
    Fix: store the rule on each open alert and remove alerts of disabled rules without notifying.

14. **Interrupted broadcasts show 完成** — `public/assets/pages/notifications.js:70`
    `src/notify.js:69` and `:90` mark interrupted broadcasts `done` with `interrupted: true`, which the UI ignores.
    Fix: show an interrupted state when `b.interrupted`.

15. **Unreachable payment service shows Stripe as 未設定** — `public/assets/pages/network.js:88-95`
    `src/network.js:257` returns `{ ok: false, error }`, which is truthy, so the card renders empty defaults and offers the free-card billing action.
    Fix: treat `pay.ok === false` as unavailable and show `pay.error`.

16. **Customer drawer order sorting throws** — `public/assets/pages/customers.js:86`, `public/assets/ui.js:250-254`
    `orderCols` uses string sort keys (`public/assets/pages/orders.js:97-101`). Without server sorting, clicking a header calls that string as a function.
    Fix: only offer local sorting when `typeof c.sort === "function"`.

17. **Ineligible customers are shown with an active tier** — `public/assets/pages/customers.js:7`, `:65`, `:107`, `:209`
    With membership enabled, admins and customers in unmanaged groups (`src/membership.js:62`) get the normal tier pill even though no discount applies. `src/membership.js:84` also counts them in `members`.
    Fix: mark the pill as not applied when `!t.eligible || !t.applied`, and count only eligible customers.

18. **Network page edits to tier-group limits are reverted** — `public/assets/pages/network.js:141-142`, `src/app.js:714`
    Editing or resetting a membership tier group's limit succeeds, then the next membership sync (`src/membership.js:212-216`) overwrites it.
    Fix: reject `groupLimits` changes for enabled tier groups and point to the tier settings, as pricing already does with `tierGroups` (`src/app.js:804`).

19. **Expired redemption codes show 未使用** — `src/ledger.js:234`, `public/assets/pages/pricing.js:277-279`
    An unused code past `expired_time` keeps the green 未使用 status and its copy action.
    Fix: return `expired` for past-due unused codes and add that status to `RED`.

20. **Log filter with only an end time can be empty** — `src/app.js:724`
    Setting only `to` keeps the start of the previous range, so an end time older than that start returns nothing while the UI says 自訂時段 (`public/assets/pages/logs.js:63`).
    Fix: when only `to` is set, start one range length before `to`.
