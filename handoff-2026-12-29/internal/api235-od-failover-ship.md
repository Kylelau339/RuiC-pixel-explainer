---
cursor:
  subagentId: "bc-eb9557ff-e4f5-5b02-8ac1-56856493403f"
---

# Ship: API-235 — OD dual-account failover 緊急修復＋硬化

Updated: 2026-12-03 ~16:50 Asia/Taipei (UTC+8) · **LIVE** · API-235b unattended

## 上次／這次壞在哪

| 層 | 事實 |
|----|------|
| 不是 | `RetryTimes=0` 回歸（live 仍為 `2`；auto-disable／retry 正常） |
| 是（12-01） | 兩條 channel 都 `status=3` → 無健康帳 |
| 是（12-03 再發） | ch1 又 402 被 auto-disable；**ch2 Coding Plan 已於 `2026-12-03T00:22:05Z` reset 且 chat 200**，但因 `api235_hold` + **主機 `cron` 服務 inactive** → reaper／status **從未跑** → ch2 一直 disabled → Kyle 又得人工叫 |
| 客戶症狀 | A 空額時客訴錯誤，B 明明有額度 |

## 緊急修復（已上線）

1. 直接 probe：ch1 chat **200**（plan 已 reset）；ch2 chat **402**（仍耗盡）。
2. 重啟 ch1 `status=1` + abilities；ch2 **保持 disable**（held until top-up / reset）。
3. Public smoke **200** via `channel_id=1`。
4. **402 A→B 證明：** 暫把 ch1 換成耗盡 key、以 temp ch3 當健康 B → policy：`ch1 402 → retry_status_matched → ch3 success`，HTTP **200**；之後還原並刪 temp ch3（金鑰未入 store）。

## 硬化（API-235）

| 項 | 內容 |
|----|------|
| New API | `AutomaticDisableStatusCodes=401,402,403,407`；keywords 擴充 auth/quota；`RetryTimes=2` 保持 |
| routing-proxy | 對 account-unusable／no-channel／502–504 **再發** New API（不重試客戶 Deep 不足／invalid token）；`/health.failover_retry_on` |
| Reaper | `/opt/cachedeep/scripts/od-channel-health-reaper.sh` cron `*/10` — 上游 chat 恢復後自動 re-enable（解「plan reset 後卡死帳」） |
| Status JSON | `od-channels-status.py` → `/opt/cachedeep/config/upstream-channels-status.json`（無金鑰）cron `*/5` |
| Admin | `GET /api/admin/detectors` 含 `upstream_channels`；Admin「上游通道」tile（active / exhausted） |
| 可插拔 | status／disable／retry／reaper 以 generic channel 為單位（`provider`/`host`），非 OD hardcode |

## Live 現況（2026-12-03 API-235b）

| Channel | status | priority | state |
|---------|--------|----------|-------|
| 1 進階自訂 | 3 | 10 | **exhausted**（Coding Plan reset `2026-12-08T11:54:18Z`） |
| 2 OD Go Plus #2 | 1 | 1 | **active**（reaper／failover 接手） |

## API-235b（無人值守 · 已證明）

| 根因 | 修復 |
|------|------|
| 主機 **`cron` inactive** → reaper／status 形同虛設 | `systemctl enable --now cron` + **systemd timers**（reaper 5m、status 3m）雙保險 |
| 空錢包後只靠人工開 channel | New API `RetryTimes=2` + auto-disable 仍負責 **同請求內 A→B**；reaper 負責 **plan reset 後自動復活** |
| 數據看板露出 `deepseek-v4.1-flash-eco` | **API-235c：** SQLite trigger 寫入即改 flash；console `publicFacingModelName`（map + render）；`?v=api235c`；回應體 API-168。證明：`x-cd-upstream-model=…-eco` 但 `logs.model_name` + body 皆 flash，`eco_count=0` |

### 證明（無需人工 enable 中途介入）

1. **同請求 failover：** 啟用耗盡 ch1（pri 10）+ 健康 ch2 → public **200**；policy `ch1 402 → retry_status_matched → ch2 success`；ch1 **auto-disable**。
2. **僅 reaper 復活：** 人為把健康 ch2 設 `status=3` → 只跑 `od-channel-health-reaper.sh` → ch2 RE-ENABLED → public **200**（無手動 SQL enable）。

Marker: `/opt/cachedeep/config/API235-OD-FAILOVER.txt`  
Backup: `/opt/cachedeep/backups/api235b-eco-failover-*` 等

## Kyle 後續

1. ch1 等 `2026-12-08` plan reset／儲值 → reaper 會自動啟（**不必再 ping**）。
2. Admin「上游通道」應顯示 `1 作用中 / 2 通道 · 1 額度耗盡`。
3. 控制台數據看板應只見 `deepseek-v4.1-flash`（硬刷新若 CDN 快取）。

## 保護清單

未動 API-232 `[cd-debug]`、API-234 packs。

## Follow-up（PR #27 security review）

`bodyLooksCustomerAuthFailure` 誤把 `"type":"new_api_error"` 當客戶 token 失敗 → 已修（`1775c84`）+ live rebuild。
