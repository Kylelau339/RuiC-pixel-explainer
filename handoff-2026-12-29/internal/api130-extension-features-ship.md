---
cursor:
  subagentId: "bc-80b3061c-96b1-5823-b945-a31274451869"
---

# Ship: API-130 — Extension features 1–8

Updated: 2026-11-22 (UTC) · **COMPLETE** (extension **v0.4.0**)

## Zip

| Item | Path |
|------|------|
| Source | `internal/chrome-selection-ai/` (**v0.4.0**) |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` |
| Artifacts copy | `artifacts/cachedeep-chrome-selection-ai.zip` |
| Plan | `docs/chrome-extension-features-1-8.md` |
| Store draft | `internal/chrome-selection-ai/STORE_LISTING.md`（未上架） |

Also includes API-129 carry-overs: **compact chip**, **设置使用须知**, one-click translate, horizontal glyphs, copy + 继续问, theme, tab persist.

## Features

| # | Feature | Implementation |
|---|---------|----------------|
| 1 | Shortcuts | `manifest.commands` + `chrome.commands` + context menu; 设置 / 划词页说明。默认 Ctrl/⌘+Shift+**S/Y/E**（Y 避 Chrome 保留的 T） |
| 2 | 加入对话 | 结果卡「加入对话」→ `CD_ADD_TO_CHAT` → `chat:<pageUrl>` + 下次弹窗打开对话 tab |
| 3 | 本地收藏 | 「收藏」→ `CD_SAVE_NOTE`；设置列表 / 删除 / 导出 JSON |
| 4 | 用量提示 | 结果卡 footer Deep 剩余；弹窗绑定态显示 `remaining_deep` +「充值 Deep」 |
| 5 | 网站黑名单 | 内置银行／登录域 + 设置自定义；匹配则不显示 chip |
| 6 | PDF / Docs | `all_frames: true` 尽力；设置写明限制 |
| 7 | Store prep | `STORE_LISTING.md` + `media/extension/ux-features/`；**未**上传 CWS |
| 8 | 邀请码 | 设置字段默认 `FEIYU6767` → `console/?ext=1&invite=…` |

## Dashboard usage — **YES** (code-path evidence)

Bound extension traffic **does** bill the same New API user as console login, so it appears on **使用量**.

Evidence:

1. Bind mints per-user New API token named `CacheDeep-Extension` and stores `sk-…` **server-side** only (`lib/ext-bind.js` → `mintExtensionApiKey` / bind ledger).
2. `POST /api/ext/chat` with `X-CD-Ext-Token: cdx_…` → `bindChat()` → upstream  
   `Authorization: Bearer ${found.row.api_key}` against New API `/v1/chat/completions`  
   (`internal/opcpay-sidecar/lib/ext-bind.js` ≈ L398–405).
3. Live health: `https://cachedeep.com/api/ext/health` → `"bind":true`, `"bind_model":"deepseek-v4.1-flash"`.
4. Live negative probe: invalid `cdx_` → `invalid_bind_token` / `need_login` (proves chat gate is bind-token → user key, not anonymous).

**No sidecar code change required** for usage attribution — path already attaches to user token.

Limitation this run: no VPS SSH key in environment, so could not pull a live 使用量 screenshot from a bound smoke account. Code + live health/auth probe are the verification.

## Proofs

| Shot | Path |
|------|------|
| Compact chip | `media/extension/ux-features/01-chip-compact.png` |
| Result actions + Deep | `media/extension/ux-features/02-result-actions.png` |
| Settings features | `media/extension/ux-features/03-settings-features.png` |
| Policy (ux-loop) | `media/extension/ux-loop/12-settings-policy.png` |
| Chip-too-big before | `media/extension/ux-loop/10-chip-too-big.png` |

## Load

1. `chrome://extensions` → 加载已解压 `internal/chrome-selection-ai` 或 flat zip 根目录。  
2. 可选：`chrome://extensions/shortcuts` 调快捷键。  
3. 绑定后划词／对话 → 控制台「使用量」应出现 `CacheDeep-Extension` 相关调用。
