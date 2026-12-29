---
cursor:
  subagentId: "bc-1a766b68-9c03-5855-9604-ebfc8faacc79"
---

# Ship: API-127 — Eco `T_simple=65`

Updated: 2026-11-21 (UTC) · **COMPLETE**

## Goal

Raise live ComplexityScore eco threshold from **57 → 65** so more mid-easy text turns rewrite to `deepseek-v4.1-flash-eco`. **No other heuristic / weight changes.** Same pattern as API-121.

## Change

| Item | Value |
|------|-------|
| Knob | `routingConfig.T_simple` |
| Before | `57` |
| After | **`65`** |
| File | `internal/routing-proxy/lib/config.js` (default + in-process) |
| Live | `/opt/cachedeep/routing-proxy/` → image rebuild → `cachedeep-routing` |
| md5 | `0714c5bb2f0378aa50f0b8f82c1f6414` (store = host = `/app`) |

Rule unchanged: score **&lt; T_simple** → `text_simple` → `deepseek-v4.1-flash-eco`; else `text_full` → flash. Vision hard rules untouched.

## Deploy

| Step | Result |
|------|--------|
| Store edit | `T_simple: 65` |
| SCP + `docker compose build` + `up -d --force-recreate` | ok |
| Health | `cachedeep-routing` **healthy**; `GET :8788/health` ok |
| In-container | `routingConfig.T_simple === 65` |

## Smoke (loopback `:8788`, 2026-11-21 ~15:39 UTC)

| Prompt | pool | upstream | JSONL reason |
|--------|------|----------|--------------|
| `hi` | `text_simple` | `deepseek-v4.1-flash-eco` | `score 0 < T_simple 65` |
| Hard multi-turn + tools + fences/JSON/traceback + cognitive verbs | `text_full` | `deepseek-v4.1-flash` | `score 68 >= T_simple 65` |

Headers: `x-cd-route-pool`, `x-cd-upstream-model`. Both HTTP 200.

## Prefs

`preferences.md` — One public model bullet: live eco threshold **`T_simple=65`**.

## Out of scope

- No score-weight / scorer / vision-rule edits
- No upstream channel split
- No Admin BFF live PUT path required (default baked into image)
