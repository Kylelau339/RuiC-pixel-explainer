# Invite Ladder — Frozen Rules & State Machines

**Status:** FROZEN (API-200 · Agent 1)  
**Sources:** [`../invite-ladder-plan.md`](../invite-ladder-plan.md), [`../../internal/api198-invite-ladder-requirements.md`](../../internal/api198-invite-ladder-requirements.md)  
**No production deploy.** Downstream Agents 2–5 must treat this directory as authoritative.

Units: `1 Deep = $0.1`. Paid SKUs unchanged (CNY packs). Console copy = 書面語. No Admin jargon in console UI.

---

## 0. Kyle locks (binding)

| Lock | Frozen value |
|------|----------------|
| **D1 Bind window** | Invitee may bind **any time before first paid top-up** (OPCPay/Stripe settle that credits paid Deep). After any paid Deep > 0 on the invitee account → bind refused. |
| **D2 Reward Deep** | **Never expire.** **Non-transferable.** Platform credit only (not withdrawable). |
| **D3 Hit card** | **`hitCardEnabled=false` from day zero.** No new `invite-card:*` grants. Existing cards (if any) keep lifecycle elsewhere; Invite page must not surface them. |

### Locked optional confirmations

| Item | Frozen |
|------|--------|
| Organic first-topup +10 (`first_topup_bonus`, ≥50) | **Retained**, independent of invite path. Admin/console label:「首次付費獎勵（全員）」— not invite-gated. Invitee dual +5 still requires signup inviter bind (`inviter_id` or local active/bound); never invent from outbox payload alone (API-244). |
| Historical success-count backfill | **None** |
| Phase 1 refund | **Freeze + manual**; no automatic New API clawback |
| Daily success-invite cap (inviter) | **5** (soft config; default 5) |

---

## 1. Business rules (hard)

| # | Rule |
|---|------|
| **R1** | Each successful invite (invitee first paid cumulative ≥ **30** Deep): inviter **+5 Deep**, invitee **+5 Deep**. |
| **R2** | When inviter cumulative success count reaches **3 / 5 / 10**, inviter also gets tier rewards **+10 / +20 / +50 Deep**. Tiers stack with per-friend rewards. **Each tier fires once per inviter lifetime.** |
| **R3** | Success = invitee first paid cumulative ≥30 Deep, payment settled success, **not refunded**, **not risk-revoked**, **not test/internal account**. |
| **R4** | Console Invite shows **exactly three** business fields: success count, next-tier remaining, one-click copy invite link. No leaderboard, invitee list, reward ledger, posters. |
| **R5** | Invite link is **server-generated**; codes are high-entropy and non-enumerable; client must not append or forge reward parameters. |
| **R6** | All grants are **idempotent**. Duplicate callbacks / retries / concurrency must not double-pay. Refund/revoke must freeze or reverse corresponding ledger rows per §6. |

### 1.1 Derived constants

| Item | Value |
|------|-------|
| Success threshold | `paidCumulativeDeep` first crosses **≥ 30** (OPCPay + Stripe only) |
| Excluded from paid cumulative | welcome 1, `FEIYU6767` 5, shared promo / New API topup redeem, **all invite-ladder reward Deep** |
| Per-friend amounts | inviter +5, invitee +5 |
| Tier table | `{3:10, 5:20, 10:50}` Deep |
| Tier count source | count of `qualification_event` with `status=qualified` for that inviter |
| Stacking example | On 3rd success settle: inviter path face value **15** (friend +5 + tier +10); invitee still only +5 for that friend |
| `FEIYU6767` | Ops/KOL signup gift only; **does not** create `invite_relation`; **does not** count as success |
| Hit card | **OFF**; grant path must no-op when `hitCardEnabled=false` |

### 1.2 Console copy (frozen 書面語)

- Title:「邀請好友」
- Helper (above three slots, not a fourth data column):「好友首次儲值滿 30 Deep，雙方各獲 5 Deep；累計 3／5／10 人另有階梯獎勵。」
- Copy success:「已複製邀請連結」
- Copy failure:「複製失敗，請手動選取連結。」
- Syncing: replace numeric slots with「同步中」only; never expand ledger.

---

## 2. Bind / unbind / rebind

| Topic | Frozen rule |
|-------|-------------|
| Bind timing | From account creation until **first paid top-up** (any paid Deep credited via OPCPay/Stripe settle). Window = “pre-first-paid”. |
| Bind sources | Registration with invite token **or** `POST /api/pay/invite/bind` while window open |
| One inviter | `invitee_id` unique; lifetime at most one inviter |
| Self-invite | Forbidden (same New API uid / normalized email / same owner of code) |
| Rebind | If `invite_relation` exists → reject. If any `qualification_event` for invitee → **forbid** rebind |
| Unbind | End-user **cannot** unbind. Only risk/Admin may set relation `revoked` (does not open a new bind) |
| After first paid | Bind API returns `INVITE_BIND_WINDOW_CLOSED` |
| New API | Phase 1: still write/read `inviter_id`. Phase 2+: sidecar `invite_relation` is source of truth |

---

## 3. State machines

### 3.1 `invite_code.status`

```text
active ──► revoked
   │
   └──► exhausted   (optional; not required Phase 1 — codes are per-owner reusable)
```

| State | Meaning |
|-------|---------|
| `active` | Usable for bind |
| `revoked` | Reject all binds |
| `exhausted` | Reserved; unused in Phase 1 |

### 3.2 `invite_relation.status`

```text
pending_risk ──► active ──► revoked
       │                      ▲
       └──────────────────────┘
```

| State | Meaning |
|-------|---------|
| `pending_risk` | Bound pending risk clearance; does not yet allow qualify |
| `active` | Eligible for qualification |
| `revoked` | Risk/Admin revoked; no new qualify; existing quals handled per revoke path |

Transitions:
- Bind success + risk pass → `active`
- Bind success + risk unavailable/high → `pending_risk` (or reject per risk policy)
- Risk clear → `active`
- Risk/Admin revoke → `revoked` (terminal for rebind)

### 3.3 `qualification_event.status`

```text
qualified ──► frozen ──► revoked
     │                      ▲
     └──────────────────────┘
     │
     └──► revoked   (direct on confirmed refund/risk)
```

| State | Counts toward success? |
|-------|------------------------|
| `qualified` | **Yes** |
| `frozen` | **No** (temporary hold; may restore to `qualified` if refund reversed) |
| `revoked` | **No** (terminal for that event) |

### 3.4 `reward_ledger.status`

```text
pending ──► posted
   │          │
   │          ├──► frozen ──► reversed
   │          │       │
   │          │       └──► posted   (unfreeze if refund undone — rare)
   │          └──► reversed
   └──► failed ──► pending   (retry / compensate)
```

| State | Meaning |
|-------|---------|
| `pending` | Claimed idempotency; credit not yet confirmed |
| `posted` | New API credit succeeded |
| `failed` | Credit call failed; eligible for compensate queue |
| `frozen` | Held after refund/risk; not spendable conceptually (Phase 1: flag + manual) |
| `reversed` | Clawback recorded (Phase 2+ auto; Phase 1 manual mark) |

**Invariant:** ledger rows never mutate `amount_deep` after create; corrections are new reverse rows or status transitions.

### 3.5 `tier_progress` (per inviter)

| Field | Semantics |
|-------|-----------|
| `success_count` | Live count of `qualified` events |
| `tier_3_at` / `tier_5_at` / `tier_10_at` | Non-null = that tier **already fired once** |

```text
count crosses 3 and tier_3_at IS NULL → fire tier 3 → set tier_3_at
count crosses 5 and tier_5_at IS NULL → fire tier 5 → set tier_5_at
count crosses 10 and tier_10_at IS NULL → fire tier 10 → set tier_10_at
```

**Anti-hole rule:** If count later drops below a tier threshold due to revoke, **do not** clear `tier_N_at`. Lifetime once. Freeze/reverse the posted tier ledger row instead. Later new successes must **not** re-fire that tier.

### 3.6 `outbox_event.status`

```text
pending ──► done
   │
   └──► dead   (after max attempts)
```

### 3.7 `idempotency_key` lifecycle

```text
claimed ──► completed
   │
   └──► (same key retry returns stored response_hash)
```

---

## 4. Reward reasons (ledger `reason`)

| reason | amount | beneficiary |
|--------|--------|-------------|
| `invite_success_inviter` | +5 | inviter |
| `invite_success_invitee` | +5 | invitee |
| `invite_tier_3` | +10 | inviter |
| `invite_tier_5` | +20 | inviter |
| `invite_tier_10` | +50 | inviter |
| `invite_compensate` | variable | target user (admin) |

Organic `first_topup_bonus` remains a **separate** reason outside this ladder module.

---

## 5. Success qualification algorithm (normative)

On each paid settle for user `U` (after order verified):

1. Recompute `paidCumulativeDeep(U)` excluding non-paid credits (§1.1).
2. If not first crossing of ≥30 → stop (invite ladder).
3. Load `invite_relation` for `U`. If missing or not `active` → stop.
4. If `U` is test/internal → stop; write `risk_decision` if needed.
5. Insert `qualification_event` (`qualified`) keyed by invitee (unique success per invitee).
6. Enqueue outbox `invite.qualify` (or Phase 1 sync path with same idempotency keys).
7. Grant paths:
   - `invite_success_inviter:<inviteeId>` → +5 inviter
   - `invite_success_invitee:<inviteeId>` → +5 invitee
   - Recompute success_count; maybe fire tiers via `invite_tier:<inviterId>:N`

---

## 6. Refund / revoke (R6)

1. Mark matching `qualification_event` → `revoked` (or `frozen` if provisional).
2. Per-friend ledger rows (`invite_success_*`) → `frozen` then `reversed` when clawback done (Phase 1: freeze + manual).
3. Recompute `success_count`.
4. If count < 3/5/10 and corresponding `tier_N_at` set with `posted` ledger → freeze/reverse that tier row. **Never** null out `tier_N_at`.
5. Payment settle / wallet pack credit is **not** auto-replayed by this path.

---

## 7. Program flags

| Flag | Frozen default |
|------|----------------|
| `successMinDeep` | `30` |
| `perFriendInviterDeep` | `5` |
| `perFriendInviteeDeep` | `5` |
| `tiers` | `{3:10,5:20,10:50}` |
| `hitCardEnabled` | **`false`** |
| `rewardsEnabled` | `true` (ops may kill-switch) |
| `dailySuccessCapPerInviter` | `5` |
| `organicFirstTopupBonusEnabled` | `true` (≥50 / +10) |

When `rewardsEnabled=false`: keep relations & events; pause **payouts** only; resume can backfill from outbox/ledger `failed`/`pending`.

---

## 8. Non-goals (frozen)

- No production deploy / VPS ship from this freeze.
- No Invite-page friend list / ranking / posters.
- No treating `FEIYU6767` as user invite relation.
- No counting welcome/redeem as paid success.
- No historical success backfill.
- No new hit-card grants.
)
