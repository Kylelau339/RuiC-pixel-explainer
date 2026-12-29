# Kickoff — Agent7 (SUPERSEDED)

**Status:** SUPERSEDED 2026-11-28 13:45 Asia/Taipei  
**Use instead:** [`kickoff-agent7-fraud-controls-qa.md`](./kickoff-agent7-fraud-controls-qa.md)  
**Active agent:** bc-7e2eeaf4-e264-5ea9-a35b-d3d370024d5e (API-206)  
**Discarded agent:** bc-f7edcc9a-0acf-55ec-be13-a9c5d4ecf9b5 (provider filter)

---

# Legacy text (do not spawn)

**Parent:** API-198  
**Task id:** API-206  
**Agent bcId:** DISCARDED  
**Gate:** superseded  
**Parallel with:** Agent6 (API-205)

## Mission

Abuse-path testing: **self-invite**, invite-code **enumeration**, **replay** of settle/bind/compensate, concurrency double-pay, daily cap bypass attempts.

## Authority

- Frozen acceptance sections I / D / A / F: `docs/invite-ladder/acceptance.md`
- Idempotency: `docs/invite-ladder/idempotency.md`
- Events/errors: `docs/invite-ladder/events.md`
- Kyle locks: bind window, no hit-card, non-transferable rewards

## Scope (when spawned)

- Self-invite via same uid / normalized email / own code.
- Bind brute / enum: rate limit, uniform errors, no oracle.
- Replay: duplicate settle, outbox double-consumer, compensate key conflict.
- Race: two workers at tier-3 boundary; qualify once.
- Deliver: `docs/invite-ladder/redteam-abuse.md` + `internal/invite-ladder/agent7-status.md`.

## Out of scope

- Spawn before pay+invite+console usable.
- Live payment fraud against real money without Kyle staging OK.
- Softening risk rules unilaterally.

## Spawn instruction for root

Only after orchestrator sets `red_team_spawn: go`. Use this brief verbatim.
