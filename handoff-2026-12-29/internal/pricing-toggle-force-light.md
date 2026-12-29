---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Pricing toggle + force light

Plan: `artifacts/plans/pricing_toggle_light_mode_22ba214e.plan.md` (not edited).

## Production

- **dpl:** `dpl_8YGqG185n1jE4N8S8hcGaFYSH5WC` (amount+list sync fix)
- **URL:** https://volt-api-tan.vercel.app
- Prior (mismatched list): `dpl_8thf4E3EELw2oP2MDXaqZg1YvnwB`

## Behavior (verified)

| State | Left title | Amount | 計費項目 | 0.5× |
|-------|------------|--------|----------|------|
| Default | 官方高峰 | **$0.30** | $0.30 / $0.006 / $1.20 | hidden |
| Toggled | CacheDeep | **$0.15** | $0.15 / $0.003 / $0.60 | visible |

Sync fix: `syncPricingMode` stamps **amount + title + note + list + chip** from the same toggle mode (`is-yearly` / active option / active panel), defeating Pricing.js stale `data-pricing-plans` cache.

Also: light theme forced; amount/period overlap CSS; labels 官方高峰 ↔ 我們的價.

## Screenshots

- Prod: `/cursor/stores/self/media/frontend/prod-pricing-peak-zh.png`, `prod-pricing-ours-zh.png`
- Local: `pricing-sync-peak-zh.png`, `pricing-sync-ours-zh.png`
