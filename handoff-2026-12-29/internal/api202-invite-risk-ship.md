---
cursor:
  subagentId: "bc-32596625-2f11-57f5-9930-7a444054186c"
---

# API-202 — Invite service + risk (Agent3) ship

**When:** 2026-11-28 13:40 Asia/Taipei  
**Contracts:** `docs/invite-ladder/` (FREEZE.md)  
**Overlay:** `internal/opcpay-sidecar/`

## Verdict

Invite **summary**, **bind**, **tier progress reads**, and **Phase 1 risk** landed in the sidecar overlay against frozen OpenAPI. No VPS deploy.

## Files

| File | Role |
|------|------|
| `lib/invite-ladder-store.js` | JSON DDL mirror (codes, relations, tiers, risk, budget, graph) |
| `lib/invite-ladder-data.js` | Compat re-export for Agent2 |
| `lib/invite-ladder.js` | ensure code, bind, summary, program public shape |
| `lib/invite-risk.js` | self-invite, email normalize, IP/device/pay graph, enum cooldown, budget fuse |
| `lib/invite-program.js` | ladder defaults; `hitCardEnabled` forced false |
| `lib/free-cards.js` | new card grants no-op when hit card off |
| `lib/invite-outbox.js` | (pre-existing) sync_state source |
| `server.js` | `GET /invite/summary`, `POST /invite/bind`, program payload |
| `scripts/smoke-invite-ladder-agent3.mjs` | acceptance-oriented smoke |

## Behavior notes

- Invite links use server-minted `tok_…` (≥128-bit); optional New API `aff_code` alias mapping only.
- `FEIYU6767` never creates `invite_relation`.
- Bind refused after any paid OPCPay/Stripe Deep (Kyle D1).
- Summary never returns invitees / cards / ledger.
- Budget fuse pauses **payout** path helpers only (Agent2 should call `checkBudgetFuse` before credit).

## Smoke

All assertions green locally under temp `CD_PAY_DATA_DIR`.

## Handoff

- Agent2: write qualifications / ledger into shared `invite-ladder.json`; honor `hitCardEnabled=false` and budget fuse.
- Agent4: console three-slot against `/api/pay/invite/summary` + bind.
- Agent5: include `smoke-invite-ladder-agent3.mjs` in quality gate.
