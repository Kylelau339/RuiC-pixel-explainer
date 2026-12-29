---
cursor:
  subagentId: "bc-1ccb27cc-7cac-5d8b-82f5-d3386d6e309e"
---

# Copy/emphasis/pricing polish — production deploy

## Deployment

| Field | Value |
|-------|-------|
| id | `dpl_2bQKKvtEGJe5L5babJUBesokZCY8` |
| readyState | `READY` |
| target | production |
| files | 144 (sha refs from `/tmp/cd-polish-create.json`) |
| alias | https://volt-api-tan.vercel.app |
| url | https://volt-llcxy1jg9-minecarftbasketball-4122.vercel.app |

## Verification

| Check | Result |
|-------|--------|
| `GET /_astro/home.wchYPtRT.js` | HTTP 200 |
| `/volt/dictionaries.js` has `cd-em-xl`, `打骨折`, `一支模型` | all FOUND |
| `/volt/brand.js` has `deepseek-v4.1-flash` | FOUND |
| `index` `data-pricing-plans` lacks `$12` | PASS (amounts `$0.15` / `$0.30`) |
