# Kyle locks (API-198) — authoritative overrides

**Frozen:** 2026-11-28 13:24 Asia/Taipei  
**Source:** Kyle via orchestrator (API-199) — overrides plan §13 suggested defaults where they differ.

| ID | Lock | Value |
|----|------|-------|
| **D1** | Bind window | **Before first top-up allowed** (may bind after register until first paid top-up settles; after first top-up → bind refused) |
| **D2** | Reward Deep | **Never expire** + **non-transferable** |
| **D3** | Hit free-card | **TURN OFF new grants from zero** — `hitCardEnabled=false`; no new `invite-card:*` from any threshold; no hacker/parallel grant path; existing cards (if any) keep lifecycle only |

### Implied optional confirmations (orchestrator default unless Kyle overrides)

- Organic first-topup +10 (≥50) **retained**, independent of invite ladder.
- **No** historical success-count backfill.
- Phase 1 refund: **freeze + human**, no automatic New API clawback.
- Single-day success invite cap: **5** (suggested; Agent1 must encode as config knob).
- `FEIYU6767` does **not** create `inviter_id` / does **not** count as success.

Agents must treat this file as higher priority than plan “建議預設” for D1–D3.
