# Kickoff — Agent5 Quality + Release (API-204)

**Agent:** bc-ddfa5063-3a1f-5a73-bf26-6d976c5328cd  
**Task:** API-204  
**Parent:** API-198  
**Gate:** **UNBLOCKED** — Agents 2–4 usable (2026-11-28 13:44 Asia/Taipei)  
**Depends on:** API-201, API-202, API-203 — all usable / for-review  
**Parallel with:** Agent6∥7 防滲透 (API-205/206)

## Mission

Execute acceptance suite from frozen contracts; concurrency/idempotency/refund-freeze/self-invite/enumerate/overreach; gray + rollback handbook; no silent hit-card regressions.

## Wait for

- `contracts_frozen: true`
- Agent2–4 status ready / PRs mergeable per orchestrator

## Kyle locks verification (must pass)

1. Bind after first top-up → rejected.
2. No new `invite-card` grants from any path (zero threshold / ≥30 / ≥50).
3. Reward metadata: never expire + non-transferable (config/docs/ledger).

## Scope

- Run `acceptance-cases.md`; file report `internal/invite-ladder/agent5-test-report.md`.
- Monitoring/alert checklist; rollback = `rewardsEnabled=false` without dropping events.
- Escalate blockers to orchestrator → Kyle (no unilateral scope change).

## Done when

Test report green or waivers signed by Kyle via orchestrator; `internal/invite-ladder/agent5-status.md`.

## Out of scope

Redesigning contracts (escalate); shipping without freeze stamp.
