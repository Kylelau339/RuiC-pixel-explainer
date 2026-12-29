---
cursor:
  subagentId: "bc-ac240bc7-ae12-516a-9edf-ef7262ab532f"
---

# 負優化 = lower cache hit rate (clarified)

**Kyle lock (2026-11-17):** 「負優化」= **deliberately decrease 快取命中率**, *not* trade quality for higher hits. Earlier “worse quality → more hits” reading was wrong; discard that product framing.

**Paused:** No product design / deploy until Kyle picks intent below.

## What “lower hit rate” could mean

| Track | Meaning | Lever surface |
|-------|---------|----------------|
| **(A) Billing** | Soften or kill the *price* advantage of hits (customers still hit cache upstream, but CacheDeep charges miss-like / less discount) | New API `CacheRatio[deepseek-v4.1-flash]` (live promo already uses `0` = hit free; restore/raise toward miss) |
| **(B) Technical** | Actually reduce prefix / KV reuse so fewer tokens bill as hit | Sticky affinity off/shorter TTL, account churn, rewrite system/tool prefixes per request, strip `prompt_cache_key` / session stickiness, force pool hop |

DeepSeek-style billing: hits need **byte-stable prefixes** + usually **same upstream KV**. Hit *rate* ≠ hit *price*. (A) changes money; (B) changes physics of hits.

## Already vs would need change

**Already today**

- Relay + `cache_ratio` billing (`0.02` normal; promo can set hit line to `0`).
- Routing MVP: public `deepseek-v4.1-flash` → eco / full / vision internally; eco still same upstream channel until pool split.
- Sticky / prefix affinity is planned for hit *preservation*, not reduction (`docs/routing-sidecar-plan.md`).
- Docs already tell customers: stable long prefixes raise hits.

**Not built (and paused)**

- A “負優化 mode” that intentionally tanks hit rate.
- User-facing toggle to prefer miss pricing or break prefixes.
- Automatic prompt churn / anti-sticky to burn cache.

## Feasibility / risks (after he chooses)

- **(A) Partial / easy:** Admin already can set `CacheRatio`. Raising hit price or ending “命中不計費” is ops, not a model change. Risk: marketing/SLA surprise (“hit dirt-cheap” story breaks); invite 命中換存卡 value drops if hits are no longer special.
- **(B) Partial / invasive:** Technically possible (break stickiness, mutate prefixes) but fights the product thesis and may **raise our upstream cost** while customers still expect cheap hits. Risk: quality unchanged but bills jump; looks like a bug; hurts long sessions hardest.
- **Neither is “ship now.”** Wait for A vs B.

## Smallest shippable lever (only after answer)

- If **(A):** Admin promo / `CacheRatio` dial — document the new hit line; no proxy rewrite.
- If **(B):** Do **not** ship silent prefix-breaking. Prefer explicit docs “how hits work” + optional opt-out of sticky *only if* Kyle wants that; never default to anti-cache.

## Open question for Kyle

Does 負優化 mean **(A)** turn down / disable cache-hit **billing** discount, or **(B)** technically reduce prefix caching / hit rate **upstream**?
