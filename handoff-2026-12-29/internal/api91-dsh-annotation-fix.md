---
cursor:
  subagentId: "bc-3997bd27-2c07-5042-969c-bd7aec523a0a"
---

# API-91 follow-up — fix red-box positions + rebase on api92b

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Stamp

| Item | Value |
|------|-------|
| Live | **`frontend-next-20261117-094724-api91fix`** |
| Base | Rebased from **`frontend-next-20261117-093508-api92b`** (kept `paintLive` / quiet `withUser` / stagger) |
| Method | Full FE tree cutover via `deploy-vps.sh` (media overlay on api92b; not partial volt) |
| Cache-bust | `?v=api91fix-02` on dsh PNG `<img>` srcs |

## Fixes

| Shot | Change |
|------|--------|
| Console keys | Tight box on lime「建立令牌」(141–248×649–702); tight「複製」(890–958×299–336); tight `sk-…` string |
| dsh provider | Regenerated mock to match real 简 UI (tabs 第三方/自定义; API 地址; API 协议 = OpenAI Chat Completions); CSS-anchored red marks on fields |
| Values | Updated labels to 简 field names |

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-console-create-key.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-dsh-provider.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-values.png`
- Mirrored: `internal/frontend-template/media/docs/`
- Refs used: `internal/api91-refs/{wrong-dsh-provider,wrong-console-keys,real-dsh-ui-ref}.png`

## Smoke

| Check | Result |
|-------|--------|
| Live stamp | `…-api91fix` |
| `paintLive` in live `console-app.js` | present (2) |
| PNG HTTP 200 | console 113636 · provider 93254 · values 28794 |
| Docs img bust | `?v=api91fix-02` |
| Secrets | masked password / `sk-…` only |
