---
cursor:
  subagentId: "bc-6e3ccf57-f19f-5ee3-a130-f2d6ee890e10"
---

# CacheDeep prelaunch code fixes

- **PR:** [#52](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/52), now based on `main` after [#51](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/51) merged
- **Head:** `e827874a571f1e6e2cc04c8ce10eb2c954ce24df`, on `main` at `ed0233fcfad06bdc14af88fe6d6031d464a09fac`
- **State:** merged into `main` at 00:06 HKT on 29 Dec 2026 by Kylelau339. Merge commit `e034de3cb0d11c2cd9f2d1eac321a767f72c8daa`. Not deployed. The VPS was only read. #51 merged into `main` at 23:59 HKT. This branch was rebased onto that merge. The tree of this head still matches `7af2b07`.
- **Checks on this head:** Bugbot skipped because no file changed since the last review, which had found no issues on the identical tree. Approval Agent and Security Agent both completed successfully. Both review threads remain resolved. The PR is mergeable against `main`.

## Result

Both code blockers, B1 and B2, are fixed. Every code-level should-fix in scope is fixed, except the parts listed under "Left open". B3 and the other host items belong to the hardening worker, and #47 was not touched.

## Tests

| Suite | Result |
|---|---|
| Routing proxy | 31 pass |
| Sidecar | 21 pass, plus the detector route check |
| Admin console | 87 pass |
| Ops scripts | 7 pass |
| Caddyfile | validated on `a724e06`; later commits do not change it |

Checked in a browser against local fakes of New API and Alipay:
- Customer site: home, pricing, status, docs, top-up, redeem, keys, language switching, password reset, and the 404 page.
- Admin console: every page as operator, viewer, and owner, including every tab. The owner walk closes a drawer before leaving a page. The 通行證 page is hidden in this fixture because the pay sidecar does not provide passes; opening `#/passes` returns to 總覽.

No page errors. Not tested: live Stripe, OPCPay, or New API; and the Docker images, which were not built.

The locked hero line and the pricing lead were left unchanged. The homepage hero still reads 「專打 Deepseek v4.1-flash；約官方價的一半，快取命中打骨折。長時間任務更省錢。」 and the pricing lead still reads 「官方一半價。快取命中價格再低。」

## Audit findings

| ID | Fix |
|---|---|
| B1 | A payment intent can't change once created. Reusing its key with a different rail, SKU, or pack returns 409. `/consume` is removed. Each credit is fenced per rail, and existing tags still count. |
| B2 | Requests need a known key before they take a slot. Body size, header time, body time, connections, per-IP rate, and per-IP concurrency are limited. Slots are released when a client disconnects. |
| S8 | `/v1*` in the Caddyfile now sets the real client IP. |
| S9 | Caddy has body limits and server timeouts. Rate limiting is in the proxy and sidecar, because stock Caddy has none. |
| S10 | Internal model ids are removed from responses, headers, and `/api/log/self` through the log trigger. |
| S13 | CSP tightened. See "Left open". |
| S15 | The sidecar runs Node 22 and installs with `npm ci` from a lockfile. |
| S16 | Sidecar JSON and webhook bodies are limited. |
| S17 | Status history, product, and capability routes are cached and rate-limited. Probe history is pruned. |
| S18 | Extension trials have a global daily cap, `CD_EXT_CLAIMS_PER_DAY`, default 50. |
| S19 | The server chooses the captcha type. |
| S20 | Callback URLs use an allowlist, polling is throttled, and async Stripe payments are handled. |
| S22 | Other relay paths are gated, not removed. Live logs show only chat succeeding, but customers have tried `/v1/messages` and Gemini generate. Unknown paths return 404. |
| S23 | Kimi output defaults to 32,000 and is capped there, whichever field or letter case the client uses. A chat request that sends only `max_output_tokens` now gets that value as `max_tokens`. |
| S24 | Kimi clones follow their source when it is disabled, deleted, or changed. |
| S25 | Status alerts need two down samples in a row. Skipped probes are not recorded as down. |
| S26 | Changing a channel URL needs re-verification, https, and an allowed host. All five live channels use the default allowed host. |
| S27 | Login attempts count before hashing, at most four run at once, throttling is per user and IP, and a TOTP code works once. |
| S28 | Tokens owned by service users are owner-only. |
| S29 | Created redemption codes are no longer kept in the idempotency table. |
| S30 | Only the `self` and `token` log and data routes stay reachable. |
| S31 | The self-heal stamp moved to a root-only directory. See "Left open". |
| S32 | The proxy refuses requests if a deny list exists and the database can't be read. |
| S34 | Only the OpenDesign credential fields the read needs are stored. Activation links use a host allowlist. |
| S35 | Viewers see masked codes on every endpoint. |
| S36 | The listed operator actions are owner-only. Archived cost history can't be overwritten. |
| S37 | Refund updates need re-verification. A corrupt `refunds.json` stops the action instead of being overwritten. Tests added. |
| S38 | The README documents an HTTPS check. |

**Audit notes also fixed:** bounded caches, malformed cookies, the public status job, the `fetchSelfAsUser` timeout, the welcome-credit fallback, the `//host` announcement link, cache-bust versions, membership cleanup for deleted customers, `forget()` races, interrupted `od-quota.js` runs, and fuller backup and rollback steps.

## Host hardening follow-ups

- `self-heal.sh` checks services over HTTP, has a maintenance switch, and backs off when restarts keep failing.
- The Caddy admin unix socket and the `/console.html` redirect are kept.
- The cron edits are gone from `admin-console/README.md`.
- Unknown addresses return a real 404 page instead of the home page.
- The channel reaper only restarts New API when New API caches channels. Live, it does not.

## Extra functional fixes

**Payments and rewards**
- A failed Stripe settlement returns 503, so Stripe retries it.
- Recovery rotates through all unsettled orders instead of only the newest eight.
- Welcome credits and shared promo codes can't be granted twice by parallel requests.
- A first top-up bonus that fails temporarily is retried.
- A pricing sync stops if group ratios can't be read, instead of wiping them.
- `/redeem-record` only accepts a code the signed-in user redeemed.
- Invite links bind the inviter at registration.
- An exhausted extension trial returns an error instead of success.

**Routing and Kimi**
- Nested `model` keys no longer cause a false "Unknown model".
- A client disconnect cancels the upstream request.
- The free-API usage ledger no longer drops unsaved updates.
- Resumed streams no longer join a partial line to new data.
- `/v1/responses` ids are kept, so `previous_response_id` works.
- Words such as "revision" no longer trigger vision routing.
- A client limit sent in the field an endpoint ignores is copied into the field it reads. Chat copies `max_output_tokens` only when neither `max_tokens` nor `max_completion_tokens` is set. Messages use `max_tokens`. `/v1/responses` uses `max_output_tokens`. A value under a published model's cap is kept, and a value over the cap is clamped. Kimi on the other relay paths is still refused before the request is forwarded.

**Customer console**
- Password reset emails open a working page.
- The API key form can be submitted with its default values.
- Expired and used-up keys stay visible.
- Refunds replace the cached "paid" state, redeem orders appear once, and invite rewards are labelled correctly.
- Abandoned checkouts no longer stay on "Confirming".
- Logging out stops payment polling.
- Top-up packs reload after a failed request.
- The status page no longer reports an outage when its own request is rate-limited.
- Sign-in messages are visible, and a failed email is no longer shown as sent.
- The resend button for an email change stays disabled during its cooldown.
- Auth, payment, and email-change text follows the selected language. Outdated promo and limit copy is corrected.

**Admin console**
- Usage cost uses the price in force at the time.
- The CSV export no longer counts unpaid intents as net revenue.
- The quota estimate uses snapshots that have no reset time.
- A pool tier in use can't be removed.
- Failed pass revocations and interrupted broadcasts are shown as such.
- Turning off an alert rule no longer sends a false recovery.
- Tier-managed limits link to the tier page instead of accepting edits that get reverted.
- The model and network pages show the default routing score weights when the gateway leaves a weight unset.

**Operations**
- The reaper commits after each update, so it no longer blocks New API writes.
- `od-channel-add.sh` splits comma-separated groups.
- The failover check ignores Kimi clones.

## Left open

**Limits of this PR**
- **S13:** `unsafe-inline` stays, because live inline scripts and GTM need it. The customer session is still in `localStorage`.
- **S18:** no captcha, because the browser extension can't show one. The daily cap limits the cost.
- **S31:** the console still uses host networking, because the services it calls listen on loopback only.
- Cancelling an OpenDesign login while it is saving still completes the save.
- `llms.txt` links to `/.well-known/security.txt`, which does not exist and will now return 404.

**To do during or after the rollout**
- **S21:** remove the legacy admin tokens after cutover.
- **S33:** build the images before the cutover window.
- Rename channel 5, which shares its name with channel 6.
- Replace the unlimited status-probe token 352 with a capped token on its own user.
- Set `CD_STATUS_HEARTBEAT_URL` if you want an alert when the whole host is down.

The steps for the last three are in `admin-console/README.md` under "One-time cleanup". User 77 is the approved pentest account and was left as is.
