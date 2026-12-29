---
cursor:
  subagentId: "bc-d1200850-f99c-5f85-8ba1-06063ea71bc0"
---

# LIVE vs `origin/main` drift inventory (2026-12-08)

**Scope:** VPS `root@83.229.125.201` hot paths vs GitHub `origin/main` (`ef6e8f2`). Open-PR rule: only [#39](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/39) counted as covering backfill unless noted.  
**Method:** surgical `scp` + `md5`/`diff` (no whole-tree clobber). No merge / no deploy.  
**Clock:** audit ~2026-12-08 17:15 Asia/Taipei.

## Open PRs (at audit)

| PR | Title | Covers LIVE? |
|----|-------|--------------|
| [#39](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/39) | fix(admin): restore Ops 賬號池 tile (API-248) | Yes — LIVE `admin/index.html` + `volt/admin.js` **byte-match** PR head |
| [#40](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/40) *(opened this audit)* | fix(opcpay): import requireSafeToken in server.js | Yes — tiny LIVE-ahead binding missing on `main` |

## Inventory

| path | LIVE stamp/marker if any | in main? | in open PR? | severity | 1-line note |
|------|--------------------------|----------|-------------|----------|-------------|
| `/opt/cachedeep/frontend-live/admin/index.html` | `api248` · `API248-ACCOUNT-POOL.txt` `20261208T074706Z` | no (missing 賬號池 tile) | **#39** | must-backfill *(covered)* | LIVE ≡ PR39; merge #39 before local Admin from main |
| `/opt/cachedeep/frontend-live/volt/admin.js` | mtime `2026-12-08 07:47Z` · `?v=api248` | almost (1-line label) | **#39** | must-backfill *(covered)* | Only diff vs main: fallback「賬號池狀態」; matches #39 |
| `/opt/cachedeep/frontend-live/volt/admin.css` | `?v=api248` cache-bust only | yes (md5 match) | n/a | ignore | Content already on main |
| `/opt/cachedeep/frontend-live/admin.html` | redirect → `/admin/` | no (not in github tree) | no | config-only | Same bytes in Project store `internal/cachedeep-web/public/admin.html` |
| `/opt/cachedeep/frontend-live/console/index.html` | stamp `api238c` · mtime `2026-12-03` | yes as `public/console.html` (md5 match) | n/a | config-only | Path layout: LIVE serves `/console/`; repo keeps root `console.html` |
| `/opt/cachedeep/frontend-live/console.html` | stamp `api234b` (older) | newer content on main as `console.html` | n/a | ignore | LIVE root copy stale; `/console/` is canonical |
| `/opt/cachedeep/frontend-live/volt/console-app.js` | mtime `2026-12-03` | no (LIVE worse) | no | ignore | LIVE has broken `setOpcStatus(opcConfirmTimeoutMsg, …)` vs main’s call; do **not** backfill LIVE→repo |
| `/opt/cachedeep/frontend-live/volt/console-api.js` | — | yes | n/a | ignore | md5 match |
| `/opt/cachedeep/frontend-live/volt/dictionaries.js` | mtime `2026-12-06` | yes | n/a | ignore | md5 match |
| `/opt/cachedeep/opcpay-sidecar/server.js` | mtime `2026-12-08 04:29Z` · API-245 welcome bits | partial | **#40** (import only) | must-backfill *(import)* / ignore *(Stripe)* | LIVE-ahead: `requireSafeToken` import → #40. LIVE-behind: Stripe still USD; main has API-234 HKD×7.8 — **do not** copy LIVE Stripe block onto main |
| `/opt/cachedeep/opcpay-sidecar/lib/store.js` | — | no (LIVE behind) | no | ignore | LIVE still USD gross; main HKD — repo ahead of LIVE |
| `/opt/cachedeep/opcpay-sidecar/lib/stripe.js` | — | yes | n/a | ignore | md5 match |
| `/opt/cachedeep/opcpay-sidecar/lib/finance.js` | — | yes | n/a | ignore | md5 match; LIVE error string still says `30/50/…/1000` (stale) |
| `/opt/cachedeep/opcpay-sidecar/lib/{env,pricing,promo,providers,providers-vision,resend-mail,signup-invite,slide-captcha,turnstile,admin-gate,captcha-grant,email-change,ext-bind,free-card-billing,invite-ladder,otp-cooldown,user-usage}.js` (+ `cn-holidays`,`invite-risk`,`invitee-topup-reward`) | LIVE runtime set | **no** (20 files absent from github `opcpay-sidecar/lib/`) | no | must-backfill | Imported by both LIVE + main `server.js`; present in Project store `internal/opcpay-sidecar/lib/` — github clone alone cannot boot sidecar |
| `/opt/cachedeep/routing-proxy/server.js` | mtime `2026-12-01 17:06Z` | no (LIVE behind) | no | ignore | main has `enforcePublicModelBody` eco-hide; LIVE lacks it — repo ahead |
| `/opt/cachedeep/routing-proxy/lib/{config,score}.js` | — | yes | n/a | ignore | md5 match |
| `/opt/cachedeep/caddy/Caddyfile` | mtime `2026-12-05` | yes (`caddy/Caddyfile`) | n/a | ignore | Exact match to repo root `caddy/Caddyfile` |
| `/opt/cachedeep/caddy` vs `internal/caddy/Caddyfile` | — | stale copy in repo | no | config-only | `internal/caddy/Caddyfile` missing API-188/220/242t handles; use `caddy/Caddyfile` for local |
| `/opt/cachedeep/config/API248-ACCOUNT-POOL.txt` | `20261208T074706Z` | n/a | #39 ship note | ignore | Ops marker only |
| `/opt/cachedeep/config/API247-ADMIN-JS-DUP.txt` | `20261208T072652Z` | yes (#38 merged) | n/a | ignore | HIT_RANGE dup fix already on main |
| `/opt/cachedeep/config/API245-WELCOME-DEEP.txt` | `20261208T042921Z` | yes (FE + server session PUT) | n/a | ignore | Welcome Deep control already on main; store mirror `server.js` slightly stale vs LIVE PUT auth |
| `/opt/cachedeep/config/API243-USAGE-NOT-FOUND-RESTORE.txt` | `20261208T042357Z` | yes | n/a | ignore | Usage board restore already on main |

## Counts (for Kyle local clone)

| Metric | Value |
|--------|-------|
| Open PRs after audit | **2** — [#39](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/39), [#40](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/40) |
| LIVE-only **code** gaps vs main+#39 (need attention) | **21** = 20 github-missing sidecar libs + 1 `requireSafeToken` import (#40) |
| Top must-backfill for local PC | (1) merge/pull **#39** Admin 賬號池; (2) merge/pull **#40** or cherry-pick import; (3) copy store `internal/opcpay-sidecar/lib/*` missing from github (20 files) into local `opcpay-sidecar/lib/` — **no PR opened for the bulk lib tree** (prefer report-only; files live in Project store) |
| LIVE-behind (do not backfill LIVE→repo) | Stripe HKD/`store.js`, routing `enforcePublicModelBody`, console-app timeout call |

## Explicit non-actions

- Did **not** merge any PR, did **not** deploy, did **not** whole-tree sync LIVE→repo.
- Did **not** open a bulk PR for the 20 store-only sidecar libs (large; already mirrored under Project store).
