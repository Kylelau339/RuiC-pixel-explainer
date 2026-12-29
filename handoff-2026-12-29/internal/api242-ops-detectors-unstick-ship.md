---
cursor:
  subagentId: "bc-94c58540-3d59-522d-a703-b50dbd51d056"
---

# API-242 — Admin Ops OD／通道卡住「讀取中」修復

**When:** 2026-12-05 ~12:46 Asia/Taipei (UTC+8)  
**LIVE stamp:** `2026-12-05T07:44:38Z` · `admin.js?v=api242r` · opcpay rebuilt (recheck)  
**Do not merge** unless Kyle asks.

> **Recheck:** API-243 (~14:24 Taipei) clobbered api242c. Kyle’s failure was real. See `internal/api242-recheck-live-clobber.md`.

## Root cause

API-240 deploy overwrote two working pieces from API-230/235:

1. **Sidecar** — `GET /api/admin/detectors` route removed from `server.js` (404 `not_found`), while `lib/admin-detectors.js` stayed in the image unused.
2. **Frontend** — `volt/admin.js` lost `fetchAdminDetectors` / `renderDetectors` / `refreshDetectors`. `renderOps` painted a hardcoded stub: `primary·ok` / `backup·unknown` / `vision·unknown`. HTML tiles for 「OD 並行」and 「上游通道」kept default `讀取中…` forever.

Not a hang/timeout/auth race — the UI never called a working endpoint.

## Fix

| Layer | Change |
|-------|--------|
| Sidecar | Restore `admin-detectors.js` + `GET /api/admin/detectors` |
| Admin JS | Restore detectors fetch/render + boot/tab/refresh wiring; fail → `讀取失敗：…` |
| LIVE HTML | `?v=api242`; 「服務狀態」; 上游副標 繁中 |

## LIVE proof

| Check | Result |
|-------|--------|
| Unauth `/api/admin/detectors` | **401** `missing_session` |
| Auth detectors | **200** · concurrency `0/20` · upstream `2/5` (3 exhausted) · all services `ok` |
| Ops UI | OD `0 / 20` · 上游 `2 / 5` · routing/new-api/opcpay/caddy ok |

### Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-ops-od-concurrency.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-ops-upstream-channels.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-ops-server-state.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api242-ops-detectors-full.png`
- JSON: `…/media/admin/api242-detectors.json`, `api242-ui-snapshot.json`

## Bugbot follow-ups

**`002862d` · LIVE api242b**
1. Incomplete upstream snapshot no longer forces `level=down` / `server.overall=down`
2. `detectorsSeq` ignores stale overlapping refresh results
3. Failure path clears meter, subs, and `#opsHealthSub`

**`863fa56` · LIVE api242c**
4. Missing `active` not coerced to `0→down`
5. Exhausted/disabled wins over `status=1` when classifying channels

## PR / branch

- Branch: `cursor/admin-ops-detectors-unstick-d056`
- PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/33
- Commits: `20fd6ba` (restore) · `002862d` / `863fa56` (Bugbot harden)

## Backup / rollback

```bash
BK=/opt/cachedeep/backups/api242-20261205T044344Z
cp -a $BK/opcpay-sidecar/server.js /opt/cachedeep/opcpay-sidecar/
cp -a $BK/frontend-live/volt/admin.js /opt/cachedeep/frontend-live/volt/
cp -a $BK/frontend-live/admin/index.html /opt/cachedeep/frontend-live/admin/
cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --build --force-recreate --no-deps opcpay-sidecar
```

## Note on backup/vision unknown

Same root cause as the loading tiles: the stub was fake provider-slot chips, not real detectors. Real server state is routing / new-api / opcpay / caddy (all ok after restore).
