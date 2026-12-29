---
cursor:
  subagentId: "bc-cdecb0db-29a8-57af-824c-63da915b2a25"
---

# Admin audit bugfixes (validated #2–#8)

**Source:** `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/external-admin-audit-validate-20261208.md`  
**Scope:** Fix-only PR — **no** volt file backfill (sibling owns missing deps).  
**Branch:** `cursor/admin-audit-bugfixes-2a25`  
**PR:** https://github.com/Kylelau339/RuiC-pixel-explainer/pull/43 — **merged** `302941f` (2026-12-08 19:44 HKT / Asia/Hong_Kong)

## Changes

| # | Fix | Files |
|---|-----|-------|
| 2 | `wireTabs` / `wireFinance` bind-only; initial `setTab` + finance load after `assertAdminAccess()` in `boot()` | `internal/cachedeep-web/public/volt/admin.js` |
| 3 | `escapeHtml` on `renderRouteMix` model/forgone rows, `renderCampaigns`, `renderVault` | same |
| 4 | `tryHydrateFromBff` no longer writes `#bffStatus` (boot owns admin/root pill) | same |
| 5 | `loadUserUsage` uses `usageSeq` like `loadUsageBoard` (no early loading drop after range UI flip) | same |
| 6 | 401 → `refreshAccessToken` once for `putPricing` / `syncPricingOnly` / `putSiteConfig` | same |
| 7 | Batch PUT `/api/providers/` writes **only** countdown-derived `windowResetsAt` back into `body.accounts[i]` (not full `normalizeAccount` row — avoids coding-snapshot clobber) | `opcpay-sidecar/server.js` |
| 8 | `timingSafeEqual` via `safeTokenEqual` in `pay-admin-auth.js`; promo/campaign use `refreshAdminSurface()` instead of full `boot()` | `opcpay-sidecar/lib/pay-admin-auth.js`, `admin.js` |

## Bugbot follow-ups (same PR)

- Batch writeback narrowed to `windowResetsAt` only (finding: full normalize reset drain baselines).
- `applyInitialTab({ load: false })` right after `showAdminApp()`; post-boot only loads usage/promo/invite extras (finding: late tab flip + double users load).

## Explicitly out of scope

- Missing volt frontend deps (`site-announce.js`, `admin-live.js`, `currency.js`, `overlay.css`, `site-announce.css`, etc.)
- Dead `#foPack` markup (bind already no-ops when absent)
