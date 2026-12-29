# Cache hit rate improvement plan (honest upstream)

**Kyle lock:** Raise **real** DeepSeek / OD `prompt_cache_hit_tokens` share. Report upstream hits **as-is**. No fake tokens, no inventing `cached_tokens`, no billing-only games (`CacheRatio`) dressed up as hit rate.  
**Scope:** research + phased plan. **No deploy** in this task (tiny docs tips later OK).  
**Stack:** `routing-proxy` → New API → DeepSeek Flash (OD / Coding Plan).  
**Related (opposite intent):** `internal/lower-cache-hit-rate.md`, `internal/cache-hit-vs-negative-opt.md` — do **not** ship anti-cache while pursuing this plan.

---

## 1. Short verdict

**Yes — we can raise real hits**, but only by respecting DeepSeek physics: **byte-stable prefix from token 0**, **full match of a persisted prefix unit**, same **account + `user_id` KV namespace**, warm enough that the entry still exists (hours–days; DeepSeek-direct measured warm ≥12h in community TTL probes; Azure-hosted Flash can be minutes).

### Biggest levers for CacheDeep (ordered)

| Rank | Lever | Who | Why it moves hit% |
|------|--------|-----|-------------------|
| **1** | **Sticky same upstream key** within pool | routing-proxy + New API channels | Multi-key round-robin is the classic hit killer (New API maintainers: one DS key caches; multi-key polling “很难触发缓存”). Sticky pins session → one OD key. |
| **2** | **Customer prompt layout** | Docs / SDK tips | Stable system + tools + long docs **first**; timestamps / questions **last**. Mid-prefix churn → 0% reuse. |
| **3** | **Do not rewrite message bytes** | routing-proxy | Model id rewrite only today — keep it. No per-account system inject, no salt, no stream-only body mutation. |
| **4** | **Honest measure + stream usage passthrough** | New API + Admin | hit% = `hit/(hit+miss)` from upstream. Streaming paths that invent `cached_tokens: 0` fake a miss crisis. |
| **5** | **`user_id` policy** | proxy (careful) | DeepSeek isolates KV by `user_id`. Stable per-tenant id can isolate privacy **or** fragment shared prefixes — pick intentionally. |
| **6** | **Optional stable CacheDeep system head** | proxy / product | Only if **identical** for all tenants and placed before client messages — helps shared short calls; risks privacy bleed of identical public tips. Prefer docs-first. |

**Not levers for real hit%:** New API `CacheRatio` / channel Prompt Cache Ratio, invite 命中換存卡, 「命中完全不計費」 — those change **price**, not upstream KV.

**Today gap:** Live `routing-proxy` rewrites model (`flash`↔`eco`) but **Redis sticky + split upstream keys are still TODO** (`docs/routing-sidecar-plan.md` phase 5). On a **single** shared channel, sticky adds little until pools have multiple keys.

---

## 2. Web findings — how DeepSeek cache works

Primary sources (EN + ZH):

- [Context Caching (EN)](https://api-docs.deepseek.com/guides/kv_cache.md) · [上下文硬盘缓存 (ZH)](https://api-docs.deepseek.com/zh-cn/guides/kv_cache.md)
- [Context Caching on Disk announcement (EN)](https://www.deepseek.com/en/news/context-caching/) · [硬盘缓存公告 (ZH)](https://www.deepseek.com/news/context-caching/)
- [Rate Limit & Isolation / `user_id`](https://api-docs.deepseek.com/quick_start/rate_limit.md)
- Deep dives: [IceYao 硬盘缓存深度解析](https://www.iceyao.com.cn/2026/08/20/deepseek-disk-cache-deep-dive/) · [deepseek.day 前缀命中控成本](https://deepseek.day/zh-cn/blog/deepseek-api-context-caching/)
- TTL probe gist: [monperrus/llmprobe CACH round](https://gist.github.com/monperrus/9784f52d5144975fd11be7f642c4a8fc)

### Mechanism (current docs)

| Topic | Rule |
|-------|------|
| **Default** | On for all users; no `cache_control` / opt-in. |
| **Match** | Identical prefix from **token 0**. Mid-string reuse does **not** hit. |
| **Unit** | Must **fully match** a persisted **cache prefix unit** (SWA-era rule; stricter than old “64-token block partial hit” folklore). |
| **Persist** | (1) request input-end + output-end boundaries; (2) **common-prefix detection** across requests (e.g. `A+B` then `A+C` → later `A+D` can hit `A`); (3) fixed token intervals on long I/O. |
| **First requests** | Long-doc Q&A often misses on turns 1–2; shared prefix may land from turn 3. Multi-turn append of history hits earlier. |
| **Usage** | `prompt_cache_hit_tokens` + `prompt_cache_miss_tokens`; `prompt_tokens = hit + miss`. |
| **TTL** | Best-effort; unused cleared **hours to days**. Direct DeepSeek Flash measured warm **≥12h**; **same model on Azure** can go cold in **&lt;5–15 min** — host matters more than model name. |
| **Account / isolation** | Cache lives under the upstream **API account**. `user_id` partitions **KVCache + safety + scheduling** under that account; different ids with identical prefixes → **no** shared hit. Omitted `user_id` is its own namespace (probes: omitted ≠ explicit). |
| **Pricing note** | Hit ≪ miss (order-of-magnitude); no separate cache-write fee documented (unlike Anthropic explicit writes). |
| **Legacy 64-token** | 2024 announcement mentioned 64-token storage units; current guide centers on **full prefix units**. Don’t engineer to an assumed block size. |

### OpenAI-compatible relay lessons (same physics family)

From [OpenAI Prompt Caching](https://developers.openai.com/api/docs/guides/prompt-caching): stable instructions first; preserve history (don’t rewrite/summarize mid-prefix); routing / `prompt_cache_key` helps **affinity to the machine holding the KV** — DeepSeek does **not** document `prompt_cache_key`, but the **sticky-to-same-backend** idea still applies at **our** multi-OD-key layer.

---

## 3. GitHub / project refs — what to steal

Only **real** repos / docs. Steal **ideas**, not a LiteLLM rewrite (prefs: keep New API).

| Project | Link | Steal for CacheDeep |
|---------|------|---------------------|
| **LiteLLM** | [BerriAI/litellm](https://github.com/BerriAI/litellm) · [prompt caching docs](https://docs.litellm.ai/docs/completion/prompt_caching) · router `prompt_caching` / `DeploymentAffinityCheck` | Sticky by `prompt_cache_key` / session / prefix hash → **same deployment**; TTL ~300s–1h; derive session from first system+user if client omits id. Map 1:1 to our Redis sticky plan. |
| **Portkey Gateway** | [Portkey-AI/gateway](https://github.com/Portkey-AI/gateway) · [sticky load balancing](https://portkey.ai/docs/product/ai-gateway/load-balancing) | `sticky.hash_fields` + `ttl` (e.g. `metadata.session_id`). Pattern for Admin-tunable sticky fields. **Ignore** their semantic **response** cache for “honest hit%” — that skips the model. |
| **Helicone** | [Helicone/ai-gateway](https://github.com/Helicone/ai-gateway) · [Prompt Caching concept](https://docs.helicone.ai/gateway/concepts/prompt-caching) | Pass-through `prompt_cache_key` for OpenAI-compatible providers; clear split between **provider prompt cache** vs Helicone **response** cache headers. Steal: never conflate the two in Admin metrics. |
| **New API** | [QuantumNous/new-api](https://github.com/QuantumNous/new-api) · usage post-process maps DeepSeek `prompt_cache_hit_tokens` → `prompt_tokens_details.cached_tokens` · [Discussion #2097](https://github.com/QuantumNous/new-api/discussions/2097) (one key caches; multi-key poll doesn’t) · watch [streaming usage issues](https://github.com/QuantumNous/new-api/issues/6212) | Keep forwarding real upstream usage; audit streaming so Admin hit% isn’t zeroed by estimated usage. |
| **vLLM APC** | [vllm-project/vllm](https://github.com/vllm-project/vllm) · [automatic_prefix_caching.md](https://github.com/vllm-project/vllm/blob/main/docs/features/automatic_prefix_caching.md) | Mental model for **self-host eco** pool: enable prefix caching; same sticky session → same replica. Only matters once eco is a real multi-node endpoint. |
| **SGLang RadixCache** | [sgl-project/sglang](https://github.com/sgl-project/sglang) · radix prefix tree + `extra_key` isolation | Same idea as DeepSeek `user_id`: namespace tag splits KV on purpose. Don’t invent random salts. |
| **DeepSeek Reasonix** | [esengine/DeepSeek-Reasonix#2554](https://github.com/esengine/DeepSeek-Reasonix/issues/2554) · [#4229](https://github.com/esengine/DeepSeek-Reasonix/issues/4229) | Live probes: `user_id` really partitions cache; session-level id by default **hurts** shared system/tool prefixes; hit% UI must use API fields, expect ≠ console day average. |
| **TTL measurements** | [gist monperrus](https://gist.github.com/monperrus/9784f52d5144975fd11be7f642c4a8fc) | Don’t assume OpenAI’s ~5–10m TTL for DeepSeek-direct; do assume **host-dependent** TTL for OD/Azure-class endpoints — re-measure on **our** upstream. |
| **OpenAI guide** | [developers.openai.com …/prompt-caching](https://developers.openai.com/api/docs/guides/prompt-caching) | Copy structure of tip docs: static first, dynamic last, preserve history. |
| **AnyCache** | [c0fec0de/anycache](https://github.com/c0fec0de/anycache) | **Not LLM prompt cache** (Python object pickling). Skip. |
| **messkan/prompt-cache** | [messkan/prompt-cache](https://github.com/messkan/prompt-cache) | Semantic **response** cache (may skip upstream). Useful for eval/dev cost; **out of scope** for “honest DeepSeek hit tokens.” |

---

## 4. Phased plan for CacheDeep

**Honesty rule (every phase):** Hit% = Σ `prompt_cache_hit_tokens` / Σ (`hit`+`miss`) from upstream (or New API’s faithful map of those fields). Never synthesize hits. Cold starts, best-effort misses, and promo `CacheRatio=0` still show real physics.

### Phase A — Docs tips for users (smallest; doc-only OK)

**Goal:** Raise hits without infra change.

Ship / extend docs (zh + en) with:

1. Put **stable** system, tools, RAG chunks, repo context **first**.
2. Put **variable** user question, timestamps, request ids **last**.
3. Multi-turn: **append** history; don’t rewrite earlier turns / don’t put “now = …” in system.
4. Long-doc Q&A: expect weak hits on first 1–2 questions; reuse same doc prefix.
5. How to read `usage.prompt_cache_hit_tokens` / miss; formula for hit%.
6. Optional: send a stable client `session_id` / `x-session-id` / `prompt_cache_key` once sticky ships — for affinity, not magic.

**Done when:** Docs page FAQ has a dedicated「如何提高快取命中」section; console copy already hints stable prefixes — align wording.

### Phase B — Proxy: preserve (and only carefully stabilize) prefix

**Goal:** Never break bytes; optional shared head later.

1. **Hard rule:** routing-proxy continues **model rewrite only** — no system salt, no tool reorder, no stream-only body rewrite.
2. **Eco ↔ full:** same **session** flipping pools can cold-start a new KV namespace — acceptable for cost routing; document that hit% may dip on pool change. Prefer sticky **within** pool after change.
3. **Optional later:** inject a **byte-identical** CacheDeep capability system line for all traffic **only if** product wants shared short-prompt warming — A/B measure; default off if privacy / brand prefers customer-owned system.
4. **`user_id`:** default **omit** (max sharing under OD account) **or** stable hash of CacheDeep token id (tenant isolation). Never per-request nonce if goal is ↑ hits.

### Phase C — Sticky routing → same upstream key

**Goal:** The big infra lever once multi-key pools exist.

Implement `docs/routing-sidecar-plan.md` sticky (already designed):

```
sticky_key = hash(api_token_id + first_system + first_user + optional session_id)
→ Redis → account_id within pool, TTL ~60m sliding, set on first success
```

Steal from LiteLLM/Portkey:

- Prefer client `session_id` / `prompt_cache_key` / `x-session-id`.
- Fallback prefix hash of opening messages.
- Failover stays in-pool; no sticky across vision↔simple.
- **Prerequisite:** split eco / full / vision **channel keys** (today often one channel → sticky is a no-op).

New API ops tip (from #2097): for a given sticky bucket, **one** DeepSeek/OD key; load-spread via **many sticky buckets**, not per-request round-robin.

### Phase D — Measure hit% in Admin (honest)

**Goal:** Ops can see whether A–C worked.

1. Aggregate from New API logs: `hit_tokens`, `miss_tokens` (DeepSeek fields or mapped `cached_tokens`).
2. Admin dashboard: overall hit%, by pool (eco/full/vision), by upstream account (opaque id), by day.
3. Customer console already shows hit rate — keep formula identical to Admin.
4. Guardrail: if streaming returns estimated usage with `cached_tokens=0` while non-stream shows hits, **flag as instrumentation bug**, not “customers stopped caching” (see New API #6212 class failures).
5. Correlate `sticky_hit_total` vs cache hit% after Phase C.

**Out of scope forever for this metric:** inventing hits, response-cache shortcuts, or raising `CacheRatio` to “look successful.”

---

## 5. Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| **Round-robin multi-key without sticky** | Hit% stays low no matter how good customer prompts are | Ship Phase C before adding many OD keys; or pin one key until sticky live |
| **Per-request / per-session `user_id` churn** | Fragments KV; kills shared system/tool hits | Stable tenant id or omit; see Reasonix probes |
| **Proxy message mutation / anti-cache salt** | Directly fights this plan + brand「快取命中打骨折」 | Keep anti-cache flag **off**; separate product decision |
| **Pool hop eco↔full** | Cold prefix on new account | Sticky within new pool; accept measured dip |
| **Streaming usage lies** | Ops optimizes the wrong problem | Prefer upstream usage; fix New API stream path; sample dual stream/non-stream probes |
| **Cross-tenant identical public system** | Shared hits across customers on one OD key | Accept for cost, or stable per-token `user_id` isolation (↓ shared hits, ↑ privacy) |
| **Host TTL shorter than DeepSeek-direct** | Sticky 60m ≠ cache warm if OD node TTL is minutes | Measure TTL on **our** Flash/eco endpoints; tune sticky TTL / keep-alive cadence |
| **Best-effort &lt;100%** | Never promise SLA hit% | Docs: best-effort; measure, don’t guarantee |
| **Confusing response cache with KV hit** | Fake “hits” that skip the model | Never enable Helicone/Portkey-style response cache for customer traffic billed as DeepSeek usage |
| **High hit + 命中免計 promo** | Real hits ↑ → ARPU ↓ / OD still burns | Separate billing decision; don’t fake miss to “fix” margin |

---

## 6. Recommended sequence (practical)

1. **Now:** Phase A docs + verify Admin/console hit% formula matches upstream fields (instrumentation audit).  
2. **Next:** Phase C sticky + channel key split (unlocks multi-account without killing cache).  
3. **Then:** Phase D Admin breakdown by pool/account; tune sticky TTL from measured host TTL.  
4. **Maybe:** Phase B shared system head / `user_id` policy after privacy vs sharing choice.  
5. **Never for this goal:** fake tokens, silent prefix salt, response-cache-as-hit%.

---

## Sources checklist

- DeepSeek API docs: kv_cache EN/ZH, rate_limit `user_id`, context-caching news EN/ZH  
- OpenAI prompt caching guide  
- LiteLLM / Portkey / Helicone docs + GitHub  
- QuantumNous/new-api usage.go + discussions/issues on multi-key + streaming usage  
- vLLM APC + SGLang RadixCache  
- Community: IceYao, deepseek.day, Reasonix issues, monperrus TTL gist  
- Internal: `docs/routing-sidecar-plan.md`, `internal/routing-proxy/README.md`, prefs billing locks
