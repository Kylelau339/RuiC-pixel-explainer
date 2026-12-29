---
cursor:
  subagentId: "bc-1032b046-6e9c-5f78-b370-88365d615929"
---

# Live admin audit deploy (API-254) — 2026-12-08

**When:** 2026-12-08 22:12 Asia/Taipei (14:12 UTC)  
**Main tip:** `302941f` (Merge #43; includes #42 volt deps)  
**VPS:** `root@83.229.125.201`  
**Backup:** `/opt/cachedeep/backups/api254-20261208T140939Z/`  
**Marker:** `/opt/cachedeep/config/API254-ADMIN-AUDIT-DEPLOY.txt`

## Diff-first decisions

| Path | LIVE vs `main@302941f` | Action |
|------|------------------------|--------|
| `frontend-live/volt/admin.js` | Diff = audit fixes only; LIVE markers (detectors, 賬號池, HIT_RANGE, welcome) already on main | Install main bytes |
| `frontend-live/admin/index.html` | md5 match; only stamp bump | `?v=api248` → `?v=api254` on `admin.js` |
| `volt/currency.js`, `overlay.css`, `overlay.js`, `site-announce.css` | md5 **match** | Left in place |
| `volt/site-announce.js` | LIVE **ahead** (zh-Hans / `HANS_ANNOUNCE`) | **Preserved LIVE** |
| `volt/admin-live.js` | Only stamp: LIVE `console-api.js?v=api235c` vs main `api166` | **Preserved LIVE** |
| `opcpay-sidecar/server.js` | LIVE lacked providers `windowResetsAt` writeback + Stripe HKD gross; detectors/welcome/denylist already present | Install main + **rebuild image** |
| `lib/pay-admin-auth.js` | LIVE lacked `timingSafeEqual` / `safeTokenEqual` | Install main + rebuild |
| `lib/store.js` | LIVE Stripe fallback still USD; needed for server HKD path | Install main + rebuild |

## Sidecar note

`Dockerfile` **COPY**s `server.js` + `lib/` — host overlay alone is not enough. Used `docker compose up -d --build` (not restart-only). Container verified: `body.accounts[i]` writeback + `safeTokenEqual` present.

## Proof

| Check | Result |
|-------|--------|
| `assert-admin-detectors-route.sh` | **OK** (detectors + usage board) |
| `GET /api/admin/detectors` (admin token) | **200** (`ok`, concurrency, upstream_channels, server) |
| `https://cachedeep.com/admin/` | **200** |
| `volt/admin.js?v=api254` | **200** (143071 B) |
| 6 volt deps (`site-announce.js/css`, `admin-live.js`, `currency.js`, `overlay.css/js`) | all **200** |
| Sidecar health | **healthy** / `/api/pay/health` 200 |

## Explicit non-actions

- Did not overwrite LIVE `site-announce.js` or `admin-live.js`.
- Did not whole-tree sync `frontend-live` or wipe detectors / 賬號池 / welcome / denylist.
- No repo PR (Live-only deploy from merged main).
