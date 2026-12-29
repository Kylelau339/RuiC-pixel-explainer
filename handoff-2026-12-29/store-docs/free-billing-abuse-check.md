# 免計費／盜用帳戶稽核（API-197）

稽核時刻：**2026-11-28 11:58 Asia/Hong_Kong**（VPS `root@83.229.125.201`）  
視窗：**近 48 小時** 與 **近 7 日**  
來源：New API `one-api.db`、sidecar `credits.json` / `orders.json` / `promos.json` / `free-cards.json`、`config/site.json` / `billing-override.json`

## 書面語結論

**未發現「他人盜用正常用戶帳戶、藉此繞過計費或盜刷免費用量」之實據。**  
現況之「免計費／低成本」主要來自三類**已知、可解釋**管道，而非帳戶遭駭後的隱藏旁路：

1. **開幕優惠「命中完全不計費」仍開啟**（全域 `CacheRatio[deepseek-v4.1-flash]=0`）— 產品設計，非漏洞。  
2. **測試用共享兌換碼**（`FEIYU666` / `KYLE108` / `CD108LIVE`）遭疊加兌換；其中 `@euploading.com` 農場已於 API-188 **停用並清零**，遏制後**無新增**。  
3. **歡迎 1.5 Deep** 與少數**管理員簽發**之 New API 一次性碼（非客戶自助繞過）。

近 48 小時內**無**新的共享碼兌換、**無**新的 disposable 農場註冊；XSS／偽造巨額兌換探測**未實際入帳**。

### 三日全額免計費視窗（API-149）— 可否仍被舊通道濫用？

**書面語：不能。舊「三日免費 API」通道已關閉，無法自行重入；全流量零計費（`GroupRatio=0`）未殘留。**

複核時刻：**2026-11-28 12:10 Asia/Hong_Kong**

| 檢查 | 實況 |
|------|------|
| `promo.freeApi.active` | **`false`**（`GET /api/site-config`） |
| Sidecar resolve | `active=false`，`reason=after_window`；`billing-override.free_api_active=false` |
| Live `GroupRatio` | `default/standard/pentest=0.25`，`promo=0.225`，`vip/svip=1` — **無任何 group = 0** |
| 視窗結束後用量 | 結束後僅 **1** 筆 `group_ratio=0`（**2026-11-26 00:00:06+08**，ticker ≤30s 延遲）；其後 **0** 筆；之後為 0.25／0.5／1 |
| `force_active` | **`null`**（未強制重開）；重開僅能由運營改 JSON |
| 名為 `free`／`trial` 等 probe token（uid 77） | 無對應成功用量日誌；非殘留全免通道 |
| 與「命中免計」區分 | `CacheRatio` flash/eco 仍為 **0**＝**僅快取命中 input** 免費；未命中與輸出照常扣費 — **不是**三日全額免計費 |

詳見 [`free-api-rpm-promo.md`](./free-api-rpm-promo.md)「Live status」。

---

## 逐項結果

| 檢查項 | 結論 | 證據摘要 |
|--------|------|----------|
| 盜用／帳戶接管 | **未見** | 7 日內登入失敗 **0**；高價值帳（uid 3/10）登入 IP 為運營常見路徑；無異常密碼重設爆發 |
| 零成本計費旁路（非官方優惠） | **未見** | 無 `first_topup`／`invitee` 誤發；free-cards 庫空；無雙重 `promo:CODE:uid`；幽靈兌換單未對應 `creditedKeys` |
| 三日全額免計費舊通道 | **已關閉、不可重入** | `promo.freeApi.active=false`；`GroupRatio` 已恢復；結束後無持續 `group_ratio=0`（僅 T+6s 一筆延遲） |
| 快取命中免計費濫用 | **屬官方優惠** | `site.json` `promo.cacheHitFree=true`；live CacheRatio flash/eco = **0**；48h cache_read ≈ **2.41×10⁸** tok，約當少收 **~3.6 Deep / ~$0.36**（以 normal `cache_ratio=0.02`、`group=0.25`、`model_ratio=0.15` 估算）；7 日約 **~128 Deep / ~$12.8**（含較早流量；多數為合法命中免計） |
| 共享兌換碼 | **殘餘暴露** | 三煙測碼仍 **active**；已用 20/16/15；餘額 80/84/35；遏制後 **0** 筆新兌換。另有 `ADSXDWA`（Douyin，10 Deep，0/5）未用 |
| `@euploading.com` 農場殘留 | **已遏制、未復燃** | 14 戶全部 `status=2` + `quota=0`；13 token 全停用零額；遏制時間戳後 **0** 新註冊／**0** 新 promo credit |
| 邀請命中換存卡 | **無濫用** | `free-cards.json`：`cards=[]`，無活躍卡、無 rebate 濫發 |

---

## 重點帳戶（近窗）

| uid | 說明 | 免費用量來源 | 風險註記 |
|-----|------|--------------|----------|
| **77** `xmidusa` | 農場邀請來源；`group=pentest`（管理員於 11-27 更新） | welcome 1.5 + 三煙測碼 + New API 一次性 10 Deep；用量中大量 cache hit | 同一 IP `36.22.251.190` 與農場一致；有 XSS／偽造兌換探測與刪號嘗試（**均失敗／未入帳**）。可選：停用或降權 |
| **91–103** `@euploading.com` | API-188 農場 | 曾疊 welcome+三碼 → 16.5 Deep | **已停用清零**；token 已封 |
| **86** `yiye` | 11.5 Deep、未用量 | welcome 1.5 + 管理員一次性碼 id=8（10 Deep） | 非共享碼；屬 ops 發碼 |
| **72** `kylelau346` | 6.5 Deep | welcome + `FEIYU666` | 運營相關郵箱 |
| **10** `kylelau340` | 高餘額 | 含 OPCPay 實付 + 煙測碼 + 管理員加額 | 本人／運營帳 |

實付 OPCPay 近窗僅歷史兩筆（uid 10、uid 4 smoke）；**近 7 日訂單幾乎全是 `rail=redeem` 且 gross=0**。

---

## 幽靈兌換單（非入帳）

`orders.json` 約有 **26** 筆兌換單記錄 XSS payload、`FAKE_PROBE`、`MF_*`、虛假 `deep=500/99999` 等。對照 New API `type=1` 加額日誌與 sidecar `creditedKeys`：**這些探測沒有變成真實 Deep**。屬帳本噪音／可之後過濾失敗兌換，**不是**成功繞過。

---

## 殘餘風險（非「已遭駭」）

1. 三枚煙測共享碼仍可被知悉者各兌一次（產品規則允許跨碼疊加）。  
2. 全域命中免計費仍開 — 任何人合法用量的 cache-hit input 皆 $0。  
3. Disposable 網域黑名單依 Kyle「no need block」維持關閉；農場帳未恢復，但**新** `@euploading.com` 註冊路徑理論上仍可走（僅 captcha 等門檻）。  
4. uid **77** 仍啟用且在 `pentest` 組、並於 free-api RPM bypass 名單 — 若不再需要，建議停用或移出。

---

## 建議（需 Kyle 拍板）

| 優先 | 動作 |
|------|------|
| P0 可選 | **撤銷** `FEIYU666` / `KYLE108` / `CD108LIVE`（不追回已兌） |
| P1 可選 | 停用或限制 uid **77**；移出 `pentest`／RPM bypass |
| P2 產品 | 關閉或排程結束「命中完全不計費」；或設 lifetime 共享碼 Deep 上限 |
| P3 衛生 | 失敗兌換勿寫成 `status=paid` 訂單；清理幽靈單 |

---

## 相關

- [`euploading-signup-farm.md`](./euploading-signup-farm.md)（API-188）  
- [`free-redeem-audit.md`](./free-redeem-audit.md) / [`anti-abuse-redeem.md`](./anti-abuse-redeem.md)（API-162/165）  
- [`free-card-billing.md`](./free-card-billing.md) · [`announce-promo.md`](./announce-promo.md)
