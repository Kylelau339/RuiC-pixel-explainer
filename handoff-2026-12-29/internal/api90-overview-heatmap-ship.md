---
cursor:
  subagentId: "bc-850e412d-fc3d-505c-830a-57696cd911f4"
---

# API-90 — Overview contribution heatmap

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Outcome

GitHub-style 用量熱圖 on CacheDeep console **總覽**: weeks × weekday grid from loaded consume logs (tokens/day), gray empty days, footer 累計 Token / 高峰日 / 目前連續 / 最長連續 (formal zh).

## UI

| Piece | Detail |
|-------|--------|
| Placement | Overview, below 7-day spend/traffic charts |
| Grid | Sun→Sat rows; ~26–53 weeks; month labels; Mon/Wed/Fri ticks |
| Intensity | Quartile levels 0–4 on daily tokens; level 0 gray |
| Tooltips | Date · Token · 呼叫 count |
| Footer | 累計 Token · 高峰日 · 目前連續 · 最長連續 · 少→多 legend |
| Cache-bust | `?v=api90-01` on `console.css` / `console-app.js` |

## Data

- Aggregates `user.usage` from existing `fetchSelfUsageLogs` (pageSize bumped **100→500** for longer day coverage).
- No new API / no secrets.

## Ship / collision

| Item | Value |
|------|-------|
| Template SoT | `internal/frontend-template/` console.html + volt/console-{app,css} + dictionaries |
| Ported | `internal/cachedeep-web/public/` (+ generated console.json) |
| First stamp | **`frontend-next-20261117-090507-api90`** (full Next `out/`, 27–28 volt) |
| Later live | Sibling **`frontend-next-20261117-092840-api92`** cut over after shots; **heatmap retained** (`aggregateContributionHeatmap` present, `contribHeatmapFig`, `cd-heatmap` CSS). No second API-90 cutover needed. |
| Admin OD | Separate worker (API-89); intentionally avoided FE collision |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/overview-heatmap-full.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/overview-heatmap-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/overview-heatmap-stats.png`

Prod smoke (uid 10 logs): 累計 Token **14,213,015** · 高峰日 **11/17** · 連續 **1日**. Temp `users.access_token` cleared after shots.

## Files

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/dictionaries.js`
- Mirrored under `internal/cachedeep-web/public/`

No GitHub PR (store + VPS). No secrets in chat.
