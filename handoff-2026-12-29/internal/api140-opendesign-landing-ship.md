---
cursor:
  subagentId: "bc-aec091d8-ff41-5b57-ac94-7b0b115afa14"
---

# API-140 — OpenDesign landing + free-days poster restore (ship)

**Status:** live on `https://cachedeep.com/` · 2026-11-23 UTC  
**Stamp:** `frontend-next-20261123-api140-opendesign` · `data-stamp=api140-opendesign`  
**Source:** `internal/opendesign-landing/cachedeep.html` (+ `assets/*.jpg`)  
**Not legal advice.** DMCA-clean: no Loopsii analytics/demo assets reintroduced.

## What shipped

| Item | Detail |
|------|--------|
| Homepage | Fidelity port of Kyle’s OpenDesign export (warm paper `#efe7d2`, coral, Inter Tight / Playfair / Noto Serif TC / JetBrains Mono, photography plates). |
| Copy locks | Hero:「專打 Deepseek v4.1-flash；約官方價的一半，快取命中打骨折。長時間任務更省錢。」Pricing H2:「官方一半價。快取命中價格再低。」 About tagline (Kyle):「主打 Deepseek V4.1 Flash，官方直連，不摻水。」 Pricing Nº 04 compare: DeepSeek 官方高峰 $0.30/$0.006/$1.20 vs CacheDeep 低峰 $0.075/$0.0015/$0.30。 |
| Product routes | CTAs → `/console/?auth=signup`, `/docs/`, `/pricing/`, `/deepselect/`, `/status/`, `/privacy/`, `/terms/` (in-page `#pricing` / `#steps` nav kept where editorial). |
| GTM | `GTM-M3LJ8TJK` only |
| Free-days popup | Restored API-135 module: homepage-only, `promo.freeApi.active` gate, poster iframe `/free-days/poster.html`, CTA `target="_top"` → signup (no console nesting). CSS/JS `?v=api140-01`. |
| Marketing chrome | `volt/od-chrome.css` + OD topnav/footer injected on `/pricing/` `/docs/` `/status/` `/deepselect/` `/privacy/` `/terms/`; old Loopsii Saans `@font-face` removed; leftover pill nav hidden. |
| Console/admin | Untouched (functional). |

## Deploy

| Step | Value |
|------|-------|
| VPS | `root@83.229.125.201` |
| Live | `/opt/cachedeep/frontend-live` → `/opt/cachedeep/frontend-next-20261123-api140-opendesign` |
| Method | Tar upload + symlink flip + **`docker compose up -d --force-recreate caddy`** (bind-mount resolves at container start) |
| Follow-up | In-place sync for `./assets` → `/od-landing/assets/` path fix + marketing chrome hide CSS |
| CF purge | Zone `ed36135ee4a3f99f9b86459dde0d0558` (files + hosts) |
| Vercel | Not redeployed |

## Proofs

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| File | Shows |
|------|-------|
| `api140-home-hero.png` | Warm-paper OD hero |
| `api140-home-popup.png` | Free-days poster overlay (when gate active) |
| `api140-home-pricing.png` | Locked pricing headline + amounts |
| `api140-pricing-chrome.png` | `/pricing/` with OD chrome |
| `api140-docs-chrome.png` | `/docs/` with OD chrome |
| `api140-network-no-stabondar.png` | DevTools filter stabondar **0/35** |
| `api140-tagline.png` | About H2:「主打 Deepseek V4.1 Flash，官方直連，不摻水。」(黑箱 line gone) |
| `api140-pricing-compare.png` | 定價 Nº 04: 官方高峰 ($0.30/$0.006/$1.20) vs CacheDeep 低峰 ($0.075/$0.0015/$0.30) |
| `api140-pricing-pct.png` | 定價 Nº 04: 每列「省 75%」(低峰 = 官方高峰 25%) |
| `api140-no-anatomy.png` | Anatomy / plates section removed |
| `api140-no-cta.png` | Conversation CTA Nº 07 removed |
| `api140-i18n-en.png` / `-hans.png` / `-hant.png` | Homepage 繁/简/EN switcher swaps marketing copy |
| `api140-poster-fix-open.png` | Free-days modal open (gate active, iframe poster) |
| `api140-poster-fix-dismiss.png` | Close/scrim dismiss persists HKT day |
| `api140-poster-fix-force.png` | `?fdp=1` bypasses dismiss after stamp races |
| `api140-docs-nav.png` | Nav: 文件/Docs → `/docs/` + coral Get Key (no empty circle) |
| `api140-loader.png` | Short OD paper loader (CacheDeep brand-first) |
| `api140-nav-free-countdown.png` | Nav「現在免費」+ HKT countdown (promo.freeApi window) |
| `api140-nav-free-opens-poster.png` | Nav badge click → `cdFreeDaysPopup` (no navigate); stamp `api140-nav-free-poster` |

Live checks: stamp present; hero/pricing locks present; `/od-landing/assets/hero.jpg` 200; `/free-days/poster.html` 200; HTML free of `phc_` / `stabondar` / `data-loopsii`.

## Residual / follow-ups

- Subpages still carry some legacy English body/layout from prior ports under the new paper chrome (half-migrated content, not dark stub). Full OD redesign of docs/pricing bodies is out of this ship’s minimum. Double nav (`.volt-topbar`) was hidden via `api140-hide-old-chrome` after first proof.
- Site-announce / “Cache hits free” band still mounts when config says so (intentional product promo, not Loopsii chrome).
- Free-days popup is config-gated (`promo.freeApi.active`); may not show every session when inactive or already dismissed for the HKT day.
- Next `app/page.tsx` is a thin fallback; Caddy serves `out/index.html` as production homepage. Rebuilds must not re-emit Loopsii `home.json` over this file.

## Rollback

Prior stamp still on disk: `frontend-next-20261123-dmca138-scrub` (and older). Point `frontend-live` + recreate Caddy.
