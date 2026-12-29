---
cursor:
  subagentId: "bc-9d970993-aa8d-5536-9a69-92139686e196"
---

# Ship: API-180 — Network deep-optimize (24h / no Continue)

Updated: 2026-11-27 22:32 Asia/Taipei (UTC+8) · **LIVE** (verified atop **API-181**; no regression of 174 retries / 181 resume)

## Goal

Kyle: AI can run **24h non-stop** — users must **not** keep clicking Continue because of *our* network (idle disconnect, proxy EOF, soft 503 path flaps, Caddy/stream cuts mid-tool). Extend API-174 baseline toward long Cursor/agent sessions.

## Audit (before)

| Layer | Finding |
|-------|---------|
| Path | client → Caddy (`api` DNS-grey) → routing-proxy `:8788` → New API → multi-OD channels |
| **Node** | `http.Server` default **`requestTimeout=300000` (5m)** — hard-kills long streams |
| **Caddy `/v1*`** | `read_timeout` / `write_timeout` **10m** (API-174) — cuts agent turns >10m |
| **fetch→New API** | undici defaults ~**300s body/headers** (and `UND_ERR_*` already listed in retry classifier) |
| Keepalive | Caddy 30s/32; Node client keepAliveTimeout **5s** |
| Channels | priority 0/0 (split) — worse prefix-cache locality for long sessions |
| API-174 | Soft 503 retries LIVE — kept intact |

### Baseline latency (2026-11-27 ~22:08 Asia/Taipei)

| Path | TTFB | First token |
|------|-----:|------------:|
| public `api.cachedeep.com` | 1681 ms | 1759 ms |
| loopback `:8788` | 1332 ms | (n/a that sample) |
| New API `:3001` | 1122 ms | 1356 ms |

## Fix (overlay-only)

| Piece | Change |
|-------|--------|
| `internal/routing-proxy/server.js` | `requestTimeout/headersTimeout/timeout=0`; `keepAliveTimeout=120s`; `upstreamFetch` via `http.Agent` keepalive (no undici body cut); SSE `:` keepalives every 15s; `/internal/stream-survival` local probe; DNS `ipv4first` |
| `docker-compose.yml` | `CD_CLIENT_KEEPALIVE_MS`, `CD_SSE_KEEPALIVE_MS`, `CD_UPSTREAM_KEEPALIVE_MS`, `CD_UPSTREAM_MAX_SOCKETS` |
| `internal/caddy/Caddyfile` | `/v1*` `read/write_timeout **24h**`, keepalive **90s** / idle_conns **64** |
| New API channels | id1 `priority=10`, id2 `priority=1` (failover-primary) |
| Preserved | API-168 eco scrub · 170 force-pool/CORS · 171 max_tokens off · 172 OD strip · 174 soft retries |

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api180-20261127T141238Z/` (+ `latency.json`) |
| Live `server.js` md5 | `fcb691878e451ce3afbdd1de24e8b524` (disk = container) |
| Marker | `/opt/cachedeep/config/API180-NETWORK-DEEP-OPTIMIZE.txt` |
| Caddy | validated + reloaded (`24h` / `90s` present in adapted JSON) |

## After numbers (n=3 avg, ~22:14 Asia/Taipei)

| Path | avg TTFB | avg first token |
|------|---------:|----------------:|
| public | **1388 ms** (−17% vs baseline single) | **1717 ms** |
| loopback `:8788` | 1571 ms | 1882 ms |
| New API `:3001` | 1394 ms | 1624 ms |

OD scrub smoke: **clean** (`chatcmpl-cd-…`, no CF/OD hop headers). Soft 503 / retry env unchanged (`retries=2`).

### Long-stream survival

| Probe | Result |
|-------|--------|
| `:8788/internal/stream-survival?seconds=3` (post-181 recreate) | **200**, done |
| `:8788/internal/stream-survival?seconds=330` on **API-180+API-181** | **330.1s**, 23 pings, `done=true`, `past_old_node_5m_kill=true`, error null · `media/network/api180-survival-330.json` |

Architectural proof also in config: Node timeout **0**, Caddy **24h** (no hard cut on our edge within a day).

### Non-regression after API-181

| Knob | Live health |
|------|-------------|
| API-174 retries | `upstream_retries=2`, `retry_ms=450`, `no_channel=700` |
| API-180 | `request_timeout_ms=0`, `sse_keepalive_ms=15000`, Caddy 24h/90s |
| API-181 | `stream_bootstrap_retries=2`, soft locales en/zh-Hans/zh-Hant |
| Channels | priority **10 / 1** |

## Docs / media (quote fodder for homepage + reliability)

- `docs/network-deep-optimize.md` — advantage bullets + numbers
- `docs/gateway-resilience.md` — updated Caddy table + API-180 pointer
- `media/network/api180-latency-public.svg`
- `media/network/api180-stream-caps.svg`
- `media/network/api180-latency-before-after.json`

## Smoke tokens

Disposable `api180-*` tokens **disabled + quota 0**; keys never stored in docs.

## Related siblings

- Reliability: soft 503 / retryable contract unchanged (API-174) — they can cite survival caps + quote line.
- Homepage copy: use one-liner from `docs/network-deep-optimize.md` (no OD names).
