# CacheDeep network deep-optimize (long agent sessions)

Updated: 2026-11-27 (Asia/Taipei) · **API-180 LIVE** (extends API-174; **API-181** soft-resume stacked on top — do not regress)

## Quote-ready advantage (homepage / reliability siblings)

- **24h stream budget on our edge** — Caddy `/v1*` `read_timeout` / `write_timeout` = **24h** (was 10m). We do not cut a long Cursor/agent turn because *our* reverse proxy gave up.
- **No Node 5-minute kill** — routing-proxy sets `requestTimeout` / `headersTimeout` = **0** (Node 18+ default was **300s**). That default alone forced mid-tool “Continue”.
- **Silent mid-tool keepalives** — while upstream is quiet (thinking / tools), we emit SSE comments (`:` lines) every **15s** so NAT/firewall idle cuts are less likely. Clients ignore comments; the turn stays open.
- **Connection reuse** — keep-alive pool Caddy→proxy (90s / 64 idle) and proxy→New API (`http.Agent` keepalive 60s, 64 sockets). Avoids undici fetch’s **300s body timeout** on the New API hop.
- **Soft failover still on** — API-174 retries 502/503/504 + connection flaps so multi-OD (API-153) can win before the client sees an error; exhausted → CacheDeep `service_unavailable` + `retryable: true` (no fake tokens, no OD leak).
- **Failover-primary channels** — OD channel **1 priority 10**, channel **2 priority 1** (same models). Healthy primary sticks for cache locality; auto_ban / drain still fails over.

**One-liner:** CacheDeep keeps long agent streams alive — users should not click Continue because of *our* idle disconnect, proxy EOF, or stream timeout.

Do **not** name OpenDesign / OD / distributor hosts in public marketing.

## Path (no OD names on the wire to clients)

```
Client → api.cachedeep.com (DNS-grey)
      → Caddy (flush_interval -1, 24h R/W, keepalive 90s)
      → routing-proxy :8788 (model rewrite · scrub · retry · SSE KA)
      → New API :3000 (billing · channel select)
      → upstream channels (multi-account failover)
```

`api` stays **DNS-only grey** (preference). Orange `@`/`www` never caches `/v1*`.

## Before → after (measured 2026-11-27 Asia/Taipei)

Public `POST /v1/chat/completions` stream (`max_tokens=64`, trivial prompt):

| Metric | Before (API-174 baseline) | After (API-180) |
|--------|--------------------------:|----------------:|
| TTFB | 1681 ms (n=1) | **1388 ms** avg (n=3) |
| First token | 1759 ms | **1717 ms** avg (n=3) |

Hop context (after, avg n=3): loopback `:8788` TTFB ~1571 ms · New API `:3001` ~1394 ms. Upstream model time dominates; our win is **survival caps + reuse**, not shaving the model.

| Cap | Before | After |
|-----|--------|-------|
| Node `requestTimeout` | 300s | **0** (unlimited) |
| Caddy `/v1*` read/write | 10m | **24h** |
| Caddy keepalive | 30s / 32 | **90s / 64** |
| Proxy→New API body timeout | undici ~300s | **http.Agent, no body timeout** |
| SSE idle ping | none | **15s** comments |
| Channel priority | 0 / 0 (split) | **10 / 1** (primary+failover) |

Long-stream survival probe (loopback, no upstream): `GET :8788/internal/stream-survival?seconds=330` — **passed** on live **API-180+API-181** stack: **330.1s**, 23 pings, `past_old_node_5m_kill=true` (2026-11-27 22:32 Asia/Taipei). Artifact: `media/network/api180-survival-330.json`.

## Knobs

| Env / setting | Default | Role |
|---------------|---------|------|
| `CD_CLIENT_KEEPALIVE_MS` | 120000 | Client↔proxy HTTP keep-alive |
| `CD_SSE_KEEPALIVE_MS` | 15000 | SSE comment interval (0=off) |
| `CD_UPSTREAM_KEEPALIVE_MS` | 60000 | Proxy→New API agent |
| `CD_UPSTREAM_MAX_SOCKETS` | 64 | Max sockets to New API |
| API-174 retries | 2 / 450ms / 700ms | Soft 503 path unchanged |

## What we do **not** claim

- We cannot silence Continue when the **model/upstream** itself errors or the **client** drops Wi‑Fi.
- Mid-stream **resume of already-emitted tokens** after a hard TCP death still needs client support; our job is to **not cause** that death.
- No second CDN invented; no OD traces on `/v1` (API-172).

## Stack with API-181 (do not regress)

| Layer | Contract |
|-------|----------|
| API-174 | `CD_UPSTREAM_RETRIES=2` soft 503 / failover retries |
| API-180 | 24h Caddy · Node timeout 0 · SSE idle KA · http.Agent reuse · channel priority 10/1 |
| API-181 | Stream bootstrap soft-resume + mid-stream soft SSE (no `res.destroy`); see [`network-reliability.md`](./network-reliability.md) |

## Related

- Soft resume / bilingual soft errors: [`network-reliability.md`](./network-reliability.md) (API-181)
- Soft 503 / CN path: [`gateway-resilience.md`](./gateway-resilience.md) (API-174)
- Long-stream disconnect / EOF: [`long-stream-disconnects.md`](./long-stream-disconnects.md) (API-194)
- Multi-channel: [`od-multi-account-routing.md`](./od-multi-account-routing.md) (API-153)
- Ship: `internal/api180-network-deep-optimize-ship.md` · `internal/api194-long-stream-ship.md`
- Media: `media/network/api180-latency-public.svg`, `api180-stream-caps.svg`, `api180-latency-before-after.json`
