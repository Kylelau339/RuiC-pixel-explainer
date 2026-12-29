---
cursor:
  subagentId: "bc-9dd37194-ed25-533f-9d4d-e11cfa30546f"
---

# Proxy coordination — API-170

Updated: 2026-11-27 (Asia/Taipei)

**Owns (API-170):**
- `internal/routing-proxy/server.js` — remove client `x-cd-force-pool` / `x-cd-force-*` abuse; strip those headers before upstream; strip upstream `Access-Control-*` when copying response headers.
- `internal/caddy/Caddyfile` — on `api.cachedeep.com` `/v1*` and `/api*`, `header_down` strip upstream CORS so only allowlist `@cors` for `https://(www.)cachedeep.com` (covers `/console`).

**Do not clobber (siblings):**
- **API-168** (`bc-f443aed0-…`): eco → public model rewrite in chat/stream bodies.
- **API-171** (`bc-e407616e-…`): `max_tokens` clamp on chat.

**Merge rule:** Before recreate, `diff` live `/opt/cachedeep/routing-proxy/server.js` vs store; keep sibling hunks. Backup under `/opt/cachedeep/backups/api170-*`.

**Shipped:** 2026-11-27 Asia/Taipei — live backup `api170-20261127T133405Z`; store+live `server.js` includes API-168 scrub + API-170 strip + API-171 clamp. See `internal/api170-cors-force-pool-ship.md`.
