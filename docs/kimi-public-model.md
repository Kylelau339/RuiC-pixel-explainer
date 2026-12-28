# Kimi public model

`kimi-k3.2-flash` is the second public model, listed after `deepseek-v4.1-flash`.

- Each source channel gets a Kimi-only clone tagged `cd-kimi-<source id>` with the same upstream key. The clone serves only `kimi-k3.2-flash` and maps it to `kimi-k3.2-flash-eco`.
- Sell price is flat at the DeepSeek peak price: $0.15 input, $0.003 cache hit, $0.60 output per 1M tokens.
- The peak scheduler only moves the shared `GroupRatio`, so the sidecar also sets `ModelRatio[kimi-k3.2-flash]` to `0.15 × peak group ratio / active group ratio` (0.15 at peak, 0.30 off-peak).
- The cache-hit-free promo applies to Kimi as well as DeepSeek.
- Cost accounting uses 0.42× for `kimi-k3.2-flash-eco`.
- The `cd_scrub_kimi_log_insert` trigger moves the upstream id into `logs.other.admin_info.cd_upstream_model`, which New API hides from customers.

## Fixed GroupRatio groups

Groups with a fixed `GroupRatio` (`promo`, `vip`, `svip`, `pentest`) still see the Kimi price double off-peak, because the compensation is based on the `default` group. New API has no per-model, per-group ratio: every model, including billing expressions, is multiplied by the group's `GroupRatio`. Flattening Kimi there would require moving those groups with the window, which would also change their DeepSeek price, or patching New API. On the live database only the `pentest` user uses these groups.

## Capabilities and limits

Checked against `kimi-k3.2-flash-eco` with small requests:

- Works: tool calls and tool results, streaming, image input, `temperature`, `top_p`, `stop`, penalties, `seed`, `user`, `reasoning_effort`, and `response_format: json_object`.
- Limits: 232,000-token context budget and 32,000 output tokens. The model metadata lists a 1,048,000 context limit, but the budget is 232,000.
- Ignored upstream: `n > 1`, `logprobs`, `thinking`, and `json_schema`.

The routing proxy handles Kimi requests in `internal/routing-proxy/lib/kimi.js`:

- `max_tokens`, `max_completion_tokens`, and `max_output_tokens` above 32,000 are lowered to 32,000. A request without a usable limit gets `max_tokens: 32000`. Case variants of these keys are folded first.
- `n` other than 1, `logprobs`, `top_logprobs`, `thinking`, and `enable_thinking` are dropped and listed in `x-cd-ignored-params`.
- `response_format: json_schema` is refused with `unsupported_parameter`, because upstream does not enforce the schema.
- Upstream context and parameter rejections become `context_length_exceeded` and `unsupported_parameter`.
- Every relay path other than `/v1/chat/completions` returns `unsupported_endpoint` for Kimi. Unknown model ids on those paths pass through as they do live, and internal ids are rejected.

## Status probes

`status-history.js` sends a separate 64-token Kimi completion every 15 minutes (`CD_STATUS_KIMI_PROBE_INTERVAL_MS`). A failing probe is rechecked after a minute and alerts only after two failed probes in a row, and a visitor's check refreshes Kimi at most every 5 minutes. Results go to `probes-kimi.jsonl` and alerts to `alert-state-kimi.json`, so a Kimi outage alerts on its own and leaves DeepSeek status unchanged. The probe is skipped when the proxy's `/health` answers without listing Kimi.

## Deploy on the VPS

Back up every live file before replacing it. When deploying together with the admin console, follow the single ordered list in `admin-console/README.md` instead.

1. Copy `internal/ops/od-channels/enable-kimi-model.py`, `ensure-eco-log-scrub-trigger.sql`, `od-channels-status.py`, `od-channel-health-reaper.sh`, `od-channel-add.sh`, `od-channel-add-from-key.sh`, and `od-channel-status.sh` to `/opt/cachedeep/scripts/`.
2. Copy `opcpay-sidecar/lib/{pricing,site-config,console-models,cn-holidays,providers,route-mix,user-usage,admin-usage-board}.js` to `/opt/cachedeep/opcpay-sidecar/lib/` and run `docker compose up -d --build` there. Keep the live `server.js` and `package.json`, and leave `status-history.js` for step 5.
3. Run `python3 /opt/cachedeep/scripts/enable-kimi-model.py` to review, then rerun with `--apply`. Restart `new-api`. Do not save these channels in the New API UI, which rebuilds ability priorities.
4. Copy `internal/routing-proxy/server.js` and `internal/routing-proxy/lib/{free-api-usage,kimi,newapi-identity,runtime,score}.js` to `/opt/cachedeep/routing-proxy/` and run `docker compose up -d --build`. Keep the live `docker-compose.yml`. This version includes the live `-1214` scrubbing.
5. Copy `opcpay-sidecar/lib/status-history.js` and rebuild the sidecar again. Doing this after the proxy avoids a false Kimi outage alert.
6. Overlay onto `/opt/cachedeep/frontend-live/`:
   - `index.html`, `llms.txt`, `ai.txt`, `docs/index.html`, `pricing/index.html`, and `status/index.html`
   - `console.html` → `console/index.html`
   - `user/reset/index.html` and `404.html`
   - `volt/{dictionaries,i18n,overlay,pricing-boot,pricing-feed,console-api,console-app,console-payments,user-reset,admin,status-page,od-landing-dict,od-landing-i18n,console-auth,site-announce}.js` and `volt/cd-trust-price.css`
   - Bump the `admin.js` query string in `admin/index.html`.
7. Send one `kimi-k3.2-flash` completion and check that the response, `/v1/models`, and `/api/log/self` show only the public id. Confirm the Kimi row on `/status/` turns healthy.

A Kimi-only 403 disables just the Kimi clone, and the reaper restores it once a Kimi probe succeeds.

Once Kimi is enabled, `od-channel-add.sh` and `od-channel-add-from-key.sh` create the clone for a new account before restarting `new-api`. The reaper also runs `enable-kimi-model.py --sync` on every pass, so an account added another way on the same upstream host gets a clone too, and existing clones follow their source's key, groups, and priority. A clone whose source is disabled or deleted is disabled too, and comes back when its source is enabled again.

Each request is logged and charged once, on the channel that served it. Clones start with zero usage and balance. The channel snapshot counts each account once and reports the pair's combined usage as `account_used_quota` on the source row.
