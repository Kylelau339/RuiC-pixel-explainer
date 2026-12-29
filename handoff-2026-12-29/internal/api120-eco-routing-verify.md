---
cursor:
  subagentId: "bc-1880ff7b-e766-5daa-a65a-ecf0b5c286e4"
---

# API-120 — Eco routing fact-check (easy → flash-eco)

**Kyle:** 「do our platform really will relay to eco model if task its easey? seem not」

## Verdict

**Yes — rewrite works.** Not never-shipped, not disabled, not always-flash.

**But Kyle’s “seem not” is fair:** live traffic almost never qualifies as “easy,” so Admin / logs look flash-only. Eco is **~0.4%** of requests (24h Admin), not broken config.

No deploy done (diagnose-only).

## What decides eco vs flash

Live path: `api.cachedeep.com/v1*` → Caddy → `cachedeep-routing:8788` → New API `:3000`.

Store mirror = live (md5 match):

| File | md5 |
|------|-----|
| `server.js` | `df19c2ecde04d43b6f4390fd214d756a` |
| `lib/score.js` | `b97c47ad146294eff87c83fdfedf640a` |
| `lib/config.js` | `96e7af8517364c26320edd0f3c926496` |

Decision chain (`internal/routing-proxy/`):

1. Client must send public id `deepseek-v4.1-flash` (direct `*-eco` → **400**).
2. Vision hard rule (`image_url` / capability-ask) → pool `vision` → upstream **flash**.
3. Else ComplexityScore v1 (`lib/score.js`): weighted signals (input length, output demand, code/JSON/stack structure, multi-turn, cognitive verbs, tools, trivial greetings/short).
4. Live settings (in-process, heuristic **on**): `enable_heuristic=true`, **`T_simple=40`**. Score **&lt; 40** → `text_simple` → rewrite model to **`deepseek-v4.1-flash-eco`**; else `text_full` → flash.
5. Response headers: `x-cd-route-pool`, `x-cd-upstream-model`. Counters/JSONL under `/opt/cachedeep/data/route-mix/`.

Not “always-flash.” Sticky TTL exists in config only — **not applied** in `server.js` (unrelated to missing eco).

## Evidence eco rewrite actually happens

### Live probe (2026-11-20 ~04:27 UTC, loopback `:8788`)

| Prompt | `x-cd-route-pool` | `x-cd-upstream-model` | New API `logs.model_name` |
|--------|-------------------|------------------------|---------------------------|
| `hi` | `text_simple` | `deepseek-v4.1-flash-eco` | `deepseek-v4.1-flash-eco` (id 3859) |
| Hard analyze + fences/JSON/traceback | `text_full` | `deepseek-v4.1-flash` | `deepseek-v4.1-flash` (id 3860) |

JSONL after probe:

```json
{"ts":"2026-11-20T04:27:57.647Z","pool":"text_simple","reason":"score 0 < T_simple 40","upstream_model":"deepseek-v4.1-flash-eco","eco_rewrite":true,"status":200}
{"ts":"2026-11-20T04:27:58.934Z","pool":"text_full","reason":"score 48 >= T_simple 40","upstream_model":"deepseek-v4.1-flash","eco_rewrite":false,"status":200}
```

### Mix (why it “seems not”)

| Source | flash | eco | eco share |
|--------|-------|-----|-----------|
| Proxy process (`/route-mix`) | 3465 | 33 | ~0.9% |
| Admin `GET /api/admin/route-mix?range=24h` | 2432 req / 99.6% | 11 req / **0.4%** | |
| New API consume logs (~48h) | 3319 | 32 | ~1% |

Dominant reasons: `score 68 >= T_simple 40` (~1292 in 24h jsonl), `score 85 >= …`, plus large `vision` / `image_parts`. Typical Cursor/agent turns (huge prompt, tools, fences, multi-turn) score **well above 40** even when the last user line looks “easy.”

## Upstream / billing caveat (important)

| Item | Live fact |
|------|-----------|
| New API channels | **One** channel id=1 `進階自訂` hosts **both** `flash` and `flash-eco` |
| `base_url` | `https://amr-link.open-design.ai` |
| `model_mapping` | **empty** (eco name forwarded as-is) |
| `ModelRatio` | flash **0.15** = eco **0.15** (customer quota same) |
| Pref note | Eco still same channel until split; OD Coding Plan multipliers Flash 0.5× / Eco 0.27× are supplier-side |

So: **model id rewrite is real**; separate eco *capacity/pack* is Admin economics (`eco_credit_usd` 290 vs flash 160), not a second channel today. Customer-facing Deep burn does **not** get cheaper from eco rewrite alone.

## Smallest fix path (ask Kyle — no deploy)

Routing is **working as coded**, just **rarely triggers** on real agent traffic.

If goal = “more easy tasks → eco”:

1. **Raise `T_simple`** (e.g. 40 → 55–70) via Admin routing settings when wired, or temporary live config — biggest lever, smallest change.
2. **Score last-user (or strip huge system/tool boilerplate)** so Cursor agent wrappers stop forcing flash.
3. **Optional later:** split eco to a dedicated OD channel / mapping so 0.27× supplier savings are hard-real (prefs already flag this TODO).

Do **not** treat as “disabled” or one-line misconfig — `enable_heuristic` is true; counters prove eco hits.

## Paths

- Store mirror: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/routing-proxy/`
- Live: `/opt/cachedeep/routing-proxy/`, container `cachedeep-routing`, data `/opt/cachedeep/data/route-mix/`
- Pref: one public model flash; eco internal only (`preferences.md`)
