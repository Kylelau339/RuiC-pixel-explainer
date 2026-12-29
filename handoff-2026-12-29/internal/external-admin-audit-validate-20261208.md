---
cursor:
  subagentId: "bc-e4f70978-9c41-57ff-95fd-a893bb25afbe"
---

# External Admin audit validation (main @ `b09b3bf`)

**Source:** Kyle-pasted third-party audit of `origin/main` @ `b09b3bf287bb80723e5886c6c186d5733a16f81d`.  
**Method:** repo greps/reads; store mirror for files absent from git. SSH Live failed (permission denied) — no fresh VPS confirm.  
**No fix PR** (Kyle asked presence/absence only).

## Verdicts

| # | Claim | Verdict | Evidence |
|---|--------|---------|----------|
| 1 | Missing 5 frontend deps; fresh `/admin` breaks | **True** | Git tracks `admin.js` / `finance-constants.js` / `admin/index.html` which import or link `site-announce.js`, `admin-live.js`, `currency.js`, `overlay.css`, `site-announce.css`. None of the five are in `git ls-files`. All five exist in store `…/cachedeep-web/public/volt/`. ES module resolve fails without them. |
| 2 | `wireTabs()`/`wireFinance()` fire API before `boot()`/`assertAdminAccess()` → early 401 + double fetch | **Partial** | Bottom of `admin.js` (~3894–3903): `wireTabs(); … wireFinance(); …` then `boot()`. `wireFinance` → `mergeLiveOpcPayOrders` → `payAdminFetch("/admin/orders")` immediately. `wireTabs` → `setTab(hash)` can call `loadUsers` / `loadUsageBoard` / `loadRouteMix` / etc. before `assertAdminAccess`. “Early 401 + double fetch” is plausible (token refresh lives in `boot` / `payAdminFetch` retry) but not instrumented here — ordering claim is true; severity wording is inferred. |
| 3 | XSS: unescaped `innerHTML` in `renderRouteMix` (2), `renderCampaigns`, `renderVault` | **True** | `renderRouteMix` ~2057–2063: `short` / `m.id` unescaped (`escapeHtml` exists elsewhere). `renderCampaigns` ~2477: `c.name`/`template`/`badge_label`/… unescaped. `renderVault` ~2511: `v.slot`/`label`/`key_masked`/… unescaped. Admin-origin data reduces exploit likelihood; code pattern matches claim. |
| 4 | `tryHydrateFromBff()` overwrites `#bffStatus` after boot shows admin identity | **True** | `boot` ~2760–2765 sets `admin · …` / `root · …`; then `await tryHydrateFromBff()` (~2628/2631) sets `BFF · connected` / `BFF · mock local`. |
| 5 | `loadUserUsage()` race: mutates UI before `usageLoading` guard; want seq like `loadUsageBoard` | **True** | `loadUserUsage` ~3207–3212: `usageRange` assign + `syncUserUsageRangeButtons()` run **before** `if (usersState.usageLoading) return`. Concurrent call can flip range UI then early-return. `loadUsageBoard` uses `usageBoardState.seq` (~3778+). |
| 6 | `putPricing` / `syncPricingOnly` / `putSiteConfig` lack 401 refresh retry | **True** | ~2671–2724: plain `fetch` + throw on `!res.ok`. Contrast: `payAdminFetch` (store `admin-live.js`) and `fetchRouteMixRange` / `fetchAdminDetectors` retry once on 401. |
| 7 | PUT `/api/providers/` batch `body.accounts` loses `windowResetsAt` writeback (single ok) | **True** | `server.js` ~1869–1880: single path sets `body.account = acc` after countdown→ISO. Batch ~1882–1894: parses/validates local `acc` but **never** writes back into `body.accounts[i]`; `mergeProviders(body)` then stamps from raw. `normalizeAccount` does not parse `windowCountdownText`. |
| 8 | Dead `#foPack`; `boot()` re-entry from promo/campaign; `pay-admin-auth` timingSafeEqual | **Partial / mostly true** | **foPack:** `wireFinance` references `$("#foPack")`; no `id="foPack"` in `admin/index.html` → dead. **boot re-entry:** `renderCampaigns` activate (~2492) and `#campaignForm` submit (~2960) call `boot()` again. **timingSafeEqual:** `pay-admin-auth.js` compares shared token with `===` (~79, ~99–100, ~121) — **no** `timingSafeEqual` (unlike `session.js` / `slide-captcha.js`). Audit wording ambiguous; finding “non-constant-time shared-token compare” is true. |

## Missing from this audit?

Not covered (or only adjacent) by the pasted claims:

- **`overlay.js`** also absent from git (console.html script) — Admin CSS-only needs `overlay.css`.
- Broader store↔git volt/html scatter (landing CSS/JS, `admin.html` redirect) beyond the Admin-critical five.
- Prior Live scatter for sidecar libs / 賬號池 / `requireSafeToken` — **already merged** via #39–#41; audit correctly did not re-list those as missing.

## Git completeness one-liner

**No — after #39–#41 git still lacks the 5 Admin frontend deps (plus `overlay.js` for console); sidecar/tile/import gaps are closed; keep main ahead on HKD / `enforcePublicModelBody`; do not commit Live secrets.**
