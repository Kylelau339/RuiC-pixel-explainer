---
cursor:
  subagentId: "bc-20bab375-528e-5131-acf3-3d910a3c4bd6"
---

# API-225 — OD $14 plan margin (worker note)

Deliverable: [`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-14-plan-margin.md`](/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-14-plan-margin.md)

## Verdict

**Losing money right now.** Cash ≈ ¥19.8 lifetime; OD #1 Coding **0%** + PAYG **~$9.53**; dual channels imply ≥$14–$28/mo seats; free-window + hit-free burned large face for near-zero billed Deep.

## Kyle correction (2026-11-29)

**`$160` = full-month Flash official-face capacity** for the $14 plan — **not** a 7-day window. Memo recalculated: COGS **$14÷$160 = $0.0875 / $1 face**; peak-miss sell headroom **800 Deep/mo**; cash break-even still **≥140 paid Deep/seat**.

## Method

- Live pricing / site-config / VPS SQLite consume + orders (read-only SSH).
- OD model-credits (Flash 0.5× / Eco 0.27×, $74/7d pacing) as burn rules; ops pack Flash **$160/mo** + eco **$290/mo** + shared **+$20**.

## No PR

Analysis only; no prod config changes; protect list respected in customer aggregates.
