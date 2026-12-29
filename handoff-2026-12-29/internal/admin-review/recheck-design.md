---
cursor:
  subagentId: "bc-a5e8d978-bb75-50e5-a60b-5fdfd20f15c4"
---

# Design recheck of PR #48

[PR #48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48) at `356f21b`, rechecked against `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-review/design.md` on 28 Dec 2026 (HKT). The console ran locally on expanded fixture data in Chrome at 1440, 1024, and 390 px widths. Paths are relative to `admin-console/` at `356f21b`.

## 1. Saving the channel order splits shared failover tiers

`調整順序` lists every channel in a single sequence and hides the current priorities (`public/assets/pages/upstream.js:283-291`). `儲存順序` then gives each channel its own priority with no review step, even when nothing was moved (`src/app.js:296-305`). On the live snapshot, channels 1, 2, and 4 share priority 0, so one save would turn that load-balanced tier into a strict sequence.

Fix: group channels by priority in the dialog, keep shared tiers unless the operator separates them, disable saving when nothing changed, and show old → new priorities before applying.

## 2. Editing a scheduled campaign bypasses confirmation

A `排程中` campaign can be edited and saved with a plain `儲存` button, and the form still says campaigns are saved as drafts (`public/assets/pages/pricing.js:59-80,216`). The server keeps it scheduled and skips the `unlocked_ratio` check used by scheduling and starting (`src/app.js:732-736`, `src/campaigns.js:60-68`). In the browser, a scheduled campaign went from peak ×0.4 to ×0.1 without any prompt. Moving its start time into the past applies it on the next tick (`src/campaigns.js:202-212`).

Fix: return edited scheduled campaigns to draft, or require the review step and `confirmUnlocked` on the server when the campaign is scheduled.

## 3. Batch channel actions can hit channels that no longer look selected

Sorting the channel table redraws the checkboxes unchecked while `picked` keeps the selection (`public/assets/pages/upstream.js:317-324`). The confirmation names only a count, and batch delete skips the step-up verification that deleting one channel requires (`src/app.js:306-311,321`).

Fix: render each checkbox from `picked`, list the affected channel names in the confirmation, and require step-up for batch delete.

## 4. A few live money and access changes still lack a proper review

- Creating an API key from `API 金鑰` takes a bare numeric customer ID and issues an unlimited key on `儲存`, without showing whose account it is (`public/assets/pages/tokens.js:10-30`).
- While membership is enabled, assigning a tier and creating a new tier change billing groups immediately on `儲存` (`public/assets/pages/customers.js:45-50,126`; `src/membership.js:145,176`).
- The refund review leaves out reversing related bonuses, which can debit another customer, and revoking a pass (`public/assets/pages/orders.js:13-14,23-26`; `src/refunds.js:49,87-88`).
- Granting a pass reviews only the customer ID and omits the plan when the default is kept (`public/assets/pages/passes.js:18-21`, `public/assets/ui.js:537`).

Fix: resolve the customer name and add a review step to key creation and to membership changes when enabled. List every consequence on the refund and pass review steps.

## 5. The required upstream estimate disclaimer was removed

The plan says the page must state that this is not OpenDesign's official balance and that the estimate can be high if the account is used elsewhere (`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/plans/admin-one-console.plan.md:109`). `43f34bf` had this text. `356f21b` only says the quota is estimated from request logs (`public/assets/pages/upstream.js:152`).

Fix: restore that statement on the upstream accounts tab.
