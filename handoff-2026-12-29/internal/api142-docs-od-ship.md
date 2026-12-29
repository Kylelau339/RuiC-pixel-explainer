---
cursor:
  subagentId: "bc-51d4dffb-0496-53be-b49e-a9c94f426bd3"
---

# API-142 — Docs full-page OpenDesign restyle (ship)

**Status:** live on `https://cachedeep.com/docs/` · 2026-11-23 UTC  
**Marker:** `API142-DOCS-OD.txt` on current `frontend-live` · CSS `?v=api142-03`  
**Design source:** `internal/opendesign-landing/cachedeep.html`  
**Not Loopsii.** No Saans / stabondar / `phc_` reintroduced.

## What shipped

| Item | Detail |
|------|--------|
| Scope | `/docs/` full page (body + chrome), not chrome-only |
| Visual | Warm paper `#efe7d2`, grain, coral accents, Inter Tight / Playfair / JetBrains Mono; method-style step numerals; ink code slabs; bone pricing table |
| Copy | Short plain 書面語 lead/steps/cache/deep/billing (繁／简／EN dictionaries) |
| Facts kept | Base URL `https://api.cachedeep.com/v1`, model `deepseek-v4.1-flash`, full USD peak/off-peak table, dsh / OpenCode / WorkBuddy guides, Deep packs, Stripe +3% |
| Lang | 繁／简／EN moved into OD topnav (legacy pill topbar stays hidden) |
| Untouched | Homepage OD stamp; console tree (sibling API-141) |

## Deploy (overlay-only)

| Step | Value |
|------|-------|
| Rule | **No** whole-tree clone/flip. Overlay page paths onto current `frontend-live` only. |
| Live at ship | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (sibling stamp; docs files overlaid in place) |
| Files | `docs/index.html`, `volt/docs.css`, `volt/od-chrome.css`, `volt/dictionaries.js`; sed bump `dictionaries.js?v=api142-01` in `overlay.js` / `i18n.js` |
| Marker | `API142-DOCS-OD.txt` |
| Caddy | Not required for bind-mount file edits; recreate only if already down |

Store mirrors: `internal/cachedeep-web/{out,public}/…`, `internal/frontend-template/volt/docs.css` (+ template `docs.html` copy tweaks).

## Proofs

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| File | Shows |
|------|--------|
| `api142-docs-hero.png` | Paper hero, OD topnav,「快速開始」, short lead |
| `api142-docs-pricing.png` | `#cache` USD table ($0.15 / $0.075 / …) |
| `api142-docs-agents.png` | OpenCode guide + Base URL rows |
| `api142-docs-mobile.png` | 390px hero; page no longer sideways-scrolls |
| `api142-docs-home-intact.png` | Homepage still loads |
| `api142-docs-console-intact.png` | Console still loads |

Localhost/origin checks: docs `data-stamp=api142-docs-od`, `docs.css?v=api142-03`, Base URL + `$0.075` present; home/console **200**.

## Residual

- Shared OD chrome nav labels stay Chinese when body is EN (pre-existing API-140 chrome).
- Site-announce lime「命中免費」band still mounts when config says so (product promo, not Loopsii).
- Pricing table on narrow screens scrolls horizontally inside its container (columns nowrap).
- Parallel OD workers: use overlay-only; earlier mid-ship clone/flip attempts were aborted per coordinator rule.

## Rollback

Restore prior `docs/index.html` + `volt/docs.css` from a previous stamp dir (e.g. pre-overlay copy on disk) onto current live — do not flip whole tree.
