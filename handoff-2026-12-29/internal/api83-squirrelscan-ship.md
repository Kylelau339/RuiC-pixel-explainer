---
cursor:
  subagentId: "bc-3a7f482a-3ed4-59f9-82c4-4d8c759a69a9"
---

# API-83 + Squirrelscan ship

Updated: 2026-11-17 (UTC) · **SHIPPED**

Folds homepage poison scrub + announce bar (API-83) with squirrelscan SEO/agent/security/LCP fixes into one **full FE** stamp.

## Todos

| id | status |
|----|--------|
| scrub-html / api83 | completed |
| announce-bar | completed |
| seo-crawl | completed |
| markup-agents | completed |
| sec-headers | completed |
| perf-lcp | completed |
| full-deploy / deploy-verify | completed |

## Live stamp

| Item | Value |
|------|-------|
| Stamp | `frontend-next-20261117-052728-api83sq` |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Export marker | `cachedeep-web next-export 2026-11-17T05:24:47.856Z` |
| Site | https://cachedeep.com/ |
| CF purge | prefixes for `@`/`www` + `/volt` + `/_astro` + key routes (zone `ed36135ee4a3f99f9b86459dde0d0558`) |

## API-83 scrub (raw HTML)

Verified via curl (no-JS):

- `deepseek-flash` → **0**
- `api.<domain>` / `https://api./v1` → **0**
- Loopsii invoice / AI Meeting / Mac transcription strings → **0**
- `deepseek-v4.1-flash` + `https://api.cachedeep.com/v1` present
- Locked hero / pricing lead preserved in template
- `faq.a7` (en/zh-Hant/zh-Hans): Alipay (OPCPay) + Stripe Checkout
- Announce: single `#cdAnnounce` from `volt/site-announce.js` on landing/console/docs/status; console keeps `data-cd-promo-band`
- Live announce link updated `/docs.html#cache` → `/docs/#cache`

## Squirrelscan

- Unique title + 120–160 meta description + absolute canonical + OG/Twitter on `/` `/console/` `/docs/` `/privacy/` `/status/`
- Clean nav URLs (`/docs/` etc.); overlay CTAs updated
- `sitemap.xml` + `robots.txt` (Sitemap: line)
- `/llms.txt` + `/.well-known/security.txt` (`Contact: mailto:CacheDeep@outlook.com`)
- Docs `docs.cache.hook` → `data-i18n-mode="html"` (fixes escaped `</code>` leak)
- JSON-LD Organization/SoftwareApplication cleaned; FAQPage answers aligned to live model/Base URL
- Status `<h1 id="overallTitle">`
- Console password/auth forms `method="post"`
- Caddy headers: HSTS `max-age=15552000`, `X-Frame-Options: SAMEORIGIN`, CSP **Report-Only**
- LCP: preload + `fetchpriority="high"` on `/assets/img/photo-1.webp`; photo-2 lazy + dims

## Verification greps (live)

```text
HOME: deepseek-flash=0 api.<domain>=0 https://api./v1=0 make an invoice=0 AI Meeting=0
robots/sitemap/llms/security.txt → 200
HSTS + XFO + CSP-RO present on https://cachedeep.com/
canonicals absolute on all five pages
site-config announcement.enabled=true cacheHitFree=true
```

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/homepage-scrub-hero.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/homepage-scrub-pricing.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/squirrel-fix-home.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/squirrel-fix-docs.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/squirrel-fix-console.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/squirrel-fix-status.png`

## Docs touched

- `docs/announce-promo.md` (short API-83 / squirrel note)

## Source

- `internal/frontend-template/` (index + pages + volt dictionaries/overlay/site-announce + robots/sitemap/llms/.well-known)
- `internal/cachedeep-web/` (port script, layout metadata)
- `internal/caddy-Caddyfile.prod`
- `internal/config/site.json` (announce link)

## Ops

Full FE only — never partial `volt/`. Sidecar not rebuilt (site-config already live).
