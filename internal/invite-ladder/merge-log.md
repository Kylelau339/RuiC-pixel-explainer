---
cursor:
  subagentId: "bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e"
---

# Invite ladder merge log

## 2026-11-28 Asia/Taipei — Agent2 / Agent3 boundary

| Path | Owner | Note |
|------|-------|------|
| `lib/invite-ladder-store.js` | Agent3 (shared R/W) | Agent2 posts qualifications/ledger/tiers into same JSON |
| `lib/invite-outbox.js` | Agent3 API | Agent2 enqueues qualify/reward/revoke events |
| `lib/invite-ladder.js` | Agent3 | bind + summary; Agent2 must not overwrite |
| `lib/invite-qualify.js` | **Agent2** | settlePaid qualify + ledger + refund freeze |
| `lib/invite-risk.js` | Agent3 | Agent2 calls `checkBudgetFuse` / `addBudgetSpend` |
| `lib/store.js` settlePaid | **Agent2** overlay | Replaced legacy invitee_first_topup with ladder |
| `lib/free-cards.js` hitCard gate | shared | `hitCardEnabled !== true` → no new grants |
| `lib/invite-ladder-data.js` | removed | superseded by Agent3 store |

Conflict avoided: Agent2 initially drafted parallel `invite-ladder-data.js` + full `invite-ladder.js`; reconciled to shared store + `invite-qualify.js`.
