# Routing proxy (live MVP)

Sits in front of New API `/v1` on `api.cachedeep.com`.

| Client model | Pool | New API ability id | OpenDesign upstream id |
|--------------|------|--------------------|------------------------|
| `deepseek-v4.1-flash` (only public) | `text_simple` | `deepseek-v4.1-flash-eco` | `CD_OD_ECO_UPSTREAM_MODEL` (default `deepseek-v4.1-flash-eco`; set `deepseek-v4.1-flash-eco-1214` after live confirm) |
| same | `text_full` / `vision` | `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` |

New API `model_mapping` is the hop that sends OpenDesign ids. Routing-proxy still
rewrites to New API ability names so billing keys stay `deepseek-v4.1-flash` /
`deepseek-v4.1-flash-eco`. Incoming `deepseek-v4.1-flash-1214` is rewritten to
the public name. Direct `*-eco*` client calls stay 400. Response bodies scrub
eco and `-1214` aliases back to `deepseek-v4.1-flash`. Ops script:
`internal/ops/od-channels/apply-od-model-mapping.sh` (dry-run by default).

- Direct `*-eco` calls → 400
- `GET /v1/models` strips eco
- **API-171:** **no artificial `max_tokens` clamp** by default (`CD_MAX_TOKENS_CAP=off`). Sanitize non-numeric garbage; reject only insane `>1e9`. Optional ops re-clamp via positive `CD_MAX_TOKENS_CAP`. Headers: `x-cd-max-tokens-cap: off|N`, `x-cd-max-tokens-sanitized` / `x-cd-max-tokens-clamped` when applied.
- **API-172:** strip OpenDesign / upstream provider traces from client `/v1` — drop OD `x-request-id`, OD Cloudflare hop headers (`server`/`cf-*`/`nel`/`report-to`), New API branding headers; scrub OD strings + rewrite `resp_*` completion ids in JSON/SSE; models `owned_by` → `cachedeep`. Clients must not learn upstream is OD.
- **API-174:** on New API **502/503/504** or connection errors, **1–2 short retries** (backoff ~450ms; “no available channel” ~700ms) so multi-OD failover can win. Exhausted → CacheDeep JSON `service_unavailable` + `retryable: true` (never empty 200 / fake tokens; no OD/group leak). Headers: `x-cd-retryable`, `x-cd-upstream-retried`.
- **API-210:** never pass upstream OD/New API **402** / `insufficient_balance` to clients — soft-map to CacheDeep **503** `service_unavailable` (`detail=upstream_quota_exhausted`). Multi-OD account failover itself is New API `RetryTimes` + `AutomaticRetryStatusCodes` (402 already in 401–407).
- **API-235:** proxy also re-issues on upstream **account-unusable** (402 / auth / quota / no-channel / transient 5xx) so New API can land on the next healthy channel after auto-disable. Customer Deep shortfall (API-228) and client invalid-token are never retried. Ops reaper: `/opt/cachedeep/scripts/od-channel-health-reaper.sh` resurrects channels after Coding Plan reset.
- **API-228:** customer Deep / New API **pre-consume** / `insufficient_user_quota` → CacheDeep **403** `insufficient_quota` (bilingual Deep 不足／請儲值). If SSE headers already opened (bootstrap retry), finish with a non-retryable `insufficient_quota` SSE frame + `[DONE]` (not `stream_interrupted`). Never gateway **502**, never soft-map as upstream OD wallet (402→503 path stays separate).
- **API-232:** gateway debug correlation — `ts=<UTC-Z>` + `msg=cdmsg_<hex>` are logged (`event=cd_msg_debug`, route-mix JSONL) and sent upstream as `x-cd-msg-ts` / `x-cd-msg-id` headers. They are **never** written into `messages[]` (models echoed the old `[cd-debug]` user-turn prefix into DeepSelect results). Legacy `[cd-debug]` headers echoed by clients in history are stripped. Test: `npm test`.
- **API-180:** long-stream / 24h agent sessions — `requestTimeout/headersTimeout=0` (no Node 5m kill); http.Agent keepalive to New API (no undici 300s body cut); SSE `:` keepalives every 15s on upstream silence; Caddy `/v1*` `read/write_timeout 24h`. Loopback probe: `GET /internal/stream-survival?seconds=N`. Docs: `docs/network-deep-optimize.md`.
- **API-181 / API-212:** soft resume on top of 174/180 — on upstream **2xx**, open client SSE **immediately** (`: cd-open` + KA) then wait for first body byte (WorkBuddy/agents ~30s response-start timeout). Bootstrap re-fetch on EOF/flap (`CD_STREAM_BOOTSTRAP_RETRIES`); mid-stream soft SSE (`retryable` + ZH/EN) instead of `res.destroy`. Ops-only: `CD_DEBUG_DELAY_FIRST_CHUNK_MS` delays first-byte read after headers (default 0). Docs: `docs/network-reliability.md`.
- **API-192:** soft-map upstream CF **520–524** → CacheDeep **503** `service_unavailable` + `retryable` (never pass 524 HTML through). Soft in-flight admit/queue (`CD_MAX_INFLIGHT=16`, wait 12s, queue 40) so ~20 concurrent does not stampede shared upstream. Docs: `docs/concurrency-524.md`.
- **API-194:** mid-stream client disconnect / EOF / idle — SSE keepalive default **10s**; cancel upstream when client gone; soft SSE `code=stream_interrupted` + stable `detail` (`upstream_eof` / `upstream_idle_timeout` / …); Caddy `/v1*` `response_header_timeout 5m`, keepalive **120s**. Docs: `docs/long-stream-disconnects.md`.
- Scorer: vendored from `internal/admin-bff/sidecar/` (`decidePool`)
- Route-mix: in-process counters + optional JSONL under `/opt/cachedeep/data/route-mix/`; scrape `GET /route-mix` on loopback
- **Still TODO:** separate eco vs vision upstream URLs / keys (today one New API channel)
- **Multi OD accounts (API-153):** failover/load-split lives in **New API channels**, not this proxy. Plan: `docs/od-multi-account-routing.md`. Ops: `/opt/cachedeep/scripts/od-channel-add.sh` (needs Kyle’s 2nd+ inference key in `/opt/cachedeep/secrets/od-inference-N.env`). CN path tips: `docs/gateway-resilience.md`.

Listen: `127.0.0.1:8788` · Caddy `api.cachedeep.com/v1*` → proxy
