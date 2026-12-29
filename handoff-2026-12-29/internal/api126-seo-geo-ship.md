---
cursor:
  subagentId: "bc-fc7a2da0-8edf-5f7a-9fac-d93829c147d9"
---

# Ship: API-126 — SEO + GEO

Updated: 2026-11-21 (UTC) · **COMPLETE**

## Goal

Improve CacheDeep discoverability for Google/Chrome search and AI answer engines without changing pricing math.

## Audit → fix

| Gap | Fix |
|-----|-----|
| Soft `/pricing` SPA fallback (homepage + canonical `/`) | Real `/pricing/` page with crawlable entity facts |
| `sameAs: ["#","#","#","#"]` | Removed; Org + SoftwareApplication + FAQ rewritten（書面語） |
| Broken `<link rel="sitemap" href="/sitemap-index.xml">` (404) | → `/sitemap.xml` |
| No `ai.txt` | Added |
| robots lacked `/admin` block | `Disallow: /admin/` + `/admin` |
| sitemap missing pricing / lastmod / hreflang | Expanded |
| Thin titles; status/privacy desc duplication | Richer titles/descriptions |
| GEO facts partly EN / easy to miss | Home `#cd-geo-entity`, pricing page, status「關於本服務」 |

## Live smoke（2026-11-21）

| URL | Result |
|-----|--------|
| https://cachedeep.com/ | title 含「官方一半價」；marker `api126-seo`；Org JSON-LD 無 `#` sameAs；`#cd-geo-entity` |
| https://cachedeep.com/pricing/ | 獨立 title／canonical；實體 HTML |
| https://cachedeep.com/docs/ | 豐富 title／desc |
| https://cachedeep.com/console/ | 豐富 title／desc |
| https://cachedeep.com/status/ | 豐富 title／desc + 實體段 |
| https://cachedeep.com/privacy/ | 去重 description |
| https://cachedeep.com/admin/ | 仍 `noindex, nofollow` |
| https://cachedeep.com/robots.txt | Allow `/`；Disallow admin；Sitemap 列 |
| https://cachedeep.com/sitemap.xml | 含 `/pricing/` + xhtml hreflang |
| https://cachedeep.com/llms.txt | Entity facts |
| https://cachedeep.com/ai.txt | 200 |

GTM-M3LJ8TJK 未動。定價數字／`group_ratio` 未改。

## Deploy

| Item | Value |
|------|-------|
| Mounted stamp | `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` |
| Symlink | `/opt/cachedeep/frontend-live` → 該 stamp（未翻轉） |
| Method | SEO HTML + crawl files tar sync **into mounted stamp** + **`caddy reload` only** |
| Marker | `cachedeep-web next-export … api126-seo` |

No empty-stamp flip / no force-recreate.

## Code / docs touched

- `internal/frontend-template/{index,docs,console,status,privacy,pricing}.html`
- `internal/frontend-template/{robots.txt,sitemap.xml,llms.txt,ai.txt}`
- `internal/cachedeep-web/scripts/{emit-static-html,port-from-template}.mjs`
- `internal/cachedeep-web/app/pricing/page.tsx`
- `internal/cachedeep-web/app/layout.tsx`
- `docs/seo-geo-plan.md`
- `internal/api126-seo-geo-ship.md`（本檔）

## Kyle still needs（GSC）

1. Verify Search Console property（建議 Domain `cachedeep.com`）
2. Submit sitemap `https://cachedeep.com/sitemap.xml`
3. Optional: URL Inspection + request indexing for `/` `/docs/` `/pricing/`
4. Optional: Cloudflare 301 www → apex

## Out of scope

- Pricing math
- Second public model
- Public admin notes
- New GA4 ID
- GitHub PR（Project store 無獨立 git remote；變更在 store + VPS）
