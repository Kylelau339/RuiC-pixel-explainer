---
cursor:
  subagentId: "bc-546c0fe0-cbef-54fd-9483-1895d1a29878"
---

# API-144 — Status + DeepSelect OD restyle (ship)

**Status:** live on `https://cachedeep.com/status/` · `/deepselect/` · `/privacy/` · `/terms/` · 2026-11-23 UTC  
**Deploy rule:** **overlay-only** onto current `frontend-live` (no whole-tree stamp flip).  
**Live symlink (unchanged by final overlay):** `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion`  
**Source language:** `internal/opendesign-landing/cachedeep.html`  
**Not legal advice.** No Loopsii chrome/Saans/lime page chrome; site-announce promo band is intentional product promo.

## What shipped

| Item | Detail |
|------|--------|
| `/status/` | OD paper + grain, OD topnav/footer, coral CTA; keeps probe honesty（開啟本頁本身不算通過）, `立即檢查`, 90-day bar, `deepseek-v4.1-flash` only |
| `/deepselect/` | Same chrome; fact row 試用 1 Deep / 登入綁定 / zip 開發者模式; install steps + CTAs |
| `/privacy/` `/terms/` | Same OD chrome + body typography; legal copy unchanged |
| CSS | `volt/od-subpage.css?v=api144-02` (+ `od-chrome.css`) |
| Overlay gate | `isOdSubpage()` in `volt/overlay.js` skips Loopsii mid/speed 01–03 inject on `body.od-sub` |
| Console / home / docs / pricing | Not rewritten by this ship; final deploy did **not** flip the live symlink |

## Deploy

| Step | Value |
|------|--------|
| Method | Tar overlay of `status/` `deepselect/` `privacy/` `terms/` + `volt/od-subpage.css` + `volt/overlay.js` (+ `od-chrome.css`) **into current live tree** |
| Caddy | `docker compose up -d --force-recreate caddy` after overlay |
| Forbidden | Whole-tree `cp -a live → new-stamp` + symlink flip (early attempt; superseded; final state is in-place overlay) |
| Vercel | Not used |

## Proofs

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| File | Shows |
|------|--------|
| `api144-status-top.png` | OD status idle + honesty note |
| `api144-status-check.png` | Probe OK latency; no mid-band 01–03 |
| `api144-deepselect-top.png` | Fact row + install + CTAs |
| `api144-deepselect-full.png` | Full DeepSelect |

Live checks: stamps `api144-*-od`; `od-subpage.css` 200; zip 200; home/console/docs/pricing 200; HTML free of Saans / `stabondar` / `phc_` / `data-loopsii`.

## Store sources

- `internal/frontend-template/{status,deepselect,privacy,terms}.html`
- `internal/cachedeep-web/public/volt/od-subpage.css`
- `internal/cachedeep-web/public/volt/overlay.js` (`isOdSubpage`)
- `internal/cachedeep-web/out/{status,deepselect,privacy,terms}/index.html`
- `internal/cachedeep-web/lib/generated/{status,deepselect,privacy,terms}.json`

## Residual

- Site-announce lime band still mounts when config says so (product promo, not Loopsii).
- Sibling stamp flips can drop these overlays if they copy an older tree — re-run overlay-only after such flips.
- No GitHub PR: FE lives in Project store + VPS, not `RuiC-pixel-explainer`.

## Rollback

Restore prior HTML for the four routes from previous live stamp backup, or re-overlay prior files; do not flip symlink solely for this ship.
