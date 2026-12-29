---
cursor:
  subagentId: "bc-3ab8d972-04ef-543d-b193-834e411a8ed9"
---

# CacheDeep production deploy (verified)

## Deployment
- **id:** `dpl_6LCrzU8jguQhEj5DsCufndDzQ3LG`
- **readyState:** READY
- **target:** production
- **project:** `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq` (volt-api)
- **team:** `team_OvV204h1pQ0HipgWO7iVaMl1`
- **Production alias:** https://volt-api-tan.vercel.app
- **Unique URL:** https://volt-2emrzvh7v-minecarftbasketball-4122.vercel.app
- **Files:** 140 (including `video/footer.mp4`, `video/footer-dual.mp4`)

## Method
1. Materialized `/tmp/cd-site-v2` from `/tmp/cd3-batch-*.json` (140 files; digests match `/tmp/cd-deploy-files.json`).
2. Seeded file digests via anonymous `vercel deploy --temporary` (native CLI 65.16.0) → `dpl_8Cym4vjPcHwfryALpjNhonQESNyy` / `prompt-zither-73th1i7.tmp.now`.
3. Partial MCP `upload_file` for small files under team scope; remaining digests available from temp deploy (same SHA1s).
4. MCP `create_deployment` with `forceNew=1`, `skipAutoDetectionConfirmation=1`, `projectSettings` framework/build/output/install all null.

## Curl verification (`https://volt-api-tan.vercel.app`)

| Check | Result |
|-------|--------|
| `GET /` | 200, size **369549** (>100000) |
| Contains `CacheDeep` | yes |
| Contains `cd-wordmark` | yes |
| Contains `stack_app--loopsii` | yes |
| `/volt/overlay.js` | 200, size 8421, contains `forceReleaseLoader` |
| `GET /video/footer-dual.mp4` | 200, size 3400227 |
| `GET /video/footer.mp4` | 200, size 1906944 |
| `GET /docs.html` | 200 |
| `GET /console.html` | 200 |

Not a stub — full CacheDeep static site live on production alias.
