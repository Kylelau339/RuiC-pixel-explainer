---
cursor:
  subagentId: "bc-5c053719-d179-5b6f-8b4d-bc3275158758"
---

# API-151 — Carousell half-price DeepSeek poster (1:1)

## Deliverables
| File | Size | Notes |
|------|------|-------|
| `media/marketing/carousell-half-deepseek-1x1.png` | **2160×2160** | Primary (Playwright 2× of 1080 artboard) |
| `media/marketing/carousell-half-deepseek-1x1.jpg` | 2160×2160 | Optional smaller upload (~0.4–0.5 MB vs PNG ~3.5 MB) |
| `media/marketing/carousell-half-deepseek-1x1.html` | 1080×1080 artboard | OD paper HTML source |
| `media/marketing/carousell-half-deepseek-1x1-2048.png` | 2160×2160 | Same as primary PNG (keep alias) |

## Style
- Live OD tokens from `internal/opendesign-landing/cachedeep.html`: paper `#efe7d2`, coral `#ed6f5c`, mustard/olive blobs, paper noise, Playfair italic mark + Inter Tight.
- Collage accents (tape strips, dashed ½ stamp, corner brackets, stripe rails) — not purple/glow AI.

## Copy used (書面語, sparse)
- **Brand (hero):** CacheDeep (+ circular italic **C** mark)
- **Label:** DeepSeek Flash API
- **Headline:** 半價 · DeepSeek API (coral highlight on DeepSeek)
- **Support:** 官方 Flash 一半價。`deepseek-v4.1-flash`
- **CTA:** 取得金鑰 ↗
- **Site:** cachedeep.com · 官方直連 · 不摻水
- **Base URL hint:** `api.cachedeep.com/v1`
- Side rail (decorative): OpenAI-compatible gateway
- Stamp: ½ Official

## Render
HTML/CSS → Playwright (`google-chrome` + `playwright-core`) screenshot of `.poster`.

## Verified
- PNG path exists, square, ≥1080 (shipped 2160×2160).
- Asia/Taipei: 2026-11-23 ~23:47 HKT.
