---
cursor:
  subagentId: "bc-352ed6c1-e909-5372-9698-59ecc4cbf0f8"
---

# API-77 — Restore CacheDeep homepage (landing volt)

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Root cause

Live symlink `frontend-live` pointed at **`frontend-next-20261117-001512-api73`** (API-73 console TTL cutover). That stamp’s `volt/` only had five console files:

`admin.js` · `console-app.js` · `console.css` · `console-payments.js` · `finance-constants.js`

Missing landing modules: **`overlay.js`**, **`dictionaries.js`**, **`overlay.css`**, **`pricing-boot.js`**, **`site-announce.js`**, etc.

Caddy `try_files … /index.html` then served **homepage HTML as `/volt/overlay.js`** (HTTP 200). Cloudflare orange-cloud **cached that HTML** for the bare asset URLs. Without overlay:

- no `.cd-mid` / **「快速響應」** (`.cd-speed`) injection
- Loopsii leftover blocks (testimonials / roadmap freelance copy) stayed visible → felt like the ancient original

Not caused by the API-57「快速響應」feature itself; a later **console-only partial deploy** overwrote the full tree.

## Fix

1. Full rebuild: `frontend-template` → `cachedeep-web` (`/tmp/cachedeep-web` to avoid store FUSE rename) → `out/` with complete `volt/`
2. Cache-bust landing scripts in HTML: `?v=api77-01`
3. Deploy stamp **`frontend-next-20261117-011619-api77`** → `/opt/cachedeep/frontend-live`
4. Cloudflare purge of homepage + `/volt/*` (+ `/_astro/` prefixes) after origin restore
5. Harden Caddy (`internal/caddy-Caddyfile.prod`): static `*.js|*.css|…` **no SPA fallback** (404 if missing) + short `Cache-Control`

## Live

| Item | Value |
|------|-------|
| Stamp | `frontend-next-20261117-011619-api77` |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Site | https://cachedeep.com/ |
| Rollback keep | `frontend-next-20261117-001358` (last full pre-poison) |

## Smoke (zh-Hant)

| Check | Result |
|-------|--------|
| Hero | `專打 DeepSeek` + `v4.1-flash` · lead `約官方 0.5×，快取命中打骨折。長時間任務更省錢。` |
| Speed | `.cd-speed` title **快速響應** · CTA Status · live RTT |
| Pricing | `約官方一半。快取命中價格再低。` |
| Assets | `/volt/overlay.js` + `dictionaries.js` → `text/javascript` (not HTML) |
| Missing JS | `/volt/definitely-missing-api77.js` → **404** (no HTML poison) |

## Screenshots

- `/cursor/stores/self/media/frontend/homepage-restored-hero.png`
- `/cursor/stores/self/media/frontend/homepage-restored-speed.png`
- `/cursor/stores/self/media/frontend/homepage-restored-pricing.png`
- `/cursor/stores/self/media/frontend/homepage-restored-fail.png` (pre-fix CF-poison / EN overlay fail during investigation)

## Ops note

Future console-only ships must **rebuild/deploy the full Next export** (or surgically merge into an existing full stamp). Never replace `frontend-live` with a `volt/` that only contains console files.
