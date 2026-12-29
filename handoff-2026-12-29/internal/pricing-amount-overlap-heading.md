---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Pricing amount + short headline + docs scrub

## Fixes

1. **Amount** — `.pricing_amount` **38px** (36/34 on smaller breakpoints); column stack with **14px** gap (≥12). Peak `$0.30` / ours `$0.15` clear above `/ 1M 輸入`.
2. **Headline** — short only:「約官方高峰一半。快取命中價格再低。」(Hans/en mirrors). No `$` prices in heading.
3. **Docs scrub** — removed `docs.cache.note` strategy footnotes (活動碼 0.45× / 全網最低); stripped `cache_ratio` from cache body; replaced customer-facing FAQ/item5 strategy copy.
4. **Nav** — removed `WeightHover` from i18n nav links; harden applyDict so labels print once.

## Proof

- `media/frontend/pricing-amount-compact-{peak,ours}-zh.png`
- `media/frontend/prod-pricing-amount-fix-{peak,ours}-zh.png` (overwrite)
- `media/frontend/docs-cache-scrub-zh.png`
- `media/frontend/nav-no-duplicate-zh.png`

## Production

- **URL:** https://volt-api-tan.vercel.app
- **dpl:** `dpl_BxPxzcvj3vkMQYgU8wEPkyXC9WHq`
- Digests: overlay.css `d3cf248…` · dictionaries.js `4833a198…` · overlay.js `c7ddf096…` · docs.html `64449257…`
