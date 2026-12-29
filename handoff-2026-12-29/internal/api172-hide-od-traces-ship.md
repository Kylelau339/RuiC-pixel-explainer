---
cursor:
  subagentId: "bc-b2d406be-5ac0-5036-8ded-98b152c2a990"
---

# Ship: API-172 — Hide OpenDesign upstream traces

Updated: 2026-11-27 21:48 Asia/Taipei (UTC+8) · **LIVE**

## Goal

Clients must not learn upstream is OpenDesign. Public `/v1` shows CacheDeep only.

## Audit (before)

Live success chat (`api.cachedeep.com/v1/chat/completions`) forwarded:

| Leak | Source |
|------|--------|
| `x-request-id: <uuid>` | OD hop (same header on `amr-link.open-design.ai`) |
| `server: cloudflare`, `cf-ray`, `cf-cache-status` | OD Cloudflare (api host is DNS-grey; not CacheDeep CF) |
| `nel` / `report-to` | OD CF NEL |
| `x-new-api-version`, `x-oneapi-request-id` | New API branding |
| Body `"id":"resp_…"` | OD completion id shape |
| Channel names / `amr-link` / `open-design` | **not** seen in normal/error bodies (New API already generic `upstream_error`) |

Unauth / wrong-key / eco-reject / insane `max_tokens` already lacked OD hostname strings.

## Fix

| Layer | Change |
|-------|--------|
| `internal/routing-proxy/server.js` | `stripUpstreamProviderHeaders`; scrub OD strings; rewrite `resp_*` → `chatcmpl-cd-<hash24>`; `new_api_error` → `api_error`; models `owned_by` → `cachedeep`; SSE uses combined eco+OD scrubber (keeps API-168) |
| `internal/caddy/Caddyfile` | `/v1*` `header_down` drops OD/New API hop headers (defense in depth) |
| README | API-172 bullet |

Preserved: API-168 eco body scrub · API-170 force-pool/CORS strip · API-171 max_tokens policy (`cap=off`).

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api172-20261127T134554Z/` (`server.js`, `server.js.container`, `Caddyfile`) |
| Live `server.js` md5 | `367078f57180331c3b9038d4ee990450` (disk = container) |
| Marker | `/opt/cachedeep/config/API172-HIDE-OD-TRACES.txt` |
| Caddy | reloaded after validate |

## Smoke (2026-11-27 ~21:47 Asia/Taipei)

Disposable tokens `api172-smoke*` / `api172-smoke-final` — **disabled + quota 0**; keys never stored.

| Probe | HTTP | OD headers | OD/`resp_` body | Notes |
|-------|-----:|------------|-----------------|-------|
| `/v1/models` | 200 | clean | clean | `owned_by=cachedeep` |
| chat non-stream | 200 | clean; only `x-cd-*` + `via` | `chatcmpl-cd-…`; eco scrubbed | |
| chat SSE | 200 | clean | `chatcmpl-cd-…`; public model | |
| unauth | 401 | clean | `type=api_error` (was `new_api_error`) | |
| vision bad URL | 400 | clean | generic `upstream_error` | |
| client `…-eco` | 400 | clean | CacheDeep unknown-model | |
| insane `max_tokens` | 400 | clean | `max_tokens_insane` | API-171 intact |
| loopback `:8788` | 200 | no OD/CF/NewAPI headers | scrubbed | |

## Docs

- `docs/api-security-audit.md` — OD traces → **Fixed (API-172)**
- Public docs/console copy: not changed (already CacheDeep; OD only in internal Admin/ops docs)
