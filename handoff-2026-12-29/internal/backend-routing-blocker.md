---
cursor:
  subagentId: "bc-8980b9ad-9746-5712-bfea-8a1a0b2be564"
---

# Backend routing note

## Blocker (Next: image/no-image)

New API **cannot** natively route the same public model name by image presence. Channel pick is `(group, model, priority, weight)`. PR [#4093](https://github.com/QuantumNous/new-api/pull/4093) (`model=auto` content detect) was **closed unmerged**.

**Recommendation:** thin sidecar in front of New API rewriting `deepseek-flash` → internal `deepseek-flash-text` | `deepseek-flash-vision`, response model rewritten back. Details in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/backend-runbook.md` §6.

**Still needed from Kyle for Next:** self-deploy text Flash Base URL + key (placeholders OK until then).

## Later only

Complexity routing (simple→cheap / complex→full on text-only) is roadmap **Later** only — see `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/roadmap.md`. Runbook has a one-line pointer; no near-term implementable spec.
