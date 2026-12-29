# Invite Ladder — Recon (pre–pen-test)

**Owner:** Agent5 (API-204) · **Updated:** 2026-11-28 13:45 Asia/Taipei  
**Scope:** Store-overlay static + smoke recon against frozen contracts.  
**Pen-test:** Agents **6 ∥ 7** own adversarial 防滲透 (spawning now). This file is **not** a pen-test report.

---

## 1. Surface inventory

| Surface | Path / module | Notes |
|---------|---------------|-------|
| Summary | `GET /api/pay/invite/summary` · `lib/invite-ladder.js` | Returns only `ok` + four business fields |
| Summary retry | `POST /api/pay/invite/summary/retry` | Agent4 outbox nudge |
| Bind | `POST /api/pay/invite/bind` | D1 window, risk, enum cooldown |
| Qualify / ledger | `lib/invite-qualify.js` via `settlePaid` | ≥30 dual +5, tiers, refund freeze |
| Hit card | `lib/free-cards.js` | New grants no-op unless `hitCardEnabled===true` |
| Program | `lib/invite-program.js` + `internal/config/invite-program.json` | Forces `hitCardEnabled=false` on write |
| Outbox | `lib/invite-outbox.js` | sync_state + admin outbox |
| Console Invite | `console.html` 3 slots · `renderInvitePanel()` | No friend list / rack / rank in Invite section |
| Risk | `lib/invite-risk.js` | Self, email, IP/device, pay fingerprint, budget fuse |

Canonical contracts: this directory (`FREEZE.md`).

---

## 2. Kyle locks — recon evidence

| Lock | Evidence | Verdict |
|------|----------|---------|
| **D1** Bind before first paid | Smoke A3: bind after paid → `INVITE_BIND_WINDOW_CLOSED`; code path in `invite-ladder.js` | **PASS** (smoke) |
| **D2** Never expire / non-transfer | Ledger metadata `expires: null`, `transferable: false`; program flags | **PASS** (static + smoke flags) |
| **D3** No new hit-card | `hitCardEnabled !== true` short-circuit; program write forces false; smoke `INVITE_HIT_CARD_DISABLED` | **PASS** (smoke) |

---

## 3. Findings (recon-level)

| ID | Severity | Finding | Follow-up |
|----|----------|---------|-----------|
| R-01 | Info | Freeze SHA-256 set still matches `FREEZE.md` | Keep; patch train needs orchestrator |
| R-02 | Low | `console-app.js` still merges `invitees` / `freeCards` for other state paths; Invite **panel HTML** has no rack/list | Agents 6/7: confirm no residual DOM / network leak of invitee list on Invite tab |
| R-03 | Low | Agent2 smoke covers tier **3** only — not 5/10 fire | Extend smoke or E2E waiver before prod |
| R-04 | Med | Concurrent double-qualify (acceptance C5) not exercised in smoke | Chaos / Agent5 gap; 6/7 may race-test |
| R-05 | Med | Admin compensate RBAC (L1–L3) not verified in this gate | Block prod if Admin compensate ships without tests |
| R-06 | Info | Refund freeze helper present; live OPCPay/Stripe refund listener wiring is Phase-1 design (`agent2-refund-freeze.md`) | Wire before claiming refund E2E in prod |
| R-07 | Info | Residual legacy keys (`invitee_first_topup`) must stay off dual-path (acceptance K2) | Confirm settle no longer calls old invitee grant |

---

## 4. Attack surface handoff (for Agents 6∥7)

Priority probes (do not start destructive VPS tests without Kyle OK):

1. Summary IDOR / `user_id` query pollution  
2. Bind body pollution (amounts, forged invite params, open redirect host)  
3. Code enumeration timing + rate limit  
4. Self-invite via email normalize / payment fingerprint  
5. Client “claim reward” / ledger POST if any route exposed  
6. Hit-card resurrection after settle ≥30 and ≥50  
7. Summary response extra fields (invitees, cards, ledger)

Report targets: `docs/invite-ladder/redteam-api.md` (Agent6) + abuse/enum doc (Agent7).
