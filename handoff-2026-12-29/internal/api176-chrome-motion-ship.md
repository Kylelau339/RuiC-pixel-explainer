---
cursor:
  subagentId: "bc-e865c32e-5789-5d5d-84ec-0aefc68ebf00"
---

# Ship: API-176 — Chrome smooth motion

Updated: 2026-11-27 (Asia/Taipei) · **COMPLETE** (extension motion on shared `--volt-*` / `--ease*` with API-175 OD paper)

## Goal

Add **2–3 intentional** motions to DeepSelect Chrome MV3 UX (open popup, chip appear, stream typing) matching site feel — not noisy. Prefer CSS transitions/WAAPI; respect `prefers-reduced-motion`. Coordinate CSS vars with API-175.

## Motions shipped

| Beat | Where | Mechanism |
|------|--------|-----------|
| **1 · Popup open** | `popup.css` `.shell` | `shell-in` via `--motion-open` + `--ease-spring` (soft rise, light scale) |
| **2 · Chip appear** | `content.js` `.cd-bar` (+ popup `.attach-chip`) | opacity/transform transition `--motion-chip`; double-rAF enter so transition paints |
| **3 · Stream typing** | popup `.stream-cursor` + content `.cd-cursor` | soft caret breathe `--motion-stream`; popup WAAPI scale nudge on token growth; `.is-streaming` border tint |

## Shared tokens (API-175 align)

Comment + vars in `popup.css` and `content.js` SHADOW_CSS:

- `--volt-*`, `--ease`, `--ease-spring`
- `--motion-open` / `--motion-chip` / `--motion-stream`

API-175 OD paper (`#efe7d2` / coral) overlaid on the same `--volt-*` aliases — motion durations unchanged.

## Reduced motion

`@media (prefers-reduced-motion: reduce)` in popup + shadow CSS: zero decorative animations/transitions; caret stays solid. WAAPI pulse skipped when MQ matches.

## Proof media

| File | Path |
|------|------|
| Board still | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/api176-motion-board.png` |
| Stream caret crop | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/api176-stream-caret.png` |
| Demo video | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/api176-motion-demo.mp4` |
| Proof HTML | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/_proof-api176-motion.html` |

Video review: popup open + chip fade/rise + lime caret typing all visible; calm (not bouncy). Loop restart in the proof page is intentional demo cycling (not product bug).

## Zip

| Item | Path |
|------|------|
| Source | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` |
| Flat zip | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/cachedeep-chrome-selection-ai.zip` |
| Artifacts copy | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/artifacts/cachedeep-chrome-selection-ai.zip` |

Manifest at zip root; version follows concurrent API-175/177/178 line (`0.6.x`). README notes Smooth motion (API-176).

## Files touched

- `internal/chrome-selection-ai/popup.css` — shared tokens comment, `--motion-*`, shell/chip/stream keyframes, reduced-motion
- `internal/chrome-selection-ai/popup.js` — `is-streaming`, WAAPI caret pulse, reduced-motion gate
- `internal/chrome-selection-ai/content.js` — shared motion vars on chip/card/caret; double-rAF enter; reduced-motion
- `internal/chrome-selection-ai/README.md` — API-176 bullet (under v0.6.x)
- media proofs + zip rebuild

## Note for API-175

Do not replace `--ease` / `--ease-spring` / `--motion-*`; map OD paper colors onto `--volt-*` (already done on current tree).
