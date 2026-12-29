---
cursor:
  subagentId: "bc-df3a97a9-0fbc-51f4-9125-0c5383a5ea34"
---

# Full production site restore (158-file deploy)

Replaced broken partial deploy `dpl_EVMBNA1Bvt6A8DNMSo82eELGVBGo` (15 files, fonts 404) with a full 158-file production deployment via Vercel MCP `create_deployment`.

## Deployment

| Field | Value |
| --- | --- |
| dpl id | `dpl_5JdsTsXKHbxjBgaeQHjK4bgCZQfk` |
| readyState | `READY` |
| deployment URL | https://volt-evz4jl1ca-minecarftbasketball-4122.vercel.app |
| production URL | https://volt-api-tan.vercel.app |
| target | production |
| files | 158 (from `/tmp/cd-chart-mcp-args.min.json`) |
| teamId | `team_OvV204h1pQ0HipgWO7iVaMl1` |
| project | `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq` |

## Curl verification (production)

| Check | Result |
| --- | --- |
| `GET /_astro/fonts/f1306f12b629075b.woff2` | **200**, 81948 bytes |
| `GET /volt/console-app.js` contains `aggregateUsageSeries` | **PRESENT** (2 matches), HTTP 200, 59367 bytes |
| `GET /console.html` | **200**, 27875 bytes |

Aliases on READY: `volt-api-tan.vercel.app`, `volt-api-minecarftbasketball-4122.vercel.app`.
