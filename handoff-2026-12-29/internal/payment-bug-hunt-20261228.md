---
cursor:
  subagentId: "bc-d7defc5f-4242-5616-8710-ef3a09d3adc9"
---

# Payment bug hunt (read-only)


## Uncommitted diff checks

- Idempotency keys: the UI mints a fresh key per click (`/tmp/livefe/volt/console-payments.js:181`, `/tmp/livefe/volt/console-payments.js:433`); `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:3843` and `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:3871` never pass one. No reuse across rails or packs.
- callback_url: `${location.origin}/console?tab=credits&pay=return` (`/tmp/livefe/volt/console-payments.js:184`), accepted for cachedeep.com and www.cachedeep.com. Local dev on localhost would get `invalid_callback_url`.
- Polling: UI polls every 15s (`/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2454`); server reuses a result for 14s (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:805`). Compatible.
- Body limits: no other legitimate sidecar body found above 64 KiB. Ext chat is capped downstream at 96k/48k chars; parse-screenshot at 5.5M chars, under 6 MiB.

Regressions from the diff:
1. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:2641` saves `STRIPE_INTENT` before `createCheckoutSession`. If Stripe fails, `/pending-purchases` (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:2944`) lists it and the UI shows a permanent "Confirming" Stripe order. Fix: exclude `STRIPE_INTENT` (and failed `INTENT`) from `/pending-purchases`.
2. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:2997` now returns 404/409 for unknown or wrong-rail keys, but `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2444` retries every error for 30 minutes. Combined with the leftover poll job below, this loops. Fix: stop polling and drop the job on 404/409.

## Settlement and money

3. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:764` — Stripe webhook returns 200 when `settlePaid` fails (e.g. lock busy). Stripe never retries and `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/settle-recover.js:65` only handles OPCPay, so the paid order stays uncredited. Fix: return 503 when `!settlement.ok && settlement.retryable`, and retry `STRIPE_PAID_WEBHOOK` intents in settle-recover.
4. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/settle-recover.js:70` — only the newest 8 unsettled intents are checked each tick. With more than 8 abandoned checkouts in 24h, older paid-but-unsettled ones are never recovered. Fix: rotate a cursor through the list.
5. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/finance.js:142` — `buildFinanceOrder` drops `inviteCrossingSnapshot` passed at `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js:597`. A repeat settle recomputes the crossing from current totals (line 558) and persists that wrong snapshot. Fix: copy `input.inviteCrossingSnapshot` into the returned order.
6. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js:685` — the intent is marked settled before the first-topup bonus. A retryable bonus failure (lock busy, preflight) is never retried, and later top-ups are `not_crossing`. Fix: record a pending bonus and retry it from settle-recover.
7. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/welcome.js:121-150` — no claim before `creditNewApiDeep`; concurrent `/welcome-credit` calls double-credit. Fix: synchronous in-flight/pending claim like `claimPromoIdempotencyKey`.
8. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/promo.js:266-316` — `used_count` is incremented after the await, so concurrent users exceed `max_uses` and the extra grants are not counted. Also line 290 releases the claim on ambiguous New API errors, allowing a second credit. Fix: count pending claims in the gate; release only on `isPreflightCreditError`.
9. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/promo.js:158` — admins can create codes outside `[A-Za-z0-9_-]`, which `/redeem` (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:3392`) always rejects. Fix: validate with `isSafeToken`.
10. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/refunds.js:154` — Stripe refund idempotency key is per order. After a cancelled 4xx attempt, a retry within 24h replays the failure or errors on a changed amount. Fix: key on the refund record `id`.
11. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js:3355` — `/redeem-record` writes a "credited" order for any known code, used or not, by anyone. Fix: require `red.used_by` to equal the session user and reject promo codes there.

## Pricing

12. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pricing.js:735-811` — if the GroupRatio GET fails or is unreadable, a partial map is PUT, wiping operator-managed groups. Fix: abort when GroupRatio can't be read, as `patchNewApiGroupRatio` does.
13. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pricing.js:555` — the legacy admin form (`/tmp/livefe/volt/admin.js:2654`, `:2931`) posts the active ratio as flat `standard.group_ratio`, which overwrites `off_peak`. Saving during peak doubles off-peak. Fix: have that form edit `off_peak` explicitly, or reject flat ratios.
14. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pricing.js:545-590` — an `input_miss`-only update is ignored because the merged tier keeps the old `group_ratio`. Fix: drop `group_ratio` when only `input_miss` is supplied.
15. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pricing.js:850-876` — the window sync writes back a config read before the await, undoing a concurrent pricing PUT. Fix: re-read before writing the hook.

## Customer UI

16. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2616` vs `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js:112` — local redeem key uses numeric id, server uses `cd_uid_N`, so every redeem appears twice. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2623` also stamps history rows with the current time on each refresh. Fix: use `redeem:cd_uid_${user.id}:…` and pass `h.at`.
17. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:1900` — `paid` outranks `refunded`, so a refund from `/orders` never replaces a cached paid row. Fix: rank `refunded` above `paid`.
18. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js:168` — invite ladder rewards (`invite_success_*`, `invite_tier_*`) fall through to `opcpay` and show as "OPCPay". Fix: map them to an invite-reward method with a label in `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2699`.
19. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2278` — `opcPacksInflight === run` is never true, so a failed pack load is never retried and the error turns into "No Deep packs available". Fix: compare against the stored promise.
20. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:453` and `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:290` — cached orders/usage from a previous account are carried into the next login when `bootSessionRefresh` cleared the session without clearing `liveUser` (`/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:4294`). Fix: discard `liveUser` when its id differs.
21. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:3419` — logout leaves the OPCPay poll running and the sessionStorage job in place; the next account in that tab inherits it. Fix: `stopOpcPoll()` and `clearPendingPollJob()` on logout; tag the job with the user id.
22. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2410` — a failed settlement with `credit.already` is shown as credited. Fix: remove that branch; keep polling while `settlement.retryable`.
23. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2357` — an in-flight tick for an older purchase can stop the newer poll and close its modal. Fix: return if `opcPollKey !== key` after the await.
24. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2558` — abandoned or cancelled Stripe checkouts stay "Confirming" forever in localStorage. Fix: expire Stripe pending rows after the checkout lifetime (24h) and on `stripe_cancel`.
25. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/console.html:873` — `#opcPayStatus` sits inside hidden `#payMethodStep`, so return, cancel and resumed-poll messages are invisible after a reload. Fix: move it outside `#payMethodStep`.
26. `/tmp/livefe/volt/console-payments.js:11` — imports `console-api.js?v=api235c` while `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:91` imports `?v=prelaunch-01`, creating two refresh timers that rotate the session at the same moment. Fix: use the same import specifier.
27. `/tmp/livefe/volt/console-payments.js:313` — `invalid_code` (bad characters) shows "Enter a redeem code." Fix: map to an invalid-code message.
28. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2404` — the invite-reward toast checks the disabled hit-card grant, so it never fires. Fix: check `settlement.inviteLadder`.
29. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:461` — every 8s refresh calls `/invitees`, which scans all New API users, and nothing reads the result. Fix: remove the call.
30. `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/console.html:1069-1084` — the Alipay modal is hardcoded Traditional Chinese; `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2202` and `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/volt/console-app.js:2654` also keep old-language text after a language switch. Fix: add `data-i18n` keys and include the language in both signatures.
