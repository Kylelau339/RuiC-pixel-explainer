---
cursor:
  subagentId: "bc-94c58540-3d59-522d-a703-b50dbd51d056"
---

# API-242 recheck — Kyle was right; LIVE clobbered again

**Recheck:** 2026-12-05 ~15:40–15:45 Asia/Taipei  
**Earlier claim invalid after:** API-243 deploy `2026-12-05T06:24:30Z` UTC (~14:24 Taipei)

## Exact failure Kyle still saw

| Surface | Observed on recheck (before restore) |
|---------|--------------------------------------|
| Admin JS | `https://cachedeep.com/volt/admin.js?v=api243d` — **no** `refreshDetectors` / `wireDetectors` |
| OD 並行 | metric `—`, note eternal `讀取中…` |
| 上游通道 | **tile missing** from HTML |
| 服務狀態 / Server state | stub chips `primary · ok` / `backup · unknown` / `vision · unknown` |
| API | `GET /api/admin/detectors` → **404** `{"error":"not_found","path":"/api/admin/detectors"}` (local `:8790` + public) |

Root: API-243 admin usage-board LIVE overlay overwrote our api242c detectors restore (same failure mode as API-240).

## Fresh restore (this recheck)

| Item | Value |
|------|-------|
| Stamp | `2026-12-05T07:44:38Z` UTC · `admin.js?v=api242r` |
| Backup | `/opt/cachedeep/backups/api242-recheck-20261205T074408Z/` |
| Detectors API | **200** · concurrency `0/20` · upstream `2/5` · services routing/new-api/opcpay/caddy `ok` |
| Ops UI | OD `0 / 20` · 上游 `2 / 5` · 服務狀態 real chips |

Kept API-243 usage-board JS; re-added detectors wiring + 上游通道 tile + detectors route.

## Screenshots

**Before (Kyle view)**  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-before-od.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-before-server.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-before-full.png`

**After restore**  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-after-od.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-after-upstream.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-after-server.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-recheck-after-full.png`  
- JSON: `…/media/admin/api242-recheck-detectors.json`

## PR

[#33](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/33) updated with LIVE-synced overlay (`5e4837b`) so merge/deploy keeps usage-board **and** detectors. **Do not merge unless Kyle asks** — LIVE already fixed via overlay; merge reduces re-clobber risk on next FE deploy from repo.
