---
cursor:
  subagentId: "bc-32779c64-6434-5074-9737-9b9f51c2040a"
---

# OD channel live inventory

- **When:** 2026-12-04 00:07 Asia/Taipei (`2026-12-03T16:07:20Z`)
- **Host:** `root@83.229.125.201`
- **Source:** `/opt/cachedeep/scripts/od-channel-status.sh` + `od-channels-status.json.sh` → `/opt/cachedeep/config/upstream-channels-status.json`
- **No secrets printed** (key fingerprints only in table script; omitted here)

## Summary

| Metric | Value |
|--------|------:|
| Channels total | 4 |
| Serving (status=1 enabled) | **1** |
| Exhausted/disabled (status=3) | 3 |
| status=2 | 0 (none present) |
| Keys configured (1 per channel, `is_multi_key=0`) | 4 |
| Secret env slots on disk | 3 (`od-inference-{2,3,4}.env`) |

Snapshot label: `1 作用中 / 4 通道 · 3 額度耗盡` · `level=ok`

## Channels

| id | name / tag | status | state | priority | models |
|---:|------------|-------:|-------|---------:|--------|
| 1 | 進階自訂 / — | 3 | exhausted | 10 | flash, flash-eco |
| 2 | OD Go Plus #2 / `od-plus-2` | 3 | exhausted | 1 | flash, flash-eco |
| 4 | OD Go Plus #3 / `od-plus-3` | 3 | exhausted | 0 | flash, flash-eco |
| 5 | OD Go Plus #5 / `od-plus-4` | **1** | **active** | -1 | flash, flash-eco |

Models (all): `deepseek-v4.1-flash`, `deepseek-v4.1-flash-eco`. Host: `amr-link.open-design.ai`.

**Note:** Channel 5 is `status=1` / serving, but snapshot still carries a stale `402 insufficient_balance` reason string (same as the exhausted trio). Status code mapping observed: **1=enabled**, **3=disabled/exhausted**; **2 not seen**.
