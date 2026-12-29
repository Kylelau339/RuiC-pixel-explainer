# Invite Ladder — Release Candidate Pack

**RC id:** `invite-ladder-rc1`  
**Updated:** 2026-11-28 13:45 Asia/Taipei · Agent5 API-204  
**Status:** **RC READY FOR KYLE REVIEW — DO NOT SHIP** until Kyle OK  
**Canonical contracts:** this directory (`FREEZE.md`)

---

## 1. What is in the RC (store overlay)

| Layer | Agents | Artifacts |
|-------|--------|-----------|
| Contracts | 1 | `rules.md`, `openapi.yaml`, `ddl.sql`, `events.md`, `acceptance.md`, `idempotency.md`, `FREEZE.md` |
| Pay + ledger | 2 | `lib/invite-qualify.js`, settle overlay, hit-card OFF, smoke |
| Invite + risk | 3 | summary/bind, risk, high-entropy codes, smoke |
| Console + infra | 4 | 3-slot Invite UI, outbox/retry, flags, FE port |
| Quality | 5 | [`slo-alerts.md`](./slo-alerts.md), [`recon.md`](./recon.md), [`e2e.md`](./e2e.md), this file |
| 防滲透 | 6 ∥ 7 | Spawning — reports TBD under this dir |

Kyle locks: [`../../internal/invite-ladder/kyle-locks.md`](../../internal/invite-ladder/kyle-locks.md)

---

## 2. Gray + rollback handbook

### 2.1 Gray

1. Keep `hitCardEnabled=false` (forced).  
2. Start with `grayscalePercent` low (e.g. 5–10) if FE supports session bucketing; overlay default is currently `100` — **lower before first prod cohort**.  
3. Optionally set `inviteLadderUiEnabled=true` only for gray users; others keep prior UX or disabled message.  
4. Watch S1–S3 + A-credit-fail + A-hit-card-resurrect for ≥1 soak window.

### 2.2 Soft rollback (preferred)

```text
rewardsEnabled = false
```

- Stops **new** reward posts; qualification/events may still record per J1.  
- Console may show syncing / disabled — **must not** expand ledger.  
- Outbox drains safely after re-enable via idempotency keys.  
- **Does not** delete relations or events.

### 2.3 UI-only rollback

```text
inviteLadderUiEnabled = false
```

Hides ladder UI; backend can remain for ops soak.

### 2.4 Hard stop

- Disable invite routes at Caddy / feature gate (ops).  
- Do **not** re-enable `hitCardEnabled` without Kyle lock change.  
- No automatic New API clawback in Phase 1 — use freeze + manual (`INVITE_CLAWBACK_MANUAL`).

### 2.5 Rollback drill (pre-prod)

| Step | Expect |
|------|--------|
| Flip `rewardsEnabled=false` mid-smoke qualify | No new `posted` credits; settle still OK |
| Re-enable | Pending outbox completes once; no double keys |
| Confirm no `invite-card:*` | Grant path still no-op |

---

## 3. Ship checklist (Kyle)

- [ ] Agents 6∥7 pen-test reports reviewed (or Kyle waiver)  
- [ ] Gaps closed or waived: tier 5/10 smoke, concurrency C5, Admin L1–L3, live refund listener  
- [ ] `grayscalePercent` set for first cohort  
- [ ] Monitoring/alerts wired or accepted as follow-up  
- [ ] VPS overlay deploy plan (sidecar + FE) reviewed  
- [ ] **Kyle explicit OK to ship**  

Until then: **overlay RC only — no production deploy from Agent5.**

---

## 4. Known gaps (block or waive)

| Gap | Risk | Suggestion |
|-----|------|------------|
| Tier 5/10 not smoked | Medium | Add smoke before prod |
| C5 concurrent tier race | Medium | Chaos or unit lock test |
| Admin compensate untested | Medium | Hold Admin compensate or test |
| Refund listener not live-wired | Medium | Wire before promising refund E2E |
| Pen-test in flight (6∥7) | High for public ship | Wait for green / waiver |
| No VPS proof | Expected this gate | Deploy only after Kyle OK |

---

## 5. Verdict

**RC1 packaging complete.** Quality gate: **conditional green** on overlay smokes + static UI audit.  
**Production ship: BLOCKED pending Kyle OK** (+ recommended 6∥7 + gap disposition).
