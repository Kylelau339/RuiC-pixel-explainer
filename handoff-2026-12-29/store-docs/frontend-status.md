---
title: Frontend status (CacheDeep)
updated: 2026-11-15
---

# Frontend status — CacheDeep (DeepSeek Flash API relay)

## Source of truth

**In-place patched original:** `/cursor/stores/self/internal/frontend-template/`

- Overlays: `volt/overlay.js`, `volt/overlay.css`, `volt/brand.js`, `volt/dictionaries.js`, `volt/deep-stack-logo.js`
- VPS deploy root: `/opt/cachedeep/frontend`

## Live URL (production)

**Production:** https://cachedeep.com (VPS + Caddy; Cloudflare DNS)

| Surface | URL |
|---------|-----|
| Marketing | https://cachedeep.com |
| Console | https://cachedeep.com/console.html |
| Docs | https://cachedeep.com/docs.html |
| Status | https://cachedeep.com/status/ (uptime history +「立即檢查」) |
| API | https://api.cachedeep.com/v1 |

**Vercel (`volt-api` / `volt-api-tan.vercel.app`) is temporary test only** — not production. Prefer: `preferences.md`.

## Locked hero (Kyle) + emphasis

| Locale | Headline | Chip | Lead (emphasis on 0.5× / 打骨折 / 更省錢) |
|--------|----------|------|------|
| zh-Hant | 專打 DeepSeek | v4.1-flash | 約官方 0.5×，快取命中打骨折。長時間任務更省錢。 |
| zh-Hans | 专打 DeepSeek | v4.1-flash | 约官方 0.5×，缓存命中打骨折。长时间任务更省钱。 |
| en | Built for DeepSeek | v4.1-flash | ~0.5× official peak; cache hits dirt-cheap. Longer tasks save more. |

## Pricing

- Public model only: **`deepseek-v4.1-flash`** (eco never on pricing cards)
- Default card: **官方高峰 $0.30** + list $0.30/$0.006/$1.20
- Toggle: **CacheDeep $0.15** + list $0.15/$0.003/$0.60 (promo cache-hit **$0** when `promo.cacheHitFree`)
- Labels: 官方高峰 ↔ 我們的價; `0.5×` chip on our side only
- Force **light** theme always
- Feed: `volt/pricing.json` + live `GET /api/site-config`

## Proof

- Prod site screenshots under `media/frontend/`
- Announce / wipe / real-auth / deep-credit ship notes under `internal/`
