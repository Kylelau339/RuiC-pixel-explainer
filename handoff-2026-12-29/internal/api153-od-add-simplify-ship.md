---
cursor:
  subagentId: "bc-442e78e0-48d0-546d-a87f-e84f1276679d"
---

# Ship: API-153 — OD add-from-key 一鍵腳本

Updated: 2026-12-03 ~23:45 Asia/Taipei (UTC+8) · **LIVE on VPS**

## Verdict

加下一帳從「nano env → chmod → od-channel-add.sh → 手調 priority／RetryTimes」收成 **一條命令**。腳本已部署 VPS；store 有同名副本。本回合**未**加新帳、**未**發明 key、**未**開 PR。

## 產物

| 路徑 | 用途 |
|------|------|
| `/opt/cachedeep/scripts/od-channel-add-from-key.sh` | **權威** ops（mode 755；syntax OK） |
| `internal/ops/od-channels/od-channel-add-from-key.sh` | store 鏡像 |
| `docs/od-multi-account-routing.md` | 「加下一帳」一鍵段落 |
| `internal/ops/od-channels/README.md` | ops 入口改指向一鍵腳本 |

## 行為

1. 寫 `/opt/cachedeep/secrets/od-inference-N.env` mode **600**（`OD_INFERENCE_KEY`＋`OD_CHANNEL_NAME`＋failover `OD_PRIORITY`／tag）
2. 跑既有 `od-channel-add.sh N`
3. priority = `MAX(priority WHERE status=1) − 1`（failover-only）
4. 補齊 `group`／abilities → `default,pentest,vip,svip` × flash/eco
5. `RetryTimes = max(current, N−1)`
6. stdout **只**印 `channel_id`／`status`／`priority`（永不印 key）
7. 金鑰來源：argv（警告 history）／stdin／互動 `read -s`

早退：同 `tag=od-plus-N` 已存在 → abort（dry：slot 4 → `channel_id=5` 已驗證）。

## Kyle 下次指令

下一 slot 目前為 **5**（現有 secrets：2／3／4；channels：1／2／4／5）：

```bash
ssh root@83.229.125.201
sudo /opt/cachedeep/scripts/od-channel-add-from-key.sh 5
# 互動貼 key（不回顯）；或:
# printf '%s' "$KEY" | sudo /opt/cachedeep/scripts/od-channel-add-from-key.sh 5 'OD Go Plus #…'
```

預期：priority = 當下健康主帳 priority−1；deploy 當下 live 僅 ch5 `status=1` pri **−1** → 下一帳會是 **−2**（若 ch4 之後被 reaper 拉回 active，則依當時 MAX）。`RetryTimes` → **≥4**。

## 驗證（本回合）

| 檢查 | 結果 |
|------|------|
| `bash -n` on VPS | **SYNTAX_OK** |
| help 繁中 | OK |
| slot 4 dry（假 key） | abort「已有 tag=od-plus-4」— **未**寫 secret／**未**改 DB |
| 現況 channels（deploy 後核對） | ch1/2/4 status=3；ch5 status=1 pri −1；`RetryTimes=3`（腳本未改 live） |

## 未做

- 未加第 5 帳（等 Kyle key）
- 未 merge／未開 git PR（store ops + VPS 即可）
- 未改 Free RPM／公開模型／providers.json
