# Invite Ladder — E2E / Acceptance Results

**Owner:** Agent5 (API-204) · **Updated:** 2026-11-28 13:45 Asia/Taipei  
**Oracle:** [`acceptance.md`](./acceptance.md)  
**Environment:** Local store overlay (`CD_PAY_DATA_DIR` temp) — **not** production VPS  
**Detail report:** [`../../internal/invite-ladder/agent5-test-report.md`](../../internal/invite-ladder/agent5-test-report.md)

---

## Commands re-run (Agent5)

```text
cd internal/opcpay-sidecar
node scripts/smoke-invite-ladder.mjs          → SMOKE_OK (exit 0)
node scripts/smoke-invite-ladder-agent3.mjs   → All Agent3 smokes passed (exit 0)
```

Freeze artifact SHA-256: **all six files match** `FREEZE.md`.

---

## Matrix (summary)

| Suite | Result | Coverage source |
|-------|--------|-----------------|
| A Bind window | **PASS** (A1–A4, A6–A8 sampled) | Agent3 smoke |
| B Qualify ≥30 | **PASS** (B1, partial B2 threshold helpers, B5 FEIYU) | Agent2+3 smoke |
| C Tiers | **PARTIAL** — C1/C4 PASS; **C2/C3/C5 not smoked** | Agent2 smoke (tier3 only) |
| D Idempotency | **PASS** D1; D2–D5 not fully smoked | Agent2 smoke |
| E Refund freeze | **PASS** E1–E4 Phase-1 freeze path | Agent2 smoke |
| F Hit card OFF | **PASS** F1–F2; F3 UI static PASS (no rack in Invite HTML) | Smoke + HTML audit |
| G Reward props | **PASS** flags/metadata | Smoke + static |
| H Console summary | **PASS** H1/H3/H5 static+smoke; H2 IDOR → Agents 6/7 | Smoke + FE |
| I Anti-abuse | **PARTIAL** — self/email/budget in smoke; enum/rate → 6/7 | Agent3 smoke |
| J Flags / fallback | **PARTIAL** — hitCard/program flags PASS; outbox fail inject not run | Config + code |
| K Migration | **PASS** design (no backfill; FEIYU≠relation) | Smoke + contracts |
| L Admin | **NOT RUN** | Gap |

**Overall gate:** **CONDITIONAL GREEN** for overlay RC — blockers listed in release-candidate.md must clear or Kyle-waive before prod ship.

---

## Console E2E (static)

Invite section (`frontend-template` / `cachedeep-web` out):

- Exactly three slots: 已成功人數 / 下一階還差幾人 / 複製邀請連結  
- Statuses: loading, syncing, error+retry, empty link, copy path present  
- No friend list, earnings bar, hit-card rack, rank, or poster in Invite panel  

Browser VNC proof deferred (overlay-only gate; no VPS).
