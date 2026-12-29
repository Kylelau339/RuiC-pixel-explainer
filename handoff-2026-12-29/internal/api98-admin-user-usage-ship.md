---
cursor:
  subagentId: "bc-1aeec811-c60d-5f00-ad91-7c87b323d4f2"
---

# API-98 ship — Admin per-user history + flash/eco

**Date:** 2026-11-17 (Asia/Taipei)  
**Task:** Admin cannot see all people usage history, nor flash vs eco.

## Shipped

### Sidecar
- New `GET /api/pay/admin/users/:id/usage?range=24h|7d|30d` (admin session role ≥ 10)
- Aggregates New API consume logs for that username: tokens, spent Deep, cache hit/miss, **flash vs eco** from `model_name`
- Rows (≤100) include route label `flash|eco`, cache, Deep, latency
- File: `internal/opcpay-sidecar/lib/user-usage.js` + `server.js` route

### Routing proxy (logging fix)
- Eco is **not** stripped before New API — rewrite still sends `deepseek-v4.1-flash-eco`
- JSONL now records `client_model`, `upstream_model`, `eco_rewrite`, `auth_fp` (sha256 prefix only; never raw key)
- Ops route-mix (API-60/69) unchanged as global mix; per-user comes from New API logs

### Admin FE
- Users drawer: **用量紀錄 · flash / eco** with 24h/7d/30d, summary, split table, history rows
- Template: `admin.html` + `volt/admin.js` + `volt/admin.css`
- Eco remains Admin-only (prefs: one public model id)

### Deploy
| Item | Value |
| --- | --- |
| FE live | **`frontend-next-20261117-155259-api98b`** |
| Base | Rebased on **`api97heat3`** (heatmap preserved; do not block API-97 full-width) |
| Sidecar / proxy | Rebuilt on VPS |

## Smoke
| Check | Result |
| --- | --- |
| `kylelau340` usage 7d | flash ~97% / eco ~3% requests; cache hit rate ~93% |
| Unauth usage | **401** |
| Live `/admin/` markup | contains 用量紀錄 / userUsageBlock |
| Heatmap files | still present in live `console-app.js` |
| JSONL | `client_model` + `auth_fp` on new rows |

## Screenshots (`media/admin/`)
- `api98-users-list.png` — live Users list
- `api98-user-usage-drawer.png` — summary + flash/eco split (live API proof render)
- `api98-user-usage-rows.png` — history rows with route labels
- `api98-usage-proof.html` — same payload (no secrets)
- Gate fallbacks: `api98-admin-login-gate.png`, `api98-console-login-gate.png`

## Security
- Screenshot agent briefly exposed the prior `CD_NEWAPI_ADMIN_TOKEN` in its transcript.
- **Rotated:** deleted leaked `user_access_tokens` row; inserted new PAT; updated `/opt/cachedeep/secrets/newapi-admin.env`; sidecar recreated; old token **401**; usage API ok with new token.
- No token values in this note / media.

## Out of scope
- API-97 heatmap full-width polish (sibling)
- Public/console exposure of eco

## Paths
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/user-usage.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/routing-proxy/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/routing-proxy/lib/counters.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/admin.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/admin.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/admin.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api98-*.png`
