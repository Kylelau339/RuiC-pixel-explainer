---
cursor:
  subagentId: "bc-8a730255-68d0-5936-93a8-f48cd3dca534"
---

# CacheDeep console (rounded auth) → volt-api production

## Result

| Field | Value |
| --- | --- |
| dpl id | `dpl_54G325r1cUouzM7hNepkEZVPdXm6` |
| readyState | `READY` |
| target | production |
| production URL | https://volt-api-tan.vercel.app |
| deployment URL | https://volt-jczilhs82-minecarftbasketball-4122.vercel.app |
| project | `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq` |
| team | `team_OvV204h1pQ0HipgWO7iVaMl1` |

## How files landed

1. MCP `upload_file` for small SVG/JS payloads (empty `{}` responses). Larger `upload_file` for `console-auth.js` hit `sha1sum_mismatch` under MCP transcription.
2. Seeded all 8 upload digests via anonymous `npx vercel@65.16.0 deploy --temporary` from `/tmp/cd-round-seed` → `dpl_5NkLi3ajL8VxWaZwUNR6wb3dLDCH` (`https://fleet-obsidian-bsbb06k.tmp.now`).
3. Production `create_deployment` with `forceNew=1`, `skipAutoDetectionConfirmation=1`, `projectSettings.framework=null`, `name=volt-api`, sha+size refs from `/tmp/cd-round-files.json` (153 files). **Full** `volt/console-app.js` (`9e5c6d2f…`, 36833 B) — no part-loader split.

## Verification (`https://volt-api-tan.vercel.app`)

| Path | Status | Size | SHA1 | Notes |
| --- | --- | --- | --- | --- |
| `/console.html` | 200 | 22296 | `a38e6401b0fbf10b792b55248096edbc12f0a8cf` | contains `data-auth-panel` (×4); loads `/volt/console-app.js` which imports `./console-auth.js` |
| `/volt/console-auth.js` | 200 | 7573 | `a3ed7494c99e68613620aa388550194e28142564` | module import from console-app (not a separate `<script>` in HTML) |
| `/volt/console.css` | 200 | 16576 | `2d9ac805e0d10176bd0bf68439ca90518747b94f` | contains `--cd-auth-radius` |
| `/volt/console-app.js` | 200 | 36833 | `9e5c6d2f13cc6a194f7cf0da7c0a31d66327ae94` | **full app** (not 709B loader); has `bootAuthChrome` / `data-console-tab` |
| `/volt/console-payments.js` | 200 | 5091 | `080dfed61507d3a808b043efcef57d23514065fe` | |
| `/volt/inbox-badge.js` | 200 | 2896 | `98ec1891170d04dd4c61e73233723856be01ab7f` | |
| `/media/rewards/cache-hit-free-3d.svg` | 200 | 1097 | `7de5fefcbd14c273ffaf6c9e89c2246b5687e7c0` | |
| `/media/rewards/cache-hit-free-3d-wordmark.svg` | 200 | 1084 | `5f02b7b446c8dfca3674d68bce624aa82fdc8ec7` | |
| `/` (index.html) | 200 | 368923 | `419a269d05b33166c4ef82abb2ef11594a8a105e` | digest preserved |

## Untouched

- `admin.html` / `admin-bff` not in deploy manifest; not edited.
