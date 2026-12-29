---
cursor:
  subagentId: "bc-7d43cd60-3776-539c-a04b-5c35c352486a"
---

# Pricing amount overlap — production deploy

## Deployment

| Field | Value |
|-------|-------|
| id | `dpl_4KoJ6nqh56GLa9rMudFvTeot2VwW` |
| readyState | `READY` |
| target | production |
| files | 145 (sha refs from `/tmp/cd-overlap-create.json`, untruncated) |
| alias | https://volt-api-tan.vercel.app |
| url | https://volt-hcve2lkwo-minecarftbasketball-4122.vercel.app |

## Verification

| Check | Result |
|-------|--------|
| `/volt/overlay.css` contains `92 * var(--spacing)` | FOUND (HTTP 200, size 24588) |
| `/volt/dictionaries.js` contains `快取命中價格再低` | FOUND (HTTP 200, size 24438) |
