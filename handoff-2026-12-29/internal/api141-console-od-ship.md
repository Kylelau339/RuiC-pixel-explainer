---
cursor:
  subagentId: "bc-aae6b8ca-d6f5-5850-a3f1-bcb2a4059286"
---

# API-141 — Console + auth → OpenDesign paper (ship)

**Status:** live on `https://cachedeep.com/console/` · 2026-11-23 UTC  
**HTML stamp attr:** `data-stamp=api141-console-od` · CSS `?v=api141-02`  
**Source tokens:** `internal/opendesign-landing/cachedeep.html` (+ api140 paper system)  
**Not legal advice.** DMCA-clean: no Loopsii analytics/demo assets.

## Deploy rule (locked)

**Overlay only** `console/index.html` + shared `volt/od-console.css` onto **current** `readlink -f /opt/cachedeep/frontend-live`.  
**Do not** clone an older stamp and flip `frontend-live` — that races docs/pricing/status workers.

## What shipped

| Item | Detail |
|------|--------|
| Console visual | Warm paper `#efe7d2`, coral `#ed6f5c`, Inter Tight / Inter / Playfair / Noto Serif TC / JetBrains Mono |
| Nav | Sticky paper topbar (not pill neo-brutal); OD circle `C` mark; coral brand accent |
| Auth | Login / signup / forgot / OTP / Turnstile / puzzle UI kept; panels on bone paper + ink promo rail |
| Desktop fit | Auth view: no page scroll at 1440×900 / 1366×768 (compress chrome; stage may scroll internally for tall signup) |
| Promo motion | Dark left rail: SVG grid + orbit dots + pulse rings + coral glow (CSS loops; `prefers-reduced-motion` off) |
| Announce / promo band | Console-scoped coral; desktop auth hides duplicate loud `.cd-promo-band` |
| Functionality | Auth/console JS untouched (`console-app.js` / captcha / keys / usage) |
| Homepage | Not rewritten by this worker; free-days module left intact |
| Copy | 書面語 preserved |

## Files

| Path | Change |
|------|--------|
| `internal/frontend-template/volt/od-console.css` | **New** OD remaps + chrome overrides |
| `internal/frontend-template/volt/console.css` | Hardcoded lime → `var(--volt-main)`; header comment |
| `internal/frontend-template/volt/site-announce.css` | Accent fallback → coral (OD) |
| `internal/frontend-template/console.html` | Fonts, stamp, OD mark, link `od-console.css?v=api141-01` |
| `internal/cachedeep-web/out/console/index.html` | Emitted console-only (homepage not rewritten) |
| `internal/cachedeep-web/{public,out}/volt/{od-console,console,site-announce}.css` | Synced |

## Deploy

| Step | Value |
|------|--------|
| VPS | `root@83.229.125.201` |
| Method (correct) | **In-place overlay** of `console/index.html` + `volt/od-console.css` onto current live |
| Note | Earlier clone+flip to `frontend-next-20261123-api141-auth-fit-motion` was corrected; subsequent ships use overlay-only |

## Live checks

| Check | Result |
|-------|--------|
| `/console/` stamp | `api141-console-od` |
| Auth overflow 1440×900 login/signup | `0` |
| Auth overflow 1366×768 login/signup | `0` |
| Promo FX present | `.cd-auth_promo_fx` |
| Free-days on `/` | present |
| Loopsii scrub | no `phc_` / `stabondar` / `data-loopsii` in console HTML |

## Proofs

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| File | Shows |
|------|-------|
| `api141-console-auth-login.png` | OD paper login (initial ship) |
| `api141-auth-fit-login-1440x900.png` | No page scroll @ 1440×900 login |
| `api141-auth-fit-signup-1440x900.png` | No page scroll @ 1440×900 signup |
| `api141-auth-fit-login-1366x768.png` | No page scroll @ 1366×768 login |
| `api141-auth-fit-signup-1366x768.png` | No page scroll @ 1366×768 signup |
| `api141-auth-panel-motion.png` | Dark promo rail grid/orbit/pulse |

## Residual

- Desktop auth hides duplicate `.cd-promo-band`; announce bar remains.
- Tall signup may scroll **inside** `.cd-auth_panel` only; document scroll stays 0 on desktop.
- Logged-in dashboard deeper polish still later.

## Rollback (console files only)

Restore prior `console/index.html` + `volt/od-console.css` onto current live (prefer not flipping whole stamp).