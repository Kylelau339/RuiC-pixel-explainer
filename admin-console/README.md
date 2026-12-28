# CacheDeep admin console

A standalone operator console for `https://cachedeep.com/admin/`. It has its own login, sessions, roles, audit log, and API under `/admin/api/`. Customer accounts and customer sessions cannot sign in. Owners and operators must use two-factor login.

The console reads the New API ledger (`one-api.db`) and the pay sidecar's records. Changes to live systems go through the New API admin API and the sidecar's admin endpoints with a dedicated server-side token. Customer status, deletion, two-factor reset, and API token changes are written directly to the ledger after the operator confirms with their own two-factor code. The customer console, payment APIs, and `/v1` keep their current behavior.

## Sections

| Page | Covers |
|---|---|
| 總覽 | Service status, items needing attention, revenue, cost, profit, per-model results |
| 上游 | Upstream accounts, tiers and fees, quota estimates, pools, cost multipliers, channels and failover order |
| 成本與營收 | Revenue, fees, cost, profit, per-model results, customer and internal usage |
| 客戶與會員 | Customers, balances, account actions, membership tiers |
| 訂單 | Payments, grants, refunds, CSV export |
| 通行證 | Pass sales, entitlements, and settings. Shown only when the pay sidecar provides passes |
| API 金鑰 | Customer API tokens |
| 模型 | Public models, including Kimi, their sell prices and upstream costs, performance and routing split |
| 價格與優惠 | Sell prices, groups, campaigns, announcements, invites, codes, holidays |
| 速度與網絡 | Availability, latency, errors, gateway settings, retry and rate-limit policy, self-heal events |
| 請求日誌 | Request logs, filters, CSV export |
| 通知 | Alerts, rules, customer email |
| 設定與審計 | Operator accounts, sessions, system status, audit logs |

## Calculations

- Upstream credits = official face value × the multiplier of the upstream model that served the request (`logs.other.upstream_model_name`, or `logs.other.admin_info.cd_upstream_model` for Kimi). Defaults: `deepseek-v4.1-flash-1214` 0.42×, `deepseek-v4.1-flash` 0.5×, `deepseek-v4.1-flash-eco` 0.27×, `kimi-k3.2-flash-eco` 0.42×. An unknown upstream model is flagged and uses the 1214 multiplier.
- Each `cd-kimi-<id>` clone channel belongs to its source channel's account. Its usage, cost, and exhaustion count toward that account, and disabling, deleting, rekeying, regrouping, or reordering the source channel applies to the clone too.
- Cash cost comes from each account's subscription fee. Credit usage is reported separately.
- Remaining quota is estimated from the account's weekly budget and usage, and calibrated by recorded snapshots. Nothing is fetched from OpenDesign.
- Internal accounts are excluded from customer revenue and reported separately.
- Payment fees = 1% of OPCPay gross and 3.4% of Stripe HKD gross.
- Profit = revenue − payment fees − cost.
- Days follow Hong Kong time. 1 Deep = 0.1 USD.

## Models

`deepseek-v4.1-flash` keeps its locked billing ratios.

`kimi-k3.2-flash` is managed by the Kimi rollout in `docs/kimi-public-model.md`. The console shows it once `cd-kimi-<id>` clone channels exist and reports its revenue and cost separately. Its price follows the current DeepSeek peak price and the cache-hit-free promotion. The console does not attach, price, or withdraw Kimi.

Other models can be drafted, tested, published, and withdrawn. The console refuses to take over a model ID that channels already serve outside it. A channel that serves only a withdrawn model is disabled and keeps its upstream mapping. Flat prices and cache-hit-free alignment for published models are handed to the pay sidecar (`/opt/cachedeep/config/console-models.json`), so they stay correct while the console is stopped.

## Development

Requires Node 22.13 or later. There are no dependencies.

```sh
npm test
CD_ADMIN_DATA_DIR=./data node --disable-warning=ExperimentalWarning bin/operator.js create <username> owner
CD_ADMIN_COOKIE_SECURE=0 npm start
```

## Deployment and cutover

Merging this directory does not change the live site. `caddy/Caddyfile` still serves the old admin.

1. Copy this directory to `/opt/cachedeep/admin-console` and run `deploy/prepare-host.sh` as root. The container runs as uid 8795.
2. Create `/opt/cachedeep/secrets/admin-console.env` from `deploy/admin-console.env.example` with `CD_ADMIN_WRITES=0`. Use a dedicated New API access token with these scopes: `profile:read`, `user:read`, `user:write`, `option:read`, `option:write`, `channel:read`, `channel:write`, `channel:operate`, `channel:sensitive_write`, `redemption:write`. The settings page lists any missing scope.
3. Run `docker compose up -d --build`, then `docker exec -it cachedeep-admin node --disable-warning=ExperimentalWarning bin/operator.js create <username> owner`.
4. Open an SSH tunnel to `127.0.0.1:8795` and check `http://localhost:8795/admin/` against live data.
5. After approval, deploy the shared services. This branch includes the Kimi rollout, so these copies contain both changes. If Kimi is not live yet, follow `docs/kimi-public-model.md` using the files from this branch. Back up every live file first:
   ```sh
   B=/opt/cachedeep/backups/before-admin-console-$(date +%Y%m%dT%H%M%S)
   mkdir -p "$B"
   tar -C /opt/cachedeep -czf "$B/services.tgz" opcpay-sidecar/server.js opcpay-sidecar/lib routing-proxy/server.js routing-proxy/lib bin/self-heal.sh scripts
   cp -p /etc/cron.d/cachedeep-od-failover "$B/"
   ```
   Then copy only these files and keep the live `package.json`, `Dockerfile`, and `docker-compose.yml` of both services:
   - `opcpay-sidecar/server.js` and `opcpay-sidecar/lib/{cn-holidays,console-auth,console-models,invite-ladder-store,pricing,refunds,site-config,store}.js` to `/opt/cachedeep/opcpay-sidecar/`. Run `docker compose up -d --build` there. The new console routes on the sidecar accept only requests carrying the secret in `/opt/cachedeep/data/route-mix/runtime/sidecar-token`, which the console creates.
   - `internal/routing-proxy/server.js` and `internal/routing-proxy/lib/{kimi,newapi-identity,runtime}.js` to `/opt/cachedeep/routing-proxy/`. Run `docker compose up -d --build` there.
   - `internal/ops/host/self-heal.sh` to `/opt/cachedeep/bin/self-heal.sh`.
   - `internal/ops/od-channels/od-channel-health-reaper.sh` to `/opt/cachedeep/scripts/`.
   - In `/etc/cron.d/cachedeep-od-failover`, change the reaper's output to `/var/log/cachedeep/od-channel-reaper.log`. Install `deploy/cachedeep-od-reaper-log.conf` as `/etc/systemd/system/cachedeep-od-reaper.service.d/log.conf` and run `systemctl daemon-reload`, so the systemd timer writes to the same log.
6. Back up `/opt/cachedeep/caddy/Caddyfile`, apply `deploy/caddy-cutover.caddyfile` in place (`cat new > /opt/cachedeep/caddy/Caddyfile` keeps the bind-mounted inode), and reload Caddy. For a separate origin, use `deploy/caddy-admin-host.caddyfile`.
7. Set `CD_ADMIN_WRITES=1` and run `docker compose up -d --force-recreate`. Confirm that `/admin/api/session` reports `writes: true`.

The console backs up `admin.db` daily to `/opt/cachedeep/data/admin-console/backups`. `node --disable-warning=ExperimentalWarning bin/operator.js backup` takes one on demand.

## Rollback

1. End active campaigns and cancel scheduled ones in the console. Withdraw every additional published model and turn off membership tiers, so customers return to their original groups.
2. Export console state: `docker exec cachedeep-admin node --disable-warning=ExperimentalWarning bin/operator.js export > admin-export.json`.
3. Create `/opt/cachedeep/data/admin-console/disabled` so self-heal leaves it stopped, then run `docker compose stop`.
4. Restore the previous Caddyfile in place and reload Caddy.
5. Reset only the gateway settings in `/opt/cachedeep/data/route-mix/runtime/config.json`. Keep `models`, `hidden_models`, and `denied_tokens`, so blocked tokens stay blocked and withdrawn models stay hidden:
   ```sh
   F=/opt/cachedeep/data/route-mix/runtime/config.json
   jq '.settings = {}' "$F" > "$F.tmp" && chown --reference="$F" "$F.tmp" && mv "$F.tmp" "$F"
   ```
   If additional models are still published, leave them in `models` and keep the updated sidecar and routing proxy. Removing `models` while those models remain on their channels would serve their chat requests with DeepSeek.
