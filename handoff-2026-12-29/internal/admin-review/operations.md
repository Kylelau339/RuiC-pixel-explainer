---
cursor:
  subagentId: "bc-4d7479f5-7969-5de3-a726-f35bd12c5215"
---

# CacheDeep admin console: operations audit

Reviewed [PR #48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48) on `cursor/admin-one-console-3c78` at `43f34bf`, against the live VPS (read-only), New API `v1.0.0-rc.51`, [PR #46](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/46) and [PR #47](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/47). Audit date: 28 Dec 2026 (HKT).

Paths below are relative to `/agent/repos/RuiC-pixel-explainer` unless they start with `/opt/cachedeep`, which is the live VPS. The console's 16 tests pass. No repository, PR, or VPS state was changed.

## Verdict

The console is a solid read-mostly operator dashboard and covers most daily work from the old CacheDeep Admin. It is not yet the finished replacement Kyle asked for. A new model cannot be published, an account pool is only a bookkeeping record, routing-proxy settings cannot be edited, customer tokens and customer status still depend on New API's own limits, and several money-moving actions need tighter controls. PR #47's pass administration also has no home in this console.

## Ranked gaps

### Blockers

#### 1. A future model cannot be published end to end

- **Gap:** The model registry only stores `draft`, `testing`, and `retired` records in the console database. Nothing writes ratios, attaches the model to a channel, or exposes it through `/v1`.
  - Registry: `admin-console/src/app.js:337-364`, `admin-console/public/assets/pages/models.js:63-72`.
  - Ratios are read for only the two existing models: `admin-console/src/ledger.js:330-338`.
  - Channels cannot gain models: `admin-console/src/actions.js:26-98`.
  - The routing proxy rewrites every chat completion to Flash or Eco: `/opt/cachedeep/routing-proxy/server.js:1339-1367`. `/v1/models` would list a newly attached model even though chat requests for it are rewritten: `server.js:435-449`.
  - Cost accounting prices all usage at Flash face value and ignores `costMultiplier`: `admin-console/src/ledger.js:208-249`, `admin-console/src/upstream.js:29-33`.
  - Cache-hit-free sync only covers Flash and Eco: `/opt/cachedeep/opcpay-sidecar/lib/site-config.js:158-160`.
- **Fix:** Add an owner-only, resumable publish action with these steps:
  1. Validate the id against the reserved `-eco`, `-1214`, and `deepseek-v4.1-flash-*` patterns used by PR #46's `internal/routing-proxy/lib/model-ids.js`.
  2. Write `ModelRatio`, `CompletionRatio`, and `CacheRatio` through New API `PATCH /api/option/model_pricing`, keeping the locked Flash and Eco values immutable.
  3. Append the model and its mapping to the selected pool's channels.
  4. Test that exact model on each channel.
  5. Add it to a persisted routing-proxy model catalog. The proxy should pass catalog models through unchanged and keep the current Flash/Eco rewrite for `deepseek-v4.1-flash`. `/v1/models` should list only published catalog entries.
  6. Record per-model face prices and cost multipliers, and group `usageBuckets` by model.
  7. Provide unpublish that removes the catalog entry first and the channel abilities second.

#### 2. Account pools are metadata, and new upstream keys go live untested

- **Gap:** A pool stores multipliers, budget, `windowDays`, and `concurrency`, but has no endpoint, channel type, model set, or routing behavior. `windowDays` and `concurrency` are never used (`admin-console/src/upstream.js:202-224`).
  - `createChannel` always creates Flash and Eco, enables the channel immediately, and without a template falls back to type 1, group `default`, and an empty mapping. Every live channel is type 58 with `-1214` mapping and four groups (`admin-console/src/actions.js:69-98`).
  - The created id is guessed by diffing channel lists even though New API returns `data.ids`. The account link is a second browser request (`admin-console/public/assets/pages/upstream.js:144-145`).
  - Channel edits cannot change models, base URL, settings, or overrides, and there is no delete, copy, or batch action.
  - The last-channel guard is global, so the last channel serving one model or group can be disabled (`admin-console/src/actions.js:15-24`).
  - The reaper probes every disabled channel with Flash (`/opt/cachedeep/scripts/od-channel-health-reaper.sh:29-45`). PR #46 only distinguishes OpenDesign hosts.
- **Fix:** Give each pool a channel profile (type, base URL, groups, models, mapping, settings, test model, concurrency). Create channels disabled, test every model, then enable. Use `data.ids[0]` and link the account in the same server action. Guard disables per model and group. Add owner-only delete, copy, and `POST /api/channel/fix`. Make the reaper use each channel's mapped test model.

#### 3. Customer enable and disable still needs New API credentials

- **Gap:** Status changes require the console password and a New API password proof (`admin-console/src/app.js:263-266`, `admin-console/src/actions.js:140-152`, `admin-console/public/assets/pages/customers.js:24-29`). The only way to avoid retyping is to store the root account's password in `CD_ADMIN_NEWAPI_STEPUP_PASSWORD`. If that account enables 2FA or a passkey, password proof stops working. The old sidecar path also supported 2FA codes (`/opt/cachedeep/opcpay-sidecar/server.js:3247-3280`).
- **Fix:** Stock New API requires this proof, so choose one of these:
  - Use a separate service admin account (role 10) dedicated to user-status changes, with its credential held server-side, and keep the root token for options. Re-authenticate the operator with their own TOTP in the console.
  - Or carry a small New API change that accepts a narrowly scoped machine authorization for `enable` and `disable` on ordinary users.
  - In either case, check `GET /api/verify/methods` and report an unsupported method clearly.

#### 4. Money-moving actions are too broad for the operator role

- **Gap:** Operators can adjust up to 100,000 Deep per call, mint up to 100 redemption codes of 100,000 Deep each, and create promo codes with up to 1,000,000 uses (`admin-console/src/app.js:261`, `453-458`; `admin-console/src/actions.js:4-8`, `111-120`, `215-222`). Operators can also toggle cache-hit-free billing and welcome Deep (`admin-console/src/app.js:433`). There is no idempotency key or daily cap. Pricing ratios accept values down to 0.01 with no warning against the locked 0.5 and 0.25 (`admin-console/src/actions.js:163-174`).
- **Fix:** Set a per-action and per-day operator cap, require owner approval above it, and accept an idempotency key on balance and code creation. Move `cacheHitFree` and `welcomeDeep` to owner. Require explicit confirmation when a ratio leaves the locked values.

#### 5. Refunds are console-only and can debit twice

- **Gap:** `admin-console/src/app.js:283-302` accepts any OPCPay or Stripe order without checking that it is paid. Concurrent requests can both debit. Clearing the record with `none` forgets `debited`, so a later refund can debit again. A timeout after New API applied the debit leaves no record. Refund state lives only in `admin.db`, so the customer order history and invite accounting never see it. Related bonus orders are not reversed, and partial refunds are unsupported. Finance also drops the rail fee on refunded orders (`admin-console/src/finance.js:29-32`).
- **Fix:** Store refunds in the sidecar next to `orders.json` through an internal admin endpoint. Require `status === "paid"`, persist a `debiting` state before calling New API, serialize per order, and never erase a completed debit. Support partial amounts, the provider refund id, and reversal of related bonus orders. Add Stripe's refund API in the sidecar for Stripe orders and keep OPCPay manual. Keep non-returned fees in finance.

#### 6. PR #47 pass operations are missing

- **Gap:** PR #47 adds pass administration only to the old admin: summary, list, detail, engine config, grant, pause, extend, revoke, and reset cards (`opcpay-sidecar/server.js` `/admin/passes*` and `internal/cachedeep-web/public/volt/admin.js` on `cursor/opcpay-pass-checkout-f0d1`). After cutover those actions would be unreachable.
  - Pass sales are written to `orders.json` as `rail: "opcpay"`, `product: "pass"`, `deep: 0`. The console counts them as payments, but a refund with debit fails because the amount is 0, and a recorded refund does not revoke the pass.
  - Pass requests still create consume logs that are later credited back, so `sellUsd` overstates revenue (`admin-console/src/ledger.js:243`).
  - PR #47 changes the Flash cost multiplier to 0.42 in `pass-engine.json`. The console stays at 0.5 (`admin-console/src/config.js:17`, `admin-console/src/upstream.js:63`).
  - The pass engine reads reset countdowns from the legacy `providers.json`, which the console never updates.
  - PR #47 renames `inflight.active` to `inflight.total`, so the network page would show `undefined` (`admin-console/public/assets/pages/network.js:77`).
  - Per-key billing modes in `pass-billing-modes.json` are not shown.
- **Fix:** Add a Passes page backed by `/api/pay/admin/passes*`, with owner-only engine and grant actions. Handle `product === "pass"` in orders and refunds. Subtract pass-waived usage from sell value. Read the Flash multiplier from `pass-engine.json` or keep one shared source. Feed reset times from console snapshots. Accept both inflight shapes. Warn before adjusting a balance while a pass wallet hold is open.

#### 7. Cutover and rollback leave gaps

- **Gap:**
  - `admin-console/README.md:58` says to restart the container after changing `CD_ADMIN_WRITES`. `env_file` changes need `docker compose up -d` to recreate it.
  - Rollback only restores `@adminHtml` (`admin-console/README.md:60`). Campaign jobs and alert emails keep running, and console-only pools, snapshots, refunds, and campaigns are invisible to the old admin.
  - The old admin APIs stay public after cutover: `/api/admin*`, `/api/admin-gate*`, `/api/providers*`, `/api/pay/admin/*`, and the write methods on `/api/pricing*`, `/api/site-config*`, and `/api/pay/invite-program` (`/opt/cachedeep/caddy/Caddyfile:55-104`). `api.cachedeep.com/api*` also forwards all New API routes (`Caddyfile:247-266`).
  - The Docker image has not been built, and the existing New API token lacks `channel:operate` and `channel:sensitive_write`.
  - The live Caddyfile is a single-file bind mount, so replacing the file can leave the container on the old inode.
- **Fix:** Change step 7 to recreate the container and verify `/admin/api/session` reports `writes: true`. Make rollback end active campaigns, stop `cachedeep-admin`, and export console state. Block the old admin-only routes at Caddy while keeping GET `/api/site-config`, GET `/api/pricing`, and GET `/api/pay/invite-program` for customers. Restrict `api.cachedeep.com/api*` to the routes clients need. Build and smoke-test the image, require the dedicated token, and back up `admin.db`.

### High priority

#### 8. Routing and gateway settings cannot be edited, and the rate-limit form is unsafe

- **Gap:** Routing-proxy settings are view-only (`admin-console/src/network.js:211-221`, `admin-console/public/assets/pages/network.js:76-80`). `T_simple` is inferred from log text (`admin-console/src/network.js:86-87`). The proxy's routing config is in memory (`/opt/cachedeep/routing-proxy/lib/config.js`), and inflight, retry, and keepalive values are environment constants (`/opt/cachedeep/routing-proxy/server.js:90-270`).
  - Saving the policy form always writes the global rate limit and one group's limit with the same numbers (`admin-console/public/assets/pages/network.js:20-30`, `admin-console/src/actions.js:197-213`). Editing only retries therefore adds a `default` group limit, and changing one group changes the global limit. A value of 0, which live `vip`, `svip`, and `pentest` use for unlimited total requests, is rejected.
  - Retry codes, auto-disable codes and keywords, and the rate-limit switch and window cannot be edited.
  - `patchOptionMap` is an unlocked read-modify-write that can race the sidecar's pricing sync (`admin-console/src/gateway.js:66-73`).
- **Fix:** Persist routing settings in a file the proxy hot-reloads, expose them on an authenticated internal endpoint, and edit them from an owner-only form with bounds. Split global and per-group rate limits, send only changed fields, and allow 0. Use New API `PATCH /api/option/request_policy` and route `GroupRatio` changes through the sidecar so one writer owns them.

#### 9. Customer tokens cannot be managed, and service tokens are incomplete

- **Gap:** Customer tokens are view-only because New API only lets the token owner modify them (`admin-console/src/actions.js:240-246`). The list omits model limits and allowed IPs (`admin-console/src/ledger.js:141-167`). A new service token's secret is never delivered (`admin-console/src/actions.js:229-238`). Service tokens toggle without confirmation (`admin-console/public/assets/pages/logs.js:61`), including `status-probe`, `ext-trial-pool-v3`, and `CacheDeep-Extension`.
- **Fix:** Add a token-id deny list enforced by the routing proxy, which already resolves bearers in `/opt/cachedeep/routing-proxy/lib/newapi-identity.js`. Show model limits and IP limits. For service tokens, either reveal the key once to the owner with `api_key:reveal` or remove creation. Confirm toggles and protect named infrastructure tokens.

#### 10. Login and session hardening

- **Gap:**
  - The console shares the `cachedeep.com` origin with the customer site, whose CSP allows `unsafe-inline`, `unsafe-eval`, and third-party scripts (`/opt/cachedeep/caddy/Caddyfile:52`). A script on that origin can read `/admin/api/session` and its CSRF token.
  - TOTP is optional. Replacing or disabling TOTP needs only the password (`admin-console/src/auth.js:245-261`). TOTP secrets are stored in plaintext (`admin-console/src/store.js:38-39`).
  - The 60-second badge poll keeps a visible tab's session alive past the idle timeout (`admin-console/public/assets/app.js:71-75`, `145`; `admin-console/src/auth.js:214`).
  - Login throttling is in memory and resets on restart (`admin-console/src/auth.js:107-123`).
  - `updateOperator` saves role changes before validating a new password (`admin-console/src/auth.js:154-161`).
- **Fix:** Serve the console from a separate hostname such as `admin.cachedeep.com`, or at least require TOTP for owner and operator. Require a current TOTP code to replace or disable TOTP, and encrypt TOTP secrets with a key from the env file. Exclude background polls from idle refresh. Persist throttling. Validate the password before writing operator changes.

#### 11. Campaigns can surprise operators

- **Gap:**
  - Creating a campaign schedules it immediately, even in read-only mode, so it starts as soon as writes are enabled (`admin-console/src/campaigns.js:32-36`, `142-170`).
  - Operators can start, end, or delete an owner-created pricing campaign (`admin-console/src/app.js:445-451`).
  - A failed start stays `active` with partial effects, and a failed auto-end retries every 30 seconds without an alert (`admin-console/src/campaigns.js:72-92`, `145-153`).
  - `create`, `update`, and `remove` bypass the serial queue, so a concurrent start or end can overwrite them.
  - Ending a campaign overwrites manual edits made during it. Every campaign publishes its name as the public `active_campaign` badge.
- **Fix:** Add a `draft` state and an explicit schedule action. Apply `guardCampaign` to start, end, and delete. Roll back failed starts, back off and alert on failed ends, serialize all mutations, restore only values still equal to the campaign's, and make the public badge optional.

#### 12. Monitoring and alerts miss important failures

- **Gap:** `scan()` only alerts on critical account alerts and unreachable services (`admin-console/src/app.js:475-491`). It ignores probe down or stale, error rate, latency, host disk and memory, self-heal or reaper activity, payment settlement recovery, and auto-disabled channels that are not linked to an account.
  - Failed or held emails still consume the 12-hour cooldown (`admin-console/src/notify.js:32-41`).
  - The network page does not auto-refresh. `odLimit` is computed but never shown (`admin-console/src/network.js:213`), and the old OD concurrency detector is gone (`/opt/cachedeep/opcpay-sidecar/lib/admin-detectors.js`).
  - The edge probe treats any status below 500 as healthy (`admin-console/src/network.js:127`).
  - Self-heal and reaper are raw log tails, and self-heal does not watch `cachedeep-admin` (`/opt/cachedeep/bin/self-heal.sh`).
- **Fix:** Add rules for those conditions with recovery notices. Only start cooldown after a successful or inbox-only delivery. Refresh the network page while visible, show inflight against the pool concurrency, accept only the expected edge status, parse self-heal and reaper events, and add `cachedeep-admin` to self-heal.

#### 13. Customers can be moved into groups with no channels

- **Gap:** `updateUser` accepts any `GroupRatio` key (`admin-console/src/actions.js:122-138`). Live `standard` and `promo` have no channels, and a newly created group has none either (`admin-console/src/actions.js:154-161`). The customer dialog opened from logs or orders also lacks the group list (`admin-console/public/assets/pages/customers.js:7-21`).
- **Fix:** Only offer groups served by an active channel for every published model, and attach new groups to channels when creating them. Return the group list from `GET /customers/:id`.

### Medium priority

#### 14. Customer notifications are absent

- **Gap:** Notifications are operator alerts only (`admin-console/src/notify.js`). The old admin's notification stub targeted all customers, one user, or a group. The new page does not mark that as unfinished.
- **Fix:** Add customer email through Resend with audience selection, a preview, an idempotency key, and owner approval for broadcasts, or label it unfinished.

#### 15. Secret handling and container isolation

- **Gap:** The container runs as root with host networking (`admin-console/Dockerfile`, `admin-console/docker-compose.yml`). It loads the shared `newapi-admin.env` and falls back to that token (`admin-console/src/config.js:72`). `redact` misses `nap_` and `re_` tokens (`admin-console/src/util.js:94-99`). Audit scrubbing stops at depth 4 and stores only the request body (`admin-console/src/store.js:5-19`, `admin-console/src/app.js:580-583`). Viewers see full promo and signup-invite codes (`admin-console/src/app.js:417-419`). The CLI echoes passwords (`admin-console/bin/operator.js:17-26`).
- **Fix:** Run as a non-root user with read access to the mounted directories, drop capabilities, and load only the dedicated token. Extend redaction, drop over-deep audit values, record before and after values, mask all codes for viewers, and disable terminal echo.

#### 16. Remaining New API operations an operator may need

- **Gap:** No customer creation, deletion, password reset, or 2FA reset; no absolute quota override; no log export or aggregate stats; no New API audit log; no registration switch; no model catalog or pricing-issue view.
- **Fix:** Add owner-only versions of the ones CacheDeep uses, reusing the step-up approach from item 3. Add CSV export for logs and orders and show `ip`, `token_id`, and `upstream_request_id` in log details (`admin-console/src/ledger.js:251-292`).

#### 17. Old admin parity gaps

- **Gap:** Missing per-customer Flash/Eco split, per-request cache-hit price, month-to-date finance, pack mix, related-order links, promo labels (`label`, `label_en`), invite tiers and legacy fields, free-card billing run, the provider cost helper, and payment-service health from `/api/pay/admin/status`.
- **Fix:** Add these to `admin-console/src/app.js:231-260`, `admin-console/src/ledger.js:251-292`, `admin-console/src/finance.js`, `admin-console/src/actions.js:176-195`, and `admin-console/src/app.js:459-466`. Surface `/api/pay/admin/status` on the network page.

#### 18. PR #46 compatibility

- **Gap:** Both PRs merge cleanly with #48. PR #46's `-1214` mapping is already live and survives channel edits. Remaining issues: a channel created without a template loses that mapping; the console classifies Eco only by the `-eco` suffix while PR #46 uses `includes("-eco")` (`admin-console/src/ledger.js:197`, `215`, `264`, `273`); and PR #46's scrub trigger rewrites any `%-eco%` or `%-1214` log model to Flash.
- **Fix:** Default OpenDesign channels to the `-1214` mapping, align Eco detection, and reject reserved ids in the model registry.

### Lower priority

#### 19. Operational polish

- Abandoned payment intents count as pending forever (`admin-console/src/finance.js:173-195`). Expire them after a set age.
- The holiday calendar in `/opt/cachedeep/config/pricing.json` covers only 2026. Add a holiday editor and an alert before the year ends.
- `estimate` scans all channels' logs for each account (`admin-console/src/upstream.js:124`), and route-mix files are reread whole (`admin-console/src/network.js:66-91`). Cache per window and read incrementally.
- `PACKS` is hardcoded (`admin-console/src/config.js:35-41`). Read packs from the sidecar.
- Remove the unused `innerHTML` branch in `admin-console/public/assets/ui.js:13`.
- `/healthz` does not check the ledger (`admin-console/src/app.js:544`). Add a readiness check.
- Screenshot reading spends the status-probe key (`admin-console/src/config.js:75`). Give it its own key.

## SQLite mount safety

This part is sound. `admin-console/docker-compose.yml` mounts the New API data directory read-only and the console data directory read-write. There are no file bind mounts for the database, WAL, or SHM. `admin-console/src/ledger.js:17-48` opens the ledger read-only, reopens it when the inode changes, and uses the immutable fallback only when no WAL exists. The only file bind mounts are the two log files. If either log is missing, Docker creates a directory at that path, so move those logs into a mounted directory.

## Capability comparison

| Area | Old CacheDeep Admin | Stock New API | New console |
| --- | --- | --- | --- |
| Login | Customer console session | New API session | Separate login and roles |
| Customers | List, edit, credit, debit, status | Full user admin | Mostly covered; status needs New API proof |
| Tokens | None | Own tokens only | View-only for customers |
| Channels and keys | None | Full | Create, edit, toggle, test |
| Upstream pools | One legacy provider list | None | Bookkeeping pools and snapshots |
| Models | None | Ratios and catalog | Draft registry only |
| Routing | View detectors | Channel priority | Channel priority only |
| Finance and orders | Orders, MTD, related orders | New API top-ups | Revenue, fees, cost, profit |
| Refunds | None | None | Manual console record |
| Pricing and promos | Price, cache promo, welcome, labels | Group and model ratios | Covered except labels |
| Campaigns | Stub | None | Scheduled campaigns |
| Notifications | Customer stub | None | Operator alerts |
| Codes and invites | Covered | Redemptions | Covered; fewer invite fields |
| Monitoring | Detectors and route mix | Logs and stats | Latency, probes, services, logs |
| Passes (PR #47) | Added in PR #47 | None | Missing |

## What already works well

- Separate operator accounts, hashed sessions, CSRF checks, and a strict console CSP.
- Live writes are off by default through `CD_ADMIN_WRITES`.
- Channel edits preserve the existing `-1214` mapping, and manual disables are not revived by the reaper.
- The customer console, payment, and `/v1` contracts are untouched by the cutover itself.
