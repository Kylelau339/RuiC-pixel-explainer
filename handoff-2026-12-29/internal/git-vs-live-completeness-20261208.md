---
cursor:
  subagentId: "bc-e4f70978-9c41-57ff-95fd-a893bb25afbe"
---

# Git vs Live completeness (2026-12-08)

**Question:** 有齊散所有資料？ — is git complete vs scattered Live-only material?  
**Verdict:** **No** — #39/#40/#41 closed the prior sidecar/admin-tile gaps; **frontend volt deps still missing from git**.

## Main tip

| Item | Value |
|------|-------|
| `origin/main` tip | `b09b3bf287bb80723e5886c6c186d5733a16f81d` |
| #39 賬號池 | merged (`6fff37a`) |
| #40 requireSafeToken | merged (`74ea2fe`) |
| #41 20 sidecar libs | merged (`b09b3bf`) |

## Live re-check

SSH `root@83.229.125.201` → **Permission denied (publickey)**. Inventory below uses Project store mirrors + prior drift/backfill notes (`live-vs-main-drift-20261208.md`, `sidecar-lib-backfill-20261208.md`), not a fresh VPS scrape.

## Still missing from git (clone /admin break)

Referenced by tracked Admin/console sources, **absent from github** (present in store `internal/cachedeep-web/public/volt/`):

| Path | Referenced by |
|------|----------------|
| `internal/cachedeep-web/public/volt/site-announce.js` | `admin.js`, `pricing-boot.js`, `console-app.js` |
| `internal/cachedeep-web/public/volt/site-announce.css` | `admin/index.html`, `console.html` |
| `internal/cachedeep-web/public/volt/admin-live.js` | `admin.js` |
| `internal/cachedeep-web/public/volt/currency.js` | `finance-constants.js`, console modules |
| `internal/cachedeep-web/public/volt/overlay.css` | `admin/index.html`, `console.html` |

Also missing (console, not in the “5” list): `overlay.js` (linked from `console.html`).

Optional / layout (not required to boot sidecar): store-only `public/admin.html` redirect; many other store `volt/*` assets (landing/docs/css) not tracked — outside prior #39–#41 scope.

## Closed by #39–#41 (no longer gaps)

- Admin 賬號池 tile (`admin/index.html` + `admin.js` label)
- `requireSafeToken` import in `opcpay-sidecar/server.js`
- 20 sidecar libs listed in `sidecar-lib-backfill-20261208.md`

## Intentionally different (keep main)

- Stripe HKD ×7.8 in `opcpay-sidecar` (`store.js` / `server.js`) — Live was behind at last drift
- `enforcePublicModelBody` in `internal/routing-proxy/server.js` — repo ahead of Live
- Live `console-app.js` timeout bug — do not backfill Live→git

## Live-only — do **not** put in git

- Env secrets / shared admin tokens / Stripe / Resend / Turnstile keys
- Runtime data under `/opt/cachedeep/` (orders DB, provider snapshots, config stamp `*.txt` markers)
- Deploy path layout (`frontend-live/` vs repo `internal/cachedeep-web/public/`)

## Gaps beyond the 5 frontend files

For **Admin module load**: those 5.  
For **full store↔git parity**: also `overlay.js`, `admin.html`, plus ~20 other store-only `volt/*` (landing/docs) — not claimed as Live must-backfill for sidecar boot.
