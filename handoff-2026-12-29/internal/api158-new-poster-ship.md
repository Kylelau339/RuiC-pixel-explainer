---
cursor:
  subagentId: "bc-6a4273a3-6be2-5ee6-802e-0b4d5ac448cc"
---

# API-158 — Ship new CacheDeep「限時緩存命中全免費」poster

**Status:** live · stamp `api158-poster` · marker `API158-POSTER.txt`  
**Deploy:** overlay-only onto `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (no whole-tree flip)  
**Source:** Kyle OpenDesign zip → `internal/poster-20261127/` (TC/SC/EN)

## What replaced what

| Before | After |
|--------|--------|
| Free-days poster `/free-days/poster.html` (NOV 23–25 · FREE API countdown era) | New OD paper poster `/cache-hit/poster-{tc,sc,en}.html` |
| Gate `promo.freeApi.active` (currently **false** → popup never mounted) | Gate `promo.cacheHitFree` (currently **true**) |
| Shell tag `NOV 23 — 25 · FREE` | `CACHE HIT · 100% FREE` |
| Nav badge click → `/docs/#cache` only (API-154) | Nav badge click → **open poster** (href kept as docs fallback) |
| Dismiss key `cd_free_days_popup_dismiss_ymd_v1` | `cd_cache_hit_poster_dismiss_ymd_v1` (fresh once-per-HKT-day) |

Old `/free-days/*` files left on disk unused; module `volt/free-days-popup.js` still owns the shell (filename kept for cache/CDN continuity) but now loads `/cache-hit/*`.

## How Kyle opens it

1. **Homepage auto:** visit `https://cachedeep.com/` while `promo.cacheHitFree` — popup after loader (~0.5s). Same-day dismiss via ✕ / ESC / backdrop.
2. **Force (QA):** `https://cachedeep.com/?poster=1` (also `?chp=1` / `?fdp=1`) bypasses dismiss.
3. **Nav badge:** click「限時緩存命中全免費」→ reopens poster (works after same-day dismiss).
4. **Lang tabs:** 繁 / 简 / EN above poster → swaps iframe to `poster-tc` / `poster-sc` / `poster-en`.
5. **CTA:** poster「取得金鑰」→ `/console/?auth=signup` (`target=_top`).
6. **Console chip:** unchanged → still `/docs/#cache` (no homepage popup on console).

## Overlay files

- `index.html` (stamp + nav click + `?v=api158-poster`)
- `volt/free-days-popup.js`
- `volt/free-days-popup.css`
- `cache-hit/poster-tc.html` · `poster-sc.html` · `poster-en.html`
- `cache-hit/assets/poster.css` · `background.png`
- `API158-POSTER.txt`

Store mirrors: `internal/cachedeep-web/out/` (+ `public/`).

## Live proof

| Artifact | What |
|----------|------|
| `media/frontend/api158-home-popup-hant.png` | Desktop · 繁 poster open |
| `media/frontend/api158-home-popup-hans.png` | Desktop · 简 |
| `media/frontend/api158-home-popup-en.png` | Desktop · EN「ALL CACHE HITS FREE」 |
| `media/frontend/api158-nav-opens-poster.png` | Nav badge → reopen poster |
| `media/frontend/api158-mobile-popup.png` | Mobile 390 · poster |
| `media/frontend/api158-nav-badge.png` | Closed · badge「限時緩存命中全免費」visible |

Preview copy (upload): `media/marketing/poster-20261127-preview.png`

## Checks

- Live stamp `api158-poster`; site-config `cacheHitFree:true`, `freeApi.active:false`
- HTTP 200: `/cache-hit/poster-tc.html`, assets, `free-days-popup.js?v=api158-poster`
- Did **not** touch Resend / API-157 smoke path
