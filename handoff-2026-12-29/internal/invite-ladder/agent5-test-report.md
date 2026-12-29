---
cursor:
  subagentId: "bc-ddfa5063-3a1f-5a73-bf26-6d976c5328cd"
---

# Agent5 test report — Invite ladder quality (API-204)

**Agent:** bc-ddfa5063-3a1f-5a73-bf26-6d976c5328cd  
**When:** 2026-11-28 13:45 Asia/Taipei  
**Inputs:** Agents 2/3/4 DONE/usable; contracts frozen at `docs/invite-ladder/FREEZE.md`  
**Pen-test:** Deferred to Agents 6∥7 (spawning)

## Environment

- Store overlay only (`internal/opcpay-sidecar`, `internal/cachedeep-web` / `frontend-template`)
- Smokes used temp `CD_PAY_DATA_DIR`
- **No VPS deploy**

## Commands

| Command | Exit | Notes |
|---------|------|-------|
| `node scripts/smoke-invite-ladder.mjs` | 0 | `SMOKE_OK` — cross-30, dual+5, idempotent, tier3, hit-card OFF, refund freeze anti-hole |
| `node scripts/smoke-invite-ladder-agent3.mjs` | 0 | bind window, self-invite, FEIYU≠relation, pollution, summary 4 fields, budget fuse |
| `sha256sum` vs FREEZE.md | match | all 6 frozen files |

## Acceptance mapping

| ID | Result | Evidence |
|----|--------|----------|
| A1–A4, A6–A8 | PASS | Agent3 smoke |
| A5 | N/A / design | late register bind rejected by window |
| B1 | PASS | Agent2 smoke |
| B2 | PARTIAL | helpers: 20 does not cross; full 20+10 path not dedicated case |
| B3–B4, B6–B10 | NOT RUN / design | code paths exist; not all smoked |
| B5 | PASS | FEIYU≠relation |
| C1, C4 | PASS | tier3 + anti-hole |
| C2, C3, C5 | **GAP** | no smoke |
| C6 | PASS | Agent3 max tier remaining 0 |
| D1 | PASS | idempotent qualify |
| D2–D5 | **GAP** | |
| E1–E4 | PASS | Phase-1 freeze + manual clawback code |
| F1–F2 | PASS | |
| F3 | PASS (static) | Invite HTML: no card rack |
| G1–G3 | PASS | metadata + flags |
| H1, H3, H5 | PASS | smoke + HTML/JS audit |
| H2, H4 | PARTIAL | sync_state enum smoked; IDOR → 6/7 |
| I1–I4 | PARTIAL | self/email/budget; enum/rate/cap → 6/7 + config |
| J1–J4 | PARTIAL | flags present; fail-inject not run |
| K1–K3 | PASS (design+smoke FEIYU) | |
| L1–L3 | **NOT RUN** | |

## Kyle locks

1. Bind after first top-up → rejected — **PASS**  
2. No new `invite-card` — **PASS**  
3. Never expire + non-transferable — **PASS** (metadata/config)

## Docs published

- `docs/invite-ladder/slo-alerts.md`
- `docs/invite-ladder/recon.md`
- `docs/invite-ladder/e2e.md`
- `docs/invite-ladder/release-candidate.md`

## Verdict

**CONDITIONAL GREEN** for overlay RC. **No ship** without Kyle OK. Recommend waiting Agents 6∥7 + closing C2/C3/C5/L gaps or explicit waivers.
