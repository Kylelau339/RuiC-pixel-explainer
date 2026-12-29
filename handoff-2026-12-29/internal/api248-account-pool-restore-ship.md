---
cursor:
  subagentId: "bc-372062e1-9dd3-5dd5-8ed8-8d20662323d5"
---

# Ship: API-248 — Ops「賬號池」restore (LIVE + repo backfill)

Updated: 2026-12-08 ~15:55 Asia/Taipei · **LIVE fixed · PR open · do not merge unless Kyle asks**

## Symptom

Kyle (angry): Ops「賬號詞／賬號池又唔見」. Screenshot showed 上游餘額／可售估值／活動／快取命中／OD並行／服務狀態 — **no 賬號池** card.

Clarification: missing UI is **賬號池** (account pool = upstream OD channels tile), not a separate keywords editor. Feature was **LIVE-only**, never on `main`.

## Root cause (which deploy wiped it)

| Fact | Detail |
|------|--------|
| Good | API-245 backup `…/api245-welcome-deep-20261208T042921Z/frontend-admin/index.html` still had `opsUpstreamChannels` tile titled **上游通道** |
| Bad | API-247 pre-change backup `…/api247-admin-js-dup-20261208T072652Z/index.html` already had **0** `opsUpstreamChannels` |
| LIVE mtime | `admin/index.html` + `admin.js` both `2026-12-08 07:27:00Z` = API-247 stamp |
| Mechanism | API-247 HTML overlay (HIT_RANGE SyntaxError fix / cache-bust) **dropped the upstream-channels tile** while JS render for `#opsUpstreamChannels*` remained |

Same wipe class as API-240 / API-242 / API-243: partial Admin overlay without diffing LIVE Ops detectors tiles.

## Fix (LIVE, surgical — no clobber)

| Item | Value |
|------|-------|
| Stamp | `20261208T074706Z` |
| Marker | `/opt/cachedeep/config/API248-ACCOUNT-POOL.txt` |
| Backup | `/opt/cachedeep/backups/api248-account-pool-20261208T074706Z/` |
| HTML | Re-insert Ops tile **between OD 並行 and 服務狀態**, title **賬號池**, ids unchanged (`opsUpstreamChannels*`) so existing detectors JS fills it |
| Also | `Server state` heading → `服務狀態`; cache-bust `admin.js?v=api248` / `admin.css?v=api248`; marker comment `api248-account-pool` |
| JS | Fallback label `上游通道狀態` → `賬號池狀態`; **single** `HIT_RANGE_TO_ROUTE` kept (api247) |
| `server.js` | **unchanged** (detectors API already present) |

## Protecteds (post-fix)

| Keep | Status |
|------|--------|
| `GET /api/admin/detectors` | assert **OK**; unauth **401**; live payload `upstream_channels` **2/5** (2 active · 3 exhausted) |
| `/api/pay/admin/usage` 數據看板 | unauth **401** (not 404) |
| `@euploading.com` denylist | **403** `disposable_email_blocked` |
| welcome Deep Admin form | `welcomeDeepForm` still in HTML; `site.json` untouched |
| api247 HIT_RANGE | **1** top-level `const HIT_RANGE_TO_ROUTE` |
| Assert | `opcpay-sidecar/scripts/assert-admin-detectors-route.sh` → **OK (detectors + usage board)** |

## Proof

**Before (Kyle):**  
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api248-kyle-account-keywords-missing-20261208.png`

**After (Ops 賬號池 visible · live detectors 2/5):**  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api248-ops-account-pool-after.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api248-ops-account-pool-after-full.png`  
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api248-ops-account-pool-after.webm`  
- Detectors JSON: `…/media/admin/api248-detectors-live.json`  
- Public HTML: `https://cachedeep.com/admin/` contains `賬號池` + `admin.js?v=api248`

Note: browser after-shots used a faked admin-gate session + **real** `buildAdminDetectors()` payload (no admin password in agent). Numbers match LIVE `2/5`.

## Repo backfill PR

Branch `cursor/api248-account-pool-23d5` syncs LIVE Admin overlay into:

- `internal/cachedeep-web/public/admin/index.html`
- `internal/cachedeep-web/public/volt/admin.js`

`opcpay-sidecar/server.js` / `lib/admin-detectors.js` already on `main` and identical to LIVE for detectors — **not** overwritten (would regress newer Stripe bits on main vs LIVE).

**Do not merge unless Kyle asks** — LIVE already fixed via overlay; merge reduces re-clobber risk on next FE deploy from repo.

## Kyle action

1. Hard refresh `https://cachedeep.com/admin/` (must load `admin.js?v=api248`).
2. Ops tab → confirm **賬號池** next to OD 並行 (expect ~`2 / 5` while 3 channels exhausted).
3. Merge PR only when you want main to keep the tile.
