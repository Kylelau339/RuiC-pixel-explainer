---
cursor:
  subagentId: "bc-a604ce85-8068-5639-b2d1-885522c9a8b1"
---

# API-71 — VPS memory + network tune

Updated: 2026-11-16

## Before (audit)

### `free -h`

| | total | used | free | shared | buff/cache | available |
|--|------:|-----:|-----:|-------:|-----------:|----------:|
| Mem | 3.8Gi | 743Mi | 233Mi | 2.8Mi | 3.2Gi | 3.1Gi |
| Swap | 2.0Gi | 780Ki | 2.0Gi | | | |

Swap: `/swapfile` 2G present (confirmed).

### `docker stats --no-stream` (before limits)

| Container | MEM USAGE / LIMIT | MEM % |
|-----------|-------------------|------:|
| cachedeep-caddy | 15.49MiB / 3.83GiB | 0.39% |
| cachedeep-opcpay | 20.38MiB / 3.83GiB | 0.52% |
| cachedeep-routing | 28.91MiB / 3.83GiB | 0.74% |
| new-api | 61.02MiB / 3.83GiB | 1.56% |

No compose `mem_limit` / reservations previously. Disk ~6.1G/30G used.

### Reclaim targets (safe)

- Unused images: removed `zenika/alpine-chrome` (~958MB), `redis:7-alpine`
- `frontend-next-*`: pruned to last 2 (re-pruned after concurrent deploys)
- No dangling volumes; **no live DB wipe**

## After

### `free -h`

| | total | used | free | shared | buff/cache | available |
|--|------:|-----:|-----:|-------:|-----------:|----------:|
| Mem | 3.8Gi | 676Mi | 1.3Gi | 2.9Mi | 2.1Gi | 3.2Gi |
| Swap | 2.0Gi | 780Ki | 2.0Gi | | | |

### `docker stats --no-stream` (after limits)

| Container | MEM USAGE / LIMIT | MEM % |
|-----------|-------------------|------:|
| cachedeep-caddy | 19.56MiB / 128MiB | 15.28% |
| cachedeep-opcpay | 19.4MiB / 384MiB | 5.05% |
| cachedeep-routing | 18.47MiB / 384MiB | 4.81% |
| new-api | 33.43MiB / 1GiB | 3.26% |

Disk: **5.0G / 30G** (was 6.1G). Frontend dirs kept: `frontend-next-20261116-145702`, `frontend-next-20261116-145807` (live).

## Limits applied

| Service | mem_limit | mem_reservation | NODE_OPTIONS |
|---------|----------:|----------------:|--------------|
| new-api | 1024m | 128m | — |
| opcpay-sidecar | 384m | 64m | `--max-old-space-size=256` |
| routing-proxy | 384m | 64m | `--max-old-space-size=256` |
| caddy | 128m | 32m | — |

Compose mirrors: `internal/new-api/docker-compose.yml`, `internal/opcpay-sidecar/docker-compose.yml`, `internal/routing-proxy/docker-compose.yml`, `internal/caddy-docker-compose.yml`.

**Safety fix during apply:** store template briefly published New API as `0.0.0.0:3000`. Immediately restored **`127.0.0.1:3001:3000`** + `resend.env`. Confirmed `:3000` closed; Admin not public.

## Network / Caddy / CF

### Caddy (`internal/caddy-Caddyfile.prod` → `/opt/cachedeep/caddy/Caddyfile`)

- Apex: encode only `@static not path /api/*`
- `api`: encode only `@notstream not path /v1*`
- `/v1*`: `flush_interval -1`, `read/write_timeout 10m`, `response_header_timeout 2m`

### routing-proxy

- Chat with `stream: true` now **pipes** `Readable.fromWeb(upstream.body)` (no `arrayBuffer()` buffer).
- Non-stream still buffers JSON (needed for models filter path unchanged).

### Cloudflare

- `api.cachedeep.com` **DNS-only (grey)** — A → `83.229.125.201`, `proxied: false` (confirmed resolve to VPS IP, response via Caddy without CF-Ray).
- `@` / `www` remain orange.
- Cache Rules entrypoint created:
  1. **Never cache** paths starting `/api` or `/v1`
  2. **Cache** static extensions (js/css/images/fonts) edge TTL 86400, browser respect origin

## Smoke

| Check | Result |
|-------|--------|
| `GET :8788/health` | 200 |
| `GET :8790/health` | 200 |
| `GET :3001/api/status` | 200 |
| `GET https://cachedeep.com/` | 200 |
| Non-stream `POST /v1/chat/completions` | HTTP 200 (server token; not printed) |
| Stream `POST /v1/chat/completions` | SSE `data:` lines; ~800B in ~1.9s TTFT-ish; no error payload |

No secrets pasted to chat or this report.
