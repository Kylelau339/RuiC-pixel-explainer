# Kickoff — Agent1 Rules + Contracts (API-200)

**Agent:** bc-9ce4b6c5-aefa-5d90-b4a5-8b020f15e0d0  
**Task:** API-200  
**Parent:** API-198  
**Gate:** UNBLOCKED — serial first  
**WIP:** 1 (only Agent1 implements until freeze)

## Mission

Freeze invite-ladder **rules, DDL, OpenAPI, acceptance cases, idempotency keys**. No business code. No VPS deploy. Overlay/store contracts only.

## Authority

- Requirements: `internal/api198-invite-ladder-requirements.md`
- Plan: `docs/invite-ladder-plan.md`
- Kyle locks: `internal/invite-ladder/kyle-locks.md` (**wins** over plan defaults)
- Freeze gate: `internal/invite-ladder/agent1-freeze-gate.md`

## Kyle locks (must encode)

1. **Bind:** allowed until first top-up; refuse after first paid top-up.
2. **Rewards:** never expire; non-transferable.
3. **Hit card:** `hitCardEnabled=false` from zero — no new grants; no hacker path.

## Deliverables (exact paths)

Write under `internal/invite-ladder/contracts/`:

1. `rules-freeze.md`
2. `ddl.md`
3. `openapi.yaml`
4. `acceptance-cases.md`
5. `idempotency-keys.md`
6. `FREEZE.md` (last) — short stamp: frozen_at Asia/Taipei, sha/list of files, Kyle locks echoed.

## Done when

Orchestrator can flip `contracts_frozen: true`. Notify via store: leave `FREEZE.md` and a one-line note in `internal/invite-ladder/agent1-status.md`.

## Out of scope

Pay settle hooks, invite service impl, console UI, deploy, quality suite.
