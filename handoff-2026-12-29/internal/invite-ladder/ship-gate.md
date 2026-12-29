# Ship gate (orchestrator)

**Updated:** 2026-11-28 15:33 Asia/Taipei  
**Decision:** **ESCALATE TO KYLE** — Agents 5–7 complete; need ship call on cycle-graph GAP + PR #9 merge.

| Gate | State |
|------|-------|
| Agent5 RC-READY | ✓ conditional green — `docs/invite-ladder/release-candidate.md` |
| Agent6 integrity QA (API-205) | ✓ **PASS** 5/5 — `docs/invite-ladder/integrity-qa-api.md` |
| Agent7 fraud-controls QA (API-206) | ✓ **Conditional PASS** · FAIL=0 · GAP=2 — `docs/invite-ladder/fraud-controls-qa.md` |
| PR #9 Agent2 | head `5f88cba` · Bugbot **6/6** + crossing math on retry / transient qualify unsettled / serialize settle under lock · `SMOKE_OK` · **await Kyle merge** |
| PR #9 residual | New API **idempotent keys** for true exactly-once (Phase-2 / platform) |
| Kyle ship OK | **AWAITING DECISION** |

## Agent7 GAP (only open product call)

| GAP | Observed | Intent |
|-----|----------|--------|
| Mutual A↔B bind | Both binds succeed | Reject or risk-delay |
| 3-cycle A←B←C←A | All three binds succeed | Reject or delay |

Phase-1 overlay never implemented relation-graph cycle walk. Not a regression of a coded rule; missing anti-fraud control vs requirements intent.

## Kyle options (pick one)

1. **Waive for Phase-1 ship** — document cycle detection as Phase-2; ship overlay RC with `hitCardEnabled=false`, gray low, Agent5 checklist otherwise.
2. **Fix-before-ship** — Agent3 (or new worker) add cycle detect on bind (A↔B + N-cycle); re-run Agent7 harness; then ship.
3. **Hold** — no VPS; stay overlay-only until further notice.

Orchestrator recommendation: **Waive** for first gray cohort if pay fingerprint + self-uid/email + daily cap remain on (already PASS), and track cycle walk as P1 follow-up — **unless** Kyle prioritizes invite-ring abuse before any cohort.
