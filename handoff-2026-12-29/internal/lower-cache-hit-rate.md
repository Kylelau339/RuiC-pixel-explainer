---
cursor:
  subagentId: "bc-6642ce7d-7e61-5fa2-a656-3b35723d5b13"
---

# Technically lower upstream cache hit rate (CacheDeep)

**Kyle lock:** Track **(B)** — reduce real `prompt_cache_hit_tokens` upstream. Not `CacheRatio` / billing-copy games.  
**Scope:** research only — **no deploy**.  
**Related:** `internal/cache-hit-vs-negative-opt.md` (A vs B clarifier; this doc answers B).

## Short answer for Kyle

**Yes, partially.** DeepSeek Context Caching is **always on** (no official disable). Hits need a **byte-stable prefix from token 0** that fully matches a **persisted prefix unit**, usually on the **same upstream account / KV isolation scope**. CacheDeep can **force more misses** by breaking that (salt / vary system / rotate `user_id` / hop accounts). New API `CacheRatio` / channel Prompt Cache Ratio only change **what we charge**, not upstream physics. Smallest shippable lever if he says go: **routing-proxy salt or per-request `user_id` churn**, behind an Admin flag, default off.

---

## 1. Can we force lower upstream cache hits?

| Idea | Works? | Notes |
|------|--------|--------|
| **Official “disable cache”** | **No** | DeepSeek docs: Context Caching on Disk **enabled by default**, no cache-control / opt-out param. |
| **Salt prefix** (random / per-token / per-request bytes at **start** of system or messages) | **Yes** | Any change before the reusable body invalidates the full-match rule. Proven in community harness: system head/tail insert → ~0% hit. |
| **Vary system / tools order** | **Yes** | Reorder tools or mutate system → prefix unit mismatch. |
| **No shared prefix** (strip sticky; don’t stabilize prefixes) | **Yes (passive)** | We already don’t rewrite messages for affinity. Customers who keep stable prefixes still hit on the shared OD account. |
| **Rotate / hop upstream accounts** | **Yes (when multi-key)** | Different OD keys / business accounts → different KV. Sticky (planned) *raises* hits; skipping sticky *lowers* them across keys. Today: eco/full often **one channel** → hop does little. |
| **`user_id` churn** | **Yes (isolation)** | DeepSeek `user_id` = KVCache + safety + scheduling isolation **within** an account — **not** a cache on/off switch. New `user_id` each call ≈ no reuse across turns. |
| **Channel “Prompt Cache Ratio”** | **Billing only** | New API channel/model cache ratio adjusts **quota math**, not DeepSeek disk cache. |
| **`prompt_cache_key` (OpenAI-style)** | **N/A upstream** | DeepSeek does not document this; proxy stripping it does nothing to DeepSeek hits. |

**Physics (official):** hit only if the request **fully matches** a persisted prefix unit (request boundaries, common-prefix detection, or fixed-interval carve). Best-effort; TTL hours–days. Measure with `usage.prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`.

---

## 2. What we control today vs DeepSeek / upstream only

### CacheDeep controls today

| Layer | What it does to **hit rate** | What it does to **hit price** |
|-------|------------------------------|-------------------------------|
| **routing-proxy** (`api.cachedeep.com/v1*` → New API) | Model rewrite only (`flash` ↔ `eco`). **No** message mutate, **no** sticky Redis yet, **no** salt. | None |
| **New API `CacheRatio[deepseek-v4.1-flash]`** | None | Sell price: `0.02` normal; promo `0` = 命中不計費 |
| **Channel Prompt Cache Ratio** | None | Can override billing ratio — ops footgun |
| **Invite 命中換存卡** | None | Post-credit rebate of hit charges |
| **Admin sticky / pools (planned)** | Would **increase** hits if enabled | None |
| **Docs / marketing** | Encourage stable prefixes (↑ hits) | Transparency |

### Upstream / DeepSeek only

- Whether disk cache exists, persist rules, eviction, best-effort miss.
- Concurrent request limits per OD account.
- Coding Plan burn (Flash **0.5×**, Eco **0.27×** on Go Plus $14) for hit vs miss tokens.
- True isolation boundaries between OD accounts / `user_id` scopes.

---

## 3. Why want a **lower** technical hit rate?

Not “worse model.” Common reseller reasons:

1. **Margin when hit is too cheap (or free).** Sell hit ≪ miss (`cache_ratio=0.02`, or promo `0`). High hit share → low ARPU while concurrency / long sessions still load OD. Forcing miss shifts traffic onto **paid miss** lines (customers pay; Kyle also burns more OD miss).
2. **Abuse during 命中完全不計費 / free-card windows.** Users who engineer max prefix reuse get near-free input while OD still spends hit tokens + seats. Technical miss-forcing stops free-ride without waiting to flip `CacheRatio`.
3. **Capacity / fairness.** Shared OD accounts: sticky high-hit agents hog KV + concurrency (Flash ~2500 concurrent/account class limits). Spreading / breaking reuse reduces “one tenant owns the warm prefix.”
4. **Cross-tenant prefix bleed risk.** Same upstream key + identical public system prompts → accidental shared hits. Isolation (`user_id` / salt / account hop) is a product boundary, not just cost.

**Counterweight:** Normal (non-promo) economics often **like** hits — OD miss burns Coding Plan much faster than hits. Blind anti-cache raises **our** cost. Prefer a **flagged** lever, not default.

---

## 4. Feasible levers + risks + smallest change

| Lever | Effort | Hit ↓ | Risk |
|-------|--------|-------|------|
| **A. Per-request salt at system head** (routing-proxy) | Small | Strong | Breaks multi-turn reuse; looks like a bug vs hero “快取命中打骨折”; ↑ OD miss burn |
| **B. Stable salt per API token** (not per request) | Small | Medium | Cuts cross-user shared prefixes; keeps one user’s session warm |
| **C. Rotate `user_id` per request / per turn** | Small | Strong | Same multi-turn pain; need New API to forward `user_id` / `extra_body` |
| **D. Disable future sticky / round-robin OD keys** | Small–med | Medium when multi-key | Needs account pool split; weak on single channel |
| **E. Raise/end hit billing (`CacheRatio`)** | Ops only | **0 on rate** | Explicitly **out of scope** (billing game) |
| **F. Ask DeepSeek/OD to disable cache** | N/A | — | No public switch |

### Smallest change if Kyle says go

1. **Admin flag** e.g. `anti_cache_mode`: `off` | `token_salt` | `request_salt` (default **`off`**).
2. Implement in **`internal/routing-proxy/`** only: prepend a short opaque salt to the first `system` message (create one if missing). Prefer **`token_salt`** first (hash of New API token id) — lowers cross-tenant shared hits, preserves same-key multi-turn.
3. Emit `x-cd-anti-cache: token_salt` + log `prompt_cache_hit_tokens` samples; no marketing copy change until measured.
4. **Do not** default-on; **do not** confuse with `CacheRatio` promo.

**Do not ship:** silent global request_salt — fights brand promise and spikes OD miss cost.

---

## Decision needed

- Ship **token_salt** (isolation / anti-bleed), **request_salt** (hard miss), or **stay hands-off** and only end free-hit promo when ARPU hurts?
- Any tenant allowlist / only-during-`cacheHitFree`?

**No deploy in this task.**
