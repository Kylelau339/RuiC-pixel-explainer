---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# API-8 + API-9 ship — auth design language + quickstart docs

## Production

- **URL:** https://volt-api-tan.vercel.app
- **dpl:** `dpl_79WJB2JbamtdN6a4RR7ZhqcRSk6v`
- **Unique:** https://volt-csk11038f-minecarftbasketball-4122.vercel.app

## What shipped

### Marketing / pricing (carry-in)
- Model rename: `deepseek-v4.1-flash`
- Hero: `取金鑰 → 打` + chip; lead answers what + why in one glance
- Pricing card: official peak/off-peak table + flat CacheDeep list (~0.5×); no `$10`
- Benefit-led headings (replaced「標準檔。含快取命中一行。」): `平坦約 0.5× 高峰。沒有離峰鐘。`

### API-8 — Auth pages + transition
- Console restyled to landing language (grid, lime, Deep stack, auth hero panel)
- Soft navigation: View Transitions when available, else `cd-page-veil` fade
- Copy audit: removed mock/stub/internal-note tone from user-facing leads

### API-9 — Docs quickstart
- Full `docs.html`: three steps, Base URL placeholder, Bearer auth, curl + Python + JS (OpenAI SDK), cache-hit billing
- zh-Hant / zh-Hans / en via `data-i18n`
- Model id `deepseek-v4.1-flash` throughout

### Nav fix
- WeightHover SplitText + i18n double-apply → `flattenTextEl` resets WeightHover hosts to a single span before rewrite

## Local prove

| Check | Result |
|-------|--------|
| Docs zh-Hant model + Bearer + examples | Pass |
| Docs EN headline | Pass |
| Console auth hero + no dry mock lead | Pass |
| Home nav labels once | Pass |
| Pricing heading benefit-led | Pass |

## Artifacts

- `/opt/cursor/artifacts/docs-zh-hant.png`
- `/opt/cursor/artifacts/console-auth-zh.png`
- `/opt/cursor/artifacts/hero-zh-hant.png`
- `/opt/cursor/artifacts/pricing-heading-zh.png`
