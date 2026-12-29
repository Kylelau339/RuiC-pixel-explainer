---
cursor:
  subagentId: "bc-29692b45-72b4-5488-9ca7-84afa1804c87"
---

# API-69 ship — Admin Ops route mix charts

## Result

Polished SVG charts live on Admin Ops above the API-60 tables. Reuses `GET /api/admin/route-mix?range=` (no backend change). Eco remains Admin-only.

## Charts

| Chart | UI | Data |
| --- | --- | --- |
| 請求／權杖占比 | Donut + stacked bars | `models[].request_pct` / `token_pct` flash vs eco |
| 包額消耗 | Grouped bars | `est_burn_usd` vs `pack_credit_usd` (+ shared $20 note) |
| 命中免計少收 | Stacked bars by 24h/7d/30d | `forgone.by_kind` (CacheRatio=0 / 命中換存卡) |

Lightweight inline SVG (same craft as Finance charts). Brand: lime `#c4f041`, Saans, grid paper. Formal zh labels.

## Deploy

- Stamp: `frontend-next-20261116-145702` → `/opt/cachedeep/frontend-live`
- Cache bust: `?v=admin-ops-charts-01`
- Live: `https://cachedeep.com/admin/` → Ops
- Unauth `GET /api/admin/route-mix` still **401**

## Screenshot

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api69-ops-charts.png`
- Live VPS payload snapshot: `…/media/frontend/api69-route-mix-24h.json`

Proof page rendered production CSS + chart JS against live VPS JSON (admin gate requires console login for full SPA).

## Files

### Template (source of truth)
- `internal/frontend-template/admin.html`
- `internal/frontend-template/volt/admin.js`
- `internal/frontend-template/volt/admin.css`

### Port / live FE
- `internal/cachedeep-web/public/volt/admin.js`
- `internal/cachedeep-web/public/volt/admin.css`
- `internal/cachedeep-web/lib/generated/admin.json`

## PR

No GitHub app repo in this Project workspace — store mirror + VPS deploy only (same as API-60).
