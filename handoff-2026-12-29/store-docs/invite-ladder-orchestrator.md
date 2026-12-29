# Invite ladder orchestrator (API-198 / API-199)

**Role:** DAG · contract freeze · WIP limits · merge adjudication · escalate to Kyle  
**Orchestrator agent:** bc-236dc51b-5789-5aee-bae6-42ee576bec23  
**Updated:** 2026-11-28 15:33 Asia/Taipei  
**No business code from this role.**

---

## Status flags

```yaml
contracts_frozen: true
openapi_stable: true
canonical_contracts: docs/invite-ladder/
agents_2_4_usable: true
agent5_status: RC-READY
agent5_rc: docs/invite-ladder/release-candidate.md
agent6_status: DONE              # API-205 — PASS 5/5
agent6_report: docs/invite-ladder/integrity-qa-api.md
agent7_status: DONE              # API-206 — conditional PASS; FAIL=0; GAP=2 cycles
agent7_report: docs/invite-ladder/fraud-controls-qa.md
ship_escalate_to_kyle: open      # cycle GAP: waive vs fix-before-ship
pr9:
  url: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/9
  head: "5f88cba"
  prior_heads: ["be9a189", "47800d2", "4bb2021", "880e9b2", "7a5c190", "b5830d1", "5a8a367", "40da7bd", "f8e7e78", "59d6737", "a47b3a8"]
  agent: API-201 / Agent2
  bugbot_security: fixed_6_of_6
  followups_fixed:
    - stale_steal_double_credit
    - outbox_resume
    - credit_fences
    - outbox_incomplete_stays_pending
    - fence_expire_keeps_owner
    - credited_keys
    - revoke_outbox_terminal
    - pre_reserve_credited_keys_before_newapi
    - expired_owner_cannot_credit
    - reserved_never_stealable
    - credit_timeout
    - owner_only_complete
    - exclusive_lock_entire_newapi_credit_path
    - abort_signal
    - crash_recovery_via_lock_release
    - reserved_flush_before_api
    - ambiguous_never_auto_retry_add_quota
    - lock_stale_ge_timeout
    - post_fetch_to_ambiguous
    - sync_lock_fail_fast
    - settlePaid_fenced
    - lock_timeout_fails_settle_no_local_only
    - qualify_async_long_wait
    - qualify_before_PAID
    - lock_timeout_keeps_unsettled
    - wallet_fence_stays_done
    - crossing_math_on_retry
    - transient_qualify_unsettled
    - serialize_settle_under_lock
  residual:
    - newapi_idempotent_keys_for_exactly_once
  smoke: SMOKE_OK
  merge: awaiting_kyle
wip_active_implementers: 0
agent6_7_note: "First spawn provider-filtered; discarded. Retried as integrity + fraud-controls QA."
merge_adjudication: awaiting_kyle_on_pr9
kyle_escalations_open:
  - id: ship-cycle-gap
    at: "2026-11-28 13:50 Asia/Taipei"
    ask: "Waive A↔B / 3-cycle bind GAP for Phase-1 gray ship, or fix-before-ship?"
  - id: pr9-merge
    at: "2026-11-28 15:33 Asia/Taipei"
    ask: "Merge PR #9 @ 5f88cba after ship call? Residual: New API idempotent keys for true exactly-once."
```

---

## Kyle locks (authoritative)

See [`internal/invite-ladder/kyle-locks.md`](../internal/invite-ladder/kyle-locks.md).

| Lock | Value |
|------|-------|
| Bind | Before first top-up allowed |
| Deep rewards | Never expire · non-transferable |
| Hit free-card | **OFF** new grants from zero — no hacker path |

---

## DAG

```text
                    ┌─────────────────────┐
                    │ 1 Rules+contracts   │  API-200  DONE · FREEZE
                    └──────────┬──────────┘
                               │ freeze ✓
              ┌────────────────┼────────────────┐
              ▼                                 ▼
   ┌─────────────────────┐           ┌─────────────────────┐
   │ 2 Pay+ledger        │           │ 3 Invite+risk       │
   │ API-201 USABLE      │           │ API-202 USABLE      │
   │ for-review · PR #9  │           │ for-review          │
   └──────────┬──────────┘           └──────────┬──────────┘
              │                                 │
              │      ┌─────────────────────┐    │
              │      │ 4 Console+infra     │◄───┘
              │      │ API-203 USABLE      │
              │      │ for-review          │
              │      └──────────┬──────────┘
              │                 │
              └────────┬────────┘
                       ▼
            ┌─────────────────────┐
            │ 5 Quality+release   │  API-204  GO
            │ bc-ddfa5063-…28cd   │
            └─────────────────────┘
         ┌─────────────┴─────────────┐
         ▼                           ▼
┌─────────────────────┐   ┌─────────────────────┐
│ 6 Integrity QA      │   │ 7 Fraud controls QA │
│ API-205 GO          │   │ API-206 GO          │
│ bc-c9b6d8fe-…974a   │   │ bc-7e2eeaf4-…4d5e   │
└─────────────────────┘   └─────────────────────┘
```

### Node table

| # | Role | Task | Agent | Gate | Status |
|---|------|------|-------|------|--------|
| 1 | Rules+contracts | API-200 | [bc-9ce4b6c5-aefa-5d90-b4a5-8b020f15e0d0](https://cursor.com/agents/bc-9ce4b6c5-aefa-5d90-b4a5-8b020f15e0d0) | — | **DONE** |
| 2 | Pay+ledger | API-201 | [bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e](https://cursor.com/agents/bc-eff4535d-4da2-5810-a917-dd5ab61f3e1e) | freeze ✓ | **USABLE** — [PR #9](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/9) head `5f88cba` · Bugbot 6/6 + crossing math on retry / transient qualify unsettled / serialize settle under lock · residual New API idempotent keys · `SMOKE_OK` · **await merge** |
| 3 | Invite+risk | API-202 | [bc-32596625-2f11-57f5-9930-7a444054186c](https://cursor.com/agents/bc-32596625-2f11-57f5-9930-7a444054186c) | freeze ✓ | **USABLE** (for-review) |
| 4 | Console+infra | API-203 | [bc-0d8a499b-8e40-50bb-a066-46e79540a603](https://cursor.com/agents/bc-0d8a499b-8e40-50bb-a066-46e79540a603) | openapi ✓ | **USABLE** (for-review) |
| 5 | Quality+release | API-204 | [bc-ddfa5063-3a1f-5a73-bf26-6d976c5328cd](https://cursor.com/agents/bc-ddfa5063-3a1f-5a73-bf26-6d976c5328cd) | 2–4 usable ✓ | **RC-READY** — conditional green; [release-candidate.md](./invite-ladder/release-candidate.md); **NO SHIP** |
| 6 | Integrity QA | API-205 | [bc-c9b6d8fe-a8da-56d7-aabe-95856a5e974a](https://cursor.com/agents/bc-c9b6d8fe-a8da-56d7-aabe-95856a5e974a) | 2–4 usable ✓ | **DONE** — 5/5 PASS · [`integrity-qa-api.md`](./invite-ladder/integrity-qa-api.md) |
| 7 | Fraud controls QA | API-206 | [bc-7e2eeaf4-e264-5ea9-a35b-d3d370024d5e](https://cursor.com/agents/bc-7e2eeaf4-e264-5ea9-a35b-d3d370024d5e) | 2–4 usable ✓ | **DONE** — conditional PASS · FAIL=0 · GAP=cycles · [`fraud-controls-qa.md`](./invite-ladder/fraud-controls-qa.md) |

**Discarded (provider filter):** bc-fef28ff0-a492-5225-a8f6-d716618d55cc · bc-f7edcc9a-0acf-55ec-be13-a9c5d4ecf9b5 — do not await.

---

## WIP limits

| Phase | Max concurrent | Allowed |
|-------|----------------|---------|
| Post-freeze implement | 3 | 2∥3 + 4 — **complete (usable)** |
| Quality + 防滲透 | **3** | Agent5 + Agent6 ∥ Agent7 |

---

## Contract freeze — VERIFIED

**Canonical:** [`docs/invite-ladder/FREEZE.md`](./invite-ladder/FREEZE.md)

---

## 2–4 usable evidence

| Agent | Status file | Signal |
|-------|-------------|--------|
| 2 | `internal/invite-ladder/agent2-status.md` | READY FOR REVIEW · smoke `SMOKE_OK` |
| 3 | `internal/invite-ladder/agent3-status.md` | DONE · smoke agent3 pass |
| 4 | `internal/invite-ladder/agent4-status.md` | DONE · 3-slot console |

---

## Kickoffs

| Agent | Brief |
|-------|-------|
| 5 | [`kickoff-agent5-quality-release.md`](../internal/invite-ladder/kickoff-agent5-quality-release.md) — **GO** |
| 6 | [`kickoff-agent6-integrity-qa.md`](../internal/invite-ladder/kickoff-agent6-integrity-qa.md) — **GO** · API-205 |
| 7 | [`kickoff-agent7-fraud-controls-qa.md`](../internal/invite-ladder/kickoff-agent7-fraud-controls-qa.md) — **GO** · API-206 |

Unblock 5+6+7: [`internal/invite-ladder/unblock-5-6-7.md`](../internal/invite-ladder/unblock-5-6-7.md)  
Spawn queue: [`internal/invite-ladder/redteam-spawn-queue.md`](../internal/invite-ladder/redteam-spawn-queue.md)

---

## Agent5 RC (recorded)

- Verdict: **conditional green** overlay RC (`invite-ladder-rc1`).
- Pack: [`docs/invite-ladder/release-candidate.md`](./invite-ladder/release-candidate.md)
- Also: `slo-alerts.md`, `recon.md`, `e2e.md`, `internal/invite-ladder/agent5-test-report.md`

## Agent6 integrity QA (recorded)

- Verdict: **PASS** — all 5 controls (bind rejects, summary fields, ledger idempotency, hit-card OFF, authz).
- Report: [`docs/invite-ladder/integrity-qa-api.md`](./invite-ladder/integrity-qa-api.md)

## Agent7 fraud-controls QA (recorded)

- Verdict: **Conditional PASS** · FAIL=0 · GAP=2 (mutual A↔B + 3-cycle binds accepted; cycle walk not implemented).
- Harness: 18 PASS / 2 GAP / 0 FAIL.
- Report: [`docs/invite-ladder/fraud-controls-qa.md`](./invite-ladder/fraud-controls-qa.md)

## Ship escalate → Kyle (OPEN)

See [`internal/invite-ladder/ship-gate.md`](../internal/invite-ladder/ship-gate.md).

| Option | Meaning |
|--------|---------|
| **Waive** | Phase-1 gray ship OK; cycle detection → Phase-2 P1 |
| **Fix-before-ship** | Implement cycle reject/delay on bind; re-QA; then ship |
| **Hold** | No VPS; overlay only |

Orchestrator lean: **Waive** for first gray if self/email/pay-FP/daily-cap stay on — unless Kyle wants ring-abuse blocked first.

---

## Merge adjudication

- **PR #9** (Agent2 pay+ledger): head **`5f88cba`** (was `a47b3a8` ← `59d6737` ← …) — Bugbot/security **6/6** + prior follow-ups + **crossing math on retry** + **transient qualify unsettled** + **serialize settle under lock** + `SMOKE_OK`. **Residual:** New API idempotent keys required for true exactly-once. Orchestrator does **not** merge; awaiting Kyle (pair with cycle GAP ship call).
- Agent5 RC-READY does **not** authorize prod deploy.
- Ship gate: Kyle cycle waive/fix + explicit merge/ship OK.
- Cross-agent boundary notes → `internal/invite-ladder/merge-log.md` (Agent2-authored).

---

## Escalate to Kyle when

- **Ship/VPS — NOW OPEN:** cycle GAP waive vs fix-before-ship (see ship-gate).
- Lock changes; integrity/fraud P0 product tradeoff; PR merge of #9 / overlay trains.

SSH: `internal/ssh/cachedeep-vps` — orchestrator does not deploy.

---

## Authority

- Plan: [`docs/invite-ladder-plan.md`](./invite-ladder-plan.md)
- Requirements: [`internal/api198-invite-ladder-requirements.md`](../internal/api198-invite-ladder-requirements.md)
