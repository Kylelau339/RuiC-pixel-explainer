---
cursor:
  subagentId: "bc-220f510e-d4e0-5662-bdae-a88c8d3675ba"
---

# Ship: API-245 — Admin set welcome Deep

Updated: 2026-12-08 ~12:35 Asia/Taipei · **LIVE · PR open · do not merge unless Kyle asks**

## Goal

後台可改**新用戶** welcome Deep（而家 1.0）。僅影響之後註冊；FEIYU6767 覆寫保留；不回補。

## Control location

Admin → **公告／優惠** → 「新用戶 Welcome Deep」(`#welcomeDeepForm` / `#welcomeDeepInput`)

Persists to `/opt/cachedeep/config/site.json` → `welcome_deep` via `PUT /api/site-config`. Register path already uses `welcomeDeepAmount()` (`lib/welcome.js`).

## Code

| Piece | Detail |
|-------|--------|
| `opcpay-sidecar/server.js` | PUT site-config → `requireSiteAdminOrSession`; response includes `welcome_deep` |
| `lib/site-config.js` | Already merge/normalize `welcome_deep` (default 1) |
| Admin `index.html` + `volt/admin.js` | Form + hydrate/save; stamp `?v=api245` |

## LIVE

| Item | Value |
|------|-------|
| Stamp | `api245-welcome-deep-20261208T042921Z` |
| Marker | `/opt/cachedeep/config/API245-WELCOME-DEEP.txt` |
| Backup | `/opt/cachedeep/backups/api245-welcome-deep-20261208T042921Z/` |
| FE | `admin.js?v=api245` |
| Baseline | Pulled LIVE `server.js` after bc-0c4595dd api243e restore (usage + detectors + denylist) |

## Smoke

| Check | Result |
|-------|--------|
| PUT `welcome_deep: 2` | ok · file + GET + in-container `welcomeDeepAmount()` = 2 |
| Restore `1` | ok |
| Assert script | `OK (detectors + usage board)` |
| Unauth usage / detectors | **401** (not 404) |
| `@euploading.com` send-code | **403** `disposable_email_blocked` |

## Media

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api245-welcome-deep-control.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api245-welcome-deep-control.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api245-live-admin-grep.txt`

## Out of scope

- No clawback / no backfill existing users
- FEIYU6767 signup invite amount unchanged (still replaces welcome when used)
