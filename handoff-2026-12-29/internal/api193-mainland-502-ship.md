---
cursor:
  subagentId: "bc-ec633a11-9ffd-51fc-bfe6-90d63d684fa6"
---

# API-193 — Mainland CN 502 check (ship／evidence)

**Verdict: 內地沒有系統性多 502。** Apex CF 近七日 CN 502 率 **0.082%**（US 0.050%、HK 0.023%）；CF edge **503=0、524=0**。API grey 閘道 502／504 雖多落在 CN IP，但是長流 EOF／逾時＋少數重啟，且高度集中少數 IP——**非「內地路徑壞了」**。與 API-192 上游併發 524 **分開**。**無線上改動**（只調查＋文件）。

Public doc: [`docs/mainland-502.md`](../docs/mainland-502.md)

## Scope

- Correlate **CN vs others** for **502／524／503** on **api + apex** ~last 7d
- Pref: Mainland via Cloudflare → VPS；**no 端口加速**
- Separate from concurrency-524 work

## Sources

| Source | What |
|--------|------|
| SSH `root@83.229.125.201` | `docker logs cachedeep-caddy --since 168h` → `/tmp/caddy-7d.err`（Caddy started **2026-11-23 09:12 UTC**，retained ≈5d） |
| Cloudflare GraphQL `httpRequestsAdaptiveGroups` | Zone `cachedeep.com` `ed36135ee4a3f99f9b86459dde0d0558` · **2026-11-21T00:00Z → 2026-11-28T16:00Z** · country × edge status |
| GeoIP `ip-api.com` batch | `api.` client IPs from Caddy errors（grey → no CF country） |
| `new-api` GIN + `logs` type=5 | Upstream 524／503 context（not CacheDeep CF） |
| Live probes 2026-11-28 ~HKT | apex `/` 200；`api…/api/status` 200；routing health ok |

## Apex／www (CF orange)

| Country | Requests | 502 | 503 | 524 | 502 rate |
|---------|---------:|----:|----:|----:|---------:|
| CN | 97 875 | 80 | 0 | 0 | **0.082%** |
| US | 18 044 | 9 | 0 | 0 | 0.050% |
| HK | 21 789 | 5 | 0 | 0 | 0.023% |
| SG | 6 227 | 0 | 0 | 0 | 0% |

Caddy apex 502 with `Cf-Ipcountry`（shorter window）: **CN 20 / US 4**. CN mostly one IPv6 (`2409:895b:…`) EOF／`:3001` reset + 11-27 restart; US all at **22:22 HKT** new-api recreate.

## API (DNS grey)

Caddy 7d retained: **502=243、504=44、503=0、524=0** — all `/v1/chat/completions`.

GeoIP of those client IPs: **CN 262 (91%)** of 502+504；non-CN 25. Top 2 CN IPs = **219／262 (84%)** of CN errors.

Classes (CN): EOF／abort 122；timeout 50+29(504)；origin_refused 6；conn_reset 4；other 51.

New API GIN 7d: **502=0、503=321、524=205** — 524 HTML is **open-design.ai** upstream CF（API-192）；client often `172.18.0.4` (routing). DB `logs` type=5: 229×524 mostly **uid=3 (admin)**；heavy qq.com users (68／69) type5 rates **≪1%**.

## Classification

| Hypothesis | Result |
|------------|--------|
| Mainland systematically gets more 502 via CF | **No**（tiny rate; no CN-only 503/524 at CacheDeep CF） |
| Need 端口加速 | **No** |
| Same as concurrency-524 | **No**（upstream OD；separate） |
| Fix required now | **None** |

## Artifacts

- `docs/mainland-502.md`
- This ship note

## Kyle 書面語（短）

近七日對照顯示：內地經 Cloudflare 訪問官網的 502 比例約百分之零點零八，略高於美／港，但仍屬偶發；Cloudflare 邊對內地沒有 503 或 524。API 為 DNS 直連、無國家頭，閘道 502／504 多為長對話中斷或逾時，且集中於少數 IP，並非內地整網不通。客戶端所見 524 來自上游通道忙碌（另案處理），與「內地專屬 502」無關。現行「經 Cloudflare 到 VPS、不做端口加速」無需因本次調查而改變；線上未改配置。
