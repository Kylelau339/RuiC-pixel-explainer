# CacheDeep network reliability (soft resume · no Continue)

Updated: 2026-11-27 (Asia/Taipei) · **API-181 LIVE** (builds on **API-174** + **API-180**)

Goal for agent / Cursor clients: **24h non-stop turns** — transient 502/503/EOF/idle gaps should not force a user-visible **Continue**. Soft user copy only when truly exhausted.

## Advantage vs typical DeepSeek resellers

| Competitor-typical | CacheDeep |
|--------------------|-----------|
| Opaque CF/HTML **502/503** mid-turn | Pre-header **retries** into multi-OD New API (API-174) → usually **200** |
| Stream dies on idle / Node 5m kill | API-180: `requestTimeout=0`, upstream http.Agent, **SSE keepalives**, Caddy `/v1*` **24h** read/write |
| Abrupt TCP cut → client “Continue” | API-181: **bootstrap soft-resume** (peek first byte before client headers; re-fetch / channel switch) |
| Mid-stream destroy | Soft SSE `service_unavailable` + `retryable:true` + `[DONE]` (ZH/EN) — no `res.destroy` |
| Upstream brand / group leak | CacheDeep-only errors (`message` / `message_en` / `message_zh`); OD scrubbed (API-172) |

Public path: client → `api.cachedeep.com` (DNS-grey) → Caddy → **routing-proxy** → New API → OD channels (API-153).

## Soft resume layers

1. **API-174** — `fetchUpstreamWithRetry` on **502/503/504** + connection flaps (1–2×; ~450ms / “no channel” ~700ms). Exhausted → soft JSON.
2. **API-180** — long-session survival (no 5m Node kill; SSE `: cd-ka` every 15s; conn reuse).
3. **API-181** — stream **bootstrap**: delay client headers until first upstream byte; on EOF/flap, re-hit New API (`CD_STREAM_BOOTSTRAP_RETRIES=2`, header `x-cd-stream-resumed`). Mid-stream: prefer silent re-fetch if no assistant deltas yet; else soft SSE (not destroy). Locale from `Accept-Language` → `en` / `zh-Hans` / `zh-Hant`.

### Soft error shape (exhausted only)

```json
{
  "error": {
    "message": "CacheDeep 暫時無法完成此請求，請稍後重試。",
    "message_en": "CacheDeep is temporarily unable to complete this request. Please retry shortly.",
    "message_zh": "CacheDeep 暫時無法完成此請求，請稍後重試。",
    "type": "api_error",
    "code": "service_unavailable",
    "retryable": true,
    "detail": "…"
  }
}
```

Headers: `x-cd-retryable: 1`, `Retry-After: 2`, `x-cd-soft-locale: en|zh-Hans|zh-Hant`. Optional: `x-cd-upstream-retried`, `x-cd-stream-resumed`.

## Knobs

| Env | Default | Owner |
|-----|---------|-------|
| `CD_UPSTREAM_RETRIES` / `_RETRY_MS` / `CD_NO_CHANNEL_RETRY_MS` | 2 / 450 / 700 | API-174 |
| `CD_CLIENT_KEEPALIVE_MS` / `CD_SSE_KEEPALIVE_MS` / upstream agent | 120s / 15s / 60s | API-180 |
| `CD_STREAM_BOOTSTRAP_RETRIES` | 2 | API-181 |

Loopback survival probe (not public): `GET /internal/stream-survival?seconds=N` from inside `cachedeep-routing`.

## Related

- Gateway soft-503 contract: [`gateway-resilience.md`](./gateway-resilience.md) (API-174)
- Deep edge / latency: [`network-deep-optimize.md`](./network-deep-optimize.md) (API-180)
- Multi-OD: [`od-multi-account-routing.md`](./od-multi-account-routing.md)
- Concurrency / upstream CF 524: [`concurrency-524.md`](./concurrency-524.md) (API-192)
- Long-stream disconnect / EOF / idle: [`long-stream-disconnects.md`](./long-stream-disconnects.md) (API-194)
- Ship: `internal/api181-network-reliability-ship.md` · `internal/api192-concurrency-524-ship.md` · `internal/api194-long-stream-ship.md`
- Proofs: `media/network/api181-*` · `media/network/api192-health-inflight.json` · `media/network/api194-health.json`
