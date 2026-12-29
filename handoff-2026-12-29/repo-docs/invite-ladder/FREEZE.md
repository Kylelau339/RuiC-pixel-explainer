# CONTRACT FREEZE — API-200 / Agent1

**frozen_at:** 2026-11-28 13:28 Asia/Taipei  
**verified_by:** Orchestrator API-199 · bc-236dc51b-5789-5aee-bae6-42ee576bec23  
**canonical_dir:** `docs/invite-ladder/`  
**status:** `contracts_frozen: true` · `openapi_stable: true`

## Kyle locks echoed

| Lock | Value | Verified in |
|------|-------|-------------|
| D1 Bind | Before first paid top-up | `rules.md` §0/§2, OpenAPI bind, acceptance A4 |
| D2 Rewards | Never expire · non-transferable | `rules.md` §0, `idempotency.md` §6, acceptance G1–G3 |
| D3 Hit card | OFF from zero — no new `invite-card:*` | `rules.md` §0/§7, `ddl.sql` `hit_card_enabled DEFAULT FALSE`, acceptance F1–F3, idempotency retired key |

## Frozen artifact set (SHA-256)

| File | sha256 |
|------|--------|
| `rules.md` | `28ee69131ffc0e5ef29bcd6f1ea028b9f41f96b4893c8a242759f7f56f233bfd` |
| `openapi.yaml` | `f4cd11e70a64ff2a40e5cd5e1147a6fa725e6b842a41ee0762d89092fccc7f81` |
| `ddl.sql` | `bd10f1bdc4f2288ab1e417f6e043e2df3e061973b915f53db70fc1cde19e1f83` |
| `events.md` | `5f87c5df3da2e7e7e93f2d1d96df018d53438b561bba7a4904bc400563cccc8b` |
| `acceptance.md` | `6ab1e23ad80050d90f7ef9fda39fc1e131a6929ed006612fccfde1d646537beb` |
| `idempotency.md` | `bd305aac690bac42554f8c27049cd6c4eb757613bc55f31df1450b8e6ae35e98` |

## Gate checklist (orchestrator)

- [x] Rules 1–6 + derived keys
- [x] OpenAPI: summary / bind / program / admin compensate
- [x] DDL entities incl. program `hit_card_enabled=false`
- [x] Acceptance: bind-after-paid, no hit-card, tiers, idempotency, FEIYU/welcome exclusions
- [x] Summary fields only: success_count, next_tier_remaining, invite_link, sync_state

## Unblock

- Agents **2 ∥ 3** — proceed (WIP max 2 implementers + Agent4)
- Agent **4** — `openapi_stable` → proceed
- Agent **5** — still waits Agents 2–4 ready

Patch trains to frozen files require orchestrator + Kyle if locks change.
