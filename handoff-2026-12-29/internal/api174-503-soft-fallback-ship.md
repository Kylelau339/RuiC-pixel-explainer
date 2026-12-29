---
cursor:
  subagentId: "bc-db39e53d-28fd-5a2c-bdc5-ddc034c45758"
---

# Ship: API-174 — Gateway 503 retry + soft errors

Updated: 2026-11-27 22:06 Asia/Taipei (UTC+8) · **LIVE**

## Goal

Mainland / transient upstream flaps should not hard-fail clients when another OD channel can still serve. Prefer **real failover success** over soft-lies. Never invent completions / empty 200 with fake tokens. Soften exhausted failures to CacheDeep JSON agents tolerate (`retryable: true`).

## What shipped

### routing-proxy (merge atop 168/170/171/172)

| Piece | Behavior |
|-------|----------|
| `fetchUpstreamWithRetry` | On New API **502/503/504** or connection errors → **1–2 retries** (`CD_UPSTREAM_RETRIES=2`); backoff ~450ms; “no available channel” wait ~700ms |
| Soft error | Exhausted → HTTP **503** JSON: CacheDeep message, `code=service_unavailable`, `retryable:true`, `x-cd-retryable:1`, `Retry-After:2`; detail scrubbed (no OD / group / distributor / request-id leak) |
| Headers | `x-cd-upstream-retried` / `x-cd-upstream-attempts` when a retry ran |
| Preserved | API-168 eco scrub · API-170 force-pool/CORS · API-171 max_tokens off · API-172 OD strip |

Env (compose): `CD_UPSTREAM_RETRIES=2`, `CD_UPSTREAM_RETRY_MS=450`, `CD_NO_CHANNEL_RETRY_MS=700`.

### Caddy `/v1*` (CN RTT)

| Knob | Was → Now |
|------|-----------|
| `dial_timeout` | 10s → **15s** |
| `response_header_timeout` | 2m → **3m** |
| keepalive | **30s** / `keepalive_idle_conns 32` |

No second CDN invented.

### Abilities verify

`default` + `pentest` each have **flash + eco × channels 1+2** (enabled). Channels restored `status=1` after smoke.

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api174-20261127T140106Z/` (+ failover smoke `…/api174-failover-smoke-20261127T140330Z/`) |
| Live `server.js` md5 | `30fce6a156e052ce1707dfb7110755ba` (disk = container) |
| Marker | `/opt/cachedeep/config/API174-503-SOFT-FALLBACK.txt` |
| Caddy | validated + reloaded |

## Smoke (2026-11-27 ~22:03–22:06 Asia/Taipei)

Disposable tokens `api174-smoke*` / `api174-soft*` — **disabled + quota 0**; keys never stored.

| Probe | Result |
|-------|--------|
| A both channels up | loopback + public **200** |
| B channel 1 disabled | loopback + public **200** (failover to ch2) |
| C both disabled | **503** CacheDeep `service_unavailable` + `retryable:true` + `detail=No available upstream`; **no** OD / group / CF HTML |
| D restore | channels+abilities healthy; chat **200** |

## Docs

- `docs/gateway-resilience.md` — CN path + retry/soft-error contract
- `docs/api-security-audit.md` — API-174 note on failover / soft 503
- Store mirror: `internal/routing-proxy/{server.js,docker-compose.yml,README.md}`, `internal/caddy/Caddyfile`
