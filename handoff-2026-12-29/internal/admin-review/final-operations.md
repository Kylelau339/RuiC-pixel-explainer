---
cursor:
  subagentId: "bc-4d7479f5-7969-5de3-a726-f35bd12c5215"
---

# Final operations review of PR #48

PR #48 at `2ff6714`, stacked on PR #49 at `f6e01a8`. Read-only review against [recheck-operations.md](recheck-operations.md) and the live VPS. The admin console (40), routing proxy (20), and sidecar console-models tests pass.

## Status of recheck-operations.md

| # | Earlier blocker | Status |
|---|---|---|
| 1 | Sidecar deploy overwrites live behavior | Fixed. Step 5 names files and keeps live `package.json`, `Dockerfile`, and compose. The 60-second probe interval is in `opcpay-sidecar/server.js:4028`, and the systemd reaper timer now logs to the shared file. The new Kimi cross-reference in step 5 is broken (finding 1). |
| 2 | Conflict with PR #49 | Fixed. #48 is rebased on #49. Kimi stays on `cd-kimi-<id>` clones, the sidecar is the only Kimi pricing writer, and clone usage, quota, status, and key changes follow the source account. |
| 3 | Single-model channel detach | Fixed for detach and membership. The new takeover guard now blocks creating such a channel (finding 2). |
| 4 | Flat pricing and rollback | Fixed in code. The sidecar owns flat and cache pricing. The rollback command cannot run on the VPS (finding 3). |
| 5 | Refund and GroupRatio fallback | Fixed. An unreachable `console-ops` fails the action, and local refunds check `refunds.json`. |
| 6 | Conflicts with PR #46 and PR #47 | Still open (finding 4). |

## Findings, ranked by impact

### 1. Following step 5 while Kimi is not live breaks the sidecar and routing proxy

`admin-console/README.md:62` says to follow `docs/kimi-public-model.md` with this branch's files. Kimi is not live on the VPS, so this is the path an operator would take.

- `docs/kimi-public-model.md:41` copies `pricing.js` and `site-config.js`, which now import `console-models.js` (`opcpay-sidecar/lib/pricing.js:21`, `opcpay-sidecar/lib/site-config.js:8`).
- `docs/kimi-public-model.md:43` copies `server.js` and `kimi.js`. `server.js` needs `runtime.js` and the new exports of `newapi-identity.js` (`internal/routing-proxy/server.js:57-59`).

Replaying both steps on copies of the live files fails with `ERR_MODULE_NOT_FOUND` in each service. The backup in `admin-console/README.md:63-68` also comes after that instruction.

**Fix:** Replace the cross-reference with one ordered deploy list that includes `console-models.js`, `cn-holidays.js`, `runtime.js`, and `newapi-identity.js`, and take the backup first. Check that each service starts before moving on.

### 2. A new model cannot be launched on its own channel

`guardForeign` (`admin-console/src/models.js:227-232`) rejects a model that any channel already lists. A new provider pool needs a channel, and `createChannel` (`admin-console/src/actions.js:209-235`) requires at least one model. Listing the new model there makes its test fail with `model_attached`. Listing DeepSeek instead either fails the channel test or routes DeepSeek traffic to the wrong provider. The dedicated-channel test only works because it seeds `model_staged` by hand (`admin-console/test/console.test.js:380`).

**Fix:** When a channel is created with a model that is already a console draft, record it in `model_staged`, keep the channel disabled, and hide the model on the gateway. Alternatively, let the owner explicitly adopt a channel the console created.

### 3. The rollback command fails on the VPS

`admin-console/README.md:89` uses `jq`, which is not installed on the VPS. The command also fails when `config.json` has never been written. Python 3 is available.

**Fix:** Use `python3` or ship a small script that skips a missing file and preserves owner and mode.

### 4. PR #46 and PR #47 still conflict

Most conflicts come from PR #49. #48 adds conflicts with #47 in `opcpay-sidecar/server.js` and `internal/routing-proxy/test/no-debug-leak.test.mjs`. Deploying #47's `opcpay-sidecar/server.js` or `internal/routing-proxy/server.js` after this release would remove the console routes and runtime config.

**Fix:** Resolve these before either PR is deployed, and state the required order in `admin-console/README.md:62`.

### 5. Reusable signup invite codes bypass the operator spend cap

`admin-console/src/app.js:766-769` charges one use of a signup invite against the operator cap. The sidecar grants that amount to every signup that uses the code, with no usage limit (`opcpay-sidecar/lib/signup-invite.js:96-102`, `opcpay-sidecar/server.js:1669-1673`).

**Fix:** Make signup invites owner-only, or add a usage limit and charge the full amount.

### 6. Operators can change upstream mapping and billing groups

- `admin-console/src/app.js:313` leaves out `mapping`, and it ignores empty strings for `setting`, `settings`, `paramOverride`, and `headerOverride`. The UI hides mapping from operators (`admin-console/public/assets/pages/upstream.js:240`), but the API accepts it.
- Operators can edit a pool's channel template, including its upstream URL (`admin-console/src/app.js:275-280`, `admin-console/src/upstream.js:371`). The next channel an owner creates from that pool sends its key there. `poolSnap` does not record the template (`admin-console/src/app.js:273`).
- Operators can move a customer into any served group, such as `pentest` at 0.25 or a membership tier (`admin-console/src/app.js:458`, `admin-console/src/actions.js:328-329`), although tier assignment is owner-only (`admin-console/src/app.js:463`).
- Operators can turn off all alert email (`admin-console/src/app.js:791`).

**Fix:** Treat any present sensitive key, including `mapping`, as owner-only. Restrict pool templates, customer group changes, and alert rules to owners, and audit the template.

### 7. Token billing groups can disable a customer's key

The token form offers every served group (`admin-console/src/app.js:641`, `admin-console/src/actions.js:550-554`). New API refuses a token whose group is not in the customer's usable groups. Live uses the default `default` and `vip`, so `pentest`, `svip`, or a tier group makes that key fail with 403. `updateUser` also leaves tokens pinned to the old group (`admin-console/src/actions.js:325-341`).

**Fix:** Offer only groups usable by that customer, validate on save, and unpin tokens when the customer's group changes.

### 8. Gateway deny and model restrictions read credentials and bodies differently from New API

`clientAuth` (`internal/routing-proxy/server.js:378`) picks the credential in a different order from New API's `TokenAuth`, and the deny check (`internal/routing-proxy/server.js:2447-2455`) fails open when the ledger cannot be read. Model blocking (`internal/routing-proxy/server.js:386-392, 2616, 2649-2658`) reads only the exact `model` field of a JSON body.

**Fix:** Resolve the credential exactly as New API does for each path, and normalize the model field the way New API decodes it. Treat the deny list as a secondary control and prefer disabling the token in the ledger.

### 9. Membership pricing still depends on the console

Tier ratios are recomputed only by the console's 60-second job (`admin-console/src/membership.js:179-189, 262-268`). While the console is stopped or read-only, members keep the previous window's ratio. Rollback step 1 (`admin-console/README.md:82`) assumes the console is usable, and `setEnabled` reports per-customer failures only in `lastSync.errors` (`admin-console/src/membership.js:237-244`).

**Fix:** Move tier ratio alignment into the sidecar's pricing sync, as was done for models. Document a manual rollback for when the console cannot start, and require an empty `errors` list before stopping it.

### 10. Refunds can be retried after an uncertain Stripe result

Only `StripeConnectionError` is treated as uncertain (`opcpay-sidecar/lib/refunds.js:79`). A Stripe 5xx cancels the record (`opcpay-sidecar/lib/refunds.js:136-138`), and a retry uses a new idempotency key. Refunds left in `processing`, `provider_pending`, or `debiting` after a crash raise no alert (`admin-console/src/app.js:836`).

**Fix:** Treat 5xx and timeout results as `needs_review`, reuse the idempotency key per order, and alert on refunds stuck in an intermediate state.

### 11. Background job failures are invisible

Job errors only reach the container log (`admin-console/src/app.js:999-1000`). A failing `models.reconcile` (`admin-console/src/models.js:399-423`) or `membership.tick` is not shown or alerted, and `PUT /pricing` and `PUT /site` swallow reconcile errors (`admin-console/src/app.js:712, 720`).

**Fix:** Record the last success and error of each job, show them on the settings page, and alert after repeated failures.

### 12. Future models expose their upstream IDs

The proxy scrubs only `-eco` and `-1214` response IDs (`internal/routing-proxy/server.js:510-518, 625-637`), and the log trigger covers only Kimi (`internal/ops/od-channels/ensure-eco-log-scrub-trigger.sql:28`). A future model mapped to another upstream ID shows that ID in responses and in `/api/log/self`.

**Fix:** Pass each published model's upstream ID to the proxy and scrub it, and extend the log trigger to every mapped public model.

### 13. The console shares the customer site's origin

The default cutover serves the console at `cachedeep.com/admin/` (`admin-console/README.md:75`). The live site's CSP allows inline scripts and Google Tag Manager, so any script on that origin can act with an operator's session. A separate host is optional (`admin-console/deploy/caddy-admin-host.caddyfile`).

**Fix:** Make the separate admin host the default cutover.

### 14. Token changes do not require step-up

`admin-console/README.md:5` says API token changes require the operator's two-factor code. None of the token routes use `stepUp` (`admin-console/src/app.js:643-656`). Creating or rotating a key returns a usable secret. The deny route also skips the admin-account check in `tokenRow` (`admin-console/src/app.js:646-654`, `admin-console/src/actions.js:505`).

**Fix:** Require step-up for create, rotate, and delete, and apply `tokenRow` to deny.

### 15. Channel overrides can leak secrets

`setting`, `settings`, and `paramOverride` go to viewers unredacted, and `headerOverride` relies on pattern matching (`admin-console/src/ledger.js:98-101`, `admin-console/src/util.js:94-102`). The audit scrubber does not cover `headerOverride` (`admin-console/src/store.js:6`).

**Fix:** Return these fields only to owners and redact them in the audit log.

### 16. Monitoring and alert gaps

- Kimi outages are missing from the overview attention list (`admin-console/src/app.js:204-224`), and a stale Kimi probe raises no alert (`admin-console/src/app.js:820`).
- The `campaigns` rule is never checked (`admin-console/src/notify.js:3`, `admin-console/src/campaigns.js:155, 182`). The probe rule is labeled as covering degraded service but alerts only on down or stale (`admin-console/src/app.js:819`, `admin-console/public/assets/pages/notifications.js:6`).
- Every account without a known reset time sends a low-confidence email every 12 hours (`admin-console/src/app.js:812`, `admin-console/src/quota.js:342-346`). Keep these in the inbox.
- The reaper's `restarting new-api` line has no timestamp, so it is never notified (`internal/ops/od-channels/od-channel-health-reaper.sh:168`, `admin-console/src/app.js:847`).
- `probes.jsonl` is read only from its last 4 MB (`admin-console/src/network.js:15`). At one sample a minute that is about 16 days of the 30-day view.
- The error-rate alert counts client errors such as `model_not_found`, which were 100 of 127 errors in the last 7 days (`admin-console/src/network.js:143-144`, `admin-console/src/app.js:824`).
- Concurrency uses the first pool's limit of 20 while the gateway caps at 16 (`admin-console/src/network.js:203-211`). Use the lower of the two.
- The console cannot alert on its own outage. Self-heal logs `admin still down` (`internal/ops/host/self-heal.sh:71-72`), and nothing sends that.

### 17. Rollback and recovery are incomplete

- There is no procedure for restoring the shared services from `services.tgz` (`admin-console/README.md:66, 80-91`). Restoring the old sidecar would also hide recorded refunds from customers.
- `admin.db` backups stay on the same disk, and there is no restore procedure (`admin-console/README.md:78`).
- Step 2 does not say that `CD_ADMIN_NEWAPI_USER_ID` must be a root New API user, which `/api/option` requires (`admin-console/README.md:59`).
- Step 6 gives no Caddy validate or reload command (`admin-console/README.md:75`).
- `/var/log/cachedeep` has no log rotation (`admin-console/deploy/prepare-host.sh:31-38`).

### 18. Smaller operational details

- Membership tier groups allow 40 characters, and the sidecar rejects more than 32 (`admin-console/src/membership.js:114-115`, `opcpay-sidecar/server.js:3939`).
- Per-model `maxTokens` does not cover `max_output_tokens` on `/v1/responses` and does nothing when the client omits a limit (`internal/routing-proxy/server.js:444-448, 2619`).
- A broadcast interrupted by a restart stays "sending" forever (`admin-console/src/notify.js:75-88`).
- `routing.write` replaces an unreadable `config.json` with defaults, dropping denied tokens (`admin-console/src/routing.js:26, 57`).
- Publishing succeeds without the sidecar's `model_pricing` support, leaving flat pricing on the console (`admin-console/src/models.js:236, 336`).
- `copyChannel` does not create a Kimi clone, so the next reaper pass creates it and restarts New API (`admin-console/src/actions.js:254-261`).
- One live first-topup bonus order has no `relatedOrderId`, so reversing bonuses skips it (`opcpay-sidecar/lib/refunds.js:111`).
- `/api/ext/trial/revoke` and New API's `/api/user` admin routes remain reachable from the public site after cutover (`admin-console/deploy/caddy-cutover.caddyfile`).
