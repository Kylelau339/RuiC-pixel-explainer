---
cursor:
  subagentId: "bc-77c40469-ae5f-528f-8ef2-d4176223c4ae"
---

# API-60 ship — Admin flash/eco route mix + 命中免計少收

## Todos

| ID | Status |
| --- | --- |
| proxy-counters | done |
| sidecar-api | done |
| forgone-hit | done |
| admin-ui | done |
| deploy-smoke | done |

## API shape

`GET /api/admin/route-mix?range=24h|7d|30d`  
Auth: New API admin/root Bearer + `New-Api-User` (same gate as `/api/admin-gate/check`).  
Caddy: `cachedeep.com/api/admin*` → opcpay-sidecar `:8790`.

Response highlights:

- `models[]`: flash / eco — `request_pct`, `token_pct`, `est_burn_usd`, `pack_credit_usd`, `est_remaining_usd`
- `economics.pack`: flash `$160`, eco `$290`, **shared** `extra $20`, monthly reset `$14`
- `request_mix`: proxy/jsonl pool + reason counters
- `forgone`: 「命中免計少收」— `global_cache_ratio_0` + `free_card_rebate`, Deep + USD

Proxy scrape: `GET http://127.0.0.1:8788/route-mix` (+ JSONL `/opt/cachedeep/data/route-mix/`).

## Live proof (VPS `83.229.125.201`)

- routing-proxy rebuilt; counters + JSONL writing
- sidecar rebuilt; `buildRouteMixReport` returns ok with consume logs + proxy
- Synthetic simple → eco, vision → flash recorded in counters
- Unauth public `https://cachedeep.com/api/admin/route-mix` → 401
- Authed loopback → `ok: true`, label `內部路由`, forgone Deep > 0 while CacheRatio=0 promo on

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api60-ops-panel.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api60-route-mix.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api60-forgone-hit.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api60-admin-login-gate.png`
- Proof HTML (live API snapshot): `…/media/frontend/api60-route-mix-proof.html`

Admin browser gate requires console login; Ops UI is live on FE (`admin.html` / `volt/admin.js` / Next `admin/`). Screenshots of tables use live VPS API payload.

## Files changed

### routing-proxy
- `internal/routing-proxy/lib/counters.js` (new)
- `internal/routing-proxy/server.js`
- `internal/routing-proxy/docker-compose.yml`
- `internal/routing-proxy/README.md`

### opcpay-sidecar
- `internal/opcpay-sidecar/lib/route-mix.js` (new)
- `internal/opcpay-sidecar/lib/newapi.js` (`listConsumeLogs`)
- `internal/opcpay-sidecar/lib/free-cards.js` (`listRebatesApplied`)
- `internal/opcpay-sidecar/server.js`
- `internal/opcpay-sidecar/docker-compose.yml`

### FE + edge
- `internal/frontend-template/admin.html`
- `internal/frontend-template/volt/admin.js`
- `internal/cachedeep-web/public/volt/admin.js` (+ generated admin via port)
- `internal/caddy-Caddyfile.prod`

## PR

No GitHub app repo in this Project workspace — ship is store mirror + VPS deploy only (same pattern as prior CacheDeep sidecars).
