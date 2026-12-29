# Kickoff — Agent6 (SUPERSEDED)

**Status:** SUPERSEDED 2026-11-28 13:45 Asia/Taipei  
**Use instead:** [`kickoff-agent6-integrity-qa.md`](./kickoff-agent6-integrity-qa.md)  
**Active agent:** bc-c9b6d8fe-a8da-56d7-aabe-95856a5e974a (API-205)  
**Discarded agent:** bc-fef28ff0-a492-5225-a8f6-d716618d55cc (provider filter)

---

# Legacy text (do not spawn)

**Parent:** API-198  
**Task id:** API-205  
**Agent bcId:** DISCARDED  
**Gate:** superseded  
**Parallel with:** Agent7 (API-206)

## Mission

Adversarial test of invite **bind / summary / ledger** surfaces against frozen OpenAPI + Kyle locks. Prove no IDOR, no client claim path, no hit-card grant resurrection, no summary data leak.

## Authority

- Frozen: `docs/invite-ladder/` (`FREEZE.md`, `openapi.yaml`, `acceptance.md`, `rules.md`)
- Kyle locks: `internal/invite-ladder/kyle-locks.md`
- Orchestrator: `docs/invite-ladder-orchestrator.md`

## Scope (when spawned)

- Session/authz: summary/bind only self; probe other `user_id` / path tricks.
- Bind body pollution: reward amounts, forged invite params, open redirect on link host.
- Ledger: no client “claim reward”; admin query ≠ compensate; compensate RBAC.
- Hit-card: confirm zero new `invite-card:*` after settle ≥30/≥50.
- Report findings under `docs/invite-ladder/redteam-api.md` + `internal/invite-ladder/agent6-status.md`.

## Out of scope

- Starting before 2–4 usable.
- Production VPS destructive tests without Kyle OK.
- Rewriting contracts (escalate).

## Spawn instruction for root

Only after orchestrator sets `red_team_spawn: go`. Use this brief verbatim.
