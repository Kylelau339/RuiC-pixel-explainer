---
cursor:
  subagentId: "bc-3997bd27-2c07-5042-969c-bd7aec523a0a"
---

# API-91 — dsh logo on 快速開始 chooser

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Stamp

| Item | Value |
|------|-------|
| Live | **`frontend-next-20261117-095554-api91logo`** |
| `paintLive` | retained (2) |
| Paths | 一般開始 \| dsh 開始 still split |

## Logo

Official DeepSeek Harness fish mark from upstream:

- Source: `https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/public/favicon.svg`
- Served: `/media/docs/dsh-logo.svg` (fill `#4D6BFE` for light console)
- Also: `dsh-logo-black.svg`, `dsh-logo-192.png`

## UI

`cd-quick-choice--dsh` shows `<img class="cd-quick-choice_logo" src="/media/docs/dsh-logo.svg?v=api91fix-04">` beside title/hint.

## Proof

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-chooser.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/artifacts/media/console/quickstart-chooser-with-dsh-logo.png`
- Kyle no-logo ref: `internal/api91-refs/quickstart-chooser-no-logo.png`

## Smoke

| Check | Result |
|-------|--------|
| Live logo URL | HTTP 200 |
| Console HTML | `cd-quick-choice--dsh` + `dsh-logo.svg?v=api91fix-04` |
| Split + paintLive | kept |
