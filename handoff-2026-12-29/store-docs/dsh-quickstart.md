---
title: DeepSeek Harness (dsh) → CacheDeep
updated: 2026-11-18
locales: zh-Hant · zh-Hans · en
---

# DeepSeek Harness（dsh）對接 CacheDeep

Annotated quickstart (Tencent-style steps + red-box screenshots). Live page: https://cachedeep.com/docs/#dsh · Console: https://cachedeep.com/console/#quick → 快速開始. Lang switch: 繁 / 简 / EN.

Also on the same docs / console quickstart surfaces:

| Guide | Docs | Console `#quick` |
|-------|------|------------------|
| OpenCode | https://cachedeep.com/docs/#opencode | OpenCode path |
| WorkBuddy | https://cachedeep.com/docs/#workbuddy | WorkBuddy path |

Copyable config/command blocks use larger bold mono + one-click **複製**（toast「已複製」）.

## Facts (locked)

| Field | Value |
|-------|-------|
| Base URL | `https://api.cachedeep.com/v1` |
| Model | `deepseek-v4.1-flash` |
| Auth | `Authorization: Bearer sk-…` from console |
| Protocol | `openai-completions` |

Do **not** append `/chat/completions` to Base URL — dsh adds it. **Exception:** WorkBuddy `models.json` `url` must be the full chat endpoint (`…/v1/chat/completions`).

## Screenshots

| File | Content |
|------|---------|
| [`media/docs/dsh-quickstart-console-create-key.png`](../media/docs/dsh-quickstart-console-create-key.png) | Console create key + copy sk-… |
| [`media/docs/dsh-quickstart-dsh-provider.png`](../media/docs/dsh-quickstart-dsh-provider.png) | dsh Custom model API form |
| [`media/docs/dsh-quickstart-values.png`](../media/docs/dsh-quickstart-values.png) | Values cheat sheet |
| [`media/docs/opencode-config.png`](../media/docs/opencode-config.png) | OpenCode `opencode.json` fields |
| [`media/docs/opencode-cli.png`](../media/docs/opencode-cli.png) | OpenCode install / run |
| [`media/docs/workbuddy-models.png`](../media/docs/workbuddy-models.png) | WorkBuddy `models.json` fields |
| [`media/docs/workbuddy-cli.png`](../media/docs/workbuddy-cli.png) | WorkBuddy IDE / plugin / CLI |

## Steps (summary)

1. Console → API 金鑰 → create token → copy `sk-…` once.
2. `npm install -g @deepseek-ai/dsh` · `npx @deepseek-ai/dsh web --port 3080`.
3. Settings → Models → Custom model API → fill Base URL / `openai-completions` / sk-… / `deepseek-v4.1-flash` → Save.
4. Optional YAML under `$DSH_HOME/profiles/web/cordis.patch.yml` (both `llm-pi-ai` + `agent-default-model`).

### OpenCode (summary)

1. Install CLI (`curl …/opencode.ai/install` or `npm i -g opencode-ai`).
2. Write `~/.config/opencode/opencode.json` with CacheDeep provider (`baseURL` + `sk-…` + `deepseek-v4.1-flash`).
3. Run `opencode` → `/models`.

### WorkBuddy (summary)

1. Install IDE / VS Code「Tencent Cloud CodeBuddy」/ CLI `@tencent-ai/codebuddy-code`.
2. Write `~/.codebuddy/models.json` (`url` = full `/chat/completions`).
3. Run `workbuddy` → `/model` · `/status`.

## Source

- Template: `internal/frontend-template/{docs,console}.html` + `volt/dictionaries.js` + `volt/copy-blocks.js`
- Style ref (dsh): https://developer.cloud.tencent.com/article/2732777
- Agent templates adapted from MiMo OpenCode / WorkBuddy docs (CacheDeep Base URL / model / key only; no MiMo branding)
