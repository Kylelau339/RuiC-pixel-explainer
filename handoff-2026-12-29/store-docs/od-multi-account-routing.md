# 多 OD 帳分流／Failover

Updated: 2026-12-03 (Asia/Taipei) · API-153 · API-210 · API-235 · **API-153 channel 4** · add-from-key helper

## 一句話

真實流量金鑰在 **New API channels**；Admin「供應商」只是額度快照。routing-proxy 做 Flash↔Eco 改寫＋**account-unusable 再發**（API-235）。多帳分流＋死帳 failover 靠 **N 條 New API channel**（provider-agnostic；今日為 OD），**不要**再發明爬取／Control Key（除非你已選 API-147 D）。

**Live（API-153 ch4 · 2026-12-03）：** **4 channels** — ch1／ch2 **exhausted** (`status=3`)；ch4（slot 3 · `OD Go Plus #3` · `tag=od-plus-3`）**active** pri **0**（live primary）；ch5（slot 4 · `OD Go Plus #5` · `tag=od-plus-4`）**active** pri **-1**（failover-only）。`RetryTimes=3`；smoke via `api.cachedeep.com` → **200**／`channel_id=4`。Secret `od-inference-4.env` mode **600**。

## Live 現況（2026-12-03 API-153 ch4）

| 項目 | 值 |
|------|-----|
| VPS | `root@83.229.125.201` |
| Channel 數 | **4**：`id=1` 進階自訂 **status=3** pri **10**；`id=2` `OD Go Plus #2` **status=3** pri **1** (`tag=od-plus-2`)；`id=4` `OD Go Plus #3` **status=1** pri **0** (`tag=od-plus-3`)；`id=5` `OD Go Plus #5` **status=1** pri **-1** (`tag=od-plus-4`)（DB id 跳號：slot 3→id 4；slot 4→id 5） |
| Models | 四條皆 `deepseek-v4.1-flash`,`deepseek-v4.1-flash-eco` |
| Base URL | `https://amr-link.open-design.ai` |
| Multi-key | 四條皆 `is_multi_key=false`（每 channel 單 key） |
| Priority / weight | ch1 **10**／0；ch2 **1**／0；ch4 **0**／0（live primary）；ch5 **-1**／0（failover-only，低於 live primary） |
| Abilities | ch1/ch2 disabled；ch4/ch5 全組 (`default,pentest,vip,svip`) enabled |
| Secret | `/opt/cachedeep/secrets/od-inference-{2,3,4}.env` mode **600**（值不入 store） |
| `providers.json` | 仍 **1** 快照 `od-plus-1`（可選加 `od-plus-2`／`od-plus-3`／`od-plus-4` 列，非流量 key） |
| routing-proxy | `:8788` rewrite + API-235 account-unusable re-issue |
| Ops | `od-channel-health-reaper.sh` */10；`od-channels-status.json.sh` */5 |
| RetryTimes | **3**（4 channels → ≥3） |

## 三層各管什麼

```
Client → routing-proxy (公開模型 id；Flash/Eco 分數改寫)
       → New API (billing + channel 選路 / retry / auto_ban)
       → OD channel #1…N  (真實 inference keys)
```

| 層 | 職責 | 不是什麼 |
|----|------|----------|
| **`providers.json` / Admin 供應商** | Coding Plan %、視窗、PAYG、成本助手（手動／截圖快照） | **不是** upstream key 倉庫；不驅動流量 |
| **New API channels** | 真實 OD inference keys、weight／priority、auto_ban、（可選）multi-key | 不是 Admin 快照 UI |
| **routing-proxy** | 公開只露 `deepseek-v4.1-flash`；`T_simple` → eco；vision hard-rule | 今天 **不做** 帳級 pool；eco 與 flash 仍打同一組 channel |

## 建議架構（MVP）

**首選：N 條平行 channel**（每帳一 channel），同 models／同 base_url，不同 inference key。

| 模式 | Priority / Weight | 行為 |
|------|-------------------|------|
| **Failover 為主** | 主帳 `priority` 較高；備援較低 | 主帳健康時幾乎全打主；主帳 auto_ban／無可用 key → New API retry 落到備援 |
| **分流為主** | 同 priority，調 `weight` | 同優先級內加權；單 key 掛掉仍可靠 auto_ban + retry 換 channel |

**同 channel multi-key**（New API `is_multi_key` + polling／random）：單 key 死可跳過，但 **輪詢／隨機會打散 DeepSeek／OD prefix cache**（見 `docs/cache-hit-improvement-plan.md`）。只適合作「備援 key 袋」；正式多帳請用 **多 channel**，並開 New API **channel affinity／session sticky**（或之後在 proxy 做 sticky）保命中。

```
                    ┌─ OD channel A (acct 1, priority 10)
Client → proxy → New API ─┼─ OD channel B (acct 2, priority 10 或 0)
                    └─ … (N)
```

Eco／Flash **暫時仍共用**同一組 OD channels（model id 不同、上游帳相同）。獨立 eco 池是後續（routing-sidecar phase 5），不是本 MVP 阻斷項。

## Failover 規則（鎖定 · API-235）

1. **觸發（帳號不可用）：** 5xx／連線失敗／timeout／channel 無可用 key；**以及** 上游帳 auth／quota／wallet 耗盡（`401/402/403/407` + keywords：`insufficient_balance`、invalid key、account deactivated…）。客戶自身 Deep 額度（API-228）／參數 4xx **不**換帳。
2. **預算：** New API `RetryTimes` **必須 ≥ N−1**（live：`3`；4 channels）。`RetryTimes=0` 會讓 402 直打客戶——API-210 回歸根因。
3. **Auto-disable：** `AutomaticDisableChannelEnabled=true`；codes **`401,402,403,407`**；keywords 含 quota/auth。`AutomaticEnableChannelEnabled=false`（避免空錢包抖動）；改由 **`od-channel-health-reaper.sh`** 在上游 chat 恢復後再啟。
4. **Proxy 再發（API-235）：** routing-proxy 對 account-unusable／no-channel／502–504 **再打 New API**，讓 auto-disable 後下一條健康 channel 有機會接手；**永不**卡死在死帳。
5. **範圍：** 只在 **同一 model 能力組** 內換帳（flash↔flash，eco↔eco）。
6. **Sticky／primary：** ch1 priority **10**、ch2 priority **1**、ch4（slot 3）priority **0**、ch5（slot 4）priority **-1**。健康時黏主帳保 cache；備援僅 failover。
7. **全掛：** 所有 upstream 不可用 → CacheDeep **503** `service_unavailable`（`retryable:true`）；**永不**把上游 402 傳給客戶。
8. **公開模型：** 始終只有 `deepseek-v4.1-flash`；eco 仍内部。
9. **可插拔：** channel 列是 generic upstream（`provider`/`host` 入 status JSON）；之後非 OD 供應商用同一 New API channel + 同套 disable/retry/reaper，不要在 proxy 寫死 OD。

## Sticky（與 cache）

- 多帳若無 sticky，命中率會掉（多 key 輪詢是經典殺手）。
- MVP 落地後優先開 New API channel affinity（依 token／session header）；完整 Redis sticky 見 `docs/routing-sidecar-plan.md`。
- Proxy **不要**為了換帳改寫 system／history 字節。

## Kyle 金鑰（第 2／第 3／第 4 帳已入）

- 第 2 把：`/opt/cachedeep/secrets/od-inference-2.env`（chmod **600**）→ channel **2**
- 第 3 把：`/opt/cachedeep/secrets/od-inference-3.env`（chmod **600**）→ channel **4**（`tag=od-plus-3`；船記 `internal/api153-od-channel-3-ship.md`）
- 第 4 把：`/opt/cachedeep/secrets/od-inference-4.env`（chmod **600**）→ channel **5**（`tag=od-plus-4`；`OD_CHANNEL_NAME=OD Go Plus #5`；船記 `internal/api153-od-channel-4-ship.md`）

### 加下一帳（一鍵）

```bash
# 在 VPS；互動貼 key（不回顯）— 下一 slot 目前為 5
sudo /opt/cachedeep/scripts/od-channel-add-from-key.sh 5
# 或 stdin（較不易進 history）:
# printf '%s' "$KEY" | sudo /opt/cachedeep/scripts/od-channel-add-from-key.sh 5 ['OD Go Plus #5']
```

腳本會：寫 `/opt/cachedeep/secrets/od-inference-N.env`（mode **600**）→ `od-channel-add.sh N` → priority=健康主帳−1（failover-only）→ 補齊 group／abilities → `RetryTimes≥N−1` → **只印** `channel_id`／`status`／`priority`（永不印 key）。參數傳 key 會警告 history。

低階手動：同路徑 `od-inference-N.env`（`KEY=`／`NAME=` **勿留 `#` 註解**）→ `od-channel-add.sh N`，或 New API UI（SSH tunnel `127.0.0.1:3001`）。

**不要：** 把 key 貼進 Cursor chat、Git、或 `providers.json`。  
**不要：** 為了本功能發明 OD scrape／Control Key（API-147 D 另案）。

`providers.json` 可另加快照帳（`od-plus-2`／`od-plus-3`／`od-plus-4`）方便 Admin 看額度——那是 **運維可見性**，與 channel 金鑰無關。

## Admin UX

| 現在 | 之後（可選） |
|------|----------------|
| 供應商分頁＝快照 only（維持） | 顯示「live channels: N」（從 New API 計數，無 key） |
| 無帳級流量控制 | 標記哪顆快照對應哪條 channel（label／tag，仍無 secret） |
| 不改 Free RPM／Admin 429 | 不動 |

本回合：**無 FE 變更**（overlay-only 規則下也無必要）。

## 落地階段

| 階段 | 內容 | 狀態 |
|------|------|------|
| **0** | 探查 live channels／寫本計畫／N-channel 腳本 | **Done** |
| **1** | Kyle 第 2 key → `od-channel-add.sh 2` → smoke failover | **Done**（2026-11-24；見 ship note） |
| **1b** | Kyle 第 3 key → `od-channel-add.sh 3` → ch4 failover-only | **Done**（2026-12-03；`internal/api153-od-channel-3-ship.md`） |
| **1c** | Kyle 第 4 key → `od-channel-add.sh 4` → ch5 failover-only；`RetryTimes=3` | **Done**（2026-12-03；`internal/api153-od-channel-4-ship.md`） |
| **1d** | 一鍵 helper `od-channel-add-from-key.sh`（secret→add→pri→RetryTimes） | **Done**（2026-12-03；`internal/api153-od-add-simplify-ship.md`） |
| **2** | 調 priority／weight；開 channel affinity；觀察 hit% | **Next** |
| **3** | Proxy sticky Redis；可選 eco／vision 分 channel | 之後（sidecar plan phase 5） |

## 風險

| 風險 | 緩解 |
|------|------|
| 多 key 無 sticky → cache 命中崩 | 多 channel + affinity；避免純 polling multi-key |
| 誤把快照當流量源 | 文件＋Admin 文案維持「僅快照」 |
| 備援帳也是同 OD 視窗／同壞上游 | 真正備援要用 **另一 OD 帳**（新 Go Plus），不是同一帳第二把 key |
| 腳本寫 DB | 先 backup `one-api.db`；只 clone 已知 template；從不 log key |
| 與 Free RPM／429 纠缠 | 本功能不碰那些路徑 |

## 相關

- Prefs：`preferences.md`（單公開模型、eco 內部、VPS）
- [`routing-sidecar-plan.md`](./routing-sidecar-plan.md)
- [`cache-hit-improvement-plan.md`](./cache-hit-improvement-plan.md)
- [`admin-providers.md`](./admin-providers.md)
- 腳本：`internal/ops/od-channels/`（VPS：`/opt/cachedeep/scripts/`）
- 船記：`internal/api153-od-multi-account-ship.md`；ch3：`internal/api153-od-channel-3-ship.md`；ch4：`internal/api153-od-channel-4-ship.md`；一鍵加帳：`internal/api153-od-add-simplify-ship.md`
