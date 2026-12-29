---
cursor:
  subagentId: "bc-4d7479f5-7969-5de3-a726-f35bd12c5215"
---

# Operations recheck: remaining blockers

PR #48 at `356f21b`, rechecked against [operations.md](operations.md), the live VPS (read-only), and PR #49 at `02ba8c1`. Only remaining blockers are listed.

## 1. Deploying `opcpay-sidecar` as written would overwrite live behavior

`admin-console/README.md:57` says to deploy the updated `opcpay-sidecar` without naming files. The repository copy is behind the VPS:

- `opcpay-sidecar/package.json` has no dependencies. The live file declares `opcpay` and `stripe`, and the live Dockerfile runs `npm install --omit=dev`, so replacing it breaks the payment service.
- `opcpay-sidecar/lib/status-history.js` lacks the live completion probe and the down/recovery alert emails.
- `opcpay-sidecar/server.js:4013` calls `startStatusHistoryJob()`, which falls back to 5 minutes. Live passes `CD_STATUS_PROBE_INTERVAL_MS` with a 60-second default.

The routing proxy (`internal/routing-proxy/server.js`, `docker-compose.yml`) preserves live behavior. `internal/ops/host/self-heal.sh` and `internal/ops/od-channels/od-channel-health-reaper.sh` only add to the live scripts. The reaper also runs from `cachedeep-od-reaper.timer`, whose output goes to the journal, so redirecting only the cron entry misses those runs.

**Fix:** Bring the live `package.json`, `lib/status-history.js`, and probe interval into the repository. Replace step 5 with an explicit file list and a backup step, and send the systemd timer's output to `/var/log/cachedeep/od-channel-reaper.log`.

## 2. PR #48 and PR #49 conflict in deployment and design

- **Routing proxy.** `internal/routing-proxy/server.js` and `package.json` have merge conflicts. Deploying #48's proxy after #49 removes Kimi request handling (`lib/kimi.js`), Kimi scrubbing, and the `public_models` health field that #49's Kimi status probe requires (`opcpay-sidecar/lib/status-history.js:98`). Kimi chat requests are rewritten to DeepSeek until the console writes `runtime/config.json` (`internal/routing-proxy/server.js:1434-1436`). Deploying #49's proxy after #48 removes runtime config, and every other published model is rewritten to DeepSeek.
- **Sidecar and reaper.** `opcpay-sidecar/lib/pricing.js` and the reaper merge cleanly in git, but each PR's deploy steps copy whole files. Copying #48's `pricing.js` drops #49's Kimi `ModelRatio` sync, and copying #48's reaper drops `enable-kimi-model.py --sync`. Copying #49's versions drops #48's changes.
- **Channel layout.** #48 attaches Kimi to the source channels (`admin-console/src/models.js:186-208`). #49 uses Kimi-only clones tagged `cd-kimi-<id>` and refuses to apply if a source channel already serves Kimi (`internal/ops/od-channels/enable-kimi-model.py`).
- **Adoption gap.** `adoptExternal` only adopts a `draft` (`admin-console/src/models.js:61-75`). If Kimi was tested in the console first, it stays `testing` or `retired`. Testing or publishing it then strips Kimi from the clones and attaches it to the source channels.
- **Pricing.** If #48 published Kimi, `reconcile` (`admin-console/src/models.js:340-349`) and #49's sidecar both write Kimi's ratios. #48 defaults `cacheFree` to false, while #49 applies cache-hit-free to Kimi, so the two writers alternate. #49 also ties Kimi's price to the DeepSeek peak price, and #48 fixes it at $0.15.
- **Account accounting.** Each account has one `channelId` (`admin-console/src/upstream.js:168-206, 382-386`). If #49 is live before the console first starts, every clone is seeded as a separate paid account. Otherwise clone usage is left out of the source account's quota estimate (`admin-console/src/quota.js`). Disabling or deleting a source channel leaves its clone serving Kimi on the same key, and rotating a key reaches the clone only on the next reaper pass.
- **Upstream id exposure.** Publishing Kimi from #48 alone leaves `kimi-k3.2-flash-eco` in customer-visible `logs.other`, because only #49 installs `cd_scrub_kimi_log_insert`.

**Fix:** Reconcile both PRs in one branch before either is deployed. Pick one Kimi channel layout and one pricing writer. Merge the proxy so runtime models and Kimi handling coexist and `/health` lists `public_models`. Treat `cd-kimi-<id>` clones as part of their source account for quota, cost, status, and key changes. Make `adoptExternal`, `test`, and `publish` refuse to take over a model that is attached outside the console.

## 3. A model on its own channel cannot be detached cleanly

`detach` and `applyLive` can send `models: ""` through `patchChannelLists` (`admin-console/src/models.js:190-218`, `admin-console/src/actions.js:125-144`). New API ignores an empty `models` value but clears `model_mapping`. When a channel serves only that model, testing or unpublishing leaves the model attached without its upstream mapping. After a test the model is also no longer hidden, so `/v1/responses` and `/v1/completions` can reach it with the wrong upstream id.

Membership tiers are attached only to channels that serve DeepSeek (`admin-console/src/membership.js:201`). A dedicated model channel therefore blocks tier assignment through `requireServed`, or leaves members without an externally managed Kimi.

**Fix:** When detaching would empty a channel, disable that channel and keep its mapping. Attach tier groups to every channel that serves `default`, as `attachGroup` does.

## 4. Published models depend on the console process, and rollback breaks them

- Flat-price and cache-hit-free alignment runs only in the console's 60-second job (`admin-console/src/models.js:83-94, 340-349`). While the console is stopped or read-only, a flat-priced model is charged at half or double its price after the next peak/off-peak change.
- Rollback step 5 (`admin-console/README.md:69`) removes `runtime/config.json` while published models stay on their channels. `/v1/models` still lists them, but chat requests for them are served by DeepSeek. Denied tokens are re-enabled, and membership tiers stay frozen at their last ratio.

**Fix:** Move per-model flat pricing and cache-ratio sync into the sidecar's pricing sync. Before rollback, unpublish additional models and disable membership, or keep `models` and `denied_tokens` in the runtime file and reset only `settings`.

## 5. Refunds can still fall back to a second, console-only record

`sidecarFeatures` returns an empty list on any error and caches it for 60 seconds (`admin-console/src/gateway.js:70-78`). `refunds.create` then records a local refund that ignores an existing sidecar refund (`admin-console/src/refunds.js:38-43, 83-85`). A retry after an uncertain sidecar refund can debit the customer again, and a local refund is invisible to customers. `GroupRatio` writes also bypass the sidecar lock during that minute (`admin-console/src/gateway.js:82-89`).

**Fix:** Fail the refund and the `GroupRatio` write when `console-ops` cannot be reached. Use the local path only when the sidecar definitively reports no support, and check `refunds.json` before any local refund.

## 6. PR #46 and PR #47 now conflict with #48

Both merged cleanly at the earlier commit. #48 now conflicts with #46 in `internal/routing-proxy/server.js`, `package.json`, and the reaper, and with #47 in `internal/routing-proxy/server.js`, `package.json`, `test/no-debug-leak.test.mjs`, and `opcpay-sidecar/server.js`.

**Fix:** Resolve these conflicts in the same integration branch before deploying the shared services.
