---
cursor:
  subagentId: "bc-b28f457f-e647-55f6-9d81-7aafa2ca4b2e"
---

# Multi-account smart routing — ship notes

Worker completed API-28 stub + durable plan. Plan artifact not edited.

## Delivered

| Item | Path |
|------|------|
| Durable spec + New API vs LiteLLM verdict | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/routing-sidecar-plan.md` |
| Sidecar stub (score / sticky / pools / middleware / metrics / config) | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-bff/sidecar/` |
| Unit tests (9 pass) | `…/sidecar/score.test.js` |
| Admin OpenAPI + BFF `GET/PUT /api/admin/routing/settings`, `GET …/metrics` | `docs/admin-openapi.yaml`, `internal/admin-bff/server.js` |
| Roadmap Next mentions routing sidecar | `docs/roadmap.md` |
| Admin / deploy docs touched | `docs/admin-dashboard-plan.md`, `docs/deploy-handoff.md` |

## Locked behavior verified in tests

- Vision hard (images + capability ask → upload invite hint)
- Trivial → `text_simple`; code/cognitive → `text_full`
- Same-session downgrade allowed (no cross-pool sticky reuse)
- Sticky hit within pool after first success
- Fail-open / heuristic-off → `text_full`

## Todos

`route-spec`, `route-mvp`, `route-heuristic`, `route-tune` — all complete (session TodoWrite). Tracker API-28 still In Progress for coordinator to close.
