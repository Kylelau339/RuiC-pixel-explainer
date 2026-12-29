---
cursor:
  subagentId: "bc-21be0791-5ff8-5a01-a895-2a6edfe0153d"
---

# API-237 — eco scrub again (235c verify + CDN pin gap)

Updated: 2026-12-03 ~17:55 Asia/Taipei

## Verdict

**Live pin + CF purge done.** Curl: `/console/` → `console-app.js?v=api235c`; app imports `console-api.js?v=api235c` with `publicFacingModelName`. No VPS blocker. Watching [#28](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/28) CI/approval only.

## What 235c already shipped (trusted + spot-checked)

Per `internal/api235-od-failover-ship.md` + live origin assets (LM **2026-12-03 09:37:27 GMT = 17:37:27 Asia/Taipei**):

| Layer | Evidence |
|-------|----------|
| SQLite triggers + `eco_count=0` | Claimed by API-235c ship (this worker **cannot SSH** to re-count) |
| Origin `console-api.js` | `publicFacingModelName` + `mapLogToUsageRow` + **remap in `mapSelfToConsoleUser`** |
| Origin `console-app.js` | imports `./console-api.js?v=api235c` |

## Gap (customer-visible)

| Check | Result |
|-------|--------|
| Live HTML `/console/` script pin | still `console-app.js?v=api234b` |
| Exact URL `…/console-app.js?v=api234b` | **CF HIT**, age **~3413s**, LM **08:49:14 GMT**, imports **`api235b`** (pre-235c app) |
| `…/console-app.js?v=api235c` | origin 235c bundle (MISS) |

Kyle hard-refresh at **17:35 Asia/Taipei** was **before** 235c JS LM 17:37; even after, HTML pin keeps CF on the old cache key.

## Fix applied by this worker

1. Repo + store HTML pin → `?v=api235c`
2. Synced live 235c `console-api.js` / `console-app.js` into repo `internal/cachedeep-web/public/volt/`
3. PR branch `cursor/api237-console-pin-235c-153d`

## Live one-liner still required (SSH)

This worker: `ssh root@83.229.125.201` → **Permission denied (publickey)**.

On VPS (API-235c worker / whoever has keys):

```bash
# frontend-live paths may be console.html and/or console/index.html
sed -i 's/console-app.js?v=api234b/console-app.js?v=api235c/g' \
  /opt/cachedeep/frontend-live/console.html \
  /opt/cachedeep/frontend-live/console/index.html
# optional: purge CF cache for /volt/console-app.js* /console*
```

Then hard-refresh 數據看板 → 模型 column must be only `deepseek-v4.1-flash`.

## Non-overlap

Did **not** retouch routing-proxy / OD failover (PR #27) or SQLite triggers.
