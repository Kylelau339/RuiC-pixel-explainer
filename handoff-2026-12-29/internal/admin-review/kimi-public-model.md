---
cursor:
  subagentId: "bc-12b66213-99b9-5515-8294-d786352f604a"
---

# Kimi public model

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/49 (branch `cursor/kimi-public-model-604a`). Nothing was deployed or merged.

Public id: `kimi-k3.2-flash`. The live gateway has no naming rule that requires another id. `deepseek-v4.1-flash` stays first.

## Pricing

- The peak scheduler only changes the shared `GroupRatio`, so it could not price one model separately. The sidecar now also sets `ModelRatio[kimi-k3.2-flash]` to 0.15 at peak and 0.30 off-peak, keeping Kimi at $0.15 / $0.003 / $0.60 per 1M tokens.
- Kimi follows the site-wide cache-hit-free promo, which is on live, so cache hits are billed at $0 until that promo ends.
- Groups with a fixed `GroupRatio` (`promo`, `vip`, `svip`, `pentest`) see Kimi's price vary by window. There is no clean fix: New API multiplies every model, including billing expressions, by the group ratio and has no per-model, per-group ratio. Moving those groups with the window would also change their DeepSeek price. Only the `pentest` user uses these groups live.
- Cost accounting prices `kimi-k3.2-flash-eco` at 0.42×.

Prices appear in the homepage Kimi card (`/#kimi`), the docs cache-billing section (`/docs/#kimi-pricing`), the `/pricing/` page, and `models` in `GET /api/public/pricing`. The console lists the model in quick start and keys copy and shows it in usage.

## Proof

Local New API v1.0.0-rc.51 behind the new proxy: Kimi billed $0.15 / $0.003 / $0.60 in both windows, DeepSeek kept its off-peak discount, and responses, `/v1/models`, `/api/log/self`, and `/api/log/token` showed only `kimi-k3.2-flash`. A Kimi 403 disabled only the Kimi clone channel while DeepSeek kept working. DeepSeek chat requests and unknown ids on `/v1/responses` and `/v1/completions` matched the live proxy. Both test suites pass.

## Kimi channels

New upstream accounts get a Kimi clone automatically from the add scripts, and the reaper fills in any missing clone. Each request is logged once on the channel that served it, clones start with zero usage and balance, and the snapshot reports each account's combined usage once.

## Capabilities

Upstream `kimi-k3.2-flash-eco` handled tool calls, streaming, and image input. Limits are a 232,000-token context budget and 32,000 output tokens. The proxy clamps larger output requests, drops parameters upstream ignores, and returns clear errors for context and parameter rejections.

## Status

Kimi has its own 64-token probe every 15 minutes, rechecked after a minute while failing. Its history and alerts are separate from DeepSeek's.

Screenshots: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/kimi/`.

## VPS steps

Full order: `/agent/repos/RuiC-pixel-explainer/docs/kimi-public-model.md`.

1. Copy `enable-kimi-model.py`, `ensure-eco-log-scrub-trigger.sql`, `od-channels-status.py`, `od-channel-health-reaper.sh`, `od-channel-add.sh`, and `od-channel-add-from-key.sh` to `/opt/cachedeep/scripts/`.
2. Copy the six changed sidecar `lib/` files to `/opt/cachedeep/opcpay-sidecar/lib/` and rebuild. Keep live `server.js` and `package.json`.
3. Run `enable-kimi-model.py --apply` and restart `new-api`.
4. Copy `routing-proxy/server.js` and `lib/kimi.js` to `/opt/cachedeep/routing-proxy/` and rebuild. Keep live `docker-compose.yml`.
5. Copy `status-history.js` and rebuild the sidecar again.
6. Overlay the changed frontend files onto `/opt/cachedeep/frontend-live/` (`console.html` goes to `console/index.html`).
7. Send one test completion and check `/status/`.

## Follow-ups

- Open PRs #46, #47, and #48 need the same Kimi handling if they merge.
