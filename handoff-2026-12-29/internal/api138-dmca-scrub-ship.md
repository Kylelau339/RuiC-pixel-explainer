---
cursor:
  subagentId: "bc-aec091d8-ff41-5b57-ac94-7b0b115afa14"
---

# API-138 — DMCA scrub + CacheDeep-owned homepage (ship)

**Status:** live on `https://cachedeep.com/` · 2026-11-23 UTC  
**Abuse:** `bae0fb704850c10b` · Not legal advice — technical scrub only.  
**Stamp:** `frontend-next-20261123-dmca138-scrub` · marker `dmca138-scrub`  
**Vercel:** not redeployed (`volt-api-tan` remains 451).

## What shipped

| Priority | Action |
|----------|--------|
| **P0** | Hard-deleted Loopsii PostHog cookieless tracker from Layout JS (`dmca138-analytics-removed`). Empty `fc/pc/mc/vc` stubs only — **no** `phc_`, `stabondar`, `posthog`, `sendBeacon`, or early-return kill body. Supersedes `dmca136-analytics-kill-01` stub. |
| **P1** | Deleted from ship tree: `dashboard/**`, `testimonials/**`, `folders/**`, `lotties/**`, `highlights/**`, footer videos, Loopsii `_astro` demo modules (`mount`, `cloud.svelte`, `home`, `AppDemoMount`, `Testimonials`, …). New homepage has **zero** `data-loopsii-*` / Ask Loopsii / Kestrel sample DOM. Stopped `patch-in-place.mjs` from rewriting `data-loopsii-price`. |
| **P2** | New CacheDeep-owned homepage (`out/index.html` + `volt/cd-home.css` + `app/page.tsx`): dark ink / phosphor atmosphere, Syne + IBM Plex + Noto Sans TC, brand-first hero, product CTAs (控制台 / 文件 / 定價 / DeepSelect). Keeps `GTM-M3LJ8TJK`, free-days popup, site-announce. Not a Loopsii visual fork. |

## Deploy

| Item | Value |
|------|-------|
| VPS | `root@83.229.125.201` |
| Live | `/opt/cachedeep/frontend-live` → `/opt/cachedeep/frontend-next-20261123-dmca138-scrub` |
| Method | Upload `out/` tarball → new stamp → symlink flip → **`docker compose up -d --force-recreate caddy`** (required: bind mount resolves symlink at container start; reload alone kept old stamp) |
| Rollback | Prior stamp still on disk: `frontend-next-20261118-052440-api104scrub3` |
| CF purge | Zone `ed36135ee4a3f99f9b86459dde0d0558` — files + hosts `cachedeep.com` / `www.cachedeep.com` (post-recreate) |

## Proofs

| Check | Result |
|-------|--------|
| Live HTML stamp | `dmca138-scrub` · no Layout script on homepage |
| Live HTML forbidden | `phc_` / `stabondar` / `data-loopsii` / `Kestrel` / `loopsii` = **0** |
| Live Layout | `dmca138-analytics-removed` · `posthog`/`phc_`/`stabondar`/`sendBeacon` = **0** |
| Demo assets | `/dashboard/*`, `/testimonials/*`, `/_astro/home.*` → **404** |
| Product surfaces | `/console/` `/docs/` → **200** |
| Network (DevTools) | **stabondar 0 / 36**; hosts: cachedeep.com, Google Fonts, GTM-M3LJ8TJK / GA via GTM, CF insights |
| Visual | Side-by-side vs loopsii — CacheDeep is dark brand-first; Loopsii remains light mosaic |

Artifacts:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/post-scrub/01-loopsii-hero.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/post-scrub/02-cachedeep-hero.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/post-scrub/03-cachedeep-pricing.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/post-scrub/04-network-no-stabondar.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/post-scrub/04b-network-all-requests.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/post-scrub/network-proof.json`

## Store trees touched

- `internal/cachedeep-web/out/` — new homepage, scrubbed `_astro`, deleted Loopsii asset dirs
- `internal/cachedeep-web/public/` — mirrored CSS + Layout hard-delete + asset deletes
- `internal/cachedeep-web/app/page.tsx` — React source no longer ports Loopsii `home.json`
- `internal/frontend-template/_astro/Layout…` + `volt/patch-in-place.mjs` — hard-delete / shim stop (archive still holds pristine HTML offline)

## Notes / residual

- Free-days promo modal still gates on `promo.freeApi.active` (intentional API-135).
- Cookie banner is CacheDeep-owned (not Loopsii pill chrome).
- `/pricing/` `/docs/` may still share older visual language — out of P2 minimum; no Loopsii demo asset imports on those paths for this ship.
- Counsel sign-off before any public legal reply (unchanged).
