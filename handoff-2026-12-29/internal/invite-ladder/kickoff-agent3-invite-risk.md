# Kickoff — Agent3 Invite + Risk (API-202)

**Agent:** bc-32596625-2f11-57f5-9930-7a444054186c  
**Task:** API-202  
**Parent:** API-198  
**Gate:** **UNBLOCKED** — `contracts_frozen: true` (2026-11-28 13:28 Asia/Taipei)  
**Parallel with:** Agent2  
**Contracts:** `docs/invite-ladder/` (+ `FREEZE.md`)

## Mission

Invite code/relation/bind/summary surfaces + Phase 1 risk rules. Implement against frozen OpenAPI.

## Wait for

- `internal/invite-ladder/contracts/FREEZE.md`
- Especially: OpenAPI summary/bind, rules-freeze bind window, acceptance self-invite / enumerate cases.

## Kyle locks

- **Bind:** before first top-up only; after first paid settle → reject bind (no post-qualify rebind).
- Rewards policy text: never expire / non-transferable (surface in program config if needed).
- Hit card off — summary must not link cards; program `hitCardEnabled=false`.

## Scope (after unblock)

- `GET /api/pay/invite/summary` — only four fields per OpenAPI.
- `POST /api/pay/invite/bind` — rate limit, captcha/risk, idempotent already.
- Relation uniqueness; no self-invite; FEIYU6767 ≠ relation.
- Risk Phase 1: same uid, email normalize, payment fingerprint, IP/device short-window rejects or delay.
- High-entropy code plan (Phase 1 may still wrap aff with server token mapping).

## Done when

PR + `internal/invite-ladder/agent3-status.md`.

## Out of scope

settlePaid ledger posting (Agent2), console UI (Agent4), release gates (Agent5).
