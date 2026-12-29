# Routing sidecar — durable plan

> CacheDeep multi-account smart routing. Stub lives under `internal/admin-bff/sidecar/`.  
> Last updated: 2026-11-15 (Asia/Taipei). Do **not** treat the ephemeral plan artifact as source of truth — this doc is.

## Verdict: New API vs LiteLLM / One API

| Option | Fit | Decision |
|--------|-----|----------|
| **New API (QuantumNous)** | Users, groups, quotas, redeem, cache billing, channels, console, DeepSeek, Go+Docker | **Keep as billing + keys + channels gateway** |
| One API | Ancestor; less maintained | Do not start new work here |
| LiteLLM | Strong proxy / YAML; weak retail wallets/redeem on 4GB VPS | **Do not migrate core**; optional later only if multi-provider sprawl |
| Custom-only proxy | Smallest binary | Rebuilds months of New API work we already planned |

**Locked:** thin **routing sidecar** in front of (or as middleware for) New API. Users never see pool names. Public Base URL stays `https://api.<domain>/v1`. AGPL self-host OK; do not offer a modified New API as SaaS without compliance review.

```
Client (OpenAI SDK)
  → Routing sidecar (score + sticky + pool pick)
    → New API channels / affinity
      → text_simple | text_full | vision account pools
    → Redis (sticky map, TTL ~60m)
```

## Product locks

- Public model only: **`deepseek-v4.1-flash`**
- Images or vision-capability ask → **vision** pool; reply **yes** + invite upload
- No image → **ComplexityScore** → `text_simple` vs `text_full`
- **Same-session downgrade ALLOWED** (later turn may pick simple after earlier full)
- Vision remains **hard** whenever images / vision-intent present
- Sticky: `session_id` / fingerprint + `api_token` within the **chosen pool**; Redis TTL ~60m; sticky on **first success**
- Fail-open: scorer error → `text_full`
- Keep New API as money gateway — not LiteLLM/One API rewrite

## Decision order

1. Multimodal / vision intent → always `vision` (never downgrade away while images/intent present)
2. Else compute ComplexityScore `S ∈ [0,100]`
3. `S < T_simple` → `text_simple`; else `text_full`
4. Scorer throw / NaN → `text_full`

## ComplexityScore v1 (no paid classifier)

| Signal | Weight | Measure |
|--------|--------|---------|
| Input tokens (est.) | 25 | `chars/4` or tokenizer approx |
| Output demand | 15 | `max_tokens`, long-form / code keywords |
| Structure | 20 | code fences, JSON/YAML density, stack traces |
| Multi-turn depth | 15 | `#messages`, prior assistant length |
| Cognitive verbs | 15 | 分析/推理/规划/对比/debug/refactor… |
| Trivial cues | −20 | greetings, one-word translate, short fact Q&A |
| Tools | 10 | `tools` / function-call present |

Weights are Admin-tunable later; **`T_simple`** is Admin-tunable now (default **40**). Optional flash classifier on borderline `S∈[T±δ]` is **out of MVP**.

### What v1 does not do

- Second LLM on every request
- User-visible “cheap model” messaging
- Complexity overriding vision

## Sticky affinity (prefix cache)

DeepSeek cache is prefix / best-effort; hits need the same upstream KV.

```
sticky_key = hash(api_token_id + first_system + first_user + optional client session_id)
```

- Prefer client `session_id` / `x-session-id` / `prompt_cache_key`
- Else hash opening messages (OpenRouter-style)
- Redis: `sticky_key → account_id` within **pool**; TTL **~60m** sliding
- Activate sticky on **first upstream success** (not wait for cache hit)
- Failover: same pool only; rematch within pool; never sticky-cross vision↔text_simple
- Do not rewrite system prompts per account (preserve prefix bytes)

## Account pools

| Pool | Role | Maps from legacy vault slots (approx.) |
|------|------|----------------------------------------|
| `text_simple` | Cheap self-host Flash, no vision | `primary` (+ backups in pool) |
| `text_full` | Fuller text Flash accounts | additional text keys / `backup` class |
| `vision` | Full vision Flash | `vision` |

Vault may still expose `primary` / `backup` / `vision` slots; the sidecar maps them into pools. Multiple keys per pool are expected for sticky load-spread.

## Admin toggles (stub)

| Field | Default | Notes |
|-------|---------|-------|
| `enable_heuristic` | `true` | Off → always `text_full` (vision rule still applies) |
| `T_simple` | `40` | `S < T_simple` → simple |
| `sticky_ttl_seconds` | `3600` | Sliding Redis/memory TTL |
| `weights` | v1 table | Optional advanced; stub stores defaults |

OpenAPI: `GET/PUT /api/admin/routing/settings`  
Admin UI notes: Ops → Routing panel (fields only until live).

## Metrics / logging (post-live tune)

Emit structured JSON per decision (no keys, no raw prompts beyond hashed fingerprint):

- `pool`, `account_id` (opaque), `score`, `score_parts`, `T_simple`, `sticky_hit`, `sticky_key_hash`, `reason`, `latency_ms`, `fail_open`
- Counters: `route_pool_total{pool}`, `sticky_hit_total`, `sticky_miss_total`, `scorer_error_total`, `vision_hard_total`
- Histograms: `complexity_score`, `route_decide_ms`
- Tune loop: raise/lower `T_simple` from score histograms vs quality complaints; watch sticky hit rate vs cache-hit billing

See `internal/admin-bff/sidecar/metrics.js`.

## Phases

1. **Spec** — this doc + Admin toggles in OpenAPI ✅
2. **MVP stub** — vision hard rule + sticky interface + 3 pools + middleware sketch ✅
3. **Heuristic** — weighted scorer + fail-open + same-session downgrade ✅
4. **Live model-rewrite proxy (2026-11-15)** — `internal/routing-proxy/` on VPS `127.0.0.1:8788`; Caddy `api.cachedeep.com/v1*` → proxy → New API. Public flash only; text_simple→eco; vision/full→flash; `/v1/models` hides eco. ✅ MVP
5. **Tune / split upstreams** — separate eco vs vision channel URLs + keys; Redis sticky; Admin live `T_simple` — **TODO**

## Out of scope

Multiple public models; forking New API React admin; full LiteLLM migration.

## Related

- Prefs: vision routing + single model
- [`roadmap.md`](./roadmap.md)
- [`deploy-handoff.md`](./deploy-handoff.md)
- [`admin-openapi.yaml`](./admin-openapi.yaml) — `/api/admin/routing/settings`
- Stub: `internal/admin-bff/sidecar/`
- Live proxy: `internal/routing-proxy/` · VPS `/opt/cachedeep/routing-proxy`
