---
cursor:
  subagentId: "bc-9bb3f3e2-a8cb-571d-ae32-72c9401f4297"
---

# Ship: API-233 — Admin average cache hit ratio (日／週)

Updated: 2026-11-30 10:21 Asia/Hong Kong (UTC+8) · **LIVE**（PR 未合併）

## Keep

- API-232 last-user `[cd-debug]` prompt prefix：**未動**（routing-proxy 未改）。

## Metric definition

**平均快取命中率** = `Σ other.cache_tokens ÷ Σ prompt_tokens`

| 項 | 來源 |
|----|------|
| hit tokens | New API consume logs `other.cache_tokens`（上游 prompt-cache hit） |
| miss tokens | `prompt_tokens − cache_tokens` |
| window | **日** = 近 24h；**週** = 近 7d（與既有 route-mix `24h`／`7d` 同一消耗紀錄） |
| API | `GET /api/admin/route-mix?range=day\|week\|24h\|7d\|30d` → `cache_hit.avg_rate_pct` |

同 Admin 用量／路由看板既用的 consume-log 來源；**不是**「有命中的請求次數 ÷ 請求數」。

## UI

| 位置 | 內容 |
|------|------|
| Admin → **營運** | 磁貼 **平均快取命中率** |
| 控制 | **日**／**週**（`data-hit-range`）；與下方路由區間 24h／7d 聯動 |
| 副標 | `{日\|週}平均 · {hit} / {prompt} 輸入權杖` |

## Live proof（2026-11-30）

| 區間 | 命中率 | 權杖 |
|------|--------|------|
| 日 | **98.6%** | 329,102,336 / 333,733,850 |
| 週 | **97.0%** | 761,346,432 / 784,732,995 |

Screenshots:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api233-cache-hit-day.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api233-cache-hit-week.png`
- Ops context: `api233-cache-hit-day-ops.png` / `api233-cache-hit-week-ops.png`
- JSON: `media/admin/api233-cache-hit-proof.json`

## Deploy

| Item | Value |
|------|-------|
| FE | `/opt/cachedeep/frontend-live/admin/index.html` + `volt/admin.js?v=api233` |
| Sidecar | `lib/route-mix-hit.js` + updated `lib/route-mix.js`；`cachedeep-opcpay` rebuilt |
| Backup | `/opt/cachedeep/backups/api233-20261130T021323Z/` |
| Smoke admin | uid 176 temp role=10 · **已 status=2 停用**；無 secrets 進 store |

## Code（repo branch）

- `opcpay-sidecar/lib/route-mix-hit.js`（純函式 + 單測）
- `opcpay-sidecar/lib/route-mix.js`（`cache_hit` 欄位 + day/week alias）
- `internal/cachedeep-web/public/admin/index.html`
- `internal/cachedeep-web/public/volt/admin.js`

## Bugbot follow-up

PR included FE that calls `/api/admin/detectors` (from live API-230 Admin). Second commit adds `lib/admin-detectors.js` + `GET /detectors` on sidecar so merge without PR #23 still works. Live VPS already had this.

## PR

https://github.com/Kylelau339/RuiC-pixel-explainer/pull/25

**未合併**（等 Kyle）。
