# Kickoff — Agent6 Invite Integrity QA (API-205)

**Parent:** API-198  
**Task:** API-205 · Invite integrity QA A  
**Agent:** bc-c9b6d8fe-a8da-56d7-aabe-95856a5e974a  
**Framing:** Defensive integrity / authorization QA (not offensive exploit authoring)  
**Gate:** GO — Agents 2–4 usable  
**Parallel with:** Agent7 API-206  
**Supersedes:** blocked spawn bc-fef28ff0-a492-5225-a8f6-d716618d55cc (discarded)

## Mission

Verify invite **bind / summary / ledger** integrity against frozen contracts: session isolation, no IDOR on summary, bind rejects polluted bodies, no client claim path, hit-card stays OFF, admin query ≠ compensate.

## Authority

- `docs/invite-ladder/FREEZE.md` + OpenAPI / acceptance / rules
- Kyle locks: `internal/invite-ladder/kyle-locks.md`
- Overlay from Agents 2–4 (usable)

## Deliverables

- `docs/invite-ladder/integrity-qa.md` (or `redteam-api.md` if already started under that name)
- `internal/invite-ladder/agent6-status.md`

## Out of scope

- Writing attack tooling for third parties; VPS destructive tests without Kyle OK; contract redesign.
