# Invite Ladder — Fraud Controls QA (defensive acceptance)

**Status:** DONE (API-206 · Agent7)  
**When:** 2026-11-28 13:50 Asia/Taipei  
**Framing:** Defensive product QA / acceptance against frozen contracts — store overlay only. No production deploy, no third-party systems, no destructive probes.  
**Authority:** [`acceptance.md`](./acceptance.md) (A6, B1–B2, D1–D2, I1–I4), [`rules.md`](./rules.md) (§2 self-invite, §5 qualify, §7 flags), [`idempotency.md`](./idempotency.md)  
**Overlay under test:** `internal/opcpay-sidecar/lib/{invite-risk,invite-ladder,invite-qualify,invite-ladder-store}.js`  
**Harness:** `internal/opcpay-sidecar/scripts/fraud-controls-qa-agent7.mjs` (+ Agent2/3 smokes)

---

## Verdict

**Conditional PASS** for Phase-1 fraud controls on the store overlay.

| Gate | Result |
|------|--------|
| Self-invite (same uid / canonical email) | **PASS** |
| Circular / mutual invite graphs | **GAP** (not implemented) |
| Device / IP / payment-graph limits | **PASS** (score → delay/deny as coded) |
| Qualify/settle replay → no double-credit | **PASS** |
| Budget fuse + daily success cap | **PASS** (present; trips safely) |
| First top-up &lt;30 never qualifies; ≥30 once | **PASS** |

**FAIL count:** 0 · **GAP count:** 2 (mutual + 3-cycle graphs) · Harness: **18 PASS / 2 GAP / 0 FAIL**

---

## 1. Self-invite & circular graphs

### 1.1 Self-invite — PASS

| Case | Acceptance | Evidence | Verdict |
|------|------------|----------|---------|
| Bind own code (same New API uid) | A6 | `bindInvite` → `400` `INVITE_SELF_INVITE`; `evaluateBindRisk` deny `self_uid` | **PASS** |
| Same canonical email (Gmail normalize) | rules §2 | `a.b+x@gmail.com` vs `ab@gmail.com` → deny `same_canonical_email` score 80 | **PASS** |
| Ops signup code as relation | K3 / FEIYU | `FEIYU6767` → `INVITE_CODE_INVALID`; risk `ops_signup_code_not_relation` | **PASS** (Agent3 smoke) |

Code: `invite-ladder.js` self-uid short-circuit before relation write; `invite-risk.js` `evaluateBindRisk`.

### 1.2 Circular / mutual invite graphs — GAP

| Case | Expect (product anti-fraud intent) | Observed | Verdict |
|------|--------------------------------------|----------|---------|
| Mutual A↔B (A binds B’s code after B bound A) | Reject or risk-delay | Both binds `status=bound` | **GAP** |
| 3-node cycle A←B←C←A | Reject or delay | All three binds succeed | **GAP** |

Phase-1 risk scores **direct** self-pair signals (uid, email, shared pay fingerprint) but does **not** walk `invite_relation` for cycles. Documented for follow-up; not a silent regression of a coded rule — cycle detection was never implemented in the overlay.

---

## 2. Device / IP / payment-graph limits

Defaults (env-overridable): IP window 1h / max **5** binds; device window 24h / max **3**; harness used tighter caps (IP 3, device 2) for determinism.

| Case | Acceptance | Behavior | Verdict |
|------|------------|----------|---------|
| IP bind burst | api198 risk / I-class | `ip_bind_burst` (+50); often +`ip_inviter_cluster` → score ≥45 → **delay** (`INVITE_RISK_PENDING` / relation `pending_risk`) | **PASS** |
| Device bind burst | same | `device_bind_burst` (+60) → **delay** | **PASS** |
| Shared payment fingerprint inviter↔invitee | I3 | `pay_fingerprint_self_pair` (+90) → **deny** | **PASS** |
| Pay FP fan-out (≥3 other users) | risk notes | `pay_fingerprint_fanout` (+40) → review/delay band | **PASS** (static) |
| Rapid invalid code guesses | I1 | `noteBindFailure` ≥8 / 15m → `RATE_LIMITED` | **PASS** |

**Gaps / notes (incomplete vs full threat model, not FAIL vs freeze):**

- Graph edges recorded only when bind **succeeds** (`recordBindGraph` after `result.ok`) — failed high-risk attempts do not inflate IP/device counters (enum path uses separate `bind_failures`).
- No VPN/proxy/emulator/群控 classifiers in Phase 1 (called out in requirements; deferred).
- Score bands: ≥80 deny, ≥45 delay, ≥25 review — IP/device alone typically **delay**, not hard deny; qualify then waits for `active` (`pending_risk` blocks payout).

---

## 3. Replay of qualify / settle — no double-credit

| Case | Acceptance | Evidence | Verdict |
|------|------------|----------|---------|
| Duplicate settle on same invitee after ≥30 | D1 | Second `grantInviteLadderOnSettle` → `already=true`; single `qualifications[invitee]`; one ledger row each for `invite_success_inviter:` / `invite_success_invitee:` both `posted` | **PASS** |
| Natural qualify key | idempotency.md | `invite_qualify:<inviteeId>` status `completed` once | **PASS** |
| Later settle after already ≥30 | B2 / §5 | `crossesPaidThreshold` false when `paidBefore≥30`; no second pair of +5 | **PASS** |
| In-flight claim | D2 design | `claimIdempotency` + `in_flight` short-circuit in `grantLadderReward` (static + Agent2 smoke path) | **PASS** (logic present; full parallel chaos still Agent5 R-04) |

Payment main path is not blocked by invite ledger failures (`INVITE_CREDIT_FAILED` → ledger `failed`, key left retryable).

---

## 4. Budget / daily fuse

| Control | Spec | Implementation | Verdict |
|---------|------|----------------|---------|
| Reward budget fuse | events `INVITE_BUDGET_FUSE`; rules kill-switch companion | `checkBudgetFuse` day/week caps (default 500 / 2000 Deep); `addBudgetSpend`; `budget.fused` flag | **PASS — present** |
| Fuse safety | pause payout, keep payment | On fuse: `grantInviteLadderOnSettle` still writes `qualification` `qualified` with `payout_paused` + `pause_reason=INVITE_BUDGET_FUSE`; no dual +5 credits | **PASS** |
| Daily success cap | I4 / `dailySuccessCapPerInviter=5` | 6th same-UTC-day qualify → `INVITE_DAILY_CAP`; prior 5 kept; no row for 6th invitee | **PASS** |
| `rewardsEnabled=false` | J1 | Qual recorded; payout paused (Agent2 smoke) | **PASS** |

No gap on “absent fuse” — both budget fuse and daily success cap are coded and harness-verified.

---

## 5. Invitee first top-up threshold (≥30 once)

| Case | Acceptance | Evidence | Verdict |
|------|------------|----------|---------|
| Cumulative &lt;30 | B4-class / R1 | `crossesPaidThreshold(0→29)=false`; settle → `INVITE_NOT_ELIGIBLE` / `not_crossing`; no qualification | **PASS** |
| First cross ≥30 | B1 | `0→30` qualifies; inviter +5 + invitee +5 once | **PASS** |
| Already crossed | B2 | `30→60` does not re-cross; replay `already` | **PASS** |
| Non-paid credits | §1.1 | Excluded via `paidCumulativeDeep` / settle inputs (welcome, FEIYU, promo, ladder rewards) — contract + Agent2 path; not re-exercised here beyond FEIYU≠relation | **PASS** (static / prior smoke) |

---

## 6. Related acceptance quick-map

| ID | Topic | Agent7 result |
|----|-------|---------------|
| A6 | Self-invite | PASS |
| I1 | Rapid bind / enum | PASS |
| I3 | Payment fingerprint self-pair | PASS |
| I4 | Daily cap 5 | PASS |
| D1–D2 | Settle / qualify idempotency | PASS |
| B1–B2 | ≥30 once | PASS |
| F1 | Hit card OFF | PASS (Agent2/3 smoke) |
| — | Circular invite graph | **GAP** |

---

## 7. How to re-run (local overlay)

```bash
cd internal/opcpay-sidecar
node scripts/smoke-invite-ladder-agent3.mjs
node scripts/smoke-invite-ladder.mjs
node scripts/fraud-controls-qa-agent7.mjs
```

All three exit 0 on 2026-11-28 Asia/Taipei (fraud harness reports GAP inline without failing the process when FAIL=0).

---

## 8. Follow-ups (non-blocking for overlay freeze)

1. **Cycle detector** on bind: reject or `pending_risk` when new edge would close a path in `invite_relation` (mutual + N-cycle).  
2. Optional: record graph edges on **risk-deny** attempts for stronger IP/device clustering.  
3. Parallel double-qualify chaos (acceptance C5) remains Agent5 recon R-04 — logic guards exist; not load-tested here.
)
