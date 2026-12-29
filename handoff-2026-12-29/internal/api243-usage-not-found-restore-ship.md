---
cursor:
  subagentId: "bc-0c4595dd-174b-554f-8b47-59248566f6a7"
---

# Ship: API-243 usage board `not_found` restore

Updated: 2026-12-08 ~12:30 Asia/Taipei · **LIVE restored · PR #34 `81d19cf` · do not merge unless Kyle asks**

## Symptom

Admin「數據看板」showed `不對客·24h·not_found` / table `not_found` (Kyle screenshot `media/admin/api243-kyle-not-found-20261208.png`).

## Root cause

| Item | Value |
|------|-------|
| Endpoint | `GET /api/pay/admin/usage` → **404** `{error:not_found,path:/admin/usage}` |
| Detectors | Still present (401 unauth — route exists) |
| Wipe | **API-242 detectors not_found restore** overwrote LIVE `server.js` at **2026-12-06 13:28:31Z** without the API-243 usage import/handler |
| Follow-on | Container recreate ~13:33Z (API-244 window) used that server |

Same class as prior Ops detectors clobber: partial `server.js` ship drops Admin routes.

## LIVE restore

| Item | Value |
|------|-------|
| Stamp | `api243-usage-restore-20261208T042357Z` |
| Backup | `/opt/cachedeep/backups/api243-usage-restore-20261208T042357Z/` |
| Marker | `/opt/cachedeep/config/API243-USAGE-NOT-FOUND-RESTORE.txt` |
| Change | Surgical: re-add `buildAdminUsageBoard` import + `pathname === "/admin/usage"` handler; **kept** detectors, denylist, orders enrich |
| FE | `admin.js?v=api243e` |

## LIVE proof

| Check | Result |
|-------|--------|
| `buildAdminUsageBoard(24h)` | **ok** · total **498** · sample `kylelau340` + email |
| `buildAdminDetectors()` | **ok** · concurrency / upstream_channels / server |
| Unauth `/api/pay/admin/usage` | **401** `missing_session` (not 404) |
| Unauth `/api/admin/detectors` | **401** `missing_session` (not 404) |
| `@euploading.com` register | **403** `disposable_email_blocked` |
| Assert script | `assert-admin-detectors-route: OK (detectors + usage board)` |

## Harden

`opcpay-sidecar/scripts/assert-admin-detectors-route.sh` now also requires:

- `buildAdminUsageBoard` import
- `pathname === "/admin/usage"` handler
- `lib/admin-usage-board.js` present
- HTTP probe: usage must **not** be 404

## Media

- `media/admin/api243-kyle-not-found-20261208.png` — Kyle bug
- `media/admin/api243-usage-restore-proof.png` / `.html` — LIVE restore table
- `media/admin/api243-usage-restore-smoke.txt` / `api243-usage-restore-http.txt`

## Rollback

```bash
BK=/opt/cachedeep/backups/api243-usage-restore-20261208T042357Z
cp -a $BK/opcpay-sidecar/server.js /opt/cachedeep/opcpay-sidecar/
cp -a $BK/opcpay-sidecar/scripts/assert-admin-detectors-route.sh /opt/cachedeep/opcpay-sidecar/scripts/
cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --build opcpay-sidecar
```

## Notes

- Do **not** merge PR unless Kyle asks. No clawback.
- Prefs: after any LIVE `server.js` change run the expanded assert script.
- PR #34 commit `81d19cf` — repo `server.js` + `lib/admin-detectors.js` + expanded assert synced from LIVE restore.
