# Routing proxy (live MVP)

Sits in front of New API `/v1` on `api.cachedeep.com`.

| Client model | Pool | Upstream model id |
|--------------|------|-------------------|
| `deepseek-v4.1-flash` (first public) | `text_simple` / `vision`, and ordinary text with last-user score &lt; 90 | `deepseek-v4.1-flash-eco` |
| same | clearly hard text (`score >= 90`), or last user turn ≥ 8000 estimated tokens | `deepseek-v4.1-flash` (New API maps to `deepseek-v4.1-flash-1214`) |
| `kimi-k3.2-flash` (second public) | `kimi` | `kimi-k3.2-flash` (New API maps to `kimi-k3.2-flash-eco`) |

Eco channel maps must leave `deepseek-v4.1-flash-eco` unmapped. If the Eco call fails, the proxy retries as `deepseek-v4.1-flash` and restores the client's output limit. A positive Eco `max_tokens` below 1024 is raised to 1024 on the Eco upstream call only. Completions `prompt`, Responses `input`, and `/v1/messages` image blocks are scored with the same last-user rule. Pass settlement records the upstream model that was actually sent.

DeepSeek ↔ Kimi is the last gateway. The proxy retries the requested provider first (DeepSeek Eco, then 1214; or Kimi). It switches providers only after that provider is exhausted by a hard failure such as 502/503/504, no available channel, upstream account/wallet death, or a connection error after retries. A mild error, a 429, or a Cloudflare 520–524 timeout does not switch providers.

- Direct `*-eco` calls → 400
- `GET /v1/models` strips eco and `-1214` ids and lists DeepSeek before Kimi
- **API-171:** **no artificial `max_tokens` clamp** by default (`CD_MAX_TOKENS_CAP=off`). Sanitize non-numeric garbage; reject only insane `>1e9`. Optional ops re-clamp via positive `CD_MAX_TOKENS_CAP`. Headers: `x-cd-max-tokens-cap: off|N`, `x-cd-max-tokens-sanitized` / `x-cd-max-tokens-clamped` when applied.
- **API-172:** strip OpenDesign / upstream provider traces from client `/v1` — drop OD `x-request-id`, OD Cloudflare hop headers (`server`/`cf-*`/`nel`/`report-to`), New API branding headers; scrub OD strings + rewrite `resp_*` completion ids in JSON/SSE; models `owned_by` → `cachedeep`. Clients must not learn upstream is OD.
- **API-174:** on New API **502/503/504** or connection errors, **1–2 short retries** (backoff ~450ms; “no available channel” ~700ms) so multi-OD failover can win. Exhausted → CacheDeep JSON `service_unavailable` + `retryable: true` (never empty 200 / fake tokens; no OD/group leak). Headers: `x-cd-retryable`, `x-cd-upstream-retried`.
- **API-210:** never pass upstream OD/New API **402** / `insufficient_balance` to clients — soft-map to CacheDeep **503** `service_unavailable` (`detail=upstream_quota_exhausted`). Multi-OD account failover itself is New API `RetryTimes` + `AutomaticRetryStatusCodes` (402 already in 401–407).
- **API-235:** proxy also re-issues on upstream **account-unusable** (402 / auth / quota / no-channel / transient 5xx) so New API can land on the next healthy channel after auto-disable. Customer Deep shortfall (API-228) and client invalid-token are never retried. Ops reaper: `/opt/cachedeep/scripts/od-channel-health-reaper.sh` resurrects channels after Coding Plan reset.
- **API-228:** customer Deep / New API **pre-consume** / `insufficient_user_quota` → CacheDeep **403** `insufficient_quota` (bilingual Deep 不足／請儲值). If SSE headers already opened (bootstrap retry), finish with a non-retryable `insufficient_quota` SSE frame + `[DONE]` (not `stream_interrupted`). Never gateway **502**, never soft-map as upstream OD wallet (402→503 path stays separate).
- **API-232:** gateway debug correlation — `ts=<UTC-Z>` + `msg=cdmsg_<hex>` are logged (`event=cd_msg_debug`, route-mix JSONL) and sent upstream as `x-cd-msg-ts` / `x-cd-msg-id` headers. They are **never** written into `messages[]` (models echoed the old `[cd-debug]` user-turn prefix into DeepSelect results). Legacy `[cd-debug]` headers echoed by clients in history are stripped. Test: `npm test`.
- **API-180:** long-stream / 24h agent sessions — `requestTimeout=0` (no Node 5m kill; headers and request bodies have their own limits); http.Agent keepalive to New API (no undici 300s body cut); SSE `:` keepalives every 15s on upstream silence; Caddy `/v1*` `read/write_timeout 24h`. Loopback probe: `GET /internal/stream-survival?seconds=N`. Docs: `docs/network-deep-optimize.md`.
- **API-181 / API-212:** soft resume on top of 174/180 — on upstream **2xx**, open client SSE **immediately** (`: cd-open` + KA) then wait for first body byte (WorkBuddy/agents ~30s response-start timeout). Bootstrap re-fetch on EOF/flap (`CD_STREAM_BOOTSTRAP_RETRIES`); mid-stream soft SSE (`retryable` + ZH/EN) instead of `res.destroy`. Ops-only: `CD_DEBUG_DELAY_FIRST_CHUNK_MS` delays first-byte read after headers (default 0). Docs: `docs/network-reliability.md`.
- **API-192:** soft-map upstream CF **520–524** → CacheDeep **503** `service_unavailable` + `retryable` (never pass 524 HTML through). Soft in-flight admit/queue (`CD_MAX_INFLIGHT=16`, wait 12s, queue 40) so ~20 concurrent does not stampede shared upstream. Docs: `docs/concurrency-524.md`.
- **API-194:** mid-stream client disconnect / EOF / idle — SSE keepalive default **10s**; cancel upstream when client gone; soft SSE `code=stream_interrupted` + stable `detail` (`upstream_eof` / `upstream_idle_timeout` / …); Caddy `/v1*` `response_header_timeout 5m`, keepalive **120s**. Docs: `docs/long-stream-disconnects.md`.
- Scorer: vendored from `internal/admin-bff/sidecar/` (`decidePool`)
- Route-mix: in-process counters + optional JSONL under `/opt/cachedeep/data/route-mix/`; scrape `GET /route-mix` on loopback
- **Still TODO:** separate eco vs vision upstream URLs / keys (today one New API channel)
- **Multi OD accounts (API-153):** failover/load-split lives in **New API channels**, not this proxy. Plan: `docs/od-multi-account-routing.md`. Ops: `/opt/cachedeep/scripts/od-channel-add.sh` (needs Kyle’s 2nd+ inference key in `/opt/cachedeep/secrets/od-inference-N.env`). CN path tips: `docs/gateway-resilience.md`.

Listen: `127.0.0.1:8788` · Caddy `api.cachedeep.com/v1*` → proxy

## Admission limits

- Relay endpoints: `POST /v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages`, and `/v1beta/models/<model>:generateContent` or `:streamGenerateContent`. Model listing stays on `GET`. Other paths return 404.
- A relay request needs a key that exists in New API before it takes an inflight slot. While a deny list is set, an unreadable database returns 503.
- Request bodies must be uncompressed JSON. `CD_CHAT_BODY_LIMIT` (16 MiB) and `CD_RELAY_BODY_LIMIT` (16 MiB) cap their size. A `Content-Length` above the cap is rejected before the body is read. `CD_BODY_TIMEOUT_MS` (60 s) and `CD_HEADERS_TIMEOUT_MS` (20 s) bound reading them.
- `CD_IP_CONCURRENCY` (48) and `CD_IP_RPM` (1200) limit each client IP that Caddy passes in `X-CD-Client-IP`. Set either to 0 to disable it.
