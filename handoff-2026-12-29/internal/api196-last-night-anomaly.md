---
cursor:
  subagentId: "bc-be123be2-e722-5193-8be7-dfc9f625b34c"
---

# API-196 — 昨夜異常檢查（HKT）

**窗口：** 2026-11-27 20:00 → 2026-11-28 08:00 Asia/Hong_Kong（UTC 11-27 12:00 → 11-28 00:00）  
**主機：** `root@83.229.125.201`（SSH key store → `/tmp/cachedeep-vps`）  
**檢查時點：** 2026-11-28 ~11:36 HKT

## 結論（書面語）

**有異常，但非整晚大範圍停機。** 主要集中於 **11-27 21:12–22:23 HKT** 的 New API／閘道重啟抖動（短暫 502）；下半夜則有 **上游 OpenDesign 524／中繼 5xx**，屬通道逾時而非本機掛掉。**22:23 之後至 08:00 閘道穩定**（Caddy 502＝0）。

## Top incidents

| # | 時間（HKT） | 現象 | 嚴重度 |
|---|-------------|------|--------|
| 1 | **21:12–22:23** | New API **14 次啟動／13 次 SIGTERM**（部署／重啟風暴）；Caddy 多次 `/load` 熱載 | **高（短暫）** |
| 2 | **21:15；22:05–22:06；22:22** | Caddy 閘道 **502＝9**：`:8790` opcpay refused×1；`:3001` reset/EOF×4；recreate refused×4 | **中** |
| 3 | **21:xx** | New API **503≈225**（「No available channel」）；其中 **203** 來自 routing `172.18.0.4` | **中（多為內部／探測）** |
| 4 | **01:00–05:00** | New API **524＝205**（上游 `open-design.ai` CF 524 HTML）＋ **500≈95** on `/v1/chat/completions` | **中（上游，非本機 down）** |
| 5 | CF 邊（僅 apex/`www`） | 夜窗 **502≈59、500＝4**；集中 UTC 12–14h＝**HKT 20–22**；**無 503／524** 於 CF edge | **低–中** |

## 分層摘要

### Cloudflare（`cachedeep.com` orange；`api` grey 不經 CF）

- Zone `ed36135ee4a3f99f9b86459dde0d0558` · GraphQL `httpRequestsAdaptiveGroups`（抽樣）
- 夜窗 edge：**502≈59、500＝4**；host 皆 `cachedeep.com`
- 時段：UTC 12h→15、13h→19+2、14h→23+2、19h→2（對應 HKT 20–22 與凌晨 03）
- **無** CF edge 503／524；`api.cachedeep.com` 不在此統計

### Caddy

- 容器自 **2026-11-23** 起未重啟（RestartCount 0）
- 夜窗 stderr：**error 502＝9**；其餘多為 client `unexpected EOF`／`context canceled`（長流中斷，非 outage）
- 熱載／server running 日誌：21:13、21:34、21:47、22:02、22:13（配合部署）

### New API

- 最終穩定 `StartedAt`：**2026-11-27T14:23:32Z ≈ 22:23 HKT**；其後至窗末無再 SIGTERM
- GIN（日誌時區＝HKT）夜窗：`200≈8813`；**500＝96、503＝246、524＝205**；**本機 502＝0**
- 503：「No available channel」×246；21 時主客戶端 **routing `172.18.0.4`**
- 524：上游 **open-design.ai \| 524**（與 API-192 併發／通道逾時同族）

### Routing / OPCPay

- **夜窗 docker logs 已不可得**（routing 於 **11-28 ~10:14 HKT** recreate；opcpay 於 **~08:51 HKT** recreate）
- 間接證據：Caddy 21:15 `:8790` refused；New API 503 大量來自 `172.18.0.4`

## 分類

| 假設 | 結果 |
|------|------|
| 整晚 CacheDeep 停機 | **否** |
| 閘道／New API 卡死未恢復 | **否**（22:23 後穩定） |
| 部署重啟導致短暫 5xx | **是** |
| CF 獨有故障 | **否**（edge 502 對應 origin 重啟窗） |
| 上游 OD 524 | **是**（下半夜；非本機） |

## 與近期工單

- API-191：同一批閘道 502（9）已記；本文件鎖定「昨夜」全窗＋ CF／524
- API-192／193：524＝上游；內地路徑非系統性 502

## 資料來源

- SSH `docker logs`：`cachedeep-caddy`、`new-api`（`--since/until` UTC 窗）
- `docker inspect` StartedAt／RestartCount
- Cloudflare GraphQL adaptive groups（抽樣；api grey 不計）
