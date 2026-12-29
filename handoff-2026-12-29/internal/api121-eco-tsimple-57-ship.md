---
cursor:
  subagentId: "bc-61374887-7db9-55fd-8d1f-2ed2b045d742"
---

# Ship: API-121 — Eco `T_simple=57`

Updated: 2026-11-20 (UTC) · **COMPLETE**

## Goal

Raise live ComplexityScore eco threshold from **40 → 57** so more mid-easy text turns rewrite to `deepseek-v4.1-flash-eco`. **No other heuristic / weight changes.**

## Change

| Item | Value |
|------|-------|
| Knob | `routingConfig.T_simple` |
| Before | `40` |
| After | **`57`** |
| File | `internal/routing-proxy/lib/config.js` (default + in-process) |
| Live | `/opt/cachedeep/routing-proxy/` → image rebuild → `cachedeep-routing` |
| md5 | `5f0cc553cb38ac0e7349174d1623f064` (store = host = `/app`) |

Rule unchanged: score **&lt; T_simple** → `text_simple` → `deepseek-v4.1-flash-eco`; else `text_full` → flash. Vision hard rules untouched.

## Deploy

| Step | Result |
|------|--------|
| Store edit | `T_simple: 57` |
| SCP + `docker compose build` + `up -d --force-recreate` | ok |
| Health | `cachedeep-routing` **healthy**; `GET :8788/health` ok |
| In-container | `routingConfig.T_simple === 57` |

## Smoke (loopback `:8788`, 2026-11-20 ~04:35–04:36 UTC)

| Prompt | pool | upstream | JSONL reason |
|--------|------|----------|--------------|
| `hi` | `text_simple` | `deepseek-v4.1-flash-eco` | `score 0 < T_simple 57` |
| Hard multi-turn + tools + fences/JSON/traceback + cognitive verbs | `text_full` | `deepseek-v4.1-flash` | `score 84 >= T_simple 57` |

Headers: `x-cd-route-pool`, `x-cd-upstream-model`. Both HTTP 200.

## Prefs

`preferences.md` — One public model bullet: live eco threshold **`T_simple=57`**.

## Out of scope

- No score-weight / scorer / vision-rule edits
- No upstream channel split
- No Admin BFF live PUT path required (default baked into image)
