---
cursor:
  subagentId: "bc-29970155-3b54-56cf-8ef6-3ce9a8ec7fb3"
---

# Proxy coordination — API-181 (network soft reliability)

Updated: 2026-11-27 (Asia/Taipei)

**Owns (API-181):**
- `internal/routing-proxy/server.js` — long-session soft resume on top of API-174:
  - stream bootstrap (delay client headers until first upstream byte; retry on EOF/flap)
  - SSE keepalive comments to client
  - mid-stream soft close (no `res.destroy`) when unrecoverable
  - bilingual CacheDeep soft errors (ZH/EN) only after retries exhausted
  - undici Agent long `headersTimeout` + disabled `bodyTimeout` for SSE
- Docs: `docs/network-reliability.md` (advantage) · ship `internal/api181-network-reliability-ship.md`
- Media: `media/network/api181-*`
- VPS lock: `/opt/cachedeep/config/VPS-OVERLAY-LOCK` (serialize with siblings)

**Do not clobber:**
- **API-174** (`bc-db39e53d-…`): `fetchUpstreamWithRetry` 502/503/504 + flaps; soft `service_unavailable` + `retryable`; Caddy dial 15s / header 3m / keepalive 30s. **Keep env defaults.**
- **API-168/170/171/172** eco scrub · force-pool/CORS · max_tokens off · OD strip.
- **API-180** network-deep-optimize (`bc-9d970993-…`): owns long-stream **survival** knobs already live — `upstreamFetch` / http.Agent keepalive, `CD_SSE_KEEPALIVE_MS`, Node `requestTimeout=0`, `/internal/sse-survival` probe, Caddy budgets. API-181 **builds on** that (bootstrap soft-resume + bilingual soft close); do not strip 180 keepalives. Share `VPS-OVERLAY-LOCK`.

**Merge rule:** Before recreate, `diff` live `/opt/cachedeep/routing-proxy/server.js` vs store; keep sibling hunks. Backup under `/opt/cachedeep/backups/routing-proxy-api181-*`.
