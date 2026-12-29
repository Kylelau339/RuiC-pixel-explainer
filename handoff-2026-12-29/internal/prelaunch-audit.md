---
cursor:
  subagentId: "bc-eed714f8-53a6-5777-9008-4f5cd33ef619"
---

# CacheDeep pre-launch audit

Audited on 28 Dec 2026 (HKT). Read-only: nothing was deployed, merged, pushed, or changed on the VPS, and no OpenDesign sign-in was started. No secret values are included.

## Verdict

**Do not deploy yet.** The #49 → #48 → #51 stack can go live together once three blockers that already exist on the live service are fixed. I found no blocker introduced by those three PRs themselves.

| Item | Result |
|---|---|
| Rollout blockers | **3** (B1 payment intents, B2 routing-proxy availability, B3 host access) |
| #47 pass card wallet | Does not block the stack. It must not ship in this rollout: it has its own 8 blockers (P1–P8) and needs a hand merge. |
| #46 upstream model 1214 | Does not block. Its routing change is already live and the rest is superseded by #49 and #48. Close it. |

Scope checked: `main` cd7b2fc, #49 f6e01a8, #48 48f15f9, #51 3004d8f, #47 c4663a7, #46 cb783cc. The live VPS was reachable over SSH and was inspected read-only. Repo paths below are relative to `Kylelau339/RuiC-pixel-explainer`; VPS paths are absolute.

Tests run locally, all passing: stack routing proxy (22), stack admin console (81), stack sidecar, #47 routing proxy and sidecar, #46 routing proxy. `npm audit` on the sidecar dependencies was clean. The #51 Docker image was not built, because Docker is unavailable in this environment and the PR author did not build it either.

## Rollout blockers

**B1. A customer can change how much Deep a payment credits.** `opcpay-sidecar/server.js` (`/purchase` line 2755, `/stripe/checkout` line 2511, `/consume` line 2963, `/transaction/query` line 2902) and `opcpay-sidecar/lib/store.js` `settlePaid`.
- `saveIntent` replaces the stored intent. `/purchase` overwrites an unsettled intent's SKU and Deep amount before calling OPCPay. `/stripe/checkout` overwrites the same key with a Stripe pack's amount and rail. `/consume`, which the UI never calls, overwrites any intent, including a settled one.
- OPCPay's `TransactionStatus` carries no SKU or amount, so settlement credits whatever `intent.deep` holds. The credit fence is keyed by rail, so switching rails on the same key can also credit one payment twice.
- Fix: make an intent immutable once created. Reject a reused key whose rail, SKU, or pack differs, as #47's pass purchase does with `sku_mismatch`. Remove `/consume`. Have `/transaction/query` settle only OPCPay intents and always on the OPCPay rail. Include the user id in new credit tags, while still honoring existing tags.

**B2. Unauthenticated clients can exhaust the routing proxy.** `internal/routing-proxy/server.js`.
- `readBody` (line 566) has no size limit, and `requestTimeout`, `headersTimeout`, and `timeout` are all 0 (lines 2902–2904).
- An inflight slot (16 active, 40 queued) is taken before any key check and before the body is read, so slow or keyless requests can occupy every slot.
- A slot leaks when a client disconnects while queued: the slot is granted later, after `close` has already fired. Reproduced locally against both the live proxy and the stack.
- Fix: cap request bodies at Caddy and in the proxy (for example 32 MB for chat, smaller elsewhere); set a header timeout and a body-read timeout while leaving response streaming unbounded; reject requests without a known key before taking a slot; drop queued waiters on disconnect and release immediately if the response is already closed. Add a per-IP connection and concurrency limit.

**B3. The VPS host is open to intrusion.** SSH on port 22 is public with `permitrootlogin yes` and `passwordauthentication yes`, root has a password, and thousands of failed password attempts arrive each day. There is no host input firewall and no fail2ban.
- Fix: key-only SSH with `PermitRootLogin prohibit-password`, `PasswordAuthentication no`, and `X11Forwarding no`; a default-deny host firewall allowing only 22, 80, and 443; fail2ban or equivalent. Confirm key access in a second session before closing the first.

## Should-fix

### Live host and edge

- **S1. World-writable service files.** `/opt/cachedeep/new-api/` and its `docker-compose.yml`, `/opt/cachedeep/routing-proxy/`, `/opt/cachedeep/routing-proxy/lib`, `/opt/cachedeep/opcpay-sidecar/lib`, both Dockerfiles, and 41 files in the live frontend are writable by any local user. Several are owned by uid 1000, which has no account. This matters more once the uid-8795 console runs on the host network. Fix: `chown root:root` and remove group and other write.
- **S2. Readable databases and payment data.** `one-api.db`, its WAL files, and every DB backup are 0644 and contain upstream keys and customer tokens. Most sidecar data files are 0644. Fix: 0640 with the console group after `prepare-host.sh`, and 0700 for `/opt/cachedeep/backups`.
- **S3. No scheduled or off-host backup.** Backups are manual and on the same disk (2.4 GB). Fix: nightly SQLite backup plus sidecar data, config, console data, and secrets to off-host encrypted storage, with retention.
- **S4. Container hardening.** All live containers run as root with no pids limit. Caddy has no memory limit. Docker json-file logs are unrotated (about 173 MB) and New API logs are 229 MB. New API runs `:latest`. Fix: non-root users, `pids_limit`, `no-new-privileges`, a Caddy memory limit, log rotation, and a pinned New API digest.
- **S5. Caddy admin API.** `127.0.0.1:2019` answers without authentication to any host-network process, including the new console. Fix: move it to a unix socket.
- **S6. LLMNR.** systemd-resolved listens on 5355 on all interfaces. Fix: `LLMNR=no`.
- **S7. Origin exposure.** `api.cachedeep.com` points straight at the origin, and the origin also serves `cachedeep.com` directly, so Cloudflare protection can be bypassed. Fix: proxy the API through Cloudflare or a DDoS-filtering provider, and accept web traffic only from that provider's ranges.
- **S8. Spoofable client IP on `/v1*`.** The `/v1*` block does not import `cd_upstream_client_ip`. No token currently uses an IP allowlist. Fix: import the snippet there.
- **S9. Edge limits.** Caddy has no `request_body max_size`, no server timeouts, and no rate limiting. Fix: per-route body limits, `read_header` and `read_body` timeouts, and per-IP rate limits at the CDN or with a Caddy rate-limit build.
- **S10. Internal model ids leak to customers.** `logs.other.upstream_model_name` and `response_model` expose `deepseek-v4.1-flash-1214` and `deepseek-v4.1-flash-eco` on `/api/log/self` (801 of 802 recent logs). The `x-cd-upstream-model` response header exposes the eco ability. Fix: extend the `admin_info.cd_upstream_model` trigger to DeepSeek logs and backfill, and drop that header and `x-cd-route-pool` from responses.
- **S11. New API admin hygiene.** Root user 3 has no 2FA, and no user has 2FA enabled. Disabled admins 175 and 176 remain. Stale enabled root tokens `sas` (unlimited), `api212-longstream`, and `api235b-smoke-*` remain. The status probe uses an unlimited root token. Fix: enable 2FA, remove the stale accounts and tokens, and give the probe a capped token on a dedicated user.
- **S12. Pentest group still active.** User 77 has been in `pentest` since 27 Nov with a 10,000/min limit. Fix: move the user back to `default` and remove the group.
- **S13. Customer session exposure.** The customer session lives in `localStorage` and the CSP allows `unsafe-inline` and `unsafe-eval`. Fix: tighten the CSP with nonces or hashes.
- **S14. Frontend leftovers.** `/opt/cachedeep/frontend-live/` serves `*.bak-*` files, `API*.txt` markers, and a stale `/console.html`. Fix: delete the leftovers and redirect `/console.html` to `/console/`.
- **S15. Sidecar runtime.** The sidecar runs Node 20.20.2, which is past end of life, and installs dependencies with `npm install` and no lockfile. Fix: Node 22.13+ and `npm ci` with a committed lockfile.

### Sidecar and payments

- **S16. Unbounded sidecar bodies.** `readJson` and `readRawBody` have no limit. Fix: 64 KB for JSON and 1 MB for webhooks.
- **S17. Expensive public routes.** `/api/status-history` reads and parses the whole 1.9 MB `probes.jsonl` on every request, and the file grows without limit. `/api/pay/product` and `/api/pay/capabilities` call OPCPay for anonymous callers. Fix: cache these responses, prune probe history, and rate-limit them.
- **S18. Extension trial.** Anonymous devices get 1 Deep each, 5 claims per IP per day, with no global daily cap. The pool token holds about 20 USD. Fix: add a global daily cap and require a captcha.
- **S19. Captcha choice.** Any caller can choose the weaker slide puzzle through `captcha_kind`. Fix: decide the captcha kind on the server.
- **S20. Payment follow-ups.** `callback_url` is unvalidated, `POLL_MIN_MS` is not enforced, and Stripe handles only `checkout.session.completed`. Fix: allowlist the callback origin, throttle polling, and handle `checkout.session.async_payment_succeeded`.
- **S21. Legacy admin token.** The shared `CD_PAY_ADMIN_TOKEN` and `CD_SITE_ADMIN_TOKEN` still work on the sidecar. Fix: remove them after cutover.

### #49 Kimi K3.2 Flash

Claimed behavior holds on `/v1/chat/completions`: routing, public-id scrubbing, parameter shaping, pricing sync, and the separate status probe. `/v1/responses` and `/v1/completions` refuse Kimi with `unsupported_endpoint`. Upstream lists `kimi-k3.2-flash-eco` on all five channels.

- **S22. Other relay endpoints bypass the gateway rules.** Only chat, completions, and responses are gated. `/v1/messages`, `/v1/responses/compact`, `/v1/embeddings`, `/v1beta/models/…`, and `/v1/models/…:generateContent` skip the inflight cap, internal-model rejection, and Kimi shaping. Compressed bodies and case-variant `model` keys also bypass the checks when no runtime models are published, including the hidden-model block for staged or withdrawn models. Fix: allowlist the supported relay paths, reject compressed request bodies, and strip case-variant keys on every path.
- **S23. Kimi output limit is incomplete.** No default is set when `max_tokens` is absent, and case-variant keys are ignored. Fix: default to 32,000 and normalize key case.
- **S24. Clone sync ignores source state.** `enable-kimi-model.py --sync` does not follow a source that is disabled or deleted outside the console. Fix: disable orphaned clones and clones of disabled sources.
- **S25. Status probe noise.** A degraded Kimi sample alerts as an outage and is rechecked every minute. On an older proxy the skipped probe is still recorded as down and alerts. Fix: alert only on consecutive down samples and skip recording on a legacy gateway.

### #48 admin console

Claimed behavior holds. Auth uses scrypt, 12+ character passwords, hashed session tokens, a 12-hour session with 2-hour idle expiry, an HttpOnly Secure SameSite=Strict cookie, CSRF and origin checks, mandatory TOTP for operator and owner with replay protection, step-up on sensitive actions, and audited actions. There are no default credentials. Console-only sidecar routes require the sidecar token and refuse forwarded requests.

- **S26. Channel URL changes lack step-up.** An owner session can change `baseUrl` to any http(s) host without re-verification, which can send the stored upstream key elsewhere or reach internal hosts. Fix: require step-up and https, and allowlist upstream hosts.
- **S27. Login throttling and TOTP reuse.** The throttle and the operator row are read before the async password hash, so parallel attempts can exceed the limit and reuse one TOTP code. Per-username lockout also lets anyone lock out an operator. Fix: count attempts before hashing, consume the TOTP step with a conditional update, cap concurrent logins, and throttle by username plus IP. Put the admin host behind Cloudflare Access or an IP allowlist.
- **S28. Operators can edit service-user tokens.** Operators can raise quota on or enable tokens owned by the root service user. Fix: require owner for those tokens.
- **S29. Redemption codes stored in plaintext.** The idempotency table keeps created codes for 7 days. Fix: do not persist code values in stored results.
- **S30. Cutover leaves admin log routes.** `/api/log/` on `api.cachedeep.com` and `/api/log/*` and `/api/data/*` on `cachedeep.com` stay reachable. Fix: allow only the `self` and `token` variants and remove the `/api/log/` fallback in `console-api.js`.
- **S31. Console host access.** The console has read-write access to the New API database directory and uses host networking. Root `self-heal.sh` touches `.down-alerted` inside the console-owned data directory. Fix: keep that stamp in a root-owned directory and consider a dedicated bridge network.
- **S32. Deny list fails open.** If the proxy cannot read the database, denied tokens pass. Fix: disable the token in New API as well, or fail closed while a deny list exists.

- **S35. Viewers can read promo codes.** `/orders` masks only `reference`, while `note` still holds the code. `/customers/:id` returns `orders[].reference`, `note`, and `credits[].key` unmasked. Fix: mask codes on every endpoint for viewers.
- **S36. Operator permissions wider than intended.** Operators can delete signup invites, change a channel's groups, priority, and weight, and override an archived model's cost history by reusing its name. A model test writes live pricing. Fix: make these owner-only and keep archived cost history.
- **S37. Refund handling.** Updating a refund needs no step-up, a corrupt `refunds.json` reads as empty and is overwritten, and `lib/refunds.js` has no tests. Fix: add step-up, fail on parse errors, and add tests.
- **S38. The pre-cutover tunnel check will not work in a browser.** The cookie is Secure and `cachedeep.com` sends HSTS with `includeSubDomains`. Fix: document an HTTPS check.

### #51 OpenDesign live quota

Claimed behavior holds against fixtures. The feature is off by default. Credentials use AES-256-GCM with a key derived from `CD_ADMIN_SECRET_KEY`, are bound to the profile name, and are decrypted only in tmpfs. Vela runs with a clean environment. Connecting requires owner and step-up. Reads are paced and back off.

- **S33. Build the image before rollout.** Build it in staging or on the VPS before the cutover window.
- **S34. Store less credential material.** The whole Vela config is stored, including the runtime key, which `funding-check` does not need. Fix: drop unused keys and allowlist the activation URL host. Disconnect already attempts a best-effort Vela logout.

## Notes

- Fixed `GroupRatio` groups see Kimi double off-peak. Only the pentest user is affected today.
- `enable-kimi-model.py --apply` writes ratios while New API and the sidecar run. Apply it right after a sidecar sync and restart New API immediately.
- The proxy identity cache and the sidecar rate-limit map only prune expired entries. `decodeBody` allows 128 MB of decompressed output synchronously.
- The pay session cookie lasts 14 days and cannot be revoked. A malformed cookie makes `readCookies` throw.
- `/api/status-history/job` is public. Turnstile falls back to a mock if its secret is unset; it is set live.
- `fetchSelfAsUser` has no timeout, and welcome credit falls back to the header user id if `/self` returns no id.
- The announcement link accepts `//host`.
- If `CD_ADMIN_SECRET_KEY` is unset, TOTP secrets use a key file in the data directory. Set it before creating operators.
- A deleted customer stays in membership `managed`, so `console-tiers.json` is not cleared after membership is turned off.
- Cancelling an OpenDesign login during `saving` can still store the credential, and a profile can be reattached while `forget()` is removing it. Interrupting `bin/od-quota.js check`, `workspace`, or `remove` leaves a decrypted copy in tmpfs until the next startup sweep.
- `/api/user/inbox` from `inbox-badge.js` is not served today and stays unavailable after cutover.
- `i18n.js` keeps old cache-bust versions in `console-app.js` and `overlay.js`, so new strings can lag up to 5 minutes.
- The reaper runs from both cron and a systemd timer. A lock prevents overlap.
- Stale `.bak` secret files remain in `/opt/cachedeep/secrets`, and `k.txt` in sidecar data matches no token.
- Route-mix logs have accumulated daily since 16 Nov (25 MB).

## #46 upstream model id 1214

**Already live and superseded. Not needed.**
- Live channels 1, 2, 4, 5, and 6 already map both DeepSeek abilities to `deepseek-v4.1-flash-1214`, and the live proxy already scrubs `-1214`.
- #49 carries that scrubbing. #48's reaper probes with each channel's `model_mapping`, which covers #46's reaper change. New channels inherit the mapping from the template channel.
- #46's log trigger only rewrites `logs.model_name`, so it does not fix the S10 exposure.
- Merging it would conflict with the stack in 12 files, add DeepSeek mappings to Kimi clones, and widen `-eco` matching in ways that can misclassify Kimi.
- Upstream now lists `deepseek-v4.1-flash-eco` and `-eco-1214` again. I did not test completions on them.

## #47 pass card wallet

The PR description itself says not to merge or deploy from this PR. Keep it out of this rollout.

### Blockers for #47

- **P1. The sidecar will not start.** `pass-token-identity.js` imports `node:sqlite`, which live Node 20.20.2 lacks. The sidecar also has no database mount, so billing-mode saves would fail with `token_not_owned`. #47's `package.json` and lockfile omit `stripe`.
- **P2. Admission never answers.** `pass-internal.js` treats `req.destroyed` as a disconnect, and that is always true after the body is read. Verified over HTTP. Fix: watch `res` for an early close.
- **P3. Fallback takes down all traffic.** If the sidecar is unreachable and `pass-billing-modes.json` is missing, every keyed request gets 503. That file only appears after someone sets a billing mode. With the file present, a hung sidecar adds up to 12 seconds per request and `auto` pass users are charged Deep. Fix: gate admission behind an enable flag, create the file at startup, fail open for keys not known to be `pass_only`, and add a circuit breaker.
- **P4. Wallet settlement stalls.** Holds are matched on `hold.model`. The eco model is `deepseek-v4.1-flash-eco`, but the live trigger rewrites logs to `deepseek-v4.1-flash`, so those refunds stay `consume_log_pending` and block further pass use. Failed upstream requests also wait for a log that never comes, zero-quota logs never match, and an estimated hold can claim a later PAYG log. Fix: match on request id and the public model, and release holds for failed requests.
- **P5. Temporary quota can leak or be spent elsewhere.** `preparePassWallet` credits up to the plan hard cap (25 USD) before saving the hold. That quota can be spent through `/v1beta` and through keys sent in `x-api-key`, `x-goog-api-key`, `?key=`, or with a dash suffix, which also bypass `pass_only`. Hold debits have no receipt, so a crash can repeat one. Fix: persist the hold first, record debit receipts, cover every relay path, and resolve keys with `requestTokenKey`.
- **P6. Streaming is far too slow.** Pacing counts the whole serialized SSE event, so 20 tokens at 60 tokens/s took 5.4 seconds. Fix: pace on the content text only.

- **P7. Legacy redeem bypasses card rules.** The unused `/api/pay/pass/redeem` skips the refund check and can deliver a second window for an already activated card's sale on retry. Fix: remove it.
- **P8. Aborted requests leak capacity.** A disconnect during admission leaks an inflight slot and the lease, and a leaked PAYG lease blocks that user's pass use for up to 24 hours. Fix: attach cleanup before awaiting.

### Should-fix for #47

- A failed settle is not retried and leaves the hold open for 24 hours. A sidecar restart mid-request closes the hold without a refund.
- Usage metering misses `response.usage` in Responses streams and ignores reasoning, tool calls, and several input fields.
- The UI shows a legacy 200-request cap that `/v1` does not enforce.
- Free-card rebates can stack on usage the pass already refunded.
- Console refreshes repeatedly query OPCPay for pending intents.
- Pass ledgers are never pruned and are fully read per request.
- Inflight reporting now uses `total`, while detectors and the console read `active`.
- Admin grants start immediately even when a card is running.
- Corrupt pass ledgers read as empty, and raw OPCPay error bodies reach clients.
- `meterUserPass` can overwrite a concurrent pause or extend.
- `settlePassRequest` reads `planId` while the proxy sends `plan_id`.
- The pool reads 7 days of logs every 5 seconds during admission and blocks passes above 50,000 logs. The 74-credit budget is one shared number across five accounts.
- Every PAYG admission goes through one global wallet lock.
- `/v1/responses` streams get `stream_options.include_usage`.
- Limited tokens may not have enough `remain_quota` for pass use.
- The eco multiplier of 0.27 undercounts cost while eco traffic is served by 1214.
- `x-cd-prefer-pool` has no consumer, and the internal secret comparison is not constant-time.
- `/pass/plans`, `/pass/product`, and `/pass/capabilities` are unauthenticated.

### Hand merge onto the stack

Rebase #47 onto #51. Ten files conflict.

| File | Resolution |
|---|---|
| `internal/cachedeep-web/public/console.html` | One new cache-bust version for `overlay.js` and `console-app.js`; keep the `pass-cards.css` link. |
| `volt/i18n.js`, `volt/overlay.js` | Same new version for `dictionaries.js`. |
| `internal/routing-proxy/package.json` | Run the Kimi, runtime, and both pass tests. Give the Kimi and runtime tests the pass test environment. |
| `internal/routing-proxy/test/no-debug-leak.test.mjs` | Keep `CD_ROUTING_RUNTIME_PATH` and both pass variables. |
| `opcpay-sidecar/package.json` | Keep `opcpay` and `stripe`, combine the test lists, set engines to `>=22.13`, and regenerate the lockfile with `stripe`. |
| `opcpay-sidecar/server.js` | Filter pass orders and still mark fully refunded orders. Start pass recovery and wallet reconciliation, and keep `startStatusHistoryJob(Number(process.env.CD_STATUS_PROBE_INTERVAL_MS \|\| 60000))`. |
| `opcpay-sidecar/lib/providers.js` | Import `isKimiLog` and `readPassEngineConfig`; keep `kimiMultiplier` beside the engine's flash and eco multipliers. |
| `opcpay-sidecar/lib/route-mix.js` | Keep the Kimi bucket inside the shared-pool accounting and use the shared totals. Make `codingCreditsFromLog` and `pass-cost.js` `multiplierForModel` use the Kimi multiplier. |
| `internal/routing-proxy/server.js` | See below. |

In `internal/routing-proxy/server.js`:
1. Use `inflightSplit`, and add a setter so `applyRuntime` still updates max inflight, wait time, and queue size.
2. Take the path helpers from `pass-paths.js`, add `/v1beta/models` and `/v1beta/openai/models` to `isModelsList`, and keep `isInternalModel`, `publicForUpstream`, and `isKimiInternalModel`.
3. Give `proxy()` both `publicModel` and `preferPool`, and keep its `{ status, body }` return.
4. Drop the early slot acquisition. Run Kimi refusal and shaping before `admitPass`.
5. Apply `passDecision.model` only to DeepSeek requests. Decide explicitly whether Kimi and published models are covered by passes; until then bill them as PAYG.
6. Settle from the unscrubbed body, then scrub with `scrubModel`.
7. In the non-chat branch, keep #48's decoding, `normalize: false`, `requestBlocked`, runtime aliases and caps, `publicModel.changed`, and `shownModel`. Refuse Kimi on responses and completions before admission. Extend admission to `/v1beta` and keep the `/v1/messages` caps.
8. Resolve identity with `requestTokenKey` on both branches.

Behavior to keep from the stack: Kimi routing and limits, runtime models and settings, the deny list, console-only sidecar routes, refunds, tier pricing, and the status probe interval. Behavior to keep from #47: card wallet, queued activation, refund checks on activation, `sku_mismatch`, pass orders excluded from Deep credits, and the reserved PAYG slots.

`console-app.js`, `dictionaries.js`, and `admin.js` merge cleanly and contain both features. #47's admin UI lives on the old admin page that cutover removes. Add `refund-card` and the card wallet view to the new console, and make order refunds on pass orders refund that card instead of revoking the user's current pass. Apply the open-hold guard to refund debits. In the console pass view, show queued cards as queued, attach actions to the same entitlement #47 uses, pass through `live_options`, exclude hold adjustments from funding, and add labels for `pass_only` and `payg_only`.

Deployment also needs `/opt/cachedeep/secrets/opcpay-pass.env` in the sidecar `env_file`, `CD_PASS_SIDECAR_URL=http://cachedeep-opcpay:8790` on the proxy, a shared `CD_PASS_INTERNAL_SECRET`, proxy access to the pay data directory, a read-only database mount on the sidecar, and the live `console-payments.js` import version carried forward.

## Deploy risks

- **Stack together:** #49, #48, and #51 can ship as one release from #51's head. The file list in `admin-console/README.md` covers every service file that differs from live, and the live-only changes are preserved.
- **Migrations:** Kimi adds clone channels, ratios, and log triggers. The console creates its own `admin.db`. The sidecar adds `refunds.json`, `console-models.json`, `console-tiers.json`, and `cn-holidays.json` as features are used.
- **Bind mounts:** Keep the live compose files. #49's repo copy of the routing compose still has the per-file WAL mounts. The Caddyfile is a single-file mount and must be rewritten in place. `/opt/cachedeep/frontend-live` is a symlink mounted into Caddy, so switching the symlink needs a Caddy restart.
- **Health checks:** Service checks only prove the process answers. Follow each step with a real completion.
- **Self-heal:** It restarts stopped services every 30 seconds. Pause it during maintenance.
- **Backup and rollback gaps:** The README backup omits frontend files, `config/`, and sidecar data. Rollback leaves Kimi clones, triggers, frontend changes, and `enable-kimi-model.py` in place.
- **DNS:** `admin.cachedeep.com` has no record yet.

## Deploy order

1. Fix B1 and B2 on top of the stack and rerun the tests.
2. Apply B3 and the host hardening in S1–S9.
3. Take a full backup: services, scripts, Caddyfile, frontend files, `config/`, sidecar data, and the database. Tag the current service images.
4. Build the #51 console image and start it with `CD_ADMIN_WRITES=0` and `CD_OD_QUOTA=0`. Check it against live data.
5. Pause `cachedeep-self-heal.timer` and the reaper. Deploy scripts, sidecar, Kimi enablement, routing proxy, and `status-history.js` in the README order, with a real DeepSeek and Kimi completion after the proxy.
6. Overlay the frontend and verify `/console/`, `/pricing/`, and `/status/`.
7. Restore self-heal and the reaper.
8. Add DNS for `admin.cachedeep.com`, apply the Caddy cutover, and confirm customer login, tokens, usage, and payments still work.
9. Enable `CD_ADMIN_WRITES=1`.
10. Enable `CD_OD_QUOTA=1` separately and connect one account first.
11. Close #46. Ship #47 later as its own release after the fixes and hand merge.

## Rollback plan

1. Pause self-heal and the reaper.
2. Restore the previous Caddyfile in place and reload Caddy.
3. Undo console-managed state as the README describes: end campaigns, withdraw extra models, turn off tiers, export state, and stop the console with its `disabled` marker.
4. Disable any denied tokens in New API and detach hidden models, since the old proxy ignores the runtime config. Then restore the routing proxy and sidecar from backup, preferably by starting the tagged images. Remove files the release added, including `enable-kimi-model.py`, `lib/kimi.js`, `lib/runtime.js`, and the new sidecar modules.
5. Disable the `cd-kimi-*` channels and their abilities, restore the previous log triggers, and restart New API. Do not restore the whole database unless it is corrupt, because that would discard customer payments and usage.
6. Restore the frontend files and any changed `config/` files.
7. If refunds were recorded, keep `refunds.json` and reconcile them by hand.
8. Resume self-heal and the reaper, then verify a DeepSeek completion, customer login, and payment status.
