---
cursor:
  subagentId: "bc-94c58540-3d59-522d-a703-b50dbd51d056"
---

# API-242 verify2 — LIVE Ops recheck (do not trust prior ship notes)

**When:** 2026-12-05 ~23:32–23:34 Asia/Taipei  
**Verdict:** LIVE detectors + Ops UI **work after hard refresh**. No new code clobber since api242s. Kyle likely still on stale `api243d` stub JS (CF still serves stub for that query / bare `/volt/admin.js`).

## LIVE JSON (public `GET /api/admin/detectors`, 200)

```json
{
  "ok": true,
  "at": "2026-12-05T15:34:11.927Z",
  "concurrency": { "active": 1, "limit": 20, "level": "ok", "label": "正常" },
  "upstream_channels": {
    "active": 2, "exhausted": 3, "total": 5, "level": "ok",
    "label": "2 作用中 / 5 通道 · 3 額度耗盡"
  },
  "server": {
    "overall": "ok",
    "services": [
      { "label": "routing-proxy", "state": "ok" },
      { "label": "new-api", "state": "ok" },
      { "label": "opcpay-sidecar", "state": "ok" },
      { "label": "caddy", "state": "ok" }
    ]
  }
}
```

Full body: `media/admin/api242-verify2-detectors.json`

## UI after hard refresh (Playwright, cache disabled)

| Card | Value |
|------|-------|
| Stamp | `admin.js?v=api242u` |
| OD 並行 | `0 / 20` · 正常 |
| 上游通道 | `2 / 5` · 作用中 2 · 額度耗盡 3 |
| 服務狀態 | routing-proxy / new-api / opcpay-sidecar / caddy · ok |

Screens: `media/admin/api242-verify2-{od,upstream,server,ops-full}.png`

**Note:** Server chips are **not** `primary/backup/vision`. Those three were the *broken stub*. Real chips are routing · new-api · opcpay · caddy. If Kyle still sees `backup·unknown` / `vision·unknown`, he is on the stub build.

## Why he can still say「你冇整好」

| URL | refreshDetectors | stub `primary·ok` |
|-----|------------------|-------------------|
| `/volt/admin.js?v=api242u` (current HTML) | yes | no |
| `/volt/admin.js?v=api243d` (CF HIT of old deploy) | **no** | **yes** |
| `/volt/admin.js` (no query, CF HIT) | **no** | **yes** |

## Hardening this pass (no merge)

1. Pin HTML → `?v=api242u`
2. Caddy `@adminHtml` → `Cache-Control: no-store` so Admin HTML cannot stick on `api243d`
3. Backup: `/opt/cachedeep/backups/api242t-verify2-20261205T153333Z/`

PR #33 unchanged for this verify (LIVE overlay + Caddy only). **Do not merge.**

## Tell Kyle

Hard refresh Admin Ops (or open a private window). Network tab must show `admin.js?v=api242u`. If it still shows `api243d`, that tab is the stub.
