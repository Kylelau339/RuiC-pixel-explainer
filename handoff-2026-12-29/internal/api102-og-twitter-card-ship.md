---
cursor:
  subagentId: "bc-b688c21e-3412-5d19-9696-efa09690b650"
---

# API-102 Brand link preview cards — SHIPPED

Updated: 2026-11-17 (UTC)

## Problem

X/Twitter showed an empty grey link preview for `cachedeep.com`. Live HTML already had absolute `og:*` / `twitter:*` meta pointing at `https://cachedeep.com/og.jpg?v=3`, but **`/og.jpg` 404’d**.

## Fix

1. Generated **1200×630** JPEG OG card with B Deep stack mark, lime `#c4f041`, wordmark, and live promo line「約官方離峰一半 · 命中免費」(`cacheHitFree: true`).
2. Absolute image URL: `https://cachedeep.com/og.jpg?v=api102`
3. Meta on `/` `/console/` `/docs/` `/status/` `/privacy/` (+ `/admin/` noindex): title, description, `og:*`, `twitter:card=summary_large_image`, `og:image:width/height/type`.
4. Rebased from live stamp `frontend-next-20261117-162517-api101lat`, overlaid OG + HTML, full FE cutover.
5. Cloudflare purge (zone `ed36135ee4a3f99f9b86459dde0d0558`) for OG + HTML URLs/prefixes.

## Live

| Item | Value |
|------|-------|
| Stamp | `frontend-next-20261117-164024-api102og` |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Marker | `cachedeep-web next-export 2026-11-17T16:40:25.316Z api102-og` |
| OG | `https://cachedeep.com/og.jpg` → **200** `image/jpeg` 1200×630 (51 234 bytes) |
| Meta image | `https://cachedeep.com/og.jpg?v=api102` |

## Media

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og-card-art.png` — generated card art (PNG)
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og.jpg` — same asset as live JPEG
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og-live-fetched.jpg` — fetched from production after deploy
- Ref (empty preview): `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api91-refs/x-link-preview-ref.jpg`

## Source touched

- `internal/frontend-template/og.jpg` (+ `og-card.svg` source)
- `internal/frontend-template/{index,console,docs,status,privacy,admin}.html` — `?v=api102` + image dims
- `internal/cachedeep-web/public/og.jpg`
- `internal/cachedeep-web/app/layout.tsx` — Next metadata `og.jpg?v=api102`
- `internal/cachedeep-web/scripts/port-from-template.mjs` — `ASSET_FILES` includes `og.jpg`
- `internal/frontend-template/volt/site-announce.js` — tiny sync from live stamp

## Note

X may keep a cached grey card until re-crawl. Use [Twitter Card Validator](https://cards-dev.twitter.com/validator) / post a fresh URL with `?v=api102` if needed. No secrets involved. No GitHub PR (store → VPS deploy only).
