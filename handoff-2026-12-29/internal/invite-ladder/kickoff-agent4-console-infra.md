# Kickoff — Agent4 Console + Infra (API-203)

**Agent:** bc-0d8a499b-8e40-50bb-a066-46e79540a603  
**Task:** API-203  
**Parent:** API-198  
**Gate:** **UNBLOCKED** — `openapi_stable: true` (2026-11-28 13:28 Asia/Taipei)  
**Depends on:** Frozen `docs/invite-ladder/openapi.yaml`; prefer Agent2/3 summary live or mocked to contract

## Mission

Console Invite page → **exactly three business columns** + sync_state UX; wire to summary API; Caddy/route/flags as needed. Written Chinese copy per plan §1.2. Overlay-only.

## Wait for

- Frozen `openapi.yaml`
- Program flags including `hitCardEnabled=false`

## Kyle locks

- No hit-card UI / no grant path in console Invite.
- Copy may state rewards are platform credit (non-transferable); no expiry countdown.
- Bind UX: only before first top-up (if bind UI exists; else register-path only).

## Scope

- Remove Invite page: friend list, card rack, earnings stream, rank, posters.
- Three slots: success_count, next_tier_remaining, copy invite link.
- States: loading, syncing, error retry, copy fail — no fourth data column.
- Feature flags / grayscale hooks for Agent5.
- No Admin jargon on public console.

## Done when

PR + `internal/invite-ladder/agent4-status.md` + screenshots under `media/` if verifying UI.

## Out of scope

Ledger/risk core, release checklist ownership.
