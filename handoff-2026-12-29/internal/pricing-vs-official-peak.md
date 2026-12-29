---
cursor:
  subagentId: "bc-931a90c4-c25d-54c5-95ec-643ab75f79f8"
---

# CacheDeep vs DeepSeek Flash peak pricing

Checked 2026-11-17. Model sold: `deepseek-v4.1-flash` (official API name `deepseek-flash` / DeepSeek-V4.1-Flash-1017).

## Sources

- Live CacheDeep: https://cachedeep.com/ (pricing card + FAQ)
- Locked feed: `internal/frontend-template/volt/pricing.json` / preferences list tier ≈0.5×
- Official EN: https://api-docs.deepseek.com/quick_start/pricing.md
- Official ZH: https://api-docs.deepseek.com/zh-cn/quick_start/pricing (CNY; same ratios)

## Side-by-side (USD / 1M tokens)

| Line | CacheDeep standard | Official peak (高峰) | Ratio CD ÷ peak |
|------|--------------------:|---------------------:|----------------:|
| Input miss | $0.15 | $0.30 (¥2) | **0.50** |
| Input cache hit | $0.003 | $0.006 (¥0.04) | **0.50** |
| Output | $0.60 | $1.20 (¥8) | **0.50** |

Official off-peak = half of peak → CacheDeep list equals official off-peak exactly.

## Currency / units

- Public CacheDeep pricing cards: **USD / 1M tokens** (not Deep).
- Wallet unit **Deep** = $0.10 USD ledger; console shows Deep, hides USD — separate from list rates.
- Official ZH page quotes **CNY**; EN quotes **USD**. Same peak/off-peak structure.

## Verdict

**Yes — CacheDeep standard is exactly 50% of official DeepSeek Flash peak on miss / hit / output.**
