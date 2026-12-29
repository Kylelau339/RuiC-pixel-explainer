---
cursor:
  subagentId: "bc-2e04e7ba-e5e1-5163-8552-4612edf25f3d"
---

# Ship: API-175 — Chrome OD paper redesign

Updated: 2026-11-27 (Asia/Taipei) · **COMPLETE** · extension **v0.6.4**

## Goal

Match live CacheDeep OpenDesign paper design on the Chrome 划词助手: warm `#efe7d2` / site tokens, coral accent, Inter Tight / Playfair / Noto — no purple AI look. Visual-only for popup / sidepanel / chip CSS+HTML; preserve sibling motion / stream / anti-abuse / polish work on shared files.

## Delivered

| Item | Path / detail |
|------|----------------|
| Source | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` (**v0.6.4**) |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` (+ `artifacts/` copy); `manifest.json` at zip root |
| Ship note | this file |
| Proofs | `media/extension/api175-*` |

### Visual

- **Tokens:** `--paper #efe7d2`, `--coral #ed6f5c`, ink/line/bone/mustard; `--volt-*` aliases kept for API-176 motion hooks (`--motion-open/chip/stream`, `--ease*`).
- **Typography:** Inter Tight / Inter / Playfair Display / Noto Serif TC / JetBrains Mono via Google Fonts + CSP allowlist on extension pages.
- **Brand:** circular italic **C** mark (`.brand-mark`); DeepSelect name hero-level in popup/sidepanel header.
- **Surfaces:** paper gradient + soft coral/mustard washes; coral primary pills; light default theme (dark = warm ink night, not lime/purple).
- **In-page chip/card:** SHADOW_CSS paper/coral; result foot buttons coral-washed; no lime `#c4f041`.
- **options.html** residual redirect page restyled to same paper language.
- **No NTP / homepage / search hijack** (manifest unchanged aside from version + CSP fonts).

### Merge with siblings

- **API-176** motion tokens / animations / `prefers-reduced-motion` kept; OD overlays color only.
- **API-177 / 178 / 179** JS (`security.js`, stream retry, polish) left intact; zip includes current shared tree.
- Version ladder: siblings → 0.6.3; this ship stamps **0.6.4** for OD visual.

## Proof screenshots

| Shot | Path |
|------|------|
| Real popup idle | `media/extension/api175-popup-idle.png` |
| Real sidepanel chat | `media/extension/api175-sidepanel.png` |
| Mock home (filled trial) | `media/extension/api175-popup-home-mock.png` |
| Mock chat | `media/extension/api175-popup-chat.png` |
| Selection chip + result | `media/extension/api175-selection-chip.png` |
| Translate lang menu | `media/extension/api175-translate-lang.png` |
| Full proof board | `media/extension/api175-proof-full.png` |
| Proof HTML | `media/extension/_proof-api175-od.html` |

## Kyle load

1. `chrome://extensions` → 开发者模式 → 加载已解压目录，或解压 flat zip（根须有 `manifest.json`）。
2. Toolbar popup should show warm paper + coral tabs; selection chip same language.
3. 设置 → 外观仍可切深色（ink night）／跟随系统。

## Non-goals / leftover

- Chrome Web Store upload.
- Behavior changes (stream, bind, anti-abuse) — owned by siblings.
- Did not open a GitHub PR: extension lives in Project store, not `RuiC-pixel-explainer` repo.
