---
cursor:
  subagentId: "bc-0c4595dd-174b-554f-8b47-59248566f6a7"
---

# Ship: API-243 — Admin usage board show which user

Updated: 2026-12-05 14:50 Asia/Taipei · **LIVE + PR (do not merge unless Kyle asks)**

## Hotfix (Bugbot)

| Issue | Fix |
|-------|-----|
| `wireUsageBoard` never called | Boot now calls `wireUsageBoard()` — `54e1ef9` · LIVE `admin.js?v=api243b` |
| Stuck on page 1 | Prev/next pager when `total > pageSize` |
| Pager `hidden` overridden by flex | `#usageBoardPager[hidden]{display:none!important}` — `a980de3` · LIVE `api243c` |
| Pager not synced on load/error | `syncUsageBoardPager()` always; skip mutate while loading |
| In-flight filters dropped | `seq` supersede — apply opts first — `4dedfac` · LIVE `api243d` |
| CI on head `4dedfac` | **Green** — Approval + Bugbot + Security (2026-12-05 ~14:59 Asia/Taipei) |

## Goal

Admin／後台「數據看板」每列顯示請求用戶（username + email；id 備援），可按 username 篩選。客端 console 用量表不變（仍只見自己）。

## LIVE deploy

| Item | Value |
|------|-------|
| Stamp | `api243-20261205T062314Z` |
| Marker | `/opt/cachedeep/config/API243-ADMIN-USAGE-USER.txt` |
| Backup | `/opt/cachedeep/backups/api243-20261205T062314Z/` |
| Sidecar | `cachedeep-opcpay` healthy · `127.0.0.1:8790` |
| FE | `admin.js?v=api243` + `admin.css?v=api243` on `/opt/cachedeep/frontend-live` |

### Files pushed

- `opcpay-sidecar/lib/admin-usage-board.js` (new)
- `opcpay-sidecar/server.js` → `GET /api/pay/admin/usage`
- `frontend-live/volt/admin.js`
- `frontend-live/volt/admin.css`
- `frontend-live/admin/index.html`（新 tab「數據看板」）

## API

`GET /api/pay/admin/usage?range=24h|7d|30d&username=&p=&page_size=`

- Auth: New API session role ≥ 10（unauth → **401** `missing_session`）
- Rows: `user{id,username,email}` + model/route/tokens/cache/deep/latency
- Eco 仍 Admin 可見（`route` pill）；客端 console 不改、不洩 eco
- Latency bands：綠 ≤50s / 橙 51–90s / 紅 ≥91s（同 console prefs）

## LIVE smoke

| Check | Result |
|-------|--------|
| Health | 200 `opcpay-sidecar` |
| `buildAdminUsageBoard(24h)` | **ok** · total **1944** · sample rows have `kylelau340` + email |
| Filter `username=xiaopchong` | **ok** · total **544** · email `z6e@qq.com` |
| Unauth `/api/pay/admin/usage` | **401** |
| Public FE | `admin.js?v=api243` **200** · tab「數據看板」in `/admin/` |
| Customer console `#usage` | headers 時間/模型/Tokens/快取命中價/費用/延遲 — **no 用戶** |

## Proof (`media/admin/`)

| Artifact | Path |
|----------|------|
| LIVE API→table proof PNG | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api243-usage-board-proof.png` |
| Same HTML | `…/media/admin/api243-usage-board-proof.html` |
| Smoke JSON | `…/media/admin/api243-usage-board-smoke.json` |
| Admin gate (no creds) | `…/media/admin/api243-live-admin-gate.png` |
| Console usage (no 用戶) | `…/media/admin/api243-live-console-usage.png` |

Live Admin UI screenshot with session was blocked by login gate (no admin password in agent). Table proof is from LIVE sidecar `buildAdminUsageBoard` output.

## Rollback

```bash
BK=/opt/cachedeep/backups/api243-20261205T062314Z
cp -a $BK/opcpay-sidecar/server.js /opt/cachedeep/opcpay-sidecar/
cp -a $BK/opcpay-sidecar/lib/* /opt/cachedeep/opcpay-sidecar/lib/
rm -f /opt/cachedeep/opcpay-sidecar/lib/admin-usage-board.js
cp -a $BK/frontend-live/volt/admin.js /opt/cachedeep/frontend-live/volt/
cp -a $BK/frontend-live/volt/admin.css /opt/cachedeep/frontend-live/volt/
cp -a $BK/frontend-live/admin/index.html /opt/cachedeep/frontend-live/admin/
cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --build opcpay-sidecar
```

## Notes

- Related: API-98 per-user drawer；API-112 console board；API-240 orders user enrich
- Do **not** merge PR unless Kyle asks
