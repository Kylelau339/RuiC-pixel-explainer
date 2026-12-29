---
cursor:
  subagentId: "bc-69a9b7f3-1f6d-5cd6-a204-e6e97b484e9d"
---

# Interactive overview charts → volt-api

## Result

| Field | Value |
| --- | --- |
| dpl id | `dpl_5JdsTsXKHbxjBgaeQHjK4bgCZQfk` |
| readyState | `READY` |
| target | production |
| production URL | https://volt-api-tan.vercel.app |
| deployment URL | https://volt-evz4jl1ca-minecarftbasketball-4122.vercel.app |
| project | `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq` |
| team | `team_OvV204h1pQ0HipgWO7iVaMl1` |

Earlier partial deploy `dpl_EVMBNA1Bvt6A8DNMSo82eELGVBGo` (15 files) briefly 404’d fonts; replaced by full 158-file restore above.

## Local proof (before deploy)

| Shot | Path |
| --- | --- |
| Hover tooltip | `/cursor/stores/self/media/frontend/console-charts-hover-zh.png` |
| Empty state | `/cursor/stores/self/media/frontend/console-charts-empty-zh.png` |

## Changed digests shipped

| File | SHA1 | Size |
| --- | --- | --- |
| `console.html` | `fadb2570af6b5d738935924dd02c3805c60e7aa7` | 27875 |
| `volt/console.css` | `ce93858350d8134811dc0b453b8d5b159b79bec5` | 27040 |
| `volt/console-app.js` | `49fe64770e4ec141724f27eb148c9b5203191ebc` | 59367 |
| `volt/dictionaries.js` | `a8000f79d9daff5a0ca8a1f56fa9a03840dbc963` | 32208 |

Also updated: `/cursor/stores/self/docs/customer-dashboard-plan.md` (Overview + proof paths).

## UX notes

- Charts bind to last 7 calendar days of `user.usage` (sum cost / count calls / cache hits); missing days = 0.
- Empty usage shows「尚無用量，呼叫 API 後會顯示趨勢」— no fake curves.
- Demo login reseeds ~7 days of usage so first login shows real charts.
- Spend: `$` Y ticks + guides, weekday X, area/line/hit pads, tooltip `{date,$}`, focusable points.
- Traffic: ink/lime grouped bars, legend hover dims other series, hit-rate in tooltip only, focusable groups.
- Shared `#chartTooltip`; `preserveAspectRatio=xMidYMid meet`; animate once on first paint.
