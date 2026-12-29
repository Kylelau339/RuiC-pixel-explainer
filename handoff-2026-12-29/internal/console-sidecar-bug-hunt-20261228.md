---
cursor:
  subagentId: "bc-9103142d-678f-520d-9548-2bf1182f626e"
---

# Console and sidecar bug hunt

Read-only review of `/agent/repos/RuiC-pixel-explainer`. Paths below are relative to that root.

## Uncommitted diff

I found no regression in probe pruning, the status-history and payment-catalog caches, the captcha-kind restriction, or the global extension claim cap. The payment-intent hardening, body limits, and Caddy changes also look consistent with their callers. Two existing problems now interact with the diff:

- The new log trigger stores the eco route in `admin_info.cd_requested_model`, but the sidecar reports still read `model_name` (item 20).
- A pending payment poll left over from a previous login now gets 404 from `/transaction/query` and keeps retrying (item 15).

## Broken flows

1. **Invite links never bind the inviter.** `opcpay-sidecar/lib/invite-ladder.js:212` builds `/console/?invite=tok_…`. `internal/cachedeep-web/public/volt/console-app.js:4225` puts that token in the referral field, and `opcpay-sidecar/server.js:1692` forwards it to New API as `aff_code`, which New API does not recognize. Nothing calls `/api/pay/invite/bind` (`opcpay-sidecar/server.js:3538`). Fix: after a successful register, if `resolveInviteCode(affRaw)` matches, call `bindInvite` for the new user with `body: { code: affRaw }`.

2. **Password reset email leads nowhere.** `opcpay-sidecar/server.js:556` proxies New API's `/api/reset_password`, which emails `ServerAddress/user/reset?email=&token=`. With `ServerAddress=https://api.cachedeep.com`, `caddy/Caddyfile:303` returns 403. `cachedeep.com` has no reset page either, and `resetPassword` at `internal/cachedeep-web/public/volt/console-api.js:874` is never called. Fix: add a `/user/reset` page that calls `resetPassword`, and redirect `api.cachedeep.com/user/reset` there in Caddy.

3. **The API key form cannot be submitted with its defaults.** `internal/cachedeep-web/public/console.html:769` and `:782` use `min="0.01" step="1"` with values 500 and 50. Chrome reports a step mismatch and blocks `#keyForm`. Fix: set `step="any"` on both inputs.

4. **Exhausted extension trials return success.** `opcpay-sidecar/lib/ext-trial.js:667` spreads `publicDevice()`, which sets `ok: true`, over the `trial_exhausted` error. `opcpay-sidecar/server.js:2450` then sends HTTP 200 with no completion. The `prefer_account` branch at `opcpay-sidecar/lib/ext-trial.js:637` has the same problem. Fix: move the spread first, or set `ok: false` after it.

5. **Signup accepts credentials New API rejects.** `internal/cachedeep-web/public/volt/console-auth.js:53` allows 6-character passwords, and `:708` plus `opcpay-sidecar/server.js:1581` allow 32-character usernames. New API requires a password of at least 8 and a username of at most 20, so registration fails after the email code is entered. Fix: use `minLen: 8` and `{3,20}`, and update `internal/cachedeep-web/public/console.html:186` and `:192`.

6. **A failed mail request looks like a sent email.** `internal/cachedeep-web/public/volt/console-auth.js:498` and `:504` return mock success on 404, 405, or a network error. Signup opens the verify panel and forgot-password reports that a reset email was sent. Fix: return `{ ok: false, error: "network_error" }`.

7. **A Turnstile load failure shows a mock checkbox.** `internal/cachedeep-web/public/volt/console-auth.js:300` mounts the stub that says "sitekey not set" and produces `mock_checkbox_ok`, which the server rejects. `turnstileScriptPromise` at `:215` stays rejected, so remounting cannot recover. Fix: clear the promise on error and show a retryable load error.

## Wrong state

8. **Exhausted and expired API keys disappear.** `internal/cachedeep-web/public/volt/console-api.js:1189` maps New API status 3 (expired) and 4 (exhausted) to `deleted`, and `internal/cachedeep-web/public/volt/console-app.js:1661` hides them. Fix: map 3 and 4 to a visible inactive status.

9. **Daily limit and on-limit settings are ignored.** The key form handler at `internal/cachedeep-web/public/volt/console-app.js:3448` never reads `readLimitValue("daily")` or `readOnLimit()`. `internal/cachedeep-web/public/volt/console-api.js:1194` hardcodes unlimited and alert. Fix: remove those controls and the chips at `internal/cachedeep-web/public/volt/console-app.js:1705`.

10. **Top-up packs stay empty after one failed load.** `internal/cachedeep-web/public/volt/console-app.js:2278` compares `opcPacksInflight` with `run`, but the stored value is `run.finally(...)`, so it is never cleared. Later renders await the settled promise and paint the empty state. Fix: set `opcPacksInflight = null` unconditionally.

11. **Refunded orders stay "paid".** `internal/cachedeep-web/public/volt/console-app.js:1900` ranks `paid` above `refunded`, so the refund from `opcpay-sidecar/server.js:3323` cannot replace a cached paid row. Fix: rank `refunded` above `paid`.

12. **Redeem orders appear twice and their time keeps changing.** `internal/cachedeep-web/public/volt/console-app.js:2616` uses `redeem:${numeric id}:CODE`, while `opcpay-sidecar/lib/store.js:112` uses `redeem:cd_uid_N:CODE`. `internal/cachedeep-web/public/volt/console-app.js:2623` also rebuilds history rows with the current time on every refresh. Fix: use `cd_uid_${userId}` and keep `h.at` as `createdAt`.

13. **Historical paid cache hits show as free.** `internal/cachedeep-web/public/volt/console-app.js:1835` marks every hit free whenever the current promo or free card is active. Fix: decide from the row's own `freeCard` and `cacheHitCost`.

14. **The status page shows an outage when its probe request fails.** `internal/cachedeep-web/public/volt/status-page.js:274` sets the overall state to `down` on any error, including the 429 from the 6-per-minute limit. The page also probes every 30 seconds (`:293`). Fix: keep the last known state on 429 and network errors.

15. **Logout leaves the payment poll running.** `internal/cachedeep-web/public/volt/console-app.js:3419` does not stop the poll or clear the sessionStorage job. The next account in that tab inherits a pending order (`:2521`) that the server rejects with 404. Fix: call `stopOpcPoll()` and `clearPendingPollJob()` on logout.

16. **Concurrent extension chats undercount the IP limit.** `opcpay-sidecar/lib/ext-trial.js:870` writes a count computed before the upstream call. Fix: `fresh.ip_chats[ipChatKey] = (Number(fresh.ip_chats[ipChatKey]) || 0) + 1`.

17. **Saving a provider drops `forceSnapshot` and resets its budget.** `opcpay-sidecar/server.js:1959` replaces `body.account` with `normalizeAccount(acc)`. That removes the `forceSnapshot: true` sent by `internal/cachedeep-web/public/volt/admin.js:1411` and resets `windowBudgetCodingUsd` to 74. Fix: validate the normalized copy but pass the original `body.account` to `mergeProviders`.

## Misleading UI and copy

18. **Auth feedback is invisible.** `flash()` at `internal/cachedeep-web/public/volt/console-app.js:607` writes to `#stubMsg`, which is inside the hidden `#appView`. Messages at `:3145`, `:3177`, `:3376`, `:3390`, `:3405`, `:3408`, `:3413`, `:3415`, and `:4219` never appear. Fix: show these in the active auth panel's `#signupError` or `#verifyError`.

19. **The entry modal advertises an old invite program.** `internal/cachedeep-web/public/volt/console-app.js:597` and `:1470` promise a cache-hit free card at 50 Deep. `opcpay-sidecar/invite-program.json:10` sets 30 Deep and disables the card. Fix: remove the modal or build its copy from the live program.

20. **Admin reports count all eco traffic as flash.** The trigger in `internal/ops/od-channels/ensure-eco-log-scrub-trigger.sql:4` rewrites `model_name` to `deepseek-v4.1-flash`. `opcpay-sidecar/lib/route-mix.js:252`, `opcpay-sidecar/lib/user-usage.js:37`, and `opcpay-sidecar/lib/providers.js:317` still classify by `model_name`. Fix: classify by `other.admin_info.cd_requested_model || other.response_model?.requested_model || log.model_name`.

21. **Free-hit pricing is missing for docs and Kimi.** `internal/cachedeep-web/public/volt/site-announce.js:177` and `:224` only zero `standard.hit`. `internal/cachedeep-web/public/docs/index.html:630`, `:631`, `:661` and `internal/cachedeep-web/public/index.html:1325` keep full prices while `opcpay-sidecar/lib/site-config.js:178` makes both models free. Fix: also zero `standard.peak`, `standard.off_peak`, and `models[].input_cache_hit`.

22. **Invite rewards are labeled OPCPay.** `opcpay-sidecar/lib/invite-qualify.js:926` stores `invite_success_inviter` or `invite_success_invitee` as the rail, and `opcpay-sidecar/lib/store.js:168` maps unknown rails to `opcpay`. Fix: map those rails to an invite-reward method and add a label in `internal/cachedeep-web/public/volt/console-app.js:2699`.

23. **Switching language leaves panels in the old language.** `internal/cachedeep-web/public/volt/console-app.js:4320` calls `render()`, but the cached signatures at `:1197`, `:1288`, `:1364`, `:1639`, `:1813`, `:2200`, and `:2641` omit the locale. Fix: include the locale in each signature.

24. **Template attributes are literal text.** `internal/cachedeep-web/public/volt/console-app.js:1340`, `:1416`, `:1702`, and `:1854` contain `aria-label=t("…")` or `title=t("…")`. Fix: use `="${t("…")}"`.
