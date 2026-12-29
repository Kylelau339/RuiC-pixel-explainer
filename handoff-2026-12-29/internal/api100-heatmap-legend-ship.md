---
cursor:
  subagentId: "bc-a37c6fa5-c8df-5a8c-b441-6ab6b70bbfcd"
---

# API-100 — Heatmap legend overflow (少→多)

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Bug

Kyle shot `internal/api91-refs/heatmap-legend-overflow.png`: Activity footer legend (少→多) stuck out past the green `.cd-heatmap` card on the right after API-97 full-width cells (`width: 100%` on `.cd-heatmap_cell`).

## Fix

Legend swatches no longer inherit grid cell sizing. Footer flex containment tightened.

```css
.cd-heatmap_footer { width: 100%; min-width: 0; box-sizing: border-box; }
.cd-heatmap_stats { min-width: 0; flex: 1 1 auto; }
.cd-heatmap_legend { flex: 0 1 auto; max-width: 100%; min-width: 0; margin-left: auto; }
.cd-heatmap_legend .cd-heatmap_cell {
  flex: none;
  width: 11px; height: 11px; min-width: 11px; max-width: 11px;
  aspect-ratio: auto;
}
```

Full-width heatmap preserved (`minmax(0,1fr)` + `layoutHeatmapWidth` / `--heat-weeks`).

## Deploy

| Item | Value |
|------|-------|
| Stamp (this cutover) | **`frontend-next-20261117-161924-api100leg`** |
| Cache-bust at ship | `?v=api100-leg-01` on `console.css` / `console-app.js` |
| Base | Rebased from live **api98b / api97heat3** lineage (CSS diff = legend-only vs then-live) |
| Method | Full FE tree via `deploy-vps.sh` |
| Later stamps | Sibling deploys advanced live to **api102og**; **legend CSS still present** on live `console.css` |

## Proof (live, uid 10)

DOM measure on `#contribHeatmapFig` vs `.cd-heatmap_legend`:

```js
{ inside: true, delta: -17.02, weeks: '26', cell: '34px', ratio: 0.9799 }
```

- `inside: true` — legend right ≤ figure right  
- `delta ≈ -17px` — inset inside green card (not past border)  
- `ratio ≈ 0.98` — full-width heatmap intact  

Screenshots:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api100-heatmap-legend-overview.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api100-heatmap-legend-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api100-heatmap-legend-tight.png`

Also under `/opt/cursor/artifacts/media/console/`.

## Files

- `internal/frontend-template/volt/console.css` (SoT)
- `internal/cachedeep-web/public/volt/console.css` (mirror)
- `internal/frontend-template/console.html` (cache-bust at ship; later siblings may bump `?v=`)

## Security

Temp `users.access_token` for uid 10 minted for screenshots only; cleared after. No secrets in this note / media.
