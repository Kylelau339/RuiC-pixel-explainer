# Invite Ladder — Idempotency Keys

**Status:** FROZEN (API-200 · Agent 1)  
**Rules:** [`rules.md`](./rules.md) · **Events:** [`events.md`](./events.md)

All reward mutations claim a key **before** calling `creditNewApiDeep`. Concurrent workers that lose the claim must no-op or await the winner. Retries return the stored completion outcome (`response_hash`).

Phase 1 durability may use sidecar `creditedKeys` **and/or** `idempotency_key` / `reward_ledger.idempotency_key` — key **strings below are normative** either way.

---

## 1. Key namespaces

| Prefix / pattern | Purpose | Scope |
|------------------|---------|-------|
| `invite_success_inviter:<inviteeId>` | Inviter +5 on success | Global unique |
| `invite_success_invitee:<inviteeId>` | Invitee +5 on success | Global unique |
| `invite_tier:<inviterId>:3` | Tier 3 +10 | Once per inviter lifetime |
| `invite_tier:<inviterId>:5` | Tier 5 +20 | Once per inviter lifetime |
| `invite_tier:<inviterId>:10` | Tier 10 +50 | Once per inviter lifetime |
| `invite_qualify:<inviteeId>` | Qualification event insert | One success row per invitee |
| `invite_revoke_qual:<qualificationId>` | Revoke/freeze processing | Per qualification |
| `invite_bind:<inviteeId>` | Bind natural key | One relation per invitee |
| `invite_compensate:<adminOpId>` | Admin compensate | Per admin operation id |
| `settle:<orderId>` | Existing payment settle (reuse) | Per order |
| `first_topup_bonus:<userId>` | Organic +10 (retained; outside ladder) | Unchanged |
| `invite-card:<inviteeId>` | **Legacy hit card — must not grant** when `hitCardEnabled=false` | No-op |

### Explicitly retired / do-not-reuse for new grants

| Old key | Disposition |
|---------|-------------|
| `invitee_first_topup:<inviteeId>` | Legacy ≥50 invitee +5. **Do not backfill.** New path uses `invite_success_invitee:<inviteeId>` at ≥30. |
| `invite-card:<inviteeId>` | No new writes while D3 locked off. |

---

## 2. Claim protocol

```text
1. BEGIN (file lock / DB txn)
2. INSERT idempotency_key(key, status=claimed) OR SELECT existing
3. If existing.status=completed → return stored response; END
4. If existing.status=claimed by other → wait/retry or return 409 in-flight
5. Perform domain write (qualification / ledger pending)
6. creditNewApiDeep (…)
7. Mark ledger posted|failed; idempotency completed + response_hash
8. COMMIT
```

**Ordering for one qualify:**

1. Claim `invite_qualify:<inviteeId>` → insert `qualification_event`
2. Claim + credit `invite_success_inviter:<inviteeId>`
3. Claim + credit `invite_success_invitee:<inviteeId>`
4. Update `tier_progress.success_count`
5. For each crossed tier with `tier_N_at IS NULL`: claim `invite_tier:<inviterId>:N` → credit → set `tier_N_at`

Failure after claim but before credit → ledger `failed` / key remains `claimed` or completed-with-failed payload; scanner retries credit **without** new claim.

---

## 3. HTTP idempotency

| Endpoint | Client `Idempotency-Key` | Server natural key |
|----------|--------------------------|--------------------|
| `POST /api/pay/invite/bind` | Optional | `invite_bind:<inviteeId>` |
| `POST /api/pay/admin/invite/compensate` | **Required** | `invite_compensate:<adminOpId>` (adminOpId may equal header) |
| Payment webhooks / settle | Existing settle keys | `settle:<orderId>` then qualify keys |

If client key present: store under namespace `http_bind` / `http_compensate` **in addition to** natural key. Same client key + different body hash → `INVITE_IDEMPOTENCY_CONFLICT`.

---

## 4. Concurrency cases (must hold)

| Case | Expected |
|------|----------|
| Double settle callback same order | Single qualify; single pair of +5 |
| Two settles racing on same invitee crossing 30 | One winner for `invite_qualify:<inviteeId>` |
| Two workers process outbox `invite.qualify` | Ledger keys dedupe credits |
| 3rd success processed twice | Tier-3 key fires once; `tier_3_at` set once |
| Revoke then new 3rd friend | Tier-3 **does not** re-fire (`tier_3_at` remains) |
| Compensate retried | Same `invite_compensate:<adminOpId>` returns same ledger |

---

## 5. Response hash contents (minimum)

```json
{
  "ledger_id": "…",
  "status": "posted|failed|already",
  "amount_deep": 5,
  "reason": "invite_success_inviter"
}
```

Bind:

```json
{
  "status": "bound|already|pending_risk",
  "relation_id": "…"
}
```

---

## 6. Reward Deep properties (Kyle D2)

Idempotent credits create **non-expiring, non-transferable** platform Deep. No TTL field on ledger. No transfer API. Docs/protocol copy must state 僅限平台額度.
)
