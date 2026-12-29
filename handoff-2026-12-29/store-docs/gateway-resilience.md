# CacheDeep gateway resilience (CN path + soft 503)

Updated: 2026-12-02 (Asia/Taipei) · **API-174 LIVE** · **API-180 LIVE** · **API-210 LIVE** · **API-235 LIVE** (account-unusable failover + reaper)

Public chat path: client → `api.cachedeep.com` (DNS-grey) → Caddy → **routing-proxy** `:8788` → New API → OD channels (API-153 multi-account).

**Long agent / no Continue:** see [`network-deep-optimize.md`](./network-deep-optimize.md) — Node `requestTimeout=0`, Caddy `/v1*` **24h** R/W, SSE idle keepalives, upstream `http.Agent` reuse, channel priority 10/1.

## What clients see on upstream flaps

| Situation | Client result |
|-----------|---------------|
| One OD channel down / brief 502–504 | Proxy **retries** New API (1–2×); New API picks another channel → usually **200** |
| OD/upstream account unusable (**402**/auth/quota/5xx/no-channel) | New API `RetryTimes≥1` + auto-disable → **next healthy channel**; proxy **re-issues** (API-235). Client **200** if backup healthy. Reaper re-enables after plan reset. |
| Connection reset / dial flap to New API | Same short backoff retries |
| “No available channel…” (ability race / all drained) | One longer pause (~700ms) + retry; if still down → soft JSON below |
| All channels disabled / hard outage / every OD wallet empty | **503** CacheDeep JSON (never raw **402** / OD wallet text) |

Soft error shape (no fake completions / empty 200 tokens):

```json
{
  "error": {
    "message": "CacheDeep is temporarily unable to complete this request. Please retry shortly.",
    "type": "api_error",
    "code": "service_unavailable",
    "retryable": true,
    "detail": "No available upstream"
  }
}
```

Headers: `x-cd-retryable: 1`, `Retry-After: 2`. Optional: `x-cd-upstream-retried: 1`. OD hostnames, group names, and distributor text are scrubbed.

## Proxy knobs (`cachedeep-routing`)

| Env | Default | Meaning |
|-----|---------|---------|
| `CD_UPSTREAM_RETRIES` | `2` | Extra attempts after first failure (cap 2) |
| `CD_UPSTREAM_RETRY_MS` | `450` | Base backoff between retries |
| `CD_NO_CHANNEL_RETRY_MS` | `700` | Delay when body says “no available channel” |

## Caddy `/v1*` (CN RTT + long streams)

| Setting | Value |
|---------|-------|
| `dial_timeout` | 15s |
| `response_header_timeout` | 3m |
| `read_timeout` / `write_timeout` | **24h** (API-180; was 10m) |
| `keepalive` | **90s** · `keepalive_idle_conns` **64** (API-180; was 30s/32) |
| `flush_interval` | -1 (streaming) |

`api` stays **DNS-only grey** (preference). Do **not** invent a second CDN unless Kyle asks.

## Mainland / Cloudflare tips (optional ops)

- Keep `api` grey if orange-cloud buffering or TLS mode fights long SSE.
- Orange `@`/`www` is fine; never cache `/v1*` / `/api*`.
- Client agents: honor `retryable` + `Retry-After`; exponential backoff 1–3s is enough for flaps.
- Sticky/affinity for cache-hit% is a separate lever (see `docs/od-multi-account-routing.md` stage 2) — not part of soft-503.

## Abilities checklist

Groups `default` and `pentest` must keep **flash + eco** abilities on **both** OD channels. If Admin edits a channel and drops a group, clients get soft 503 until abilities are re-mirrored (`docs/pentest-whitelist.md` / API-173).

## Related

- Ship: `internal/api174-503-soft-fallback-ship.md`
- Long-session soft resume / no-Continue: [`network-reliability.md`](./network-reliability.md) · API-181
- Deep edge / 24h stream survival: [`network-deep-optimize.md`](./network-deep-optimize.md) · API-180
- Concurrency ≈20 → upstream CF 524 soft-map + soft admit: [`concurrency-524.md`](./concurrency-524.md) · API-192
- Multi-OD: `docs/od-multi-account-routing.md` · API-153
- Security audit: `docs/api-security-audit.md`
