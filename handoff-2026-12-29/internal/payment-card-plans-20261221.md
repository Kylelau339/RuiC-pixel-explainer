---
cursor:
  subagentId: "bc-ae27d26f-9705-590a-8041-dd352ce8ef61"
---

# Day / week / month unlimited cards — OPCPay second project

Date: 2026-12-21 (Asia/Hong_Kong). Diagnosis only. No Live change, no platform project created, no secrets recorded.

## Answer

**Partial.**

A new 一人付 project on the same merchant account can sell **week and month** time-boxed access. It cannot sell a native **day card**. Creating that project does not by itself grant unlimited CacheDeep usage: our sidecar today credits Deep from point SKUs, and New API bills the wallet. A pass also needs our own fulfillment, expiry, and abuse limits, and “unlimited” is a cost risk against OpenDesign / DeepSeek Flash upstream.

The current CacheDeep project cannot be switched from 积分包 to 时长包, and cannot add a second billing mode.

## Platform

The collection UI in the question is **一人付 (OPCPay)**, operated by **碳基圈**, wrapping Alipay **即刻收 / NowPay** (platform mode, not Alipay direct mode).

Evidence:

- Live pay path is OPCPay. Store and repo docs: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/opcpay-integration.md`, `/agent/repos/RuiC-pixel-explainer/docs/opcpay-integration.md`.
- Public site: `https://ai6666.com/opcpay/`. Merchant console route `/opcpay/console/` redirects to login. Nav labels match the screenshot: 首页 / 开通收款 / 接入文档 / 我的项目 / 经营后台. Buttons 推广, 已配置详情, 管理后台, API Key, 改价, 删除 are in public console bundle `PayConsole-q__DtKAy.js`.
- Screenshot top tabs (火了没, 一人付, Solo Company, …) are site products, not extra CacheDeep projects.
- Discovery snapshot `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/data/product-discovery.json`: `product_name` CacheDeep, `billing_mode` `QUANTITY` (积分包 is `QUANTITY` + `quota_unit=POINT`).
- Upstream Alipay guide: `https://aipay.alipay.com/docs/vibe-pay/nowpay/platform/platfrom-guide.md`. 碳基圈 is listed as a Vibe Pay partner on `https://aipay.alipay.com/products/vibe-pay`.

`docs/deploy-handoff.md` only notes that Stripe + OPCPay were planned; it does not describe mode lock or package caps. `docs/credits-paywall-plan.md` is a one-line paywall redesign note.

## What the platform allows

| Question | Finding | Evidence |
| --- | --- | --- |
| Multiple projects per account? | **Yes.** Console lists 全部项目 / N 个项目 and has 新建收款项目. No public per-account project cap was found. | Public console JS `PayConsole-q__DtKAy.js`; business console filters 全部项目. This run did not log in, so Kyle’s live project count was not re-read. |
| Own API key per project? | **Yes.** Key is created on that project’s flow. Payment-info page: 一人付 API 凭证只访问它所属的项目. OpenAPI: 凭证所属项目，不能查询其他项目. Sidecar uses one env `opcpay_api_key` and `new opcpay()`. | `https://ai6666.com/opcpay/payment-info/` (copy in `PayInfo-PPBigsNe.js`); OpenAPI `https://ai6666.com/opcpay/api/v1/pay/developer/openapi.json`; `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js`. |
| Own callback? | **Page return, not a payment webhook.** `callback_url` must be HTTPS and the same host and port as that project’s official site. It is not payment proof. | OpenAPI `PurchaseInput.callback_url`. Current CacheDeep return is `/console?tab=credits&pay=return` (`docs/opcpay-integration.md`). |
| Server webhook? | **Per project, optional.** Events are entitlement/consumption, not `payment.succeeded`. CacheDeep today polls `transactionQuery` and does not use the OPCPay webhook. | OpenAPI capabilities `webhook_events`; FAQ in the public docs bundle. Older finance note “OPCPay payment-success webhook (not offered)” is still true for payment-success; entitlement webhooks do exist. |
| Billing mode immutable? | **Yes, one mode per project.** Public guide: 「一个项目选一种模式」. Create form locks 收费方式 when `configuration_locked`. Alipay: one `billing_mode` per product; re-init returns already configured; enable/disable does not change mode. | Docs bundle `main-site-BnsBVgd-.js`; `PayProject-VwNumvbC.js`; Alipay platform guide and `charge.modify`. |
| Can the current project add 时长包? | **No.** CacheDeep is already 积分包. A different mode needs a new project. | Live discovery `QUANTITY`; guide one mode per project. |
| Package cap | **CacheDeep ops lock is 5 SKUs.** Public OPCPay and Alipay docs say “多个档位” and do not publish 5 or 6. This run did not open the Alipay 即刻收 form, so 5 vs 6 was not re-counted there. | `docs/finance-opcpay.md` “max 5” / “5-SKU platform limit”; `docs/opcpay-integration.md` API-234 reused the same 5-SKU slot; `preferences.md` Deep packs max 5. Live ladder is 5 packs. Nov 15 discovery also listed 5 SKUs. |
| 改价 | **Documented in the merchant UI, not in our CacheDeep 改价 docs.** Console 改价 opens 「使用支付宝扫码修改价格」. That changes package price. It does not change billing mode. CacheDeep doc “改价” in `docs/backend-runbook.md` is New API `GroupRatio`, a different action. Alipay **platform-mode** OpenAPI text says the platform integration scope does not include 商品改价; price edits are on the Alipay management page. Direct-mode blog says merchants can change price in the mini program. | `PayConsole-q__DtKAy.js`; Alipay platform guide; `https://aipay.alipay.com/article/blog/jikeshou-20261124`. |
| Day card | **Not a native duration.** Periods are `WEEK` / `MONTH` / `QUARTER` / `YEAR`. Platform guide: 不包含任意天数. OPCPay UI copy: 按周、月、季度或年使用. No `/天` label in the console price formatter. | Alipay guide; OpenAPI `duration_period` enum; `PayConsole` map `{WEEK:/周, MONTH:/月, QUARTER:/季度, YEAR:/年}`. |
| Auto-renew / in-period repurchase | **No.** Duration does not auto-renew. While a duration entitlement is valid, the product does not offer another purchase. After expiry, buy again. | Alipay guide; OPCPay FAQ: 当前不提供自动续费. Refund and consume-reversal APIs are still closed (`capabilities.refund=false`). |

## What a second project would require on our side

A second project only creates week/month Alipay entitlements. CacheDeep still has to turn `access()` `ALLOW` into API usage.

1. **Separate credential and client.** New secret file, not the current `opcpay_api_key`. Sidecar today constructs one `opcpay()` client. A second project needs a second client (or process) so point purchases and pass purchases cannot settle on the wrong product.
2. **Purchase + confirm.** Same rules as today: page return is not paid. For 时长包, confirm with `transactionQuery` and/or `access()` until `decision=ALLOW` and `access_granted=true`, then store `valid_from` / `valid_until`. Do not call `consume` (409: 买断/时长只查询权益). Do not reuse `settlePaid`, which requires a Deep amount and returns `cannot_resolve_deep_from_sku` when the SKU is not a Deep pack (`opcpay-sidecar/lib/store.js`).
3. **Return URL.** `callback_url` host must match the new project’s official site. A distinct console return (for example a pass tab) is enough if the host stays `cachedeep.com`. Optional: configure that project’s entitlement webhook; still re-query `access()` because notices are not payment-success and can repeat or arrive out of order.
4. **Fulfillment.** Grant a time-boxed pass in our ledger, keyed by the OPCPay purchase idempotency key.
   - **Preferred brake:** a dedicated New API group for pass holders, with a hard daily/period token or quota cap, plus the existing per-user RPM. Restore the previous group at `valid_until`.
   - **GroupRatio 0** matches the old site-wide free window (`docs/free-api-rpm-promo.md`) and must stay per-user. A global `GroupRatio=0` would zero billing for everyone. New API rc.51 has RPM and no native TPM; wallet is the token brake today (`docs/api-security-audit.md`). GroupRatio 0 removes that brake.
   - **Time-boxed quota** (credit a large Deep balance, claw back at expiry) is weaker: unused quota can be spent in a burst, and clawback is an admin operation we already treat as limited.
5. **Expiry job.** Alipay expires the entitlement at `valid_until`. Our group or quota must expire on the same timestamp, including process restart. The free-card job is a different product (3-day cache-hit rebate) and is not a pass engine (`docs/free-card-billing.md`).
6. **Abuse limits.** Pass traffic needs a cap the wallet no longer provides: daily token budget, concurrency, one active pass per account, signup/device farm checks already used for welcome Deep and extension trial. Existing customer RPM is 90 success / 180 total per minute, which still allows large daily volume.
7. **Finance.** Record pass orders as their own product, not Deep packs. OPCPay fee lock remains 1.0% of CNY gross. Invite / first-top-up bonuses are defined on paid Deep and should not fire from a pass unless that is an explicit decision.
8. **Copy.** Duration is calendar week/month, not 7/30 days, and not auto-renew. No refund API on this rail today.

### Cost risk

Unlimited (or near-unlimited) passes sell against OpenDesign Go Plus upstream, not against Deep wallet revenue.

Locked upstream figures (`preferences.md`, `docs/od-14-plan-margin.md`, 2026-11-29): Go Plus new-account deal about **$14/mo**; monthly official-equivalent face about **$160**; Plus 7-day window about **$74**. Customer traffic after the free window was about **98% cache hit**. Current sell price is half official on miss/output, and cache-hit input is **$0** while the hit-free promo stays on. A pass user who misses cache, or who runs long outputs, spends upstream credit that the pass price may not cover. A small number of heavy users can drain a 7-day OD window. Day/week/month “unlimited” should be priced and capped as a fair-use product.

## Same result without a second project

| Path | Works? | Why |
| --- | --- | --- |
| Add week/month SKUs on the current CacheDeep project | **No** | Project is 积分包. One mode per project. All 5 Deep SKU slots are in use. |
| Sell a “月卡” as a point pack | **No, not as a real pass** | A `QUANTITY`/`POINT` purchase only adds `quota_amount` points. Alipay will not store a week/month entitlement. Our sidecar maps quota to Deep and credits the wallet. Renaming a pack does not create a time box. |
| Replace one Deep pack with a fake card SKU | **No** | Still a point SKU, and it would drop a live Deep pack. |
| Stripe Checkout (already live) | **Yes for day, week, and month** | Stripe session is our product catalog, not OPCPay’s 5-SKU / one-mode lock. Webhook already settles through the sidecar. Today it only sells Deep packs (`docs/stripe-integration.md`). A pass still needs the same fulfillment, expiry, and abuse work as the OPCPay pass project. Stripe is HKD, card + WeChat, not the Alipay 一人付 rail. |
| Our own checkout that writes a pass after some other payment | **Only if we operate that payment** | OPCPay cannot be bent into duration mode on the point project. |

So: Alipay week/month cards need a **new 一人付 project**. A **day card** is not available on 一人付/即刻收 duration SKUs; Stripe (or another checkout we control) is the path that can sell a 1-day pass. Neither path is finished until CacheDeep grants and expires the pass and caps usage.

## Not verified in this run

- Merchant console after login (project count, whether the Alipay form shows 5 or 6 tiers, exact moment `configuration_locked` flips).
- Whether two projects may share `https://cachedeep.com/` as the official URL.
- Live `product()` (no API key used; diagnosis forbids secrets).
- Alipay category review for a second CacheDeep listing. Existing project is already open; a new listing can be reviewed again. Not assessed here.

## Sources

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/opcpay-integration.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/finance-opcpay.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/stripe-integration.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/deploy-handoff.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/credits-paywall-plan.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-14-plan-margin.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`
- `/agent/repos/RuiC-pixel-explainer/docs/opcpay-integration.md`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js`
- `https://ai6666.com/opcpay/docs/` (guide embedded in public JS)
- `https://ai6666.com/opcpay/api/v1/pay/developer/openapi.json`
- `https://aipay.alipay.com/docs/vibe-pay/nowpay/platform/platfrom-guide.md`

## 次数包 as a time window

Date: 2026-12-21 (Asia/Hong_Kong). Diagnosis only. No Live change, no project created, no secrets used.

### Answer

**Partial.**

一人付 / 即刻收 **次数包** sells a count balance. Each CacheDeep/OPCPay service consume deducts **1**. The platform does not sell a day, week, or month window on a count pack, and public docs do not say unused counts expire. Our gateway can refuse service after a clock we store, including a 1-day clock. That overlay is a CacheDeep rule. Alipay will still hold leftover counts after our clock, and the live CacheDeep project is locked to 积分包, so a count-pack overlay needs a new 一人付 project (or Stripe, which does not need counts at all).

Unlimited use inside that clock is a CacheDeep fair-use policy. The platform will not cap tokens or calendar time for a count pack.

### What 次数包 sells

| Item | Finding | Evidence |
| --- | --- | --- |
| Mode | `billing_mode=QUANTITY`, `quota_unit=COUNT`. OPCPay label 次数包. | OPCPay docs bundle; Alipay platform guide and direct guide. |
| What a purchase adds | Each charging option has integer `quota_amount` ≥ 1. Purchase adds that many counts. Example SKU name in the docs: 「20次包」. | OpenAPI `ChargingOption.quota_amount`; Alipay guide: 用户购买后增加相应次数. |
| Repeat purchase | Allowed. New counts add to the current balance. | Both Alipay guides: 可加购，新增额度累加. |
| Consume per call | OPCPay OpenAPI: COUNT consume `amount` is fixed at **1**. Alipay `quota.verify`: COUNT 单次扣减传 1. Both guides: 次数核销也必须显式传入 `amount=1`. OPCPay buyer copy: 「买一批次数，每次服务扣 1 次」. Merchant UI description: 「每次服务扣减固定次数」. | OpenAPI `ConsumeInput.amount`; `https://aipay.alipay.com/docs/vibe-pay/nowpay/platform/api_list/quota_verify.md` (amount row); platform and direct guides. |
| Balance query | `access()` / `quota.query` returns `total`, `used`, `remaining`, `as_of_time`. Quantity access sets `requires_consumption=true`. `access_granted` on a quantity product means the balance covers this `amount`. It does not mean the count was deducted. Query does not reserve quota. | OpenAPI access example 「次数或积分余额」; `valid_from` / `valid_until` presence is 「仅时长包且 ALLOW 时返回」. Alipay `quota.query`: 查询只提供当前余额，不预占额度. |
| Service delivery | Delivery requires `SUCCEEDED` consume. Query success is not delivery proof. Consume success cannot be reversed. | OpenAPI consume notes: 服务交付另做幂等，当前无核销撤销或自动返还. Alipay guide: 当前能力不提供核销成功后的自动返还. Capabilities: `consumption_reversal=false`, `refund=false`. Refund routes return 501. |
| Purchase-link clock | `expire_time` is 「购买入口失效时间」. It is the purchase URL lifetime, not a quota expiry. | OpenAPI `Purchase.expire_time`. Direct guide: purchase-entry default validity is 30 minutes. |
| Calendar window on the SKU | Count SKUs have `quota_amount`. They have no `duration_period` and no `valid_until`. Duration periods remain `WEEK` / `MONTH` / `QUARTER` / `YEAR` only. | OpenAPI `ChargingOption`; Alipay duration table. |

Live CacheDeep is `QUANTITY` / `POINT` with five Deep SKUs. The sidecar `settlePaid` path credits Deep from point quota. A count project would not use that Deep mapping. Mode stays locked on the current project.

### Do unused counts expire?

**Public NowPay / OPCPay docs do not document unused counts as expiring.**

- Quantity access and quota query have no `valid_until`. Duration `ALLOW` is the only path that returns `valid_from` / `valid_until`.
- OPCPay business UI (`PayBusiness-CkLxrecu.js`): if the snapshot has `remaining`, status is **有剩余额度**, **额度已用完**, or **暂无额度**. **已到期** and **有效至** are used only when `valid_until` is present.
- Purchase `expire_time` is not quota expiry.
- OPCPay guide line 「支付宝管理用户权益、有效期以及剩余次数或积分」 groups duration validity with count/point balances. It does not publish a count-pack expiry date.

Ambiguity to keep: platform-mode `quota.query` and the OPCPay OpenAPI describe `total` as 「当前纳入聚合的有效发放额度」 / 「当前有效发放额度的聚合总量，不是所有历史购买总量」. The docs do not define what drops a grant out of that aggregate. This run found no rule that unused counts fall to zero after N days, and no logged-in balance was queried.

`https://aipay.alipay.com/article/5062` discusses **SkillPay** call-count pack expiry. That is a different product. It is not evidence that NowPay 次数包 counts expire.

### Package cap

Same finding as the first section. CacheDeep ops docs treat the 碳基圈 listing as **max 5 SKUs** (`docs/finance-opcpay.md`: “5-SKU platform limit”; API-234 reused the fifth slot). Public OPCPay and Alipay docs say a mode can have 多个档位 and give count examples 「20 次包」 and 「100 次包」. They do not publish 5 or 6. This run did not open the Alipay 即刻收 form, so 5 vs 6 was not re-counted. A new 次数包 project would have its own tier list; whether that list is also capped at 5 is unverified, and CacheDeep’s own listing practice is 5.

### Can our gateway map a count pack onto a time window?

**Yes as our overlay. The platform will not enforce the window.**

Two overlays, both requiring a new `QUANTITY`/`COUNT` project because the live project cannot add 次数包:

1. **Buy N counts, we allow use only until our `valid_until`.** Alipay still stores the counts and will accept `quota.verify` after our clock if `remaining` is still positive. We must refuse service ourselves. If we leave leftover counts, the hosted page and `remaining` still show a balance the buyer may expect to use. If we consume the leftovers at our expiry, that consume is irreversible and the buyer loses counts we refused to honor as usage.
2. **Consume 1 per request and also enforce a calendar window.** The platform enforces the count. We enforce the clock, the day length, stacking rules, and fair-use. This product is a request cap plus a window. One API request is not one CacheDeep “use”: token cost varies. RPM today is 90 success / 180 total per user-minute (`docs/api-security-audit.md`). Ninety requests a minute can exhaust a count pack quickly, or, if we stop consuming and treat `remaining > 0` as a ticket, the same RPM can burn OpenDesign quota.

True “unlimited within the window” means we do not use the count as the cost brake. A workable ticket shape is: sell a small `quota_amount` (often 1), consume once at activation, then gate every later request on our clock and a token cap. After that consume, `remaining` can be 0, so Alipay will not stop later calls. We become the only gate. Delivery still needs that one `SUCCEEDED` consume; a balance check alone is not enough.

A day card is possible only on our clock. Native 时长包 still has no `DAY`.

Coverage gap on the live API path: `api.cachedeep.com/v1` goes through the routing proxy to New API, which bills the wallet. Sidecar `POST /consume` is a session route and is not on that `/v1` path. A count window that must cover API keys has to be enforced on the proxy or New API, not only in the console.

Stripe Checkout, already live, can sell day/week/month without a count pack. It still needs the same fulfillment, expiry, and abuse caps.

### Platform enforces vs we enforce

| Rule | Platform (一人付 / 即刻收) | CacheDeep would have to enforce |
| --- | --- | --- |
| Grant counts on paid purchase | Yes, `quota_amount` added after pay confirms | Confirm pay by query. Page return is not paid. |
| Deduct 1 per consume | Yes, atomic `quota.verify` / OPCPay `consume` | Call consume at a defined delivery point; retry the same idempotency key |
| Stack repeat purchases | Yes | Decide whether a second purchase extends our clock, stacks a second pass, or only adds unused counts |
| `remaining` precheck | Yes, query only | Refuse service when our clock has ended even if `remaining > 0` |
| Calendar `valid_until` | Duration packs only | Store and enforce our own start and end, including a day length |
| Unused-count expiry | Not documented | If we promise a window, we must stop honoring counts after it and say what happens to the leftover |
| Token / upstream cost | No | Daily token or request cap, concurrency, RPM; wallet is today’s token brake and a pass removes it |
| Abuse | No count-pack farm rule published here | One active pass, shared-key and multi-account checks already used for welcome Deep and trials |
| Refund / consume reversal | Closed on this OPCPay rail | Manual support process; cannot auto-return a consumed count |

### Abuse and refund gaps

- **Leftover balance after our clock.** Platform `remaining` stays positive unless someone consumes. Buyers, the Alipay purchase page, and OPCPay 经营后台 will still show counts. Refusing service then is a dispute unless the sale copy says the counts are only usable inside the window, and support can handle the leftover.
- **No refund API and no consume reversal.** OPCPay `capabilities.refund=false` and `consumption_reversal=false`. A mistaken consume cannot be given back through the API.
- **Consume vs delivery.** If we consume first and upstream fails, the count is gone. If we deliver first and consume fails, we gave service without a deduction. The guide leaves this order to us and requires a consistent recovery design.
- **Ticket then unlimited.** After activation consume, platform balance no longer limits use. Heavy users, shared keys, and new accounts can spend OpenDesign / DeepSeek Flash credit. Locked upstream figures remain about $14/mo Go Plus, about $160 monthly face, about $74 in a 7-day window (`docs/od-14-plan-margin.md`).
- **Per-request consume.** A chat or agent turn can be many HTTP requests or one long stream. Counting “1” per HTTP request, per message, or per activation changes both the buyer’s balance and our margin. The platform will deduct 1 for each successful consume we send.
- **Stacking.** Quantity mode allows repurchase while counts remain. Our clock must define whether a second buy extends time. Native 时长包 blocks repurchase while valid; a count pack does not.
- **Direct API keys.** A console-only gate leaves `sk-` traffic on the wallet path. Any window rule has to cover `api.cachedeep.com/v1`.
- **Copy mismatch.** Selling 「日卡 / 周卡 / 月卡」 while Alipay records a count balance will show 剩余次数 to the merchant and can show counts on the hosted purchase page. Support has to explain two ledgers.

### Not verified for this section

- Merchant console after login, and the Alipay tier form (5 vs 6).
- Whether platform-mode 「有效发放额度」 ever drops unused counts out of `total` / `remaining`.
- Live `product()` on a COUNT project (none exists for CacheDeep; no API key used).
- Whether a new project may use `https://cachedeep.com/` as its official URL.

### Sources for this section

- `https://ai6666.com/opcpay/docs/` (guide and mode table in public JS `main.js`)
- `https://ai6666.com/opcpay/api/v1/pay/developer/openapi.json`
- Public business UI bundle `PayBusiness-CkLxrecu.js`
- `https://aipay.alipay.com/docs/vibe-pay/nowpay/platform/platfrom-guide.md`
- `https://aipay.alipay.com/docs/vibe-pay/nowpay/direct/nowpay-direct.md`
- `https://aipay.alipay.com/docs/vibe-pay/nowpay/platform/api_list/quota_query.md`
- Alipay `quota.verify` amount rule, read from `https://aipay.alipay.com/llms-full.txt` (COUNT 单次扣减传 1)
- `https://aipay.alipay.com/article/5062` (SkillPay only; not used as NowPay expiry proof)
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/finance-opcpay.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/opcpay-integration.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/api-security-audit.md`
- `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js` (`POST /consume`)
- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/README.md` (`api.cachedeep.com/v1`)
