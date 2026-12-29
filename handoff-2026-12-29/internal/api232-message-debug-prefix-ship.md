---
cursor:
  subagentId: "bc-c0493dea-c1ca-59e8-99a9-0a4b53ceea93"
---

# Ship: API-232 — last-user debug timeslot + message id

Updated: 2026-11-30 09:59 Asia/Hong Kong (UTC+8) · **LIVE**（PR 未合併）

## 做了什麼

在 routing-proxy 送上游之前，只在**最後一則 user 訊息**頂部加上可 grep 的 timeslot + message id。system 與歷史 user/assistant **一字不動**，避免弄壞 DeepSeek prompt-cache。

## Placement（Kyle 修正後）

| 選項 | 採用 |
|------|------|
| **最後一則 user turn** | ✅ 採用 |
| system prompt 底部 | 未用（last-user 已夠用且不碰 system cache 前綴） |

**Cache 理由：** DeepSeek prompt-cache 從對話開頭比對；改歷史 / 改 system 會 miss。只改「最新 user tip」讓前面位元組保持穩定。

## Format（UTC `Z`，機器可 grep）

```
[cd-debug] ts=2026-11-30T01:59:05Z msg=cdmsg_6dbbe248a9fd

DUMPME-api232
```

- `ts`：ISO-8601 UTC，秒級、尾碼 `Z`（無毫秒）
- `msg`：`cdmsg_` + 12 hex（每 request 新產生）
- 若該 last-user 已有 `[cd-debug]` → **skip**（避免 double-prefix）

## Scoring / eco

- `decidePool` 在加 prefix **之前**跑
- `flattenContentForScore` 再 strip `[cd-debug]`（雙保險）
- 不會把 header 算進 ComplexityScore

## Logging（同一組 id）

- stdout：`{"event":"cd_msg_debug","ts":"…","msg":"cdmsg_…","applied":true,…}`
- route-mix JSONL：`debug_ts` / `debug_msg`

不是客戶 console 功能；客戶看不到專用 UI。

## Code

Repo（branch `cursor/api232-message-debug-prefix-ea93`）：

- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/debug-prefix.js`（新）
- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/score.js`
- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/counters.js`
- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js`（含 live 已有 API-228 基線同步）
- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/README.md`

## Deploy stamp

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api232-20261130T015718Z/` |
| Live `server.js` md5 | `ad1087955b7ba1c5ac9d749bb85bdcea` |
| Container | `cachedeep-routing` rebuilt + recreated · healthy |
| Marker | （本 note；未另寫 config 檔） |

## Proof

1. `node server.js --smoke`（本機 + container）→ `api232_ok: true`（history untouched / no double-prefix / score unaffected）
2. Live loopback `POST :8788/v1/chat/completions` → log：
   `event=cd_msg_debug ts=2026-11-30T01:58:37Z msg=cdmsg_a529108c092c applied=true index=3`
3. Dump-upstream capture（同映像、假 New API）：outbound body last user =
   `[cd-debug] ts=2026-11-30T01:59:05Z msg=cdmsg_6dbbe248a9fd\n\nDUMPME-api232`；system/hist 未改；log msg 與 body 一致。

## PR

https://github.com/Kylelau339/RuiC-pixel-explainer/pull/24

**未合併**（等 Kyle）。
