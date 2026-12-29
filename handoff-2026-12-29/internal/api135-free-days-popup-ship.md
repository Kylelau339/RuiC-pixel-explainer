---
cursor:
  subagentId: "bc-65391b92-2987-575d-9aca-d048509457d0"
---

# API-135 — Free-days homepage popup (ship)

**Status:** live on `https://cachedeep.com/` · 2026-11-23 UTC  
**Source:** Kyle OpenDesign export → `internal/free-days-popup/poster.html` (real UI)

## How gated

| Check | Behavior |
|-------|----------|
| Page | **Homepage only** (`/` / `/index.html`) — not `/console/` login |
| Config | `GET /api/site-config` → `promo.freeApi.active` must be **true** (API-134) |
| Outside window / inactive | Module no-ops; never mounts dialog |

## UX

| Item | Detail |
|------|--------|
| Timing | After landing loader clears (~0.5s delay) so it doesn’t fight intro |
| Languages | 繁 / 简 / EN tabs (poster fidelity); follows site lang on first open |
| Dismiss | ✕ / ESC / backdrop → `localStorage cd_free_days_popup_dismiss_ymd_v1` = **HKT calendar day** |
| Revisit same day | Stays dismissed (once-per-day) |
| Announce bar | Left alone (lime bar still shows under nav; modal z-index above) |
| CTA | `/console/?auth=signup` with **`target="_top"`** (never navigates the iframe) |
| Assets | `/free-days/poster.html`, `/free-days/assets/boss-{a,b}.jpg` |

## Deploy

- In-place sync into mounted stamp `frontend-next-20261118-052440-api104scrub3` + `caddy reload` (no compose recreate).
- CSP Report-Only widened: `frame-src 'self' …`, Google Fonts style/font hosts (store mirror `internal/caddy-Caddyfile.prod`).

## Live proof

| Shot | Path |
|------|------|
| Homepage Hant popup | `media/frontend/api135-home-popup-hant.png` |
| Homepage EN | `media/frontend/api135-home-popup-en.png` |
| Console no popup | `media/frontend/api135-console-no-popup.png` |
| Same-day dismissed | `media/frontend/api135-home-dismissed.png` |

## Fix — poster-only / no nested console (2026-11-23)

**Bug:** CTA `href=/console/?auth=signup` without `target="_top"` navigated **inside** the modal iframe → “web inside a web” (console/signup nested in the popup).

**Fix (live `?v=api135-02`):**
1. Poster CTA: `target="_top" rel="noopener"` → top-level navigate to `/console/?auth=signup`.
2. Embed mode forces all `<a>` to `_top`.
3. Parent `free-days-popup.js` load-guard: if iframe leaves `/free-days/poster`, assign `window.top` to signup (never keep console HTML in the modal).
4. Embed background set to opaque `--paper` so parent homepage cannot show through the iframe.

**Proof:**
| Shot | Path |
|------|------|
| Poster only in modal | `media/frontend/api135-poster-only-hant.png` |
| CTA → top signup | `media/frontend/api135-poster-only-cta-signup.png` |

## FE files

- `internal/cachedeep-web/public|out/volt/free-days-popup.{js,css}`
- `internal/cachedeep-web/public|out/free-days/*`
- Homepage hook in `out/index.html` + `lib/generated/home.json`
- Template mirror: `internal/frontend-template/volt/free-days-popup.*`
