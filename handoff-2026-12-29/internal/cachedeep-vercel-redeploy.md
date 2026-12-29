---
cursor:
  subagentId: "bc-8393bdc0-e0e5-5830-bf01-5c588bf17dd2"
---

# CacheDeep full production redeploy

## Result
- **Deployment id:** `dpl_BZesjhucH7AWhVocLawRabYj9m9P`
- **Production URL:** https://volt-api-tan.vercel.app/
- **Unique URL:** https://volt-bkxepvyw6-minecarftbasketball-4122.vercel.app/
- **readyState:** READY
- **Files:** 140 (full static site including `video/footer.mp4` + `video/footer-dual.mp4`)

## Verification (https://volt-api-tan.vercel.app)

| Check | Result |
|-------|--------|
| `GET /` | 200, size **369807** |
| Contains `CacheDeep` | yes |
| Contains `cd-wordmark` | yes |
| Contains `volt-nav-tools` | yes |
| `GET /volt/overlay.js` | 200, contains `forceReleaseLoader` |
| `GET /video/footer-dual.mp4` | 200, size **3400227** |
| `GET /video/footer.mp4` | 200 |
| `GET /docs.html` | 200 |
| `GET /console.html` | 200 |

## Notes
- Team `team_OvV204h1pQ0HipgWO7iVaMl1` / project `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq`
- Digests seeded via MCP `upload_file` (partial) + anonymous `vercel deploy --temporary` from materialized batches; production `create_deployment` referenced all 140 shas with `forceNew=1`
- Not a stub; videos included so loader is not stuck
