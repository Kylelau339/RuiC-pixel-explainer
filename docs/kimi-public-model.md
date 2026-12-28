# Kimi public model

`kimi-k3.2-flash` is the second public model, listed after `deepseek-v4.1-flash`.

- The New API ability uses the public id. Each channel maps it to `kimi-k3.2-flash-eco`.
- Sell price is flat at the DeepSeek peak price: $0.15 input, $0.003 cache hit, $0.60 output per 1M tokens.
- The peak scheduler only moves the shared `GroupRatio`, so the sidecar also sets `ModelRatio[kimi-k3.2-flash]` to `0.15 × peak group ratio / active group ratio` (0.15 at peak, 0.30 off-peak).
- The cache-hit-free promo applies to Kimi as well as DeepSeek.
- Cost accounting uses 0.42× for `kimi-k3.2-flash-eco`.
- The `cd_scrub_kimi_log_insert` trigger moves the upstream id into `logs.other.admin_info.cd_upstream_model`, which New API hides from customers.

Groups with a fixed `GroupRatio` (`promo`, `vip`, `svip`, `pentest`) see the Kimi price change with the window, because the compensation is based on the `default` group.

## Deploy on the VPS

Back up every live file before replacing it.

1. Copy `internal/ops/od-channels/enable-kimi-model.py`, `ensure-eco-log-scrub-trigger.sql`, and `od-channels-status.py` to `/opt/cachedeep/scripts/`.
2. Copy `opcpay-sidecar/lib/{pricing,site-config,providers,route-mix,user-usage,admin-usage-board}.js` to `/opt/cachedeep/opcpay-sidecar/lib/` and run `docker compose up -d --build` there. Keep the live `server.js`, `lib/status-history.js`, and `package.json`.
3. Run `python3 /opt/cachedeep/scripts/enable-kimi-model.py` to review, then rerun with `--apply`. Restart `new-api`. Do not save these channels in the New API UI, which rebuilds ability priorities.
4. Replace `/opt/cachedeep/routing-proxy/server.js` with `internal/routing-proxy/server.js` and run `docker compose up -d --build`. Keep the live `docker-compose.yml`. This version includes the live `-1214` scrubbing and also normalizes unknown model ids on `/v1/responses` and `/v1/completions` to `deepseek-v4.1-flash`.
5. Overlay onto `/opt/cachedeep/frontend-live/`:
   - `docs/index.html` and `pricing/index.html`
   - `console.html` → `console/index.html`
   - `volt/{dictionaries,overlay,pricing-boot,pricing-feed,console-api,console-app,admin}.js`
   - Bump the `admin.js` query string in `admin/index.html`.
6. Send one `kimi-k3.2-flash` completion and check that the response, `/v1/models`, and `/api/log/self` show only the public id.

Only enable Kimi on Go and Go Plus accounts. A 403 from upstream disables the whole channel, including DeepSeek traffic.
