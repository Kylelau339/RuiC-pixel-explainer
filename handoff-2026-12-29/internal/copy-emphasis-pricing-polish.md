---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Copy / emphasis / pricing polish

Plan: `artifacts/plans/copy_typography_price_polish_8895c237.plan.md` (not edited).

## Production

- **dpl:** `dpl_2bQKKvtEGJe5L5babJUBesokZCY8`
- **URL:** https://volt-api-tan.vercel.app
- Fix2 structure kept (no `.cd-pricing` redesign)

## Changes (volt/ only + index price bind)

1. **hero.lead** — locked wording with allowlisted `<span class="cd-em-xl">0.5×</span>` / `.cd-em` on 打骨折 / 更省錢; `setSafeEmHtml` in overlay.js; CSS in overlay.css
2. **mid** — marketing rewrite; model `deepseek-v4.1-flash`
3. **pricing** — heading「約官方高峰一半。快取命中再低。」; amount `$0.15` (peak toggle `$0.30`); items `$0.15/$0.003/$0.60`; `data-pricing-plans` no longer `$12`
4. **brand.js** — `MODEL=deepseek-v4.1-flash`

## Screenshots

- Local: `media/frontend/polish-lead-zh.png`, `polish-mid-zh.png`, `polish-pricing-zh.png`
- Prod: `media/frontend/prod-polish-lead-zh.png`, `prod-polish-mid-zh.png`, `prod-polish-pricing-zh.png`
