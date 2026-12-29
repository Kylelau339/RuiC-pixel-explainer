---
cursor:
  subagentId: "bc-1fd5c49f-b198-5a5c-b635-e17d9e51baf6"
---

# API-101 — Usage latency color bands (50 / 90)

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Change

Console 延遲 colors (seconds), classes unchanged:

| Band | Class | Old | New |
|------|--------|-----|-----|
| Green | `is-lat-ok` | ≤25s | **≤50s** |
| Orange/yellow | `is-lat-warn` | 26–50s | **51–90s** |
| Red | `is-lat-bad` | >50s | **≥91s** |

JS: `latencyBandClass` → `n <= 50000` / `n <= 90000` / else.  
CSS: comment only (bar/text colors already green / `#c9a227`/`#a88912` / red).

## Ship

| Item | Value |
|------|-------|
| Live stamp | **`frontend-next-20261117-162517-api101lat`** |
| Base | Rebased from live **`api100leg`** (full tree pull + overlay) |
| Method | Full FE cutover via `deploy-vps.sh` (**27** `volt/`) |
| Cache-bust | `?v=api101-lat-01` on `console-app.js` / `console.css` |
| Prefs | Already locked in `preferences.md` |

## Smoke (live)

| Check | Result |
|-------|--------|
| Origin JS | `n <= 50000` / `n <= 90000` in `console-app.js?v=api101-lat-01` |
| Origin CSS | comment `≤50s` / `51–90s` / `≥91s` |
| Sample rows | **42/48/35/14s → green**; **51/55/73/89s → warn**; KPI **35 秒** green |
| Red | no ≥91s rows in sample |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-latency-bands-table.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-latency-bands-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-latency-bands-overview.png`

Also `/opt/cursor/artifacts/media/console/`. (Login-gate leftover from first attempt kept; ignore.)

## Files

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- Mirrored: `internal/cachedeep-web/public/volt/console-app.js` + `console.css`

Temp `users.access_token` for uid 10 cleared after shots. No secrets in report. Store + VPS only (no GitHub PR).
