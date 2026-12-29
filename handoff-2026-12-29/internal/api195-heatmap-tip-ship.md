---
cursor:
  subagentId: "bc-ca7d263a-87cd-5ed3-83e0-86e661cc3b3c"
---

# Ship: API-195 — Console Activity heatmap hit tip copy

Updated: 2026-11-28 11:30 Asia/Hong_Kong (UTC+8) · **LIVE**

## Symptom

Kyle screenshot of console Activity heatmap tip —「this make better」. Old line was telegraphic and used wrong「命中權杖」(scepter) for tokens:

> 提高命中：穩定 system／工具／長文放前，問題與時間戳放後。命中率依真實上游命中權杖計算…

## Fix (overlay FE only)

Clearer 書面語 tip under heatmap (`console.cache.tip` + HTML fallback). Same physics: stable prefix first, variable last; hit rate = real upstream hit tokens. Also fixed heatmap hover `rt.heat.tip.calls`「命中權杖／权杖」→「命中 token」.

| Locale | New tip |
|--------|---------|
| **繁** | 提高命中：穩定的 system、工具定義與長文前綴**放最前**；會變的問題與時間戳**放最後**。命中率依上游真實命中 token 計算。詳見 [文件](/docs/#cache-raise)。 |
| **简** | 提高命中：稳定的 system、工具定义与长文前缀**放最前**；会变的问题与时间戳**放最后**。命中率依上游真实命中 token 计算。详见 [文档](/docs/#cache-raise)。 |
| **EN** | Raise cache hits: put stable system prompts, tool definitions, and long-doc prefixes **first**; put changing questions and timestamps **last**. Hit rate uses real upstream hit tokens. See [docs](/docs/#cache-raise). |

## Deploy

| Item | Value |
|------|-------|
| Symlink | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (**unchanged**) |
| Method | In-place overlay of `console/index.html` + volt files |
| Stamp | `data-stamp="api195-heatmap-tip"` |
| Cache bust | `?v=api195-tip` on `overlay.js` / `console-app.js` / `dictionaries.js` / `i18n.js` imports |
| Marker | `/opt/cachedeep/config/API195-HEATMAP-TIP.txt` |
| Backup | `/opt/cachedeep/backups/api195-20261128T031806Z/` |
| md5 (live) | `console/index.html` `49945da0…` · `dictionaries.js` `a860aa70…` · `i18n.js` `7c998410…` · `overlay.js` `ee241db9…` · `console-app.js` `4a7c6d8f…` |

Mirrored: `internal/frontend-template/` + `internal/cachedeep-web/{public,out}/`.

## Proof

| Artifact | What |
|----------|------|
| `media/console/api195-heatmap-tip-hant-closeup.png` | 繁 · heatmap + new tip |
| `media/console/api195-heatmap-tip-hans-closeup.png` | 简 · heatmap + new tip |
| `media/console/api195-heatmap-tip-en-closeup.png` | EN · heatmap + new tip |
| `media/console/api195-heatmap-tip-*-tip.png` | Tip-only strips |
| `media/console/api195-heatmap-tip-proof.txt` | Locale asserts |

Live smoke user `api195t35976` (uid 110) **status=2** after capture; session file wiped. No secrets in this note / media.

## Prefs

Matches `preferences.md`: public copy 書面語; 繁 / 简 / EN; honest upstream hit tokens (no invented hits).
