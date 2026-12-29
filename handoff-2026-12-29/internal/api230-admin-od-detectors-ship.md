---
cursor:
  subagentId: "bc-e06d5e96-d960-5c55-811f-03f37bd1d679"
---

# API-230 ship — Admin OD concurrency + server state detectors

**When:** 2026-11-29 ~23:20 Asia/Taipei  
**Protect list:** untouched. Smoke admin uid 175 disabled after screenshots.

## What shipped (live)

1. **OD 並行 detector** — `GET /api/admin/detectors`  
   - Primary cap = **OD 單帳號共享並行 20** (`CD_OD_ACCOUNT_CONCURRENCY_LIMIT`, Kyle confirmed).  
   - Active count from routing-proxy `inflight.active` (all users sharing the OD account).  
   - Soft admit (`CD_MAX_INFLIGHT=16`) shown as secondary only.  
   - Levels: ok / near (≥75%) / at_cap (≥20 or soft-queue near cap).

2. **Server state** — probes routing-proxy · new-api · opcpay-sidecar · caddy.

Admin OPS tiles: 「OD 並行」 `active / 20` + meter; 「Server state」 health chips.

## Deploy

- `opcpay-sidecar` rebuilt with `lib/admin-detectors.js` + `/api/admin/detectors`
- Frontend-live: `admin/index.html`, `volt/admin.js?v=api230b`, `volt/admin.css`

## Proof

- JSON: `media/admin/api230-detectors.json` (`max`/`limit`/`od_account_limit` = 20)
- Screenshot: `media/admin/api230-ops-detectors-od20.png` (shows **0 / 20**)
- Also: `api230-ops-detectors-od-server-state.png`, `api230-ops-panel-fullpage.png`, video `api230-ops-detectors-login-to-refresh.webm`

## Branch / PR

`cursor/admin-od-concurrency-detectors-d679` · https://github.com/Kylelau339/RuiC-pixel-explainer/pull/23

## Bugbot follow-up (`66d101d`)

1. Caddy probe uses `node:http` with explicit `Host: cachedeep.com` (undici `fetch` drops Host).
2. When routing inflight missing → concurrency `level=unknown`, UI shows `— / 20` (not fake ok 0/20).
Live rebuilt; caddy still `ok` (`http_308`).
