# CacheDeep admin console

A standalone operator console served at `https://admin.cachedeep.com/admin/`. It has its own login, sessions, roles, audit log, and API under `/admin/api/`. Customer accounts and customer sessions cannot sign in. Owners and operators must use two-factor login. The owner can also start a login with the single authorised email address. The console sends a one-time code through the existing Resend mail path, then requires that owner to set a new password. Later logins still need the existing username, password, and two-factor code. Other email addresses are rejected. The mail never contains a password.

The console reads the New API ledger (`one-api.db`) and the pay sidecar's records. Changes to live systems go through the New API admin API and the sidecar's admin endpoints with a dedicated server-side token. Customer status, deletion, two-factor reset, and API token changes are written directly to the ledger. Customer status, deletion, and two-factor reset, and creating, rotating, or deleting an API token, require the operator to confirm with their own two-factor code. Disabling a token in the ledger is the primary way to stop it. The gateway deny list is a secondary control. The customer console, payment APIs, and `/v1` keep their current behavior.

## Sections

| Page | Covers |
|---|---|
| 總覽 | Service status, items needing attention, revenue, cost, profit, per-model results |
| 上游 | Upstream accounts, tiers and fees, live OpenDesign quota and quota estimates, pools, cost multipliers, channels and failover order |
| 成本與營收 | Revenue, fees, cost, profit, per-model results, customer and internal usage |
| 客戶與會員 | Customers, balances, account actions, membership tiers |
| 訂單 | Payments, grants, refunds, CSV export |
| 通行證 | Pass sales, the card wallet (卡包) with card refunds, entitlements, plan mapping to OPCPay products, and the shared pool budget by account tier. Shown only when the pay sidecar provides passes. Passes stay off until `CD_PASS_ENABLED` is set |
| API 金鑰 | Customer API tokens |
| 模型 | Public models, including Kimi, their sell prices and upstream costs, performance and routing split |
| 價格與優惠 | Sell prices, groups, campaigns, announcements, invites, codes, holidays |
| 速度與網絡 | Availability, latency, errors, gateway settings, retry and rate-limit policy, self-heal events |
| 請求日誌 | Request logs, filters, CSV export |
| 通知 | Alerts, rules, customer email |
| 設定與審計 | Operator accounts, sessions, system status, audit logs |

## Calculations

- Upstream credits = official face value × the multiplier of the upstream model that served the request (`logs.other.upstream_model_name`, or `logs.other.admin_info.cd_upstream_model` for Kimi). Defaults: `deepseek-v4.1-flash-1214` 0.42×, `deepseek-v4.1-flash` 0.5×, `deepseek-v4.1-flash-eco` 0.27×, `kimi-k3.2-flash-eco` 0.42×. An unknown upstream model is flagged and uses 1× or the highest known multiplier, whichever is larger.
- Each `cd-kimi-<id>` clone channel belongs to its source channel's account. Its usage, cost, and exhaustion count toward that account, and disabling, deleting, rekeying, regrouping, or reordering the source channel applies to the clone too.
- Cash cost comes from each account's subscription fee. Credit usage is reported separately. Default monthly fees are Go $7, Plus $14, Pro $70, and Max $140.
- Fee and multiplier changes apply from the time they take effect, so earlier costs stay as reported. Deleting an account, channel, or model keeps the data needed to cost its history.
- Remaining quota is estimated from the account's weekly budget and usage, and calibrated by recorded snapshots. When OpenDesign quota reads are enabled and an account has a fresh reading, the console shows that reading instead and keeps the estimate as the fallback.
- Internal accounts are excluded from customer revenue and reported separately.
- Payment fees = 1% of OPCPay gross and 3.4% of Stripe HKD gross.
- Profit = revenue − payment fees − cost.
- Days follow Hong Kong time. 1 Deep = 0.1 USD.

## OpenDesign quota reads

Off by default. Set `CD_OD_QUOTA=1` in `/opt/cachedeep/secrets/admin-console.env` and run `docker compose up -d --force-recreate`. The normal image already includes OpenDesign's Vela CLI 0.1.15 and the system CA certificates Vela needs for HTTPS, and `docker compose up` creates the `cachedeep-od-quota` volume for credentials.

An owner connects an account from the 上游 page with 連接 OpenDesign, or uses 依序連接剩餘帳號 to walk through every unconnected account in channel order. Starting each login requires the owner's two-factor code. The console shows the OpenDesign link, the code, and a 15-minute countdown, and continues once the login is approved. With one workspace it connects directly. With several, the owner picks one. With none, the login is discarded. Attaching a workspace that another account already uses needs confirmation and leaves a warning on both accounts. Dialog titles include the channel id, because two accounts can share a label.

- Reads use `vela billing funding-check --workspace-id <id> --format json`, the same read behind `od workspace billing preflight --json`.
- Vela has no command that lists workspaces. While connecting, the console makes the one directory read that the OpenDesign daemon uses (`GET /api/v1/workspaces`).
- Only `remainingCredits / limitCredits` is stored, as a percentage with one decimal. Raw credit units are discarded and no unit conversion is applied. With several windows, the lowest one is shown.
- A reading is live for up to 75 minutes. It becomes stale after that, once a window resets, or when the logs report exhaustion. A failed read keeps the previous reading but marks it invalid. In every one of these cases the console shows the estimate, labelled 估算.
- Each live reading becomes the baseline of the estimate and sets its reset time. When the reading drops by at least 10 points within one window, the estimate's calibration factor is updated. The estimated bonus balance uses the same readings and factor. Snapshot history and cost accounting are not changed.
- Each workspace is read every 30 minutes plus up to 3 minutes of jitter. The plan window is 7 days, so this is 48 reads a day per workspace. Only one read runs at a time and reads are at least 60 seconds apart. Manual reads wait 10 minutes, each workspace is capped at 60 reads a day, and the schedule is stored so restarts do not add reads.
- Failures back off to 1, 2, 4, and then 6 hours. A 429 pauses all reads for 2 hours, and three consecutive failures pause them for 1 hour. A rejected credential stops until an owner signs in again, and raises an alert. The console never signs in by itself.
- Credentials are encrypted with AES-256-GCM, using a key derived from `CD_ADMIN_SECRET_KEY`, in the `cachedeep-od-quota` Docker volume as `<profile>/credential.enc`, apart from the console data. A decrypted copy exists only in `/tmp` while Vela runs. CLI output is reduced to an error code and is never logged. Only the control key and profile metadata are kept; the unused runtime key is dropped. Disconnecting deletes the credential and attempts a Vela logout. Revoke the session in OpenDesign as well to be sure it is gone.
- Logins, connections, disconnections, manual reads, and rejected credentials are recorded in the audit log.

As a fallback, `docker exec -it cachedeep-admin node --disable-warning=ExperimentalWarning bin/od-quota.js login <profile>` stores a credential from the server shell. It then appears under 使用伺服器上已保存的憑證 in the connect dialog. `list`, `check`, `workspace`, and `remove` manage those profiles.

## Models

`deepseek-v4.1-flash` keeps its locked billing ratios.

`kimi-k3.2-flash` is managed by the Kimi rollout in `docs/kimi-public-model.md`. The console shows it once `cd-kimi-<id>` clone channels exist and reports its revenue and cost separately. Its price follows the current DeepSeek peak price and the cache-hit-free promotion. The console does not attach, price, or withdraw Kimi. When a new account is added in the console, it creates the account's Kimi clone and tests it before enabling it. Clones for Pro and Max accounts stay off until an operator enables them.

Other models can be drafted, tested, published, and withdrawn. The console refuses to take over a model ID that channels already serve outside it. A channel that serves only a withdrawn model is disabled and keeps its upstream mapping. Flat prices and cache-hit-free alignment for published models are handed to the pay sidecar (`/opt/cachedeep/config/console-models.json`), so they stay correct while the console is stopped. To launch a new model on its own channel, save the draft first and then choose it as the only model when creating the channel. That channel is enabled when the model is published.

Membership tier discounts are stored in `/opt/cachedeep/config/console-tiers.json`, and the sidecar updates tier ratios in the same `GroupRatio` write as the standard price.

Channel upstream URLs must use `https` and a host listed in `CD_ADMIN_UPSTREAM_HOSTS` (default `amr-link.open-design.ai`). Changing an existing channel's URL requires the owner's two-factor code.

## Development

Requires Node 22.13 or later. There are no dependencies.

```sh
npm test
CD_ADMIN_DATA_DIR=./data node --disable-warning=ExperimentalWarning bin/operator.js create <username> owner
CD_ADMIN_COOKIE_SECURE=0 npm start
```

## Deployment and cutover

Merging this directory does not change the live site. `caddy/Caddyfile` still serves the old admin.

This branch includes the Kimi rollout from PR #49 and the pass card wallet merged from PR #47. The steps below deploy them together. Passes stay off after these steps; the last step turns them on.

1. Back up the live services before changing anything:
   ```sh
   B=/opt/cachedeep/backups/before-admin-console-$(date +%Y%m%dT%H%M%S)
   install -d -m 700 "$B"
   tar -C /opt/cachedeep -czf "$B/services.tgz" opcpay-sidecar/server.js opcpay-sidecar/lib opcpay-sidecar/package.json opcpay-sidecar/Dockerfile routing-proxy/server.js routing-proxy/lib bin/self-heal.sh scripts caddy/Caddyfile
   tar -C /opt/cachedeep -czf "$B/config.tgz" config
   tar -C /opt/cachedeep -czf "$B/sidecar-data.tgz" opcpay-sidecar/data
   tar -C /opt/cachedeep/frontend-live/ -czf "$B/frontend.tgz" index.html 404.html llms.txt ai.txt docs/index.html pricing/index.html status/index.html console/index.html admin/index.html volt
   python3 -c "import sqlite3,sys; s=sqlite3.connect('/opt/cachedeep/new-api/data/one-api.db'); d=sqlite3.connect(sys.argv[1]); s.backup(d); d.close()" "$B/one-api.db"
   docker tag "$(docker inspect -f '{{.Image}}' cachedeep-opcpay)" cachedeep-opcpay:before-admin-console
   docker tag "$(docker inspect -f '{{.Image}}' cachedeep-routing)" cachedeep-routing:before-admin-console
   chmod -R go-rwx "$B"
   ```
2. Copy this directory to `/opt/cachedeep/admin-console` and run `deploy/prepare-host.sh` as root. The container runs as uid 8795. The console reads the host's existing `/var/log/cachedeep-self-heal.log` and `/var/log/od-channel-reaper.log`.
3. Create `/opt/cachedeep/secrets/admin-console.env` from `deploy/admin-console.env.example` with `CD_ADMIN_WRITES=0`. Use a dedicated New API access token owned by a root New API user (role 100), and set `CD_ADMIN_NEWAPI_USER_ID` to that user's id. `/api/option` requires root. The token needs these scopes: `profile:read`, `user:read`, `user:write`, `option:read`, `option:write`, `channel:read`, `channel:write`, `channel:operate`, `channel:sensitive_write`, `redemption:write`. The settings page lists any missing scope.
4. Run `docker compose up -d --build` in `/opt/cachedeep/admin-console`, then `docker exec -it cachedeep-admin node --disable-warning=ExperimentalWarning bin/operator.js create <username> owner`.
5. Check the console against live data over HTTPS. The session cookie is Secure and `cachedeep.com` sends HSTS with `includeSubDomains`, so a plain HTTP tunnel does not work in a browser. Point `admin.cachedeep.com` at the VPS and append only `deploy/caddy-admin-host.caddyfile` to a copy of the live Caddyfile. Validate, write in place, and reload with the command in step 7. Then sign in at `https://admin.cachedeep.com/admin/`. Writes stay off and `cachedeep.com/admin` is unchanged during this check. If the check fails, restore the previous Caddyfile as in rollback step 4.
6. After approval, deploy the shared services in this order. Pause `cachedeep-self-heal.timer` and `cachedeep-od-reaper.timer` first, because self-heal restarts stopped services. Copy only the listed files and keep the live `docker-compose.yml` of both services, and the routing proxy's live `package.json` and `Dockerfile`. Confirm each service is healthy before moving on.
   1. Copy `internal/ops/od-channels/enable-kimi-model.py`, `ensure-eco-log-scrub-trigger.sql`, `od-channels-status.py`, `od-channel-health-reaper.sh`, `od-channel-add.sh`, `od-channel-add-from-key.sh`, and `od-channel-status.sh` to `/opt/cachedeep/scripts/`.
   2. Copy `opcpay-sidecar/{server.js,package.json,package-lock.json,Dockerfile}` and `opcpay-sidecar/lib/{admin-gate,auth-rate-limit,cn-holidays,console-auth,console-models,ext-trial,finance,geo,invite-ladder-store,invite-qualify,pricing,promo,public-pay-health,refunds,session,settle-recover,site-config,store,welcome,providers,route-mix,user-usage,admin-usage-board,env,free-card-billing,newapi}.js`, every `opcpay-sidecar/lib/pass-*.js` file (`pass-accounts`, `pass-admin`, `pass-admin-ops`, `pass-admit`, `pass-billing-mode`, `pass-cards`, `pass-client`, `pass-config`, `pass-cost`, `pass-engine-config`, `pass-internal`, `pass-ledger-file`, `pass-maintenance`, `pass-meter`, `pass-pool`, `pass-proxy-client`, `pass-recover`, `pass-routes`, `pass-service`, `pass-settle`, `pass-slots`, `pass-store`, `pass-token-identity`, `pass-usage-ledger`, `pass-wallet`), and `opcpay-sidecar/README.md` to `/opt/cachedeep/opcpay-sidecar/`. The new Dockerfile uses Node 22 and installs the locked dependencies. Run `docker compose up -d --build` there and check `curl -sf http://127.0.0.1:8790/health`. The console routes on the sidecar, including `/api/pay/admin/passes*`, accept only requests carrying the secret in `/opt/cachedeep/data/route-mix/runtime/sidecar-token`, which the console creates. Before rebuilding, add `/opt/cachedeep/secrets/opcpay-pass.env` to the sidecar's `env_file`, mount `/opt/cachedeep/new-api/data` read-only into the sidecar with `CD_PASS_TOKEN_DB_PATH` pointing at `one-api.db`, and give the sidecar the same `CD_PASS_INTERNAL_SECRET` as the proxy. Leave `CD_PASS_ENABLED` unset.
   3. If Kimi is not live yet, run `python3 /opt/cachedeep/scripts/enable-kimi-model.py` to review, rerun with `--apply`, and restart `new-api`. If Kimi is already live, install the updated log triggers directly:
      ```sh
      python3 -c "import sqlite3; c=sqlite3.connect('/opt/cachedeep/new-api/data/one-api.db', timeout=30); c.executescript(open('/opt/cachedeep/scripts/ensure-eco-log-scrub-trigger.sql').read()); c.close()"
      ```
   4. Copy `internal/routing-proxy/server.js` and `internal/routing-proxy/lib/{free-api-usage,inflight-split,kimi,newapi-identity,pass-bridge,pass-paths,pass-token-quota,runtime,score,sse-pace}.js` to `/opt/cachedeep/routing-proxy/`. Run `docker compose up -d --build` there and check `curl -sf http://127.0.0.1:8788/health`. Before rebuilding, set `CD_PASS_SIDECAR_URL=http://cachedeep-opcpay:8790`, the shared `CD_PASS_INTERNAL_SECRET`, and mount the sidecar data directory so the proxy can read `pass-billing-modes.json` and `pass-active-users.json`. Leave `CD_PASS_ENABLED` unset.
   5. Copy `opcpay-sidecar/lib/status-history.js` to `/opt/cachedeep/opcpay-sidecar/lib/`, rebuild the sidecar, and check its health again. Doing this after the proxy avoids a false Kimi outage alert.
   6. Apply the frontend overlay and the checks in steps 6 and 7 of `docs/kimi-public-model.md`. The overlay also carries `volt/console-auth.js`, `volt/console-payments.js`, `volt/site-announce.js`, `volt/pass-cards.js`, `volt/pass-cards.css`, `volt/pass-resume.js`, the password reset page, `404.html`, and one shared cache-bust version (`passes-01`). Carry forward the `console-payments.js` import version the live site uses if it differs. If Kimi is already live, still apply the overlay so the new captcha and usage-log behavior reaches customers.
   7. Install the edge limits from `caddy/Caddyfile`: the `timeouts` block, the `cd_body` snippet and its imports, `import cd_upstream_client_ip` in `/v1*`, the tighter CSP, the `/user/reset` redirect, and the 404 fallback. Keep the existing `admin unix//config/caddy-admin.sock|0600` line and `/console.html` redirect, which `caddy/Caddyfile` also contains. If the live Caddyfile still matches the version before this release, `caddy/Caddyfile` can replace it directly. Otherwise carry those changes into the live file. Validate, write in place, and reload with the command in step 7.
   8. Copy `internal/ops/host/self-heal.sh` to `/opt/cachedeep/bin/self-heal.sh`. It health-checks New API, the routing proxy, Caddy, the sidecar, and the console, restarts a service only after two failed checks in a row, backs off on repeated failures, and emails the alert address when a service stays down. To pause healing for maintenance, run `install -d -m 700 /var/lib/cachedeep-self-heal && touch /var/lib/cachedeep-self-heal/maintenance`, or create `maintenance-<container>` there for one container.
   9. Keep the existing systemd drop-in `/etc/systemd/system/cachedeep-od-reaper.service.d/log.conf`, which writes the reaper's output to `/var/log/od-channel-reaper.log`. Only if that file is missing, install `deploy/cachedeep-od-reaper-log.conf` there and run `systemctl daemon-reload`. Then resume self-heal and the reaper.
7. Apply `deploy/caddy-cutover.caddyfile` and append `deploy/caddy-admin-host.caddyfile` to a copy of the Caddyfile that includes the edge limits from step 6.7. Validate the copy, write it in place so the bind-mounted inode stays the same, and reload:
   ```sh
   docker exec -i cachedeep-caddy caddy validate --config /dev/stdin --adapter caddyfile < new-Caddyfile && cat new-Caddyfile > /opt/cachedeep/caddy/Caddyfile && docker exec cachedeep-caddy caddy reload --config /etc/caddy/Caddyfile
   ```
   The console is then served only on `admin.cachedeep.com`, and `cachedeep.com/admin` returns 404.
8. Set `CD_ADMIN_WRITES=1` and run `docker compose up -d --force-recreate` in `/opt/cachedeep/admin-console`. Confirm that `/admin/api/session` reports `writes: true`.
9. Enable passes only after the steps above are healthy. On the 通行證 page, press 「同步上游資料」 and confirm the account list shows Go Plus for channels 1 and 2 and Go for 4, 5 and 6, with a 7-day budget of 85. Confirm the two published plans map to `A 性价比 - 日卡` and `B 开发者高速 - 日卡` at the live OPCPay prices. Then set `CD_PASS_ENABLED=1` on the sidecar and the routing proxy and recreate both. Check that `GET /api/pay/pass/status` reports `enabled: true` and that the customer console shows the pass section.

### One-time cleanup

- Channels 4, 5 and 6 are Go accounts, not Go Plus: on 2026-12-28 a read-only check found a concurrency cap of 10 (channel 5 was refused at `Plan concurrency limit exceeded (10)`, and each peaked at exactly 10 concurrent requests) and 5-hour resets on 2026-12-03. Channels 1 and 2 are Go Plus. Rename channel 4 to `OD Go #3`, channel 5 (`od-plus-4`) to `OD Go #4`, and channel 6 to `OD Go #5`, and set each account's tier to Go in the console. The pass pool budget follows these tiers: 2 × 20 + 3 × 15 = 85 credits per 7 days.
- Replace the unlimited root `status-probe` token. Create a dedicated non-admin New API user in the `default` group with a small balance, give it a token limited to `deepseek-v4.1-flash` and `kimi-k3.2-flash` with a fixed quota, put that key in `CD_STATUS_PROBE_KEY` in `/opt/cachedeep/secrets/status-probe.env`, recreate the sidecar, and disable the old token 352. Top up the probe user before it runs out, or the status page reports an outage.
- To be alerted when the sidecar or the whole host is down, set `CD_STATUS_HEARTBEAT_URL` in the same file to an HTTPS dead-man's switch URL. The sidecar calls it after each scheduled probe.

## Backups

The console backs up `admin.db` daily to `/opt/cachedeep/data/admin-console/backups` and keeps 14 copies. `docker exec cachedeep-admin node --disable-warning=ExperimentalWarning bin/operator.js backup` takes one on demand. These copies are on the same disk, so include that directory and `/opt/cachedeep/secrets/admin-console.env` in the off-host backup. Two-factor secrets cannot be read without `CD_ADMIN_SECRET_KEY`.

To restore `admin.db`:

```sh
D=/opt/cachedeep/data/admin-console
touch "$D/disabled"
(cd /opt/cachedeep/admin-console && docker compose stop)
mkdir -p "$D/before-restore" && mv "$D"/admin.db* "$D/before-restore/"
install -o 8795 -g 8795 -m 600 "$D/backups/<file>.db" "$D/admin.db"
(cd /opt/cachedeep/admin-console && docker compose start)
rm "$D/disabled"
```

## Rollback

Pause `cachedeep-self-heal.timer` and `cachedeep-od-reaper.timer` before starting, and resume them when the rollback is done.

1. End active campaigns and cancel scheduled ones in the console. Withdraw every additional published model and turn off membership tiers, so customers return to their original groups. Before stopping the console, confirm that the membership page shows no sync errors. If the console cannot start, restore members by hand:
   ```sh
   python3 - <<'PY'
   import json, sqlite3
   a = sqlite3.connect("file:/opt/cachedeep/data/admin-console/admin.db?mode=ro", uri=True)
   row = a.execute("SELECT value FROM docs WHERE name = 'membership'").fetchone()
   m = json.loads(row[0]) if row else {}
   db = sqlite3.connect("/opt/cachedeep/new-api/data/one-api.db", timeout=30)
   for uid, group in (m.get("managed") or {}).items():
       home = (m.get("origin") or {}).get(uid, "default")
       db.execute('UPDATE users SET "group" = ? WHERE id = ? AND "group" = ?', (home, int(uid), group))
       db.execute('UPDATE tokens SET "group" = "" WHERE user_id = ? AND "group" = ?', (int(uid), group))
   db.commit()
   PY
   rm -f /opt/cachedeep/config/console-tiers.json
   ```
   Restart `new-api` afterwards so it drops cached user groups.
2. Export console state: `docker exec cachedeep-admin node --disable-warning=ExperimentalWarning bin/operator.js export > admin-export.json`.
3. Create `/opt/cachedeep/data/admin-console/disabled` so self-heal leaves it stopped, then run `docker compose stop`.
4. Restore the previous Caddyfile in place and reload Caddy:
   ```sh
   tar -C /opt/cachedeep -xzOf "$B/services.tgz" caddy/Caddyfile > /opt/cachedeep/caddy/Caddyfile
   docker exec cachedeep-caddy caddy reload --config /etc/caddy/Caddyfile
   ```
5. Reset only the gateway settings in `/opt/cachedeep/data/route-mix/runtime/config.json`. Keep `models`, `hidden_models`, and `denied_tokens`, so blocked tokens stay blocked and withdrawn models stay hidden:
   ```sh
   python3 - <<'PY'
   import json, os
   f = "/opt/cachedeep/data/route-mix/runtime/config.json"
   if os.path.exists(f):
       st = os.stat(f)
       d = json.load(open(f))
       d["settings"] = {}
       with open(f + ".tmp", "w") as o:
           json.dump(d, o, indent=2)
       os.chown(f + ".tmp", st.st_uid, st.st_gid)
       os.chmod(f + ".tmp", st.st_mode & 0o777)
       os.replace(f + ".tmp", f)
   PY
   ```
   If additional models are still published, leave them in `models` and keep the updated sidecar and routing proxy. Removing `models` while those models remain on their channels would serve their chat requests with DeepSeek.
6. To restore the shared services themselves, first check whether the backup predates the runtime config. The old proxy ignores `denied_tokens` and `hidden_models`, so disable those tokens in New API and detach hidden models from their channels before restoring it.
   ```sh
   T=$(mktemp -d) && tar -C "$T" -xzf "$B/services.tgz"
   cp -a "$T/opcpay-sidecar/." /opt/cachedeep/opcpay-sidecar/
   cp -a "$T/routing-proxy/." /opt/cachedeep/routing-proxy/
   cp -a "$T/bin/self-heal.sh" /opt/cachedeep/bin/self-heal.sh
   cp -a "$T/scripts/." /opt/cachedeep/scripts/
   # Remove files this release added that the backup does not contain.
   for f in scripts/enable-kimi-model.py routing-proxy/lib/kimi.js routing-proxy/lib/runtime.js \
     opcpay-sidecar/package-lock.json opcpay-sidecar/lib/console-auth.js opcpay-sidecar/lib/console-models.js opcpay-sidecar/lib/refunds.js \
     routing-proxy/lib/inflight-split.js routing-proxy/lib/pass-bridge.js routing-proxy/lib/pass-paths.js routing-proxy/lib/pass-token-quota.js routing-proxy/lib/sse-pace.js; do
     [ -e "$T/$f" ] || rm -f "/opt/cachedeep/$f"
   done
   # Passes must be off before their files go: unset CD_PASS_ENABLED on the proxy and the sidecar first.
   for f in "$T"/opcpay-sidecar/lib/pass-*.js; do [ -e "$f" ] || rm -f "/opt/cachedeep/opcpay-sidecar/lib/$(basename "$f")"; done
   # Reuse the images tagged during the backup, or rebuild with docker compose up -d --build.
   docker tag cachedeep-opcpay:before-admin-console opcpay-sidecar-opcpay-sidecar
   docker tag cachedeep-routing:before-admin-console routing-proxy-routing-proxy
   (cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --no-build --force-recreate)
   (cd /opt/cachedeep/routing-proxy && docker compose up -d --no-build --force-recreate)
   ```
   The old sidecar does not read `refunds.json`, so customers would no longer see recorded refunds. Keep the updated sidecar if refunds have been recorded, and keep `refunds.json` either way. The old sidecar also uses the earlier credit tag format, so check that no payment intent is left half-settled before switching back.
7. If the backup predates Kimi, turn off the Kimi clones and restore the previous log triggers. Do not restore the whole database unless it is corrupt, because that would discard customer payments and usage.
   ```sh
   python3 - "$B/one-api.db" <<'PY'
   import sqlite3, sys
   old = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
   db = sqlite3.connect("/opt/cachedeep/new-api/data/one-api.db", timeout=30)
   q = "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'logs'"
   with db:
       db.execute("UPDATE abilities SET enabled = 0 WHERE channel_id IN (SELECT id FROM channels WHERE tag LIKE 'cd-kimi-%')")
       db.execute("UPDATE channels SET status = 2, other_info = '{}' WHERE tag LIKE 'cd-kimi-%'")
       for name, _ in db.execute(q).fetchall():
           db.execute(f'DROP TRIGGER "{name}"')
       for _, sql in old.execute(q):
           db.execute(sql)
   db.close()
   PY
   docker restart new-api
   ```
8. Restore the frontend files and remove any `volt` files the overlay added:
   ```sh
   F=$(mktemp -d) && tar -C "$F" -xzf "$B/frontend.tgz"
   cp -a "$F/." /opt/cachedeep/frontend-live/
   for f in /opt/cachedeep/frontend-live/volt/*; do
     [ -e "$F/volt/$(basename "$f")" ] || rm -rf "$f"
   done
   rm -rf /opt/cachedeep/frontend-live/user/reset
   ```
   If `config/` needs reverting, extract `config.tgz` to a temporary directory and copy back only the files that changed. `sidecar-data.tgz` is for disaster recovery only; restoring it would lose payments recorded since the backup.
9. Verify a DeepSeek completion, customer login, and payment status.
