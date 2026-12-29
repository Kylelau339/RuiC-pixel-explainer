---
cursor:
  subagentId: "bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e"
---

# Agent2 Round-14 → Round-19 ship

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/9  
HEAD: `0d948b9` (`9542664` → Round-19)

## Round-14–18 (summary)
- Snapshot PAID-first; crossing recover; soft holds without dead-letter; organic terminal vs empty-user soft-hold; local active relation before organic close; security MEDIUM locks.

## Round-19 (Bugbot on `9542664` — 1 HIGH)
- `pickInviterAfterResolve`: local `pending_risk` (and other non-terminal statuses) → `kind: "hold"` soft-hold — **never** `markCrossingOutboxDone` / organic.
- Organic done only when remote `inviter_id`≤0 AND no usable local relation (absent or revoked/rejected) AND no payload inviter.
- Local `active`/`bound` → grant as before.
- Smoke: pending_risk + remote 0 stays pending; after activate → drain grants dual +5.

## Smoke
`CD_INVITE_SMOKE_MOCK_CREDIT=1 node scripts/smoke-invite-ladder.mjs` → `SMOKE_OK`

## Mirror
Synced overlay into `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/`.
