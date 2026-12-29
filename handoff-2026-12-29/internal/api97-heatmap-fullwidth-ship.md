---
cursor:
  subagentId: "bc-86d25d72-776a-5301-8801-51f22886cb22"
---

# API-97 — Heatmap full-width (Priority #1) + cache hit measure/docs

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Priority #1 — 用量熱圖 full card width

Kyle’s stuck-left shot (`internal/api91-refs/heatmap-still-empty.png`) was still on stamp `…-api93b`. Fix now live.

| Item | Value |
|------|-------|
| Live stamp | **`frontend-next-20261117-150342-api97heat3`** |
| Cache-bust | `?v=api97-heat-03` on `console.css` / `console-app.js` |
| Method | Full FE tree cutover via `deploy-vps.sh` (27 `volt/`; rebased from live `api93b`) |

### Fix

- CSS: `.cd-heatmap_cells` / months use `grid-template-columns: repeat(var(--heat-weeks), minmax(0, 1fr))` + `width: 100%` (no fixed 11px / `max-content` left stick).
- JS: `layoutHeatmapWidth` sets `--heat-weeks` + scales `--heat-cell` from container (`ResizeObserver` + rAF). Live measure: **`--heat-weeks: 26`**, **`--heat-cell: 34px`**, cells/board width ratio **≈0.98**.

### Proof screenshots (live, modal closed)

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/heatmap-fullwidth-overview.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/heatmap-fullwidth-closeup.png`

Pixel check on closeup: heatmap band spans ~**0.94** of viewport width (left≈0.03 → right≈0.97). Empty-right gutter gone.

Temp `users.access_token` for uid 10 cleared after shots. No secrets in report.

## Also in same FE cutover (Kyle: can follow after heatmap)

### Phase D — honest hit%

Console KPI / tooltips: `Σ cacheTokens / Σ promptTokens` (New API mapped upstream hit/(hit+miss)). No call-count fake %. Admin Ops: 命中率 column + KPI tile from route-mix `cache_tokens` / `prompt_tokens`.

### Phase A — docs + console tip (繁/简/EN)

Docs `#cache-raise` tip list; console tip under heatmap; dictionary keys EN / zh-Hant / zh-Hans.

### Not done

- Phase C sticky multi-key — skipped per Kyle.
- Phase B — trivial check only: routing-proxy still model rewrite only (messages untouched).

## Files

Template SoT:

- `internal/frontend-template/volt/console.css`
- `internal/frontend-template/volt/console-app.js`
- `internal/frontend-template/console.html`
- (+ dictionaries / docs / admin for Phase A/D)

Mirrored under `internal/cachedeep-web/public/volt/`.

No GitHub PR (store + VPS).
