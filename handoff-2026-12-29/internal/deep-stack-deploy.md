---
cursor:
  subagentId: "bc-d41a47b6-8349-5c6d-97da-d34c1283ce96"
---

# CacheDeep deep-stack production deploy

## Result
- **Deployment id:** `dpl_FBYMGDhKh7H4jb1UeWdMhHNB4bgw`
- **readyState:** READY
- **Unique URL:** https://volt-opcj4n3ex-minecarftbasketball-4122.vercel.app
- **Production alias:** https://volt-api-tan.vercel.app (assigned)
- **Files:** 143 (sha manifest from `/tmp/cd-deploy-files.json`)

## Uploads
| File | SHA | Path |
|------|-----|------|
| deep-stack-logo.js | `7e379b25fc13…` | MCP `upload_file` |
| docs.html | `6415f8a2f4f6…` | MCP `upload_file` (+ CDN seed) |
| overlay.js | `3ee6056c51ea…` | CDN seed via temp deploy |
| overlay.css | `5910fd7159b2…` | CDN seed via temp deploy |
| console.html | `e233ea505e53…` | CDN seed via temp deploy |
| patch-in-place.mjs | `c76948dd7636…` | CDN seed via temp deploy |
| index.html | `9054e0398a8e…` | CDN seed via temp deploy |
| b1/b2 SVGs | `81463fd2…` / `cc4fef4f…` | pre-uploaded |

Large/medium payloads were also seeded with anonymous `vercel deploy --temporary` (prior proven path); all digests returned HTTP 200 on the Vercel file CDN before `create_deployment`.

## Production verification (https://volt-api-tan.vercel.app)
| Check | Result |
|-------|--------|
| `GET /volt/overlay.js` | 200, sha `3ee6056c51ea…`, contains `deep-stack-logo` + `cd-stack` |
| `GET /` (index) | 200, sha `9054e0398a8e…`, contains `cd-stack` / deep-stack wordmark SVG |
| `GET /volt/deep-stack-logo.js` | 200, sha `7e379b25fc13…`, size 3258 |

**Production alias serves the new deep-stack content: yes.**
