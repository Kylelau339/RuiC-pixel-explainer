# CacheDeep SEO + GEO plan

Updated: 2026-11-21 (UTC) · API-126 live

## Goal

讓 CacheDeep 可被 Chrome／Google 搜尋與 AI 回答引擎發現與正確引用：清楚的實體事實（品牌、Base URL、公開模型、定價主張），可爬的 HTML／sitemap／robots／llms，以及穩定的 indexability。

## Locked product facts（勿改價）

| 欄位 | 值 |
|------|-----|
| Brand | CacheDeep |
| Site | https://cachedeep.com/ |
| Base URL | https://api.cachedeep.com/v1 |
| Public model | `deepseek-v4.1-flash` only |
| Pricing claim | 官方一半價。快取命中價格再低。 |
| Credits | Deep；控制台支付寶／Stripe |
| Contact | CacheDeep@outlook.com |
| GTM | GTM-M3LJ8TJK（已上線） |

完整美元價目只在文件；本計畫不改 `group_ratio`／價目數字。

## Audit snapshot（ship 前）

| 項目 | 狀態 |
|------|------|
| Title / description / OG / Twitter | 有，但標題偏短；status／privacy description 有重複句 |
| Canonical | 有，指向 apex |
| robots.txt | 有，缺 `/admin` Disallow |
| sitemap.xml | 有，缺 `/pricing/`、`lastmod`、hreflang |
| link `sitemap-index.xml` | 404（已改為 `/sitemap.xml`） |
| llms.txt | 有 |
| ai.txt | 缺 → 已補 |
| JSON-LD Org + SoftwareApplication + FAQ | 有；`sameAs: ["#",…]` 無效；FAQ 偏英文 |
| `/pricing` | SPA fallback 回首頁（canonical `/`）→ soft duplicate |
| `/admin` | `noindex,nofollow`（正確） |
| www vs apex | 兩者 200；canonical 已指 apex |
| GTM | 已上線 |

## Shipped surface

| URL | Title 方向 |
|-----|------------|
| `/` | CacheDeep · DeepSeek Flash API｜官方一半價 |
| `/docs/` | CacheDeep · 快速開始｜Base URL 與 deepseek-v4.1-flash |
| `/pricing/` | CacheDeep · 定價｜官方一半價，快取命中另列 |
| `/console/` | CacheDeep · 控制台｜金鑰、用量與 Deep 儲值 |
| `/status/` | CacheDeep · 服務狀態｜deepseek-v4.1-flash 可用性 |
| `/privacy/` | CacheDeep · 隱私權政策 |
| `/admin/` | noindex（維持） |

Crawl / AI files:

- https://cachedeep.com/robots.txt
- https://cachedeep.com/sitemap.xml
- https://cachedeep.com/llms.txt
- https://cachedeep.com/ai.txt

GEO：首頁 `#cd-geo-entity`、定價頁、狀態頁「關於本服務」皆為靜態 HTML（非只靠 JS）。

## Source of truth

- Markup：`internal/frontend-template/`（含 `pricing.html`）
- Emit：`internal/cachedeep-web/scripts/emit-static-html.mjs`（marker `api126-seo`）
- Port：`scripts/port-from-template.mjs`（含 pricing route + `ai.txt`）
- Live：mounted stamp `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` via `frontend-live`；in-place sync + `caddy reload` only

## Kyle — Google Search Console（本船未代做）

1. **驗證 property**：建議 Domain property `cachedeep.com`（含 www／apex），或以 URL-prefix `https://cachedeep.com/` 驗證（DNS TXT 或 HTML meta／檔案；GTM 已在站上，可用 GTM 驗證若 GSC 提供該選項）。
2. **提交 sitemap**：`https://cachedeep.com/sitemap.xml`（Sitemaps → 新增）。
3. **檢查 indexability**：URL 檢查工具抽樣 `/`、`/docs/`、`/pricing/`、`/console/`、`/status/`；確認未被 noindex；`/admin/` 應維持排除。
4. **可選**：對上述 URL「要求建立索引」（新站／新頁加速發現，非保證排名）。
5. **可選 www→apex**：Cloudflare Redirect Rule／Bulk Redirect `www.cachedeep.com/*` → `https://cachedeep.com/$1`（301），減少雙主機；目前 canonical 已指 apex。
6. **可選**：在 GSC 連結 GA4／GTM 容器 `GTM-M3LJ8TJK` 所對應的分析資源（若已在 GTM 內建 GA4 tag）。

Agents 無法代替 Kyle 完成 GSC 擁有者驗證與 sitemap 提交。

## Out of scope

- 改價／改 `group_ratio`／公開第二模型
- 公開 Admin 備註
- 新 GA4 Measurement ID（沿用 GTM-M3LJ8TJK）
- 強制 empty-stamp／`docker compose --force-recreate`
