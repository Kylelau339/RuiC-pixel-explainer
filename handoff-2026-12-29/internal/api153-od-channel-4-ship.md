---
cursor:
  subagentId: "bc-b342f9bf-76cb-5d22-9327-089e025d1a39"
---

# Ship: API-153 — OD channel 4 (failover)

Updated: 2026-12-03 ~23:38 Asia/Taipei (UTC+8) · **LIVE**

## Verdict

第四帳已入 New API：**slot 4 → `channel_id=5`**（`tag=od-plus-4`；Kyle 命名 `OD Go Plus #5`）。`od-channel-add.sh 4` 在本回合重跑時因 tag 已存在而 abort（先前同刻 backup `api153-od-multi-20261203T153146Z` 已寫入；key sha256 與 secret 一致）。本回合補齊：**priority=-1**（低於 live primary ch4 pri 0）、group／abilities 全組、`RetryTimes=2→3`。公開 smoke **HTTP 200**，logs **`channel_id=4`**（主帳健康 → 備援不接手，符合 failover-only）。

## Secret meta（無金鑰值）

| 項 | 結果 |
|----|------|
| Path | `/opt/cachedeep/secrets/od-inference-4.env` |
| 初查 | 已存在；mode **600**；`OD_INFERENCE_KEY`／`OD_CHANNEL_NAME` **未註解**（無需 uncomment） |
| 處理 | 補 `OD_PRIORITY=-1`／`OD_WEIGHT=0`／`OD_TAG=od-plus-4`／`OD_GROUP=default`；`chmod 600`；bak=`od-inference-4.env.bak-pre-priority` |
| 最終 | mode **600**；`OD_CHANNEL_NAME=OD Go Plus #5`；key_len **39**；prefix `sk-…` |

## Channel 結果

| Channel | name | status | priority | weight | tag | models | is_multi_key | base_url |
|---------|------|--------|----------|--------|-----|--------|--------------|----------|
| 1 | 進階自訂 | **3** exhausted | 10 | 0 | — | flash + eco | false | `https://amr-link.open-design.ai` |
| 2 | OD Go Plus #2 | **3** exhausted | 1 | 0 | od-plus-2 | flash + eco | false | same |
| **4** | **OD Go Plus #3** | **1 active** | **0**（live primary） | 0 | od-plus-3 | flash + eco | false | same |
| **5** | **OD Go Plus #5** | **1 active** | **-1**（低於 ch4） | 0 | od-plus-4 | flash + eco | false | same |

- Groups／abilities：`default,pentest,vip,svip` × flash/eco（add 後僅 `default`；本回合補齊）
- `RetryTimes`：**2 → 3**（4 channels 需 ≥3）
- Script：`od-channel-add.sh 4` 重跑 abort（tag 已存在）；初加 DB backup `/opt/cachedeep/backups/api153-od-multi-20261203T153146Z`；parity backup `/opt/cachedeep/backups/api153-ch4-failover-parity-20261203T153535Z`（+ 重跑 backup `…/api153-od-multi-20261203T153535Z`）

## Smoke

| 檢查 | 結果 |
|------|------|
| `POST https://api.cachedeep.com/v1/chat/completions` | **200**（content `pong`） |
| Served channel | **`channel_id=4`**（New API logs；pri 0 primary） |
| Direct OD upstream（ch5 key） | **200** |
| routing-proxy `:8788` | **200**（pre-public check） |
| Failover 意義 | ch4 健康 → 流量不落 ch5（pri -1）；備援待命；`RetryTimes=3` 覆蓋 4-channel 鏈 |

## `providers.json`

仍僅 **`od-plus-1`** 快照。可選加 `od-plus-4` Admin 列（額度可見性；**非**流量 key）——本回合未發明／未寫入。

## 未做

- 未 merge PR；本回合僅 VPS + Project store docs
- 未改 Free RPM／429／公開模型 id
- 未動 ch1–ch4 金鑰；未 disable live primary
- 未強制流量打到 ch5（需先 disable／耗盡 ch4 才能驗證備援接手）
