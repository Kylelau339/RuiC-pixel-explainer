---
cursor:
  subagentId: "bc-289b61a3-e919-5004-903b-17365eef9016"
---

# API-154 — nav「限時緩存命中全免費」(no countdown)

**Status:** live · homepage stamp `api154-nav-limited` · console stamp `api154-console-limited`  
**Deploy:** overlay-only onto current `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (no whole-tree flip)  
**Markers:** `API154-NAV-CACHE-HIT-FREE.txt` · `API154-CONSOLE-LIMITED.txt`

## Change
- Replaced nav chip「現在免費」+ HKT free-API countdown with product badge **限時緩存命中全免費** (限時 prefix; was briefly「緩存命中全免費」then Kyle asked to add 限時).
- Gate: `promo.cacheHitFree` from `GET /api/site-config` (not `promo.freeApi` window / timer).
- Removed `#navFreeCountdown`, countdown `setInterval`, and free-days poster click handler on the chip.
- Click: normal link → **`/docs/#cache`** (docs「快取命中計費」; matches announcement `link`).
- i18n key `od.nav.cacheHitFree` (was `od.nav.freeNow`).
- Mobile CSS: tighter nav gaps, hide CTA arrow ≤720px, hide `.nav-docs` ≤420px so longer badge +「取得金鑰」fit.

## Copy (locales)
| Locale | Badge |
|--------|--------|
| zh-Hant | 限時緩存命中全免費 |
| zh-Hans | 限时缓存命中全免费 |
| en | Limited-time: cache hits fully free |

## Files overlaid
- `index.html`
- `volt/od-landing-dict.js`
- `volt/od-landing-i18n.js` (dict import `?v=api154-nav-limited`)

Store mirrors: `internal/cachedeep-web/out/` (+ `public/volt/od-landing-{dict,i18n}.js`).

## Live proof (限時 copy · stamp `api154-nav-limited`)
| Artifact | What |
|----------|------|
| `media/frontend/api154-nav-limited-desktop.png` | Desktop · 繁「限時緩存命中全免費」 |
| `media/frontend/api154-nav-limited-mobile.png` | Mobile 390 · badge + CTA fit |
| `media/frontend/api154-nav-limited-desktop-en.png` | EN「Limited-time: cache hits fully free」 |
| `media/frontend/api154-nav-limited-desktop-zhs.png` | 简「限时缓存命中全免费」 |

Earlier (pre-限時) captures under `api154-nav-desktop*.png` / `api154-nav-mobile*.png` / click-docs — superseded for copy; click target unchanged `/docs/#cache`.

Live checks (2026-11-26 Asia/Hong_Kong): stamp `api154-nav-limited`; site-config `cacheHitFree:true`, `freeApi.active:false`; no countdown digits.

## Console chrome (follow-up)
Same copy in `/console/` topbar (`#consoleHitFreeBadge` · class `cd-console-nav-hitfree`), gated on `promo.cacheHitFree`, click → `/docs/#cache`.

| Overlay | Path |
|---------|------|
| HTML | `console/index.html` |
| CSS | `volt/od-console.css?v=api154-console-limited` |
| i18n | `volt/dictionaries.js` key `console.nav.cacheHitFree` + `overlay.js` dict bust |

| Artifact | What |
|----------|------|
| `media/console/api154-console-limited-desktop.png` | Console topbar · 繁 |
| `media/console/api154-console-limited-mobile.png` | Console mobile · badge visible |
| `media/console/api154-console-limited-click-docs.png` | Click → `/docs/#cache` |
| `media/console/api154-console-limited-desktop-en.png` | EN |
| `media/console/api154-console-limited-desktop-zhs.png` | 简 |

## Notes
- Free-days poster module still on homepage but only auto-mounts while `promo.freeApi.active` (currently false) — not opened from nav/console chip.
- Remaining mobile horizontal overflow on landing (~20px) and console auth promo card overflow are pre-existing / out of chip scope.
- Prefs: free-API window ended; nav + console messaging is limited-time cache-hit-free chip (see `preferences.md`).
