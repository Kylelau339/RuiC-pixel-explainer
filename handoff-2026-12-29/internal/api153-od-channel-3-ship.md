---
cursor:
  subagentId: "bc-d4f65884-9127-5dfe-a065-202777f13d7f"
---

# Ship: API-153 — OD channel 3 (failover)

Updated: 2026-12-03 ~22:58 Asia/Taipei (UTC+8) · **LIVE**

## Verdict

第三帳已入 New API：**slot 3 → `channel_id=4`**（id=3 先前 API-235 temp 用過，autoincrement 跳號）。目前 ch1/ch2 皆 `status=3`，僅 ch4 **enabled**；公開 smoke **HTTP 200**，logs **`channel_id=4`**。Failover 路徑在 live 狀態下已生效（主帳不可用 → 備援接管）。

## Secret meta（無金鑰值）

| 項 | 結果 |
|----|------|
| Path | `/opt/cachedeep/secrets/od-inference-3.env` |
| 初查 | 存在但 **mode 644**；`OD_INFERENCE_KEY`／`OD_CHANNEL_NAME` **被 `#` 註解**；末行僅說明用 path |
| 處理 | 解註解寫入正式 `KEY=`／`NAME=`／`PRIORITY=0`／`TAG=od-plus-3`；`chmod 600`；bak=`od-inference-3.env.bak-pre-uncomment` |
| 最終 | mode **600**；`OD_CHANNEL_NAME=OD Go Plus #3`；key_len **39**；prefix `sk-…` |

## Channel 結果

| Channel | name | status | priority | weight | tag | models | is_multi_key | base_url |
|---------|------|--------|----------|--------|-----|--------|--------------|----------|
| 1 | 進階自訂 | **3** exhausted | 10 | 0 | — | flash + eco | false | `https://amr-link.open-design.ai` |
| 2 | OD Go Plus #2 | **3** exhausted | 1 | 0 | od-plus-2 | flash + eco | false | same |
| **4** | **OD Go Plus #3** | **1 active** | **0**（低於 ch2） | 0 | od-plus-3 | flash + eco | false | same |

- Groups／abilities：`default,pentest,vip,svip` × flash/eco（add 後補齊，與 ch1/ch2 對齊）
- `RetryTimes=2`（未改）
- Script：`od-channel-add.sh 3` **無需修**（N=3 OK）；DB backup `/opt/cachedeep/backups/api153-od-multi-20261203T145439Z`；group parity backup `…/api153-ch3-group-parity-20261203T145520Z`

## Smoke

| 檢查 | 結果 |
|------|------|
| `POST https://api.cachedeep.com/v1/chat/completions` | **200**（多 token；content `pong`） |
| Served channel | **`channel_id=4`**（New API logs） |
| Direct OD upstream（ch4 key） | **200** |
| routing-proxy `:8788` | **200** |
| Failover 意義 | ch1/ch2 皆 disabled → 流量自然落到 ch4（pri 0）；即備援接管 |

## `providers.json`

仍僅 **`od-plus-1`** 快照。可選加 `od-plus-3` Admin 列（額度可見性；**非**流量 key）——本回合未發明／未寫入。

## 未做

- 未 merge PR；本回合僅 VPS + Project store docs
- 未改 Free RPM／429／公開模型 id
- 未動 ch1/ch2 金鑰；未 enable 已耗盡主帳
