# API-201 Invite ladder — pay + ledger overlay

Source of truth remains the Project store mirror:
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/`

This PR mirrors Agent2 overlay files for review. Live deploy is gated separately (SSH key available; not deployed in this gate).

## Key module

- `lib/invite-qualify.js` — settlePaid qualify (≥30 dual +5, tiers 3/5/10), idempotent ledger, refund freeze
- `lib/store.js` — settlePaid hooks ladder; organic ≥50 +10 retained; hit-card path gated OFF

Smoke: `CD_INVITE_SMOKE_MOCK_CREDIT=1 node scripts/smoke-invite-ladder.mjs`
