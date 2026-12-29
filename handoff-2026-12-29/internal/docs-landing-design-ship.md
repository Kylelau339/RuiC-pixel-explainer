---
cursor:
  subagentId: "bc-874da92d-eb22-55c8-9085-d287beabb641"
---

# Docs page = landing design language — ship

## What changed

- Restyled `internal/frontend-template/docs.html` to match landing craft: light grid background, Saans, lime `#c4f041`, pill topbar, Deep stack mark, thin rules (not grey card-stack hero).
- Added thin `volt/docs.css` on top of shared `volt/overlay.css` tokens.
- Quickstart content adapted from New API docs shape (Base URL swap + Bearer + Chat Completions): hero, tabs/anchors, three steps, curl/Python/JS, cache-hit table vs official peak.
- Model locked to `deepseek-v4.1-flash`; i18n keys for zh-Hant / zh-Hans / en in `volt/dictionaries.js`; docs title via `docs.meta.title` in `overlay.js`.
- Force light (theme toggle hidden); no Mock / Loopsii leftover copy.
- Fixed HTML i18n stripping of `<domain>` by using `&lt;domain&gt;` in HTML-mode strings.

## Local proof

| Check | Result |
|-------|--------|
| Playwright zh-Hant hero | 快速開始 + Deep stack pill nav |
| Python tab click | lime active chip + hairline code panel |
| 繁→简→EN | badges switch |
| Console CTA | navigates to `/console.html` |
| Force light | yes |

Screenshots:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/docs-restyle-hero-zh.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/docs-restyle-python-tab-zh.png`

## Deploy

| Field | Value |
|-------|--------|
| id | `dpl_E8UMXUjLXPfhHAqT4S4PmMXN5PjY` |
| readyState | READY |
| alias | https://volt-api-tan.vercel.app |
| unique | https://volt-f7ruzyf5d-minecarftbasketball-4122.vercel.app |
| live docs | https://volt-api-tan.vercel.app/docs.html — 200, `cd-docs` + `deepseek-v4.1-flash` + `/volt/docs.css` |

## PR note

No git repo for this static export; ship path is Vercel file-digest deploy (same as prior CacheDeep frontend ships). No GitHub PR opened.

## Files touched

- `internal/frontend-template/docs.html`
- `internal/frontend-template/volt/docs.css` (new)
- `internal/frontend-template/volt/dictionaries.js`
- `internal/frontend-template/volt/overlay.js` (docs meta title)
