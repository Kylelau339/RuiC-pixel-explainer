---
cursor:
  subagentId: "bc-3c039792-999a-5c77-8eb7-1c9fc7f8be3d"
---

# API-72 — Console API keys layout overflow

## Cause
Right-column key rows used CSS grid with `token-actions { min-width: max-content }` and an `auto` track, so action buttons (`複製 / 編輯 / 停用 / 刪除`) forced the row wider than the white `.cd-panel`.

## Fix (containment only)
Template source of truth: `internal/frontend-template/volt/console.css` (ported to `internal/cachedeep-web/public/volt/`).

- `.token-row` → flex + wrap; identity/key/actions shrink (`min-width: 0`); meta stays full width
- `.token-actions` → drop `min-width: max-content`; allow wrap inside the card
- `.cd-keys_shelf` / `.cd-keys_list` → `min-width: 0; max-width: 100%`
- Cache bust in template: `console.css` / `console-app.js` `?v=api72-01` (store HTML later shows `api73-01` from parallel edit; **live** stamp below serves the fixed CSS)

No redesign; lime / zh copy unchanged. Markup in `console.html` keys panel unchanged.

## Deploy
| Item | Value |
|------|-------|
| Done? | **Yes** |
| Stamp | `frontend-next-20261117-000915` → `/opt/cachedeep/frontend-live` |
| Live CSS | `https://cachedeep.com/volt/console.css?v=api72-01` (flex wrap; no `max-content` on actions) |

## Smoke (puppeteer geometry)
Viewport 1280 / 1100 / 900 / 390: **0px** row/actions overflow past `.cd-panel`; all four action buttons fully inside.

## Screenshots
- `/cursor/stores/self/media/console/api-keys-layout-before.png` (Kyle bug)
- `/cursor/stores/self/media/console/api-keys-overflow-bug.png` (same source)
- `/cursor/stores/self/media/console/api-keys-layout-after-desktop.png`
- `/cursor/stores/self/media/console/api-keys-layout-after-narrow.png`
- `/cursor/stores/self/media/console/api-keys-layout-after-mobile.png`
