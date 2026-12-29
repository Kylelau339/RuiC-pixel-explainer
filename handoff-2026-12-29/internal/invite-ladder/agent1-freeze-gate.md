# Agent1 contract freeze gate (API-200)

**Status:** CONTENT FROZEN — verified 2026-11-28 13:28 Asia/Taipei  
**Orchestrator:** API-199 · bc-236dc51b-5789-5aee-bae6-42ee576bec23  
**Agent1:** API-200 · bc-9ce4b6c5-aefa-5d90-b4a5-8b020f15e0d0  
**Gate opened for Agent1:** 2026-11-28 13:24 Asia/Taipei  
**Canonical root (Agent1 actual):** `docs/invite-ladder/`  
**Downstream:** Agents 2∥3 and 4 **UNBLOCKED**; Agent5 waits 2–4.

## Frozen deliverable paths (canonical)

| Artifact | Path | Required |
|----------|------|----------|
| Rules freeze | `docs/invite-ladder/rules.md` | YES ✓ |
| Logical DDL | `docs/invite-ladder/ddl.sql` | YES ✓ |
| OpenAPI | `docs/invite-ladder/openapi.yaml` | YES ✓ |
| Events | `docs/invite-ladder/events.md` | YES ✓ |
| Acceptance cases | `docs/invite-ladder/acceptance.md` | YES ✓ |
| Idempotency key map | `docs/invite-ladder/idempotency.md` | YES ✓ |
| Freeze stamp | `docs/invite-ladder/FREEZE.md` | YES ✓ |
| Pointer | `internal/invite-ladder/contracts/FREEZE.md` | YES ✓ |

## Freeze criteria (all must pass)

1. Kyle locks honored: bind-before-first-topup; rewards never expire / non-transferable; `hitCardEnabled=false` from zero (no new hit-card grants).
2. Rules 1–6 from requirements encoded verbatim + derived keys from plan §1.1.
3. OpenAPI covers: `GET /api/pay/invite/summary`, `POST /api/pay/invite/bind`, admin compensate stub, program flags (`successMinDeep=30`, tiers, `hitCardEnabled`, `rewardsEnabled`).
4. DDL covers entities: invite_code, invite_relation, qualification_event, reward_ledger, tier_progress, idempotency_key, outbox_event, risk_decision, audit_log.
5. Acceptance cases cover: duplicate settle, concurrent invitee, tier race at 3/5/10, refund freeze, self-invite, code enumerate, overreach summary, FEIYU6767 not success, welcome/redeem not paid, 30-pack qualifies, cumulative cross-30, bind after first top-up rejected, no new hit-card grant.
6. Console contract: summary returns **only** success_count, next_tier_remaining, invite_link, sync_state — no invitee list / ledger / cards / rank.
7. Overlay-only Phase 1 notes OK; no VPS deploy; Agent1 writes **contracts only** (no business code in sidecar unless orchestrator reopens).

## Unblock signal — DONE

```yaml
contracts_frozen: true
openapi_stable: true
```

Agents 2 + 3 parallel; Agent 4 OpenAPI stable (same moment).
