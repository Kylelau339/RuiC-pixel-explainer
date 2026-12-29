# Invite Ladder — SLO & Alerts (Phase 1 RC)

**Owner:** Agent5 (API-204) · **Updated:** 2026-11-28 13:45 Asia/Taipei  
**Contracts:** [`rules.md`](./rules.md) §10 · [`acceptance.md`](./acceptance.md) · program flags in `invite-program.json`  
**Ship rule:** monitoring hooks may land with overlay; **production enablement requires Kyle OK**.

---

## 1. SLOs (Phase 1 targets)

| SLO | Definition | Target | Measurement |
|-----|------------|--------|-------------|
| **S1 Summary latency** | `GET /api/pay/invite/summary` server time | P99 ≤ **300 ms** (store overlay / same-region) | Sidecar access log / timing middleware |
| **S2 Settle→qualify** | Payment settle success → qualification row written | P99 ≤ **5 s** (sync path); if outbox-deferred, ≤ **60 s** to `posted` or `failed` | Outbox timestamps + qualify logs |
| **S3 Reward credit success** | Ledger rows that leave `pending` reach `posted` (excl. `rewardsEnabled=false`) | ≥ **99%** over 24h rolling | `reward_ledger` status counts |
| **S4 Bind availability** | `POST /api/pay/invite/bind` non-5xx (excl. expected 4xx) | ≥ **99.5%** | Route status codes |
| **S5 Sync freshness** | Inviter `sync_state=ready` within 2 min of last own credit attempt | ≥ **99%** | Outbox `pending` age histogram |

Phase 1 note: no separate MQ — local outbox + settle hook. Tighten S2/S3 after Phase 2 DB.

---

## 2. Metrics (export checklist)

| Metric | Labels (suggested) | Source |
|--------|--------------------|--------|
| `invite_summary_latency_ms` | `sync_state` | summary handler |
| `invite_bind_total` | `result` (`bound`/`already`/`denied`/`rate_limited`) | bind handler |
| `invite_qualify_total` | `result` | `invite-qualify.js` |
| `invite_reward_credit_total` | `reason`, `status` | ledger post path |
| `invite_tier_fire_total` | `tier` (`3`/`5`/`10`) | tier claim |
| `invite_outbox_pending` / `_dead` | `type` | `invite-outbox.js` |
| `invite_risk_block_total` | `reason` | `invite-risk.js` |
| `invite_budget_fuse_trips` | — | budget fuse |
| `invite_hit_card_grant_attempts` | `allowed` | **must stay 0** while D3 off |
| `invite_daily_cap_blocks` | — | daily success cap |
| `invite_refund_freeze_total` | `cause` | `freezeQualificationOnRefund` |

---

## 3. Alerts

| Alert | Condition | Severity | Action |
|-------|-----------|----------|--------|
| **A-dead-letter** | `invite_outbox_dead` > 0 for 10 min | P2 | Drain / replay; do not re-credit without idempotency check |
| **A-credit-fail** | reward `failed` rate > 5% / 15 min | P1 | Check New API admin token; keep settle intact; summary may show syncing |
| **A-qualify-lag** | settle→qualify P99 > 60 s | P1 | Outbox scanner / file lock |
| **A-risk-spike** | risk blocks > 3× 24h baseline / 15 min | P2 | Review enum / fingerprint abuse |
| **A-tier-burst** | > 1 unique inviter fires ≥2 different tiers in 5 min *and* success_count jump anomalous | P2 | Possible race / clock skew — freeze payout if budget fuse also trips |
| **A-budget-fuse** | fuse open | P1 | Auto pause payouts (`rewardsEnabled` path); payments continue |
| **A-hit-card-resurrect** | any new `invite-card:*` grant while `hitCardEnabled≠true` | **P0** | Kill grant path; Kyle review |
| **A-reconcile-diff** | T+1 paid×qual×ledger×tier mismatch > 0 | P2 | Admin compensate / freeze; no silent auto-fix Phase 1 |
| **A-summary-slo** | summary P99 > 500 ms / 10 min | P3 | Store/IO; cache later |

---

## 4. Feature flags (ops)

| Flag | Default (RC overlay) | Rollback use |
|------|----------------------|--------------|
| `rewardsEnabled` | `true` | **Primary kill switch** — stop new posts; keep events |
| `hitCardEnabled` | **`false` (forced)** | Must remain false; Agent1/Kyle lock |
| `inviteLadderUiEnabled` | `true` | Hide console ladder UI without touching ledger |
| `grayscalePercent` | `100` | Canary % of sessions/users (Agent4 hook) |
| `dailySuccessCapPerInviter` | `5` | Abuse brake |
| `organicFirstTopupBonusEnabled` | `true` | Independent of ladder |

---

## 5. Dashboards (minimal)

1. **Invite health:** S1–S3 gauges + outbox pending/dead + credit fail rate  
2. **Growth:** success_count increments / day, tier fires, bind funnel  
3. **Abuse:** risk blocks by reason, enum 429s, daily cap hits, budget fuse  

No production dashboard cutover until Kyle OK.
