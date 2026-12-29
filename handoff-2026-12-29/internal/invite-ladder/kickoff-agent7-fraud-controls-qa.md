# Kickoff — Agent7 Invite Fraud Controls QA (API-206)

**Parent:** API-198  
**Task:** API-206 · Invite fraud controls QA B  
**Agent:** bc-7e2eeaf4-e264-5ea9-a35b-d3d370024d5e  
**Framing:** Defensive fraud-control / anti-abuse QA  
**Gate:** GO — Agents 2–4 usable  
**Parallel with:** Agent6 API-205  
**Supersedes:** blocked spawn bc-f7edcc9a-0acf-55ec-be13-a9c5d4ecf9b5 (discarded)

## Mission

Verify fraud controls: self-invite blocked, invite-code enumeration limited, settle/bind/compensate replay safe, concurrency does not double-pay, daily success cap holds, FEIYU6767 ≠ relation.

## Authority

- Acceptance I/D/A/F: `docs/invite-ladder/acceptance.md`
- Idempotency: `docs/invite-ladder/idempotency.md`
- Agent3 risk + Agent2 ledger overlay

## Deliverables

- `docs/invite-ladder/fraud-controls-qa.md` (or `redteam-abuse.md` if already used)
- `internal/invite-ladder/agent7-status.md`

## Out of scope

- Live payment fraud; softening risk without Kyle; spawn redo of discarded agents.
