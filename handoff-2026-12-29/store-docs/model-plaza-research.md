---
cursor:
  subagentId: "bc-4120c680-f567-5825-8a3b-972291da0243"
---

# 模型廣場 research for CacheDeep

Checked 2026-12-28, about 17:00–17:15 HKT. Research only: the repo, PRs, and VPS were not changed. The Kimi work reviewed is [PR #49](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/49) on `cursor/kimi-public-model-604a` at `f6e01a8`.

## Headline findings

1. **CacheDeep has no model catalog.** `https://cachedeep.com/models/` returns the homepage. The Kimi branch adds a homepage card, a docs table, a `/pricing/` table, and a status row, but no plaza or model detail page.
2. **The live prices contradict each other.** During the peak window the homepage shows `CacheDeep 低峰` above `實時價 · 高峰時段 $0.15`, the estimator is labelled `離峰標準檔` while computing peak prices, and the hero still shows the off-peak `$0.0015`. `/pricing/` compares official peak with our off-peak and claims `省 75%`.
3. **The cache-hit-free promo is on** (`promo.cacheHitFree: true`). Only the DeepSeek homepage card shows `$0`. The Kimi card, `/pricing/`, and the docs tables still show list prices, and the promo has no end date.
4. **Model specs are missing or inconsistent.** DeepSeek has no published context, output, or parameter table. The OpenCode snippet says 1,048,576 context and 8,192 output, an older internal note says 1M and 256K, and DeepSeek's own page says 1M and 384K. Kimi's specs are known but sit inside the docs billing section.
5. **Kimi needs clear positioning.** Our Kimi price is half of Moonshot's listed $0.30 / $0.006 / $1.20, but our route has a 232K context budget and 32K output against Moonshot's 1M context. The plaza should state our limits plainly.
6. **DeepSeek is no longer scarce on price.** Many OpenRouter providers and Chinese relays sell DeepSeek V4.1 Flash at or below our rates. The plaza should compete on clarity, cache transparency, and reliability.
7. **Status and onboarding lag behind.** The status page reports 90.7% because one failed probe marks a whole day down. The console health chip is hard-coded healthy. Docs still say `幾分鐘對接 deepseek-v4.1-flash`, and the welcome credit copy says 1 Deep while live config grants 3.

## 1. What other relays show

I recorded the fields each page exposes. Nothing below is intended to be reused as copy or layout.

### Catalog cards

| Site | What a card or row shows |
|---|---|
| [OpenRouter models](https://openrouter.ai/models) | Name, author, release date, description, usage volume, context, input and output price per 1M. Filters for modality, context, price, parameters, tools, throughput, data retention. List, table, and compare views. |
| [ZenMux models](https://zenmux.ai/models) | Name, model id, usage, cache-hit rate, description, input and output modalities, input and output price, context, max output, provider count, date. Filters include protocol and reasoning mode. |
| [Novita models](https://novita.ai/models) | Input, cache read, output, context, max output, hosting and capability tags. Discounted models show the old price beside the new one. |
| [SiliconFlow models](https://www.siliconflow.cn/models) | Vendor, type, model id, release date, description, capability and use-case tags, context, parameter count. Prices live on a [separate price page](https://www.siliconflow.cn/pricing). |
| [V-API 模型广场](https://api.vveai.com/models) | Model id, input and output price, try button, description, 24-hour availability for the selected group, billing type, peak/off-peak tag, context. Filters for group, vendor, capability, modality, billing, context. |
| [Deep Token 模型广场](https://www.deep-token.com/) | Model id, channel count, discount, time-of-day tag, a small table of platform price, official price, and discount for input, output, and cache read, billing type, modality, detail link. |
| [汪汪の中转站 模型广场](https://api.hyhawang.com/model-plaza) | Model id, group, time window, input, output, cache read, cache write, group comparison. States the credit-to-currency conversion at the top. |
| [星月API 模型广场](https://api.xingyueapi.com/model-plaza) | One table per group with a description of that group, copyable model id, your price and official price for input, output, and cache, and the group rate. |
| [302.AI pricing](https://302.ai/pricing) | Model id, vendor, type, context, input, output, cache write and read, discount, time-of-day prices in Asia/Shanghai, description. Currency switch. |
| [DMXAPI pricing](https://www.dmxapi.cn/rmb) | Model name, context, max output, vendor, tags, vendor list price beside the platform price, multiplier, description. |

### Model detail pages

| Field | Where it appears and how |
|---|---|
| Model id | Copyable id in the header on [OpenRouter](https://openrouter.ai/deepseek/deepseek-v4.1-flash-1214), [SiliconFlow](https://www.siliconflow.cn/models/deepseek-ai%2FDeepSeek-V4.1-Flash), [AIHubMix](https://aihubmix.com/model/deepseek-v4.1-flash-1214), and [Novita](https://novita.ai/models/model-detail/deepseek-deepseek-v4.1-flash-1214). |
| Context and max output | Both in the header or specs on Novita, AIHubMix, V-API, and ZenMux. SiliconFlow marks max output as not provided when unknown. |
| Capabilities | Yes/no lists for reasoning, tools, JSON or structured output, vision, streaming, and prompt caching. V-API also lists reasoning levels. OpenRouter's [models API](https://openrouter.ai/api/v1/models) exposes `supported_parameters` and `endpoints`. |
| Input, output, cache prices | Per-1M table. 302.AI and Deep Token put the official price next to theirs. OpenRouter also shows the effective price customers paid and the cache-hit rate. |
| Peak and off-peak | [AIHubMix](https://aihubmix.com/model/deepseek-v4.1-flash-1214) lists separate peak and off-peak blocks with hours. V-API uses a table with a timezone note and says billing follows the request start time. [302.AI](https://302.ai/product/detail/deepseek-v4.1-flash-1214) uses Asia/Shanghai. SiliconFlow adds a time-condition column. [DeepSeek's pricing page](https://api-docs.deepseek.com/quick_start/pricing/) puts both windows in one spec table. |
| Promotions | AIHubMix shows the struck list price, the promo price, and the start and end dates. |
| Per-request examples | None of the relay model pages I opened showed a worked cost per request. 302.AI links a token calculator. Third-party calculators such as [TokenMath](https://tokenmath.net/model/deepseek-v4-1-flash) show cost per request and fixed workload scenarios. |
| Rate limits | Usually in docs rather than on the model page. [Novita](https://docs.novita.ai/guides/llm-rate-limits) lists RPM and TPM per model by account tier. [OpenRouter](https://openrouter.ai/docs/api_reference/limits) documents its limits and 429 behavior. [ZenMux pricing](https://zenmux.ai/pricing/overview) states RPM per plan. DeepSeek lists concurrency in its model table. |
| Status and performance | [ZenMux](https://zenmux.ai/moonshotai/kimi-k3.2-flash) shows an online badge, availability, throughput, and time to first token. 302.AI shows success rate, first-token latency, TPS, and average duration. V-API shows 24-hour availability. OpenRouter shows uptime and availability over 3 days and has a separate [status page](https://status.openrouter.ai/) with incident history and subscriptions. |
| Getting started | Base URL, endpoints, a code sample prefilled with the model id, and a create-key or try-in-playground button. |
| Other | FAQ, related models, comparison, usage volume, benchmarks. |

### Pattern to take away

A useful card answers five questions at a glance: what to type as `model`, what it costs, how much it can read and write, what it can do, and whether it is up. The detail page then adds the full price schedule, supported parameters, limits, an example request, and status. Chinese relays also explain the credit unit next to the prices.

### Market context

- OpenRouter's [DeepSeek V4.1 Flash 1214 endpoints](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1214/endpoints) range widely. Several providers list $0.075 / $0.0015 / $0.30, equal to our off-peak price, and some list less. OpenRouter adds a 5.5% platform fee on its Standard plan ([pricing](https://openrouter.ai/pricing)).
- A [relay price index](https://apiranking.github.io/relay-prices/deepseek/deepseek-v4-1-flash/) puts many Chinese relays below half of DeepSeek's list price. Its cheapest entries are unverified, and the index also rates whether the model is genuine, the minimum top-up, trial credit, invoicing, and refunds.
- [Moonshot](https://platform.kimi.ai/docs/guide/kimi-k3-2-flash-quickstart) lists Kimi K3.2 Flash at $0.30 input, $0.006 cached input, and $1.20 output per 1M, with a 1M context. It says the model is not yet on its self-serve platform.

## 2. What CacheDeep has today

### Live site

| Page | What is there | What is missing or wrong |
|---|---|---|
| [Home](https://cachedeep.com/) | Hero, capabilities, network section, compact price card, estimator, payment and platform lists, integration steps, FAQ. | No link to a model catalog. Price labels disagree with the active window. The `閘道運作中` indicator is static text. |
| [/pricing/](https://cachedeep.com/pricing/) | Official peak against our off-peak, estimator, Deep packs, connection details. | Static and ignores the live pricing feed and the promo. Lists a 1000 Deep pack that is not sold and omits the 10 Deep pack. Says the trial is 1 Deep. |
| [/docs/](https://cachedeep.com/docs/) | Quick start, dsh, OpenCode, and WorkBuddy guides, curl, Python, and JS samples, full DeepSeek price table, cache tips, Deep credit, errors. | No model spec section, no rate-limit numbers, no error-code reference. Raw `<code>` tags show in the errors text. The schedule is only in UTC. The live page shows literal `${API}` and `${MODEL}` in the dsh step, which the Kimi branch fixes. |
| [/status/](https://cachedeep.com/status/) | Current state, 90-day bars, uptime, manual check, latency. | No incident history, no throughput, no explanation of how uptime is computed. |
| [/console/](https://cachedeep.com/console/) | Overview, quick start for four clients, keys with total and daily limits, usage table, balance and top-up, redeem codes, invites, settings. | No model list or prices, no playground, no per-model key restriction, no usage filters or export. The health chip is always healthy. The login text mentions New API. |

I inspected the signed-in console from its source because I did not log in.

### Kimi branch

The branch adds `kimi-k3.2-flash` to the homepage hero chip, ticker, capability card, price section, integration step, and two FAQ answers. It adds a Kimi price table and limit notes to docs, a static Kimi table to `/pricing/`, a Kimi row to `/status/`, Kimi ids to the console quick start, and a `models` array to `GET /api/public/pricing`.

Still missing after that branch:

- **Model plaza:** no catalog page and no navigation entry.
- **Model detail:** no per-model page. DeepSeek has no spec sheet. Kimi's reasoning behavior is undocumented.
- **Pricing transparency:** the promo is not applied to Kimi on the homepage. The estimator covers DeepSeek only. `/pricing/` remains static.
- **Onboarding:** the docs heading and sample code still use only DeepSeek. There is no model switcher in the samples.
- **Status:** Kimi gets a row, but the page still has no incident log or performance figures.
- **Landing copy:** the pricing FAQ, estimator, footer, and page titles still describe a single DeepSeek model.

## 3. Copy rules

- Keep the hero and the pricing lead unchanged.
- **Hero wording differs from the lock.** The lock reads 「專打 Deepseek v4.1-flash；約官方一半價，快取命中打骨折。長時間任務更省錢。」 The live hero reads 「專打 Deepseek v4.1-flash；約官方價的一半，快取命中打骨折。長時間任務更省錢。」 The live wording came with the OpenDesign landing. I propose no change to either; Kyle should confirm which one is canonical.
- The pricing lead 「官方一半價。快取命中價格再低。」 matches live.
- Project preferences also lock the support line 「主打 Deepseek V4.1 Flash，官方直連，不摻水。」 I leave it in place.
- Public copy is written Chinese. Detailed dollar tables go on docs and the plaza only.
- Public pages must not mention internal routing ids, upstream suppliers, or admin operations.

## 4. Proposed plaza

### Routes

- `/models/` for the plaza and `/models/deepseek-v4.1-flash/` and `/models/kimi-k3.2-flash/` for details.
- Unknown paths currently fall back to the homepage, so these routes need real exported pages and sitemap entries.
- Add `模型廣場` to the navigation on the homepage, docs, pricing, status, and console.
- With two models, skip search and filters. Show two cards side by side and a comparison table beneath them.

### Plaza page `/models/`

1. **Header.** Title 「模型廣場」. Lead 「兩款模型共用同一組金鑰與 Base URL。價格以美元計，每 1M tokens。」
2. **Current conditions strip.** The active DeepSeek window and the next switch time in Hong Kong time, plus the promo notice when it is on.
3. **Model cards.** Each card contains:
   - Display name, vendor, and a copy button for the model id.
   - Status badge from `/api/status-history`.
   - One sentence on what the model suits.
   - Input, cache-hit, and output prices for the active window, with the other window in smaller text for DeepSeek.
   - Context and max output.
   - Capability tags: 文字、圖像、串流、工具呼叫、推理.
   - Links 「查看詳情」 and 「取得金鑰」.
4. **Comparison table.** Both models across price, schedule, context, max output, capabilities, and endpoint.
5. **Per-request examples.** Three fixed scenarios priced for each model and window.
6. **Billing notes.** 1 Deep = $0.1, the request rate limit, and links to docs, status, and the console.

### Model detail page

1. **Header:** name, copyable id, status, short description, 「取得金鑰」.
2. **Key figures:** input, cache hit, output, context, max output.
3. **Price table:** our prices by window beside the official prices for the same window, and the schedule in Hong Kong time and UTC.
4. **Cost examples and estimator:** the three scenarios plus an estimator for this model, shown in USD and Deep.
5. **Specs and capabilities:** a yes/no list, supported endpoints, and reasoning options.
6. **Parameters and errors:** supported, ignored, and rejected parameters, with the error codes they return.
7. **Limits:** requests per minute per account and what happens on 429.
8. **Status:** current state, recent availability, and a link to `/status/`.
9. **Quick start:** Base URL and curl, Python, and JS samples prefilled with this model id, plus links to the client guides.
10. **Short FAQ** and a link to the other model.

### Prices to show

USD per 1M tokens.

| Model | Window | Input | Cache hit | Output |
|---|---|---:|---:|---:|
| `deepseek-v4.1-flash` | Peak | $0.15 | $0.003 | $0.60 |
| `deepseek-v4.1-flash` | Off-peak | $0.075 | $0.0015 | $0.30 |
| `kimi-k3.2-flash` | All day | $0.15 | $0.003 | $0.60 |

- DeepSeek peak is Monday to Friday 09:00–12:00 and 14:00–18:00 Hong Kong time (01:00–04:00 and 06:00–10:00 UTC). Weekends and mainland public holidays are off-peak all day.
- Official DeepSeek is $0.30 / $0.006 / $1.20 at peak and $0.15 / $0.003 / $0.60 off-peak. Compare each window with the same official window.
- Official Kimi is $0.30 / $0.006 / $1.20. If the plaza shows this comparison, put our 232K and 32K limits beside it.
- **Promo:** while `promo.cacheHitFree` is true, show the cache-hit cell as `$0` with the list price struck through on both models, and the note 「限時活動期間，快取命中輸入不計費；未命中輸入與輸出照常計費。活動結束後恢復表列價格。」 The Kimi branch applies the promo to Kimi too.

### Per-request examples

| Scenario | Tokens | DeepSeek peak / Kimi | DeepSeek off-peak |
|---|---|---:|---:|
| 一般問答 | 2,000 input, 500 output | $0.0006 | $0.0003 |
| 程式代理一輪 | 8,000 input, 32,000 cached, 2,000 output | $0.002496 | $0.001248 |
| 長文摘要 | 100,000 input, 4,000 output | $0.0174 | $0.0087 |

During the promo the agent turn is $0.0024 at peak and $0.0012 off-peak. Add the note 「推理過程產生的 tokens 計入輸出。」 after confirming that billing behavior on both models.

### Specs to publish

| Field | `deepseek-v4.1-flash` | `kimi-k3.2-flash` |
|---|---|---|
| Context | Confirm before publishing. Official is 1M. | 232,000 tokens |
| Max output | Confirm before publishing. Official is 384K. | 32,000 tokens; larger `max_tokens` is lowered to 32,000 |
| Input | Text, image | Text, image |
| Streaming and tools | Yes | Yes |
| Reasoning | Confirm supported levels on our route | `reasoning_effort` accepted; `thinking` and `enable_thinking` ignored |
| Structured output | Confirm on our route | `json_object` only; `json_schema` returns 400 |
| Endpoint | `/v1/chat/completions` | `/v1/chat/completions` only |
| Rate limit | 90 successful and 180 total requests per minute per account, shared by both models | Same |

The rate limit comes from the November rollout record, so recheck it before publishing. Only list `/v1/responses` or `/v1/messages` for DeepSeek after testing them through our gateway.

### Data sources

- Prices and the active window: `GET /api/public/pricing`. The branch's `models` array only carries the active amounts, so DeepSeek's two windows still come from `standard.peak` and `standard.off_peak`.
- Promo: `GET /api/site-config`.
- Status: `GET /api/status-history`, using the branch's `models` array. Read only; do not trigger a probe from the plaza.
- Specs: one shared model catalog file used by the plaza, docs, console, and ideally `GET /v1/models`.
- Render the list prices into the static HTML so the page works without JavaScript and for crawlers.

## 5. Proposed landing-page copy

Current text is what the live homepage renders. Where the Kimi branch already changed a line, I note it.

| Location | Current | Proposed |
|---|---|---|
| Navigation | 能力 · 定價 · 文件 · 接通 · DeepSelect · 常見問題 | 模型廣場 · 能力 · 定價 · 文件 · 接通 · DeepSelect · 常見問題 |
| Hero chip (Kimi branch) | 新模型 kimi-k3.2-flash → | 新模型 kimi-k3.2-flash →, linking to `/models/kimi-k3.2-flash/` |
| Hero stat | $0.0015 命中 · 每 1M | Keep a compact figure but bind it to the active window and promo, and label it 「DeepSeek 命中 · 每 1M」 |
| Hero footer | USD · 離峰標準檔 | USD · 每 1M tokens |
| Hero index | 送 Flash | 選模型 |
| About link | 閱讀計價方式 | 瀏覽模型廣場, linking to `/models/` |
| Capability 01 | 單一模型 / 只用 deepseek-v4.1-flash。文字、圖像同一名稱。 (branch: 兩款模型 / deepseek-v4.1-flash 與 kimi-k3.2-flash，皆支援文字與圖像。) | 兩款模型 / deepseek-v4.1-flash 與 kimi-k3.2-flash 共用同一組金鑰，皆支援文字與圖像。規格與價格見模型廣場。 |
| Capability 03 | 未命中 / 命中分開計價。命中 $0.0015 / 1M。 | 未命中與快取命中分開計價，命中價格為未命中的五十分之一。 |
| Pricing intro | 實時價對官方高峰。倍率一眼可見。完整價目見文件。 | DeepSeek 依高峰與離峰計價，Kimi 全日同價。完整價目見模型廣場。 |
| Price card label | CacheDeep 低峰 | CacheDeep · DeepSeek V4.1 Flash |
| Price card tiers | 高峰 · 0.5× / 離峰 · 0.25× | 高峰 / 離峰 |
| Official card label | 對照鎖定 | 官方牌價 |
| Price caption | 高峰約官方 0.5×，離峰約官方 0.25×。數字接實時定價；完整價目見 文件。 | DeepSeek 在高峰與離峰時段均為同時段官方價格的一半。完整價目見模型廣場。 |
| Kimi card caption (branch) | 同一組金鑰與 Base URL，模型改填 kimi-k3.2-flash 即可。支援文字、圖像、串流與工具呼叫。詳見 文件。 | 沿用同一組金鑰與 Base URL，將模型改為 kimi-k3.2-flash 即可。支援文字、圖像、串流與工具呼叫。詳見模型詳情。 |
| Estimator label | USD 離峰標準檔 | USD · DeepSeek 高峰時段 (follows the active window and selected model) |
| Integration heading | 三步接通。 (four steps are listed) | 快速接通。 |
| Step 1 | 註冊並開金鑰 / 到控制台註冊，拿 Bearer sk-…。 | 註冊並建立金鑰 / 於控制台註冊帳號，建立 sk-… 金鑰。 |
| Step 2 | Base URL 設成下面這個。 | 將 Base URL 設為以下網址。 |
| Step 3 | 送出 Flash / 模型填 deepseek-v4.1-flash。 (branch adds kimi-k3.2-flash) | 選擇模型並送出 / 模型填入 deepseek-v4.1-flash 或 kimi-k3.2-flash。 |
| Step 4 | 控制台看用量。長任務固定前綴更省。 | 於控制台查看用量。長時間任務保持前綴不變，可提高快取命中率。 |
| FAQ 1 | deepseek-v4.1-flash。文字與圖像同一個名稱。 (branch lists both) | 目前提供 deepseek-v4.1-flash 與 kimi-k3.2-flash，兩者皆支援文字與圖像輸入。各模型的規格請見模型廣場。 |
| FAQ 3 | 官方一半價。快取命中價格再低。離峰輸入未命中 $0.075、命中 $0.0015、輸出 $0.30（每 1M）。詳見文件。 | DeepSeek 在高峰與離峰時段均為同時段官方價格的一半；Kimi 全日採用固定價格。兩款模型的快取命中輸入均另以較低價格計算。完整價目請見模型廣場。 |
| New FAQ | — | 兩款模型應如何選擇？ / 需要較長上下文或離峰低價時，建議使用 deepseek-v4.1-flash；偏好固定價格或 Kimi 的回應風格時，可選擇 kimi-k3.2-flash。 |
| New FAQ | — | 快取命中免費活動適用哪些模型？ / 活動期間，兩款模型的快取命中輸入均不計費。活動結束後恢復表列價格。 (shown only while the promo is on) |
| FAQ caption | One public model. deepseek-v4.1-flash (branch: Two public models.) | 兩款公開模型 / deepseek-v4.1-flash · kimi-k3.2-flash |
| Footer blurb | 主打 Deepseek V4.1 Flash，官方直連，不摻水。官方一半價，快取命中再低。 | 主打 Deepseek V4.1 Flash，官方直連，不摻水。另提供 Kimi K3.2 Flash。官方一半價，快取命中再低。 |
| Footer links | 產品：定價 · 能力 · 連線優勢 · 接通方式 · DeepSelect | Add 模型廣場 first |
| Page title | CacheDeep — 官方價的一半，快取命中再打骨折。 | Keep |

The new FAQ on choosing a model should only claim a longer DeepSeek context once that limit is confirmed. The footer line 「官方一半價」 then covers both models, which holds against Moonshot's listed price.

## 6. Ranked gap list

| Rank | Gap | Why it matters | Fix |
|---:|---|---|---|
| 1 | Inconsistent live prices | Visitors see conflicting windows and a 75% saving claim. | Bind every price and label to `/api/public/pricing`, compare like-for-like windows, and load the feed on `/pricing/`. |
| 2 | No model plaza | Customers cannot see or compare the two models in one place. | Build `/models/` and add it to navigation. |
| 3 | No model detail or confirmed DeepSeek specs | Agent clients need context and output limits. | Confirm DeepSeek limits and parameters, then publish detail pages from one catalog. |
| 4 | Promo shown unevenly | Kimi and `/pricing/` show list prices during the promo. | Apply the promo to both models everywhere, with the list price struck through. |
| 5 | Stale trial and pack copy | `/pricing/` and the console say 1 Deep while config grants 3; `/pricing/` lists the wrong packs. | Read `welcome_deep` and the live pack list. |
| 6 | Status is hard to trust | One failed probe marks a day down, giving 90.7%. There is no incident history, and the console chip is fixed. | Compute uptime from samples, add an incident list, and wire the homepage and console indicators to real status. |
| 7 | Onboarding is single-model | Docs heading, samples, and titles still center on DeepSeek. | Add a model switcher to samples and update docs, titles, terms, and privacy. |
| 8 | Limits and errors are undocumented | No published rate limit or error-code table; raw HTML shows in docs. | Publish the rate limit and an error-code reference. |
| 9 | Client support claims lack guides | The homepage lists Cursor, Claude Code, Continue, Cline, and Hermes, but docs cover only dsh, OpenCode, and WorkBuddy. | Test each client, especially Claude Code's Anthropic-style endpoint, and add guides or remove the claim. |
| 10 | Estimator covers one model | No Kimi estimate and no per-request examples. | Add a model selector and fixed scenarios. |
| 11 | `/v1/models` has no metadata | Clients cannot fill in context or output limits. | Add context, output, and capability fields from the shared catalog. |
| 12 | Console lacks model controls | No model filter, export, per-model key limits, or expiry. | Add usage filters and export, then key model limits and expiry. |
| 13 | No playground | Most surveyed relays let visitors try a model. | Add a simple console playground later. |
| 14 | Holiday calendar ends in 2026 | The pricing feed covers only 2026 holidays. | Add the 2027 mainland holiday list. |
| 15 | Trust and support pages are thin | No changelog, refund detail, or data-retention statement for prompts. | Add a changelog and clarify refunds and prompt retention. |

## Decisions for Kyle

1. Which hero wording is canonical.
2. Whether the plaza should show Kimi's official price comparison.
3. Whether to publish the per-account rate limit.
4. Whether `/pricing/` stays as a separate page or points to the plaza for detailed prices.
