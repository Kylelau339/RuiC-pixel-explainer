---
cursor:
  subagentId: "bc-47f8f6ef-7db0-5a80-822f-30c3a14f2479"
---

# Ship: API-146 — Last-user scorer + `T_simple=75`

Updated: 2026-11-23 (UTC) · **COMPLETE** (live)

Kyle confirmed API-145 optional next **#2 + #3** (not #1 vision, not #4 channel split).

## Goal

1. **Scorer:** ComplexityScore only on **last user turn** — strip system / assistant history / prior users / `tools[]` boilerplate so Cursor/agent long context no longer forces `text_full`.
2. **Threshold:** Raise live **`T_simple` 65 → 75** with histogram evidence.

Vision hard-rule **unchanged**. Eco channel **not** split.

## Why `T_simple=75`

5-day JSONL scored traffic (`routes-2026-11-19` … `23`) under **old** scorer:

| Score | Count | Notes |
|------:|------:|-------|
| **68** | **1415** | Dominant `text_full` cluster (tools + history structure + multi-turn) |
| 85 | 528 | Hard / saturated |
| 73 | 27 | |
| 0–64 | mostly eco already | |

Hypothetical flips of existing `text_full` (n=2054) if only T moved (old scorer):

| T | Would flip to eco |
|--:|------------------:|
| 65 | 2.5% |
| **70** | **72.6%** (clears the 68 cluster) |
| **75** | **74.0%** |
| 85 | 74.3% |
| 90 | 100% (too aggressive) |

**Pick 75:** one step above the 68 mass (+ clears 66–73), still below the 84/85 hard band. With **last-user scorer**, those 68s mostly collapse anyway; T=75 is the complementary bump for residual mid last-user scores. Hard last-user dry-run lands **~75–78 → still flash** (`score < T` rule).

## Code changes

| File | Change |
|------|--------|
| `internal/routing-proxy/lib/score.js` | Score corpus = last user text; `toolsNorm=0`; `turnNorm=0`; trivial ignores history length; rescale over active weights (input/output/structure/cognitive); `meta.score_scope=last_user` |
| `internal/routing-proxy/lib/config.js` | `T_simple: 75` |
| `preferences.md` | Live threshold **75** + last-user note |

Vision `detectVisionIntent` still full-payload.

md5 (store = host = `/app`):

| File | md5 |
|------|-----|
| `lib/score.js` | `5ea93995e105dc38b088781134f8f7af` |
| `lib/config.js` | `1571761e6688a6c413c060a439c6ea0c` |

## Deploy (overlay-only)

| Step | Result |
|------|--------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api146-20261123T120646Z/` |
| SCP | `lib/score.js` + `lib/config.js` only |
| `docker compose build` + `up -d --force-recreate` | ok |
| Health | `cachedeep-routing` **healthy**; `:8788/health` ok |
| In-process | `T_simple === 75`, `enable_heuristic === true` |

No frontend tree touch.

## Before / after proof

### In-process decidePool

| Case | BEFORE (T=65, full-context scorer) | AFTER (T=75, last-user) |
|------|------------------------------------|-------------------------|
| `hi` | text_simple / score 0 | text_simple / score 0 |
| agentish (huge system+tools+history, last=「fix typo in line 3」) | **text_full / 81** | **text_simple / 0** |
| hardLast (analyze+refactor+长文+fences+JSON in last user) | text_full / 70 | **text_full / 78** |
| vision `image_url` | vision | vision (unchanged) |

### Loopback HTTP `:8788` (2026-11-23 ~12:08 UTC)

| Probe | HTTP | `x-cd-route-pool` | `x-cd-upstream-model` | JSONL reason |
|-------|------|-------------------|------------------------|--------------|
| `hi` | 200 | `text_simple` | `deepseek-v4.1-flash-eco` | `score 0 < T_simple 75` |
| agentish | 200 | `text_simple` | `deepseek-v4.1-flash-eco` | `score 0 < T_simple 75` |
| hard | 200 | `text_full` | `deepseek-v4.1-flash` | `score 75 >= T_simple 75` |
| vision (tiny png) | 400 upstream | `vision` | `deepseek-v4.1-flash` | `image_parts` |

## Expected eco lift

| Scope | Expectation |
|-------|-------------|
| **Non-vision text** | Most former `text_full` agent turns → eco (**~70–90%** of text pool) |
| **Site-wide requests** | Eco share from ~**1–4%** toward ~**15–25%** if mix stays vision-heavy (~70% vision) |
| **User 64** | Still ~**100% flash** (100% vision) — #1 not shipped |
| **User 65** | Vision rows stay flash; non-vision (~47) mostly eco → overall eco maybe ~**15–20%** of their requests |

Customer Deep price unchanged (eco==flash ModelRatio / same channel). Supplier pack economics improve only when OD eco capacity is distinct (#4 still TODO).

## Out of scope

- Vision rule tighten (#1)
- Eco channel / OD mapping split (#4)
- Sticky affinity
- Weight table retune beyond last-user strip + rescale

## Related

- Diagnosis: `internal/api145-users-64-65-flash-routing.md`
- Prior T bumps: API-121 (→57), API-127 (→65)
