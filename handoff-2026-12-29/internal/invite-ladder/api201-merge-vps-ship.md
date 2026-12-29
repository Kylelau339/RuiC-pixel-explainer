---
cursor:
  subagentId: "bc-eed5ad61-abbf-5652-97b3-81024550ef40"
---

# Ship: API-201 — Invite-ladder merge + VPS gray

**When:** 2026-11-28 17:57 Asia/Taipei  
**Agent:** bc-eed5ad61-abbf-5652-97b3-81024550ef40  
**Decision:** Phase-1 cycle-graph GAP **waived** (follow-up; not blocking)

## Merge

| Item | Value |
|------|-------|
| PR | [#9](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/9) |
| State | **MERGED** |
| Head | `f838a687c4550699f1cd8a0d79dd8c695f30c655` |
| Merge SHA | `452f205985a20f6b8189ffc177cd96ec71ee4b4d` |
| Merged at | 2026-11-28 17:52 Asia/Taipei (`2026-11-28T09:52:32Z`) |

## Deploy stamp

| Item | Value |
|------|-------|
| Stamp | `api201-20261128T095530Z` |
| Marker | `/opt/cachedeep/config/API201-INVITE-LADDER.txt` |
| Sidecar healthy | `cachedeep-opcpay` started `2026-11-28T09:56:41Z` |
| Backup | `/opt/cachedeep/backups/api201-20261128T095530Z/` |
| FE stamp | `data-stamp="api201-invite-ladder"` · `console-app.js?v=api203` |

### What landed on VPS

**Sidecar** (`/opt/cachedeep/opcpay-sidecar` → rebuild + recreate):

- `lib/invite-qualify.js` (pay/ledger)
- `lib/invite-ladder.js` / `invite-ladder-store.js` / `invite-risk.js` / `invite-outbox.js`
- `lib/invite-program.js`, `store.js`, `free-cards.js`, `newapi.js`, `settle-recover.js`
- `server.js` routes: `GET /invite/summary`, `POST /invite/summary/retry`, `POST /invite/bind`, admin outbox
- Smokes: `scripts/smoke-invite-ladder.mjs`, `smoke-invite-ladder-agent3.mjs`

**Config** `/opt/cachedeep/config/invite-program.json`:

| Flag | Live |
|------|------|
| `rewardsEnabled` | **true** (gray on) |
| `hitCardEnabled` | **false** (forced OFF) |
| `inviteLadderUiEnabled` | **true** |
| `grayscalePercent` | **10** (RC first cohort) |
| `successMinDeep` | 30 |
| dual +5 / tiers 3·5·10 | on |

**FE overlay** (onto live stamp `frontend-next-20261123-api141-auth-fit-motion`; Caddy reload only):

- `volt/console-app.js`, `volt/console-payments.js`, `volt/dictionaries.js`
- `console.html` + `console/index.html` cache-bust → `api203`

## Soft rollback

```text
# /opt/cachedeep/config/invite-program.json
rewardsEnabled = false
```

No rebuild required. Stops new reward posts; relations/events retained; outbox drains on re-enable via idempotency. Hit-card stays OFF.

Harder UI hide: `inviteLadderUiEnabled=false`. Full restore from backup dir above.

## Smoke (safe)

| Check | Result |
|-------|--------|
| `GET https://cachedeep.com/api/pay/health` | 200 `ok:true` · settle_recover last run OK |
| `GET …/invite-program` | 200 · flags as above |
| `GET …/invite/summary` (no auth) | 401 `AUTH_REQUIRED` |
| `POST …/invite/bind` (no auth) | 401 `AUTH_REQUIRED` |
| Console HTML | stamp `api201-invite-ladder` · `?v=api203` 200 |
| In-container Agent2 smoke (`CD_INVITE_SMOKE_MOCK_CREDIT=1`) | **SMOKE_OK** |
| In-container Agent3 smoke | **All Agent3 smokes passed** |

No live paid top-up / real New API credit exercised in this ship (mock harness only).

## Residual gaps (non-blocking)

| Gap | Notes |
|-----|-------|
| Cycle / mutual invite graph | **Waived Phase-1** — track as follow-up |
| New API exactly-once credit keys | Platform residual (ambiguous fence) |
| Tier 5/10 / C5 concurrency / Admin L1–L3 / live refund listener | RC known gaps; not gated this gray |
| Auth’d console summary E2E in browser | Not run this turn (401 path + FE assets verified) |

## URLs

- Site: https://cachedeep.com  
- Console: https://cachedeep.com/console.html · https://cachedeep.com/console/  
- Program: https://cachedeep.com/api/pay/invite-program  
- Health: https://cachedeep.com/api/pay/health  
- PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/9  
