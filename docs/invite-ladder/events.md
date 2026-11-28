# Invite Ladder — Event Schemas & Error Codes

**Status:** FROZEN (API-200 · Agent 1)  
**Companion:** [`rules.md`](./rules.md), [`idempotency.md`](./idempotency.md), [`openapi.yaml`](./openapi.yaml)

All timestamps ISO-8601 UTC (`…Z`). Payloads must not include payment secrets, raw card/Alipay tokens, or unredacted PII beyond opaque user ids.

---

## 1. Outbox / domain event catalog

| `type` | Producer | Consumer | Purpose |
|--------|----------|----------|---------|
| `invite.bound` | bind API / register | risk, analytics | Relation created |
| `invite.qualify` | settlePaid (threshold cross) | reward worker | Evaluate & grant per-friend + tiers |
| `invite.reward_posted` | reward worker | summary cache, audit | Credit succeeded |
| `invite.reward_failed` | reward worker | compensate queue | Credit failed |
| `invite.qualification_revoked` | refund/risk | reward worker | Freeze/reverse + recount |
| `invite.tier_fired` | reward worker | audit, metrics | Tier N granted |
| `invite.compensate` | admin API | reward worker | Manual grant |
| `payment.settled` | OPCPay/Stripe path | qualify gate | Upstream settle (existing) |
| `payment.refunded` | refund listener | revoke path | Upstream refund |

Phase 1 may process `invite.qualify` synchronously inside settle with the same schema written to outbox for audit.

---

## 2. Event schemas

### 2.1 `invite.bound`

```json
{
  "type": "invite.bound",
  "event_id": "evt_…",
  "occurred_at": "2026-11-28T05:00:00Z",
  "payload": {
    "relation_id": "12",
    "invitee_id": "101",
    "inviter_id": "55",
    "code_id": "9",
    "bind_source": "bind_api",
    "status": "active"
  }
}
```

### 2.2 `invite.qualify`

```json
{
  "type": "invite.qualify",
  "event_id": "evt_…",
  "occurred_at": "2026-11-28T05:01:00Z",
  "idempotency_key": "invite_qualify:<inviteeId>",
  "payload": {
    "qualification_id": "88",
    "invitee_id": "101",
    "inviter_id": "55",
    "order_id": "ord_…",
    "paid_deep_at_event": 30,
    "relation_id": "12"
  }
}
```

### 2.3 `invite.reward_posted` / `invite.reward_failed`

```json
{
  "type": "invite.reward_posted",
  "event_id": "evt_…",
  "occurred_at": "2026-11-28T05:01:01Z",
  "idempotency_key": "invite_success_inviter:101",
  "payload": {
    "ledger_id": "501",
    "user_id": "55",
    "amount_deep": 5,
    "reason": "invite_success_inviter",
    "qualification_id": "88",
    "status": "posted"
  }
}
```

`invite.reward_failed` uses the same payload shape with `status: "failed"` and optional `error_code`.

### 2.4 `invite.tier_fired`

```json
{
  "type": "invite.tier_fired",
  "event_id": "evt_…",
  "occurred_at": "2026-11-28T05:01:02Z",
  "idempotency_key": "invite_tier:55:3",
  "payload": {
    "inviter_id": "55",
    "tier": 3,
    "amount_deep": 10,
    "success_count": 3,
    "ledger_id": "502"
  }
}
```

### 2.5 `invite.qualification_revoked`

```json
{
  "type": "invite.qualification_revoked",
  "event_id": "evt_…",
  "occurred_at": "2026-11-28T06:00:00Z",
  "idempotency_key": "invite_revoke_qual:<qualificationId>",
  "payload": {
    "qualification_id": "88",
    "invitee_id": "101",
    "inviter_id": "55",
    "cause": "refund",
    "order_id": "ord_…",
    "prior_status": "qualified",
    "new_status": "revoked"
  }
}
```

`cause` ∈ `refund` | `risk` | `admin`.

### 2.6 `invite.compensate`

```json
{
  "type": "invite.compensate",
  "event_id": "evt_…",
  "occurred_at": "2026-11-28T07:00:00Z",
  "idempotency_key": "invite_compensate:<adminOpId>",
  "payload": {
    "user_id": "55",
    "amount_deep": 5,
    "reason": "invite_compensate",
    "actor": "admin:…",
    "note": "redacted",
    "related_qualification_id": null
  }
}
```

### 2.7 Envelope (all events)

| Field | Type | Required |
|-------|------|----------|
| `type` | string | yes |
| `event_id` | string (unique) | yes |
| `occurred_at` | string datetime | yes |
| `idempotency_key` | string | when mutating rewards/qual |
| `payload` | object | yes |
| `trace_id` | string | recommended |

---

## 3. Error code catalog

Console-facing `message` must be 書面語. Codes are stable for clients & Agents 2–5.

### 3.1 Auth / gateway

| code | HTTP | When |
|------|------|------|
| `AUTH_REQUIRED` | 401 | No/invalid session |
| `FORBIDDEN` | 403 | Authenticated but not allowed (incl. cross-user summary) |
| `RATE_LIMITED` | 429 | Bind/summary/admin rate limit |
| `INTERNAL_ERROR` | 500 | Unexpected; console shows「載入失敗，請重試」 |
| `REPLAY_REJECTED` | 409 | Stale nonce / replay on signed internal hooks |

### 3.2 Bind

| code | HTTP | When |
|------|------|------|
| `INVITE_CODE_INVALID` | 404 | Unknown/revoked code (generic; anti-enum) |
| `INVITE_SELF_INVITE` | 400 | Invitee owns code / same uid |
| `INVITE_ALREADY_BOUND` | 400 | Already bound to another inviter |
| `INVITE_ALREADY_SAME` | 200* | Same code again → treat as success `status=already` (not an error body) |
| `INVITE_BIND_WINDOW_CLOSED` | 400 | First paid top-up already occurred (Kyle D1) |
| `INVITE_RELATION_REVOKED` | 400 | Prior relation revoked; no rebind |
| `INVITE_RISK_REJECTED` | 403 | Risk deny |
| `INVITE_RISK_PENDING` | 200* | Bound as `pending_risk` (ok response, not error) |
| `INVITE_CAPTCHA_REQUIRED` | 400 | Captcha/puzzle missing |
| `INVITE_CAPTCHA_FAILED` | 400 | Captcha failed |
| `INVITE_BODY_INVALID` | 400 | Extra fields / missing code\|token / reward params present |

\* Prefer success response shapes from OpenAPI rather than error bodies for idempotent already/pending_risk.

### 3.3 Summary

| code | HTTP | When |
|------|------|------|
| `INVITE_SUMMARY_UNAVAILABLE` | 500/503 | Storage failure after retries |
| `INVITE_LINK_UNAVAILABLE` | 200* | `invite_link` empty string + UI disable copy (or 500 if generation hard-fails) |

### 3.4 Qualify / reward (internal + admin surfaces)

| code | HTTP | When |
|------|------|------|
| `INVITE_NOT_ELIGIBLE` | — | No active relation / below threshold / test account |
| `INVITE_ALREADY_QUALIFIED` | — | Idempotent skip |
| `INVITE_REWARDS_DISABLED` | — | `rewardsEnabled=false`; event kept |
| `INVITE_BUDGET_FUSE` | — | Daily/weekly Deep budget exceeded; pause payout |
| `INVITE_DAILY_CAP` | — | Inviter daily success cap hit; skip further qualifies that day (relation kept) |
| `INVITE_CREDIT_FAILED` | — | New API credit failed → ledger `failed` |
| `INVITE_TIER_ALREADY_FIRED` | — | `tier_N_at` set; skip |
| `INVITE_HIT_CARD_DISABLED` | — | Hit-card path no-op (`hitCardEnabled=false`) |

### 3.5 Refund / revoke

| code | When |
|------|------|
| `INVITE_QUAL_NOT_FOUND` | No qualification for refund target |
| `INVITE_QUAL_ALREADY_REVOKED` | Idempotent revoke |
| `INVITE_LEDGER_FROZEN` | Ledger moved to frozen |
| `INVITE_CLAWBACK_MANUAL` | Phase 1: needs ops clawback |

### 3.6 Admin compensate

| code | HTTP | When |
|------|------|------|
| `INVITE_CONFIRM_REQUIRED` | 409 | Missing/invalid `confirm_token` |
| `INVITE_COMPENSATE_FORBIDDEN` | 403 | Query role without compensate |
| `INVITE_COMPENSATE_AMOUNT_INVALID` | 400 | ≤0 or over cap |
| `INVITE_IDEMPOTENCY_CONFLICT` | 409 | Same key, different body hash |

---

## 4. Metrics hooks (names frozen for Agents 4–5)

| Metric | Type |
|--------|------|
| `invite_success_count` | gauge/counter by inviter cohort |
| `invite_tier_fired_total{tier}` | counter |
| `invite_reward_fail_total{reason}` | counter |
| `invite_risk_reject_total{action}` | counter |
| `invite_callback_to_qualify_latency_ms` | histogram |
| `invite_outbox_dead_total` | gauge |
| `invite_reconcile_diff_total` | gauge |
)
