---
cursor:
  subagentId: "bc-9dd37194-ed25-533f-9d4d-e11cfa30546f"
---

# Ship: API-170 — CORS allowlist + force-pool strip

Updated: 2026-11-27 (Asia/Taipei) · **LIVE**

## Scope

From [docs/api-security-audit.md](../docs/api-security-audit.md) (API-167 Med):

1. New API `Access-Control-Allow-Origin: *` on `/v1` / `/api` → strip; keep allowlist only.
2. Client `x-cd-force-pool` (eco / text_simple) → ignore + strip so clients cannot force eco/vision pools.

Coordinate: merged with **API-168** (eco body scrub) + **API-171** (`max_tokens` clamp) in the same `routing-proxy/server.js` — did not clobber. Coord note: `internal/proxy-coord-api170.md`.

## Shipped

### Caddy (`api.cachedeep.com`)

- Allowlist unchanged: `Origin` `https://(www.)?cachedeep.com` (covers `/console` same-origin).
- **`header_down`** on `/v1*` and `/api*` strips upstream `Access-Control-*` (New API `*`).
- Store mirror: `internal/caddy/Caddyfile` · Live: `/opt/cachedeep/caddy/Caddyfile`

### routing-proxy

- Removed client `x-cd-force-pool` decision path.
- `stripClientForceHeaders`: drops `x-cd-force-*`, plus client-spoofed `x-cd-route-pool` / `x-cd-route-reason` / `x-cd-upstream-model` / `x-cd-vision-hint` before upstream; re-sets route headers after decidePool.
- `stripUpstreamCorsHeaders`: defense-in-depth on proxied responses.
- Preserved API-168 scrub + API-171 clamp in same file.

### Backup / marker

| Item | Path |
|------|------|
| Backup | `/opt/cachedeep/backups/api170-20261127T133405Z/` (`server.js`, `server.js.container`, `Caddyfile`) |
| Marker | `/opt/cachedeep/config/API170-CORS-FORCE-POOL.txt` |
| md5 `server.js` | `910eb55e540a4f924427e4484313b3d8` (disk = container) |
| md5 `Caddyfile` | `fd2b75fefcbf5626938e33f4f537ebc2` |

## Smoke (2026-11-27 ~21:36 Asia/Taipei)

| Check | Result |
|-------|--------|
| Evil `Origin: https://evil.example` → `/v1/models` | **no** `Access-Control-Allow-Origin` (was `*`) |
| Good `https://cachedeep.com` / `www` | single ACAO = that Origin; **no** duplicate `*` |
| Good OPTIONS preflight | 204 + allowlist CORS |
| Evil `/api/status` | no ACAO |
| `X-CD-Force-Pool: eco\|text_simple\|vision` | `forced: false`; reason never `force_pool:*`; container `forcePoolRaw` count **0** |
| Disposable `api170-smoke*` tokens | disabled after probe |

Evidence: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/api/api170-smoke.json`

## Out of scope

- Customer RPM/TPM (sibling)
- Public pricing eco filter (sibling)
- Changing New API `CORS_ALLOWED_ORIGINS` env (already set; still emitted `*` — edge strip is SSOT)
