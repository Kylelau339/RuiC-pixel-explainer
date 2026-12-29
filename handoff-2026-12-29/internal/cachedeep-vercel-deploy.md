---
cursor:
  subagentId: "bc-2bbf26cf-ff45-5f0f-b8d6-1a53fb851a52"
---

# CacheDeep → volt-api production deploy

## Result
- **Deployment id:** `dpl_DthAeooSydAkho2F4YVsM92b74cC`
- **Production URL:** https://volt-api-tan.vercel.app/
- **Unique URL:** https://volt-dv5cq6uxr-minecarftbasketball-4122.vercel.app/
- **readyState:** READY
- **Files:** 138 (full static site, not a stub)

## Verification
| Check | Result |
|-------|--------|
| `GET /` | 200, size **373132** |
| Contains `CacheDeep` | yes |
| Contains `volt-nav-tools` | yes |
| `GET /volt/overlay.js` | 200, size 6303 |
| `GET /docs.html` | 200, size 3747 |
| `GET /console.html` | 200, size 14479 |
| `GET /_astro/mount.BHNI6_ha.js` | 200, size 552607 |
| `GET /_astro/home.wchYPtRT.js` | 200, size 116833 |

## Notes
File digests were populated via anonymous `vercel deploy --temporary` from `/tmp/cd-site`, then `create_deployment` (MCP) referenced all 138 shas into project `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq` / team `team_OvV204h1pQ0HipgWO7iVaMl1`.
