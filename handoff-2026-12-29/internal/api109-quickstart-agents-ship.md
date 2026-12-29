---
cursor:
  subagentId: "bc-6d3c3557-426c-52d4-b11b-c9f2afe12fc3"
---

# Ship: API-109 — Console `#quick` / docs quickstart UX + agent guides

Updated: 2026-11-18 (UTC) · **COMPLETE** (incl. WorkBuddy rename + real icons)

## Goal

1. Larger/bolder copyable blocks + one-click **複製** (toast「已複製」) on console `#quick` and docs quickstart.
2. Agent teaching guides: **OpenCode** + **WorkBuddy** (adapted from MiMo CodeBuddy/OpenCode templates; CacheDeep Base URL / `deepseek-v4.1-flash` / placeholder `sk-…`).
3. Keep existing dsh / annotated quickstart; extend only.

## User correction applied

| Item | Result |
|------|--------|
| Product label | **WorkBuddy** everywhere in UI/i18n/docs headers (not CodeBuddy) |
| CLI / package paths | Still `codebuddy` / `@tencent-ai/codebuddy-code` / `~/.codebuddy/` (real install surface) + note in docs |
| Card icons | Real logos — no `OC` / `CB` letter badges |

## Shipped

### Copy UX

- `volt/copy-blocks.js` — clipboard + fixed toast「已複製」
- Console `#quick`: Base URL / Model / snippet / install / JSON blocks with **複製**
- Docs: dsh, OpenCode, WorkBuddy, Base URL, curl/python/js samples wrapped as copy blocks
- Typography: larger + bolder mono inside `.cd-copy-block` / `.cd-copy-row_val`

### Agent guides

| Surface | OpenCode | WorkBuddy |
|---------|----------|-----------|
| Console `#quick` chooser | 4th-grid card + path | card + path |
| Docs tabs | `#opencode` | `#workbuddy` |
| Config | `opencode.json` → `https://api.cachedeep.com/v1` | `models.json` → `…/v1/chat/completions` |
| Public model | `deepseek-v4.1-flash` only | same |

### Icons / media

| File | Role |
|------|------|
| `media/docs/opencode-logo.png` (+ `.svg`) | OpenCode card icon (official favicon raster) |
| `media/docs/workbuddy-logo.png` (+ `.svg`) | WorkBuddy card icon |
| `media/docs/opencode-config.png` / `opencode-cli.png` | Instructional shots |
| `media/docs/workbuddy-models.png` / `workbuddy-cli.png` | Instructional shots |

### Deploy (FE stamp race-safe)

| Item | Value |
|------|-------|
| Mounted stamp | `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` |
| Method | Delta tar sync **into mounted stamp** + **`caddy reload` only** |
| After file count | 234 (was 223 → 228 → 234) |
| Cache bust | `?v=api109-02` |

## Smoke

| Check | Result |
|-------|--------|
| Live `/console/` | `WorkBuddy`, `opencode-logo.png`, `workbuddy-logo.png`; no `cd-quick-choice_mark` |
| Live `/docs/#workbuddy` | section + copy buttons |
| Assets 200 | logos + instructional PNGs |
| Chooser screenshot | real icons + WorkBuddy title |

## Screenshots (absolute)

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api109-quick-chooser.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api109-quick-opencode.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api109-quick-workbuddy.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/api109-docs-opencode.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/api109-docs-workbuddy.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/api109-docs-copy-toast.png`

## Source paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/docs.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/copy-blocks.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/docs.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/dictionaries.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/dsh-quickstart.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api109-quickstart-agents-ship.md`

## Out of scope

- API-108 shared promo codes (sibling)
- Plan file edits
- Empty stamp / force-recreate
