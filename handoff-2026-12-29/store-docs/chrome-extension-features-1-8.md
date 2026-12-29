# Extension features 1–8 (API-130)

Shipped: **API-130** · 2026-11-22 · see `internal/api130-extension-features-ship.md` · zip `media/extension/cachedeep-chrome-selection-ai.zip` (**v0.4.0**)

Finish after / with API-129 chip shrink + settings policy. Ship one flat zip bump.

## Features

1. **Shortcuts** — context menu + `commands` (e.g. Ctrl/Cmd+Shift+S 总结, +T 翻译, +E 解释). Document in 设置.
2. **加入对话** — from result card, push selection+answer into popup 对话 for that page URL.
3. **本地收藏／笔记** — save selection + result locally; list in 设置 (export optional).
4. **用量提示** — remaining Deep (trial or bound account) on result card footer + popup; CTA to console credits.
5. **网站黑名单** — 设置 list (host patterns); no chip on bank/password-ish defaults + user entries.
6. **PDF / Google Docs** — best-effort selection support (iframe/docs heuristics); document limits in 设置.
7. **Store prep** — `STORE_LISTING.md` (简/繁/EN), screenshots folder, privacy blurb; do **not** upload to CWS unless Kyle asks.
8. **邀请码** — 设置 field for invite (default hint FEIYU6767); open console signup with code; optional bind after login.

## Dashboard usage (must verify)

Bound `cdx_…` / ext chat must bill the **same New API user** as console login so 使用量 board shows extension traffic. Prove with smoke or code path note in ship note. If missing, fix sidecar bind so usage logs attach to user id.

## Also include (from prior messages)

- Compact chip size
- Settings accept/policy copy
- No in-page lang picker; horizontal chip; copy + 继续问; theme; tab persist

## Deliverables

- Flat zip → `media/extension/cachedeep-chrome-selection-ai.zip` + artifacts
- Proofs under `media/extension/ux-features/`
- Ship note `internal/api130-extension-features-ship.md`
