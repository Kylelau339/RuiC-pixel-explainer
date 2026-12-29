---
cursor:
  subagentId: "bc-1522e5dc-3d9a-5a4f-8cf4-25bb8e8bfd23"
---

# Pass billing spec review — 2026-12-21

Read-only. No implementation, no PR, no deploy, no secrets.

Scope: Kyle’s day/week/month pass spec (judged against the repo, not taken as locked policy) versus git `main` of `Kylelau339/RuiC-pixel-explainer` at `cd7b2fc`, open PR [#47](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/47) (`cursor/opcpay-pass-checkout-f0d1`, head `a218036`), open PR [#46](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/46) (`cursor/upstream-model-1214-f853`, head `025d08a`), and `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`.

Live VPS was not SSH’d in this pass. Live facts below are from repo compose/docs and the 2026-12-20 read-only check in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/low-token-usage-20261220.md`. OpenDesign public pages were fetched on 2026-12-21.

The pasted spec body was not saved as its own store file. This review uses the assignment summary plus the product locks. Numbers in the spec are treated as proposals unless a preference lock says otherwise.

## Verdict

The live stack is New API + routing-proxy + opcpay-sidecar. Customer PAYG is a Deep wallet on New API SQLite. Sidecar ledgers are JSON files. There is no Postgres gateway, no Redis, and no `/admin/plans`.

PR #47 already covers a smaller count-pack checkout and an admin ledger. It does not cover `/v1`, does not waive the Deep wallet, and does not implement the spec’s token caps, concurrency leases, tok/s pacing, Stripe passes, or refund revoke.

Several spec numbers conflict with locked CacheDeep rules or with OpenDesign pages read today. The shared Coding Plan pool model in the addendum is directionally right. The 0.50× Flash multiplier and the old $160 / separate-pool accounting are not safe to lock.

Phase 1 should extend the existing sidecar and routing-proxy. It should not rebuild the gateway.

## 1. What exists today

### Request path

| Hop | Where | Role |
| --- | --- | --- |
| Public API | `https://api.cachedeep.com/v1*` → Caddy → `127.0.0.1:8788` | `/agent/repos/RuiC-pixel-explainer/caddy/Caddyfile` |
| Routing | `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js` | Public id only `deepseek-v4.1-flash`. Easy text (`T_simple=75`) rewrites to internal `deepseek-v4.1-flash-eco`. Vision stays Flash. Direct `*-eco` → 400. Global inflight admit `CD_MAX_INFLIGHT` default 16. |
| Billing + upstream keys | New API `127.0.0.1:3001` | Wallet quota, `GroupRatio`, `CacheRatio`, channel select/retry. Customer RPM 90 success / 180 total per user-minute. No native TPM (`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/api-security-audit.md`). |
| Pay / admin APIs | opcpay-sidecar `127.0.0.1:8790` | `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js`. Caddy sends `/api/pay*`, Stripe webhook, pricing, providers, site-config here. |
| Customer UI | `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/console.html` | Deep packs, OPCPay + Stripe. |
| Admin UI | `/agent/repos/RuiC-pixel-explainer/internal/cachedeep-web/public/admin/index.html` | Tabs: 用戶, 數據看板, 供應商, Ops, 公告／優惠, Finance, 邀請, 活動, 通知, 兌換碼, Vault. Gate: New API role ≥ 10. There is no `/admin/plans`. |

Upstream channel layout (documented live 2026-12-03, not re-read today): four New API channels, one key each, failover by priority. Eco and Flash share those channels. See `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-multi-account-routing.md`.

PR #46 is not merged. Last documented live channel `model_mapping` was empty, so OpenDesign still received the New API ability names. Public model stays `deepseek-v4.1-flash` either way.

### Databases that actually exist

| Store | Engine | Path |
| --- | --- | --- |
| Accounts, tokens, wallet, consume logs, channels | SQLite | `/opt/cachedeep/new-api/data/one-api.db` (compose mount in `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/docker-compose.yml`). Docs: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/vps-live.md`. |
| Deep checkout intents, orders, credits | JSON files | Sidecar `dataDir()` → `orders.json`, `intents.json`, `credits.json` (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/store.js`, `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/env.js`). |
| Invite cache-hit cards | JSON | `free-cards.json` via `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/free-cards.js`. This is a 3-day hit rebate, not a pass. |
| Site / price / OD snapshots | JSON | `/opt/cachedeep/config/site.json`, `pricing.json`, `providers.json`, `billing-override.json`. Store mirrors under `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/config/`. |
| Postgres | none in this repo | Spec tables are a new system. |
| Redis | none in this repo | Concurrency today is the proxy’s in-process inflight counter, not leases. |

Store copies of `site.json` and `billing-override.json` can lag live. The free-API window is documented ended (`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/free-api-rpm-promo.md`). Cache-hit free is still the product promo: store mirror `promo.cacheHitFree=true` and `CacheRatio` 0 for flash and eco.

### PAYG billing that is live on `main`

Locked in preferences and code:

- New API base: `model_ratio=0.15`, `completion_ratio=4`, `cache_ratio=0.02`. Sell by `group_ratio` only. `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pricing.js`.
- Official peak: miss $0.30, hit $0.006, output $1.20 per 1M. Official off-peak is half of that.
- CacheDeep sell is 0.5× official in both windows: peak `group_ratio=0.5` → $0.15 / $0.003 / $0.60; off-peak `group_ratio=0.25` → $0.075 / $0.0015 / $0.30.
- While `cacheHitFree` is on, customer cache-hit input is $0 (`CacheRatio=0`). Upstream OpenDesign still consumes face on hits.
- Wallet unit is Deep. 1 Deep = $0.10. Console shows Deep. `CNY_PER_DEEP=0.67` is internal display, not a pass price.
- OPCPay point project: `opcpay_api_key`, five Deep SKUs, `settlePaid` credits Deep. Page return is not payment. Poll `transactionQuery` ≥ 15s.
- Stripe Checkout sells the same Deep packs in HKD: `deep × 0.1 × 1.03 × 7.8`. Webhook handles `checkout.session.completed` only (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/server.js`). No refund or dispute handler. OPCPay rail has no refund API.

### OpenDesign cost math on `main` (the “old billing”)

Two different accountings are both in the sidecar:

1. **Shared Coding Plan drain (closer to the 1× pool).** `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/providers.js` burns `official face × multiplier` against one Plus 7-day budget of **$74**. Multipliers hardcoded: Flash **0.5**, Eco **0.27**. Comment already says the $74 figure is Coding Plan credits, not Flash face. Drain does not see wallet overflow, other workspaces, or non-CacheDeep use. No public OD quota API.
2. **Split pack remaining (conflicts with one shared pool).** `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/route-mix.js` prices supplier face at peak $0.30 / $1.20 / $0.006 with **no** Coding Plan multiplier, then subtracts burn from separate buckets: Flash **$160**, Eco **$290**, shared extra **$20**. The note says “flash/eco 單價相同；包額不同”. Admin route-mix remaining is therefore not the $74 Coding Plan window.

`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-14-plan-margin.md` treats **$160** as full-month Flash official-face capacity for the $14 plan, with Flash at 0.5× and a $74 seven-day window. That $160 figure is the Nov 29 planning number, not today’s public monthly-usage row.

### PR #47 (open, not merged, not deployed)

Branch adds a second 一人付 count project. Overlap with the spec:

- Second key `opcpay_pass_api_key` only. No fallback to `opcpay_api_key`. Checkout stays disabled when the key is unset.
- Count purchase is a voucher. Redeem consumes 1. Window defaults to 24h. One active window per account.
- Pay confirmed by `transactionQuery`, never by the return page.
- Consume requires `SUCCEEDED`, `confirmed=true`, `consumed=1`. Retry uses the same idempotency key.
- Refund and consume-reversal are not called.
- Paid sale stored as `product=pass`, `deep=0`. Does not call `settlePaid`. Invite / first-top-up totals ignore it.
- Admin tab 通行證, `GET /api/pay/admin/passes/summary|passes|passes/:id`, user-drawer fields. Finance KPIs drop pass rows.
- Usage cap `CD_PASS_USAGE_CAP_REQUESTS`, safe default **200**. Never unlimited.
- Ledger JSON: `passes.json`, `pass-events.json` (on the branch, not on `main`).

What PR #47 does **not** do, and the spec still needs if the product is a real pass:

- `/v1` is unchanged. `covers_api_request` is false. `POST /api/pay/pass/gate` is a console session route. API-key traffic never hits it.
- Deep wallet still bills. GroupRatio is not changed. A redeemed “pass” does not cover API usage.
- Cap is request count, not official-equivalent tokens, cache-aware cost, concurrency, or tok/s.
- No Stripe day/week/month checkout. No refund/dispute revoke.
- No week/month product beyond a duration field the count SKU normally does not have. Redeem currently starts the window with `windowMsFromOption(null)`, so SKU duration is not what starts the clock.
- No upstream pool split, no PAYG reservation, no Coding Plan P&L.
- Live count `product()` was not queried: pass key is unset. Draft names 「A 性价比 - 日卡」 and 「B 开发者高速 - 日卡」 are not prices.
- ¥9.9 / ¥19.9 are not in the branch. SKUs must come from the live count project.

### PR #46 (open, not merged)

Maps OpenDesign Flash to `deepseek-v4.1-flash-1214` while the public id stays `deepseek-v4.1-flash`. Eco upstream stays configurable. Default remains `deepseek-v4.1-flash-eco` until Kyle confirms the live eco id. The 2026-12-21 screenshot note records API-wallet multipliers 1214 ×0.20, eco ×0.35, eco-1214 ×1.00. That PR did not rewrite Coding Plan multipliers.

## 2. Conflicts with locked product rules

| Lock | Spec risk | Judgment |
| --- | --- | --- |
| One public model `deepseek-v4.1-flash` | Pilot cards, pacers, or “fast / eco” SKUs could expose a second model id, including `-1214` or `*-eco`. | Public checkout, console, docs, and `/v1/models` must keep the one public id. Fast vs eco is internal routing. PR #46 already treats `-1214` as an upstream alias to hide. |
| Hide eco and OpenDesign | “Eco 24h”, “fast then eco downgrade”, OD pool names, and upstream multipliers must not appear on landing, docs, console, or customer errors. | Customer copy can say a speed tier or fair-use limit. It cannot say eco, OpenDesign, Coding Plan, or wallet ×. Admin may show internal route mix, as today. |
| Deep is the PAYG unit | A pass that credits Deep, or a console that prices the pass in Deep, mixes two products. | Pass sales stay outside the Deep wallet. PAYG stays Deep. Do not run a pass through `settlePaid`. PR #47 already follows this for checkout. |
| Sell PAYG at 0.5× official, both windows | An earlier spec section used half prices as if they were the official base. Pass caps priced off CacheDeep sell, or PAYG rewritten to the spec’s half card, would break the lock. | Official peak stays $0.30 / $0.006 / $1.20. PAYG sell stays half of the active official window. Pass price is a separate CNY/HKD SKU, not a new `model_ratio`. |
| Cache-hit billing | Spec caps that ignore hits will mis-price both PAYG and passes. While the promo is on, customer hit price is $0, but OD face on hits is not zero. Normal hit sell is `cache_ratio=0.02` (hit = 0.02 × miss). | Pass cost and fair-use must count hit tokens at official face. Customer PAYG hit price stays the promo rule until Kyle turns it off. Do not set a global `CacheRatio` per pass user; the invite card already rejected that pattern (`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/free-card-billing.md`). |
| No unlimited without caps | “Unlimited” day/week/month, or a pass that only checks a clock, removes the wallet brake. New API has RPM and no TPM. | Every pass needs a finite cap. PR #47’s 200-request default is a cap, but a long agent turn can be one request and a large token bill. Phase 1 needs a token or official-face cap, plus the request cap as a backstop. |
| Stripe presentment is HKD, never CNY | Spec says Stripe checkout for day/week/month. It does not say HKD. | If Stripe sells passes, charge in HKD with the locked markup/FX, and record Admin cost at 3.4% of HKD gross. CNY day cards belong on OPCPay. |
| OPCPay fee 1% and 5-SKU listing | A pass SKU added to the live point project cannot work: that project is `QUANTITY`/`POINT` and the five Deep slots are used. | Passes need the second project (PR #47) or Stripe. Do not replace a Deep pack. |
| One active commercial story | `GroupRatio=0` for pass holders, done globally, repeats the free window and zeroes everyone. | Any wallet waiver must be per user and must restore at expiry. Prefer not to waive the wallet until `/v1` enforcement exists. |
| Invite / first-top-up bonuses are paid-Deep rules | Counting a pass as a top-up would grant +10 / +5 / 命中卡. | Pass `deep=0` and never `settlePaid`. PR #47 does this. Keep it. |

Also locked and easy to violate in UI work: public Chinese is 書面語; no admin/ops footnotes on customer pages; Admin overlay deploys must not clobber live `admin.js` / `server.js`.

## 3. Spec claims: verified vs unverified

Checked 2026-12-21 against preferences, repo, and public OpenDesign pages. “Verified” means a primary page or locked preference says it. It does not mean a live CacheDeep OD account was opened.

### OpenDesign plan sizes and windows

| Claim | Status | Evidence |
| --- | --- | --- |
| CacheDeep upstream plan is Go Plus, new-account about $14/mo, regular about $20 | Verified as CacheDeep lock | `preferences.md` 2026-11-23. Public pricing today: Go Plus regular $20, first month $16, yearly equivalent $14. |
| Plus 7-day Coding Plan window = $74, no 5h window | Verified | [model-credits](https://open-design.ai/model-credits/) and [billing help](https://open-design.ai/help/billing/). Preferences match. |
| Go has a 5h window | Verified for **Go**, not Plus | Go: 7-day $55 and 5-hour $18. Plus/Pro/Max: no 5-hour window. A spec that applies 5h limits to CacheDeep’s Plus seats is wrong. |
| Go Plus monthly Coding Plan $290 + Top Model $20 = $310 | Verified on public pages today | model-credits and billing help. Not in preferences. |
| Go monthly Coding Plan $220, 7-day $55, 5-hour $18, concurrency 10 | Verified on public pages today | Same pages. |
| Plus concurrency 20 shared tasks per workspace | Verified on public pages today | Pricing and billing help. This is an upstream workspace cap, not a CacheDeep per-user cap. |
| Old “Plus Flash monthly face $160” | Stale relative to today’s pricing table | Pricing page monthly usage for DeepSeek V4.1 Flash 1214 lists Go/Plus/Pro/Max as $140 / **$190** / $425 / $710. Eco lists $220 / **$290** / $660 / $1,110. $160 should not be used as current Plus capacity. |
| Help-page “Plus standard Flash $40 per 7 days” and “Pro/Max $90 / $150” | Unverified / conflicts | Billing help still prints those Flash 7-day dollar caps and still lists Flash Coding Plan multiplier 0.5×. The model-credits page is the dedicated multiplier table and currently disagrees. Do not lock $40. |
| Deduction order Coding Plan → member/top credits → API wallet | Verified as OpenDesign’s published order | Billing help. “Shield before wallet overflow” is a CacheDeep policy choice, not something the repo enforces today. Whether live seats have wallet balance was not checked. |

### Multipliers

OpenDesign’s own pages disagree with each other on 2026-12-21. Treat the dedicated model-credits table as the current published Coding Plan table, and do not copy help/FAQ without re-reading it.

| Claim | Status | Evidence |
| --- | --- | --- |
| Coding Plan is one shared pool; lower multiplier spends fewer plan credits per dollar of model face | Verified | model-credits: “Models share a credit pool.” Multipliers apply only to Coding Plan credits. |
| Eco Coding Plan multiplier 0.27× | Verified | model-credits, billing help, FAQ. Matches preferences and `providers.js`. |
| Flash / 1214 Coding Plan multiplier 0.50× | **Not current on the dedicated page.** Preferences and the addendum say 0.50×. | model-credits today: **DeepSeek V4.1 Flash 1214 = 0.42×**, Eco = 0.27×. The same page still shows an ended Oct 20–27 off-peak row at 0.21×, and a banner that says the older Flash multiplier moved from 0.5× to 0.25× during that week. Billing help and FAQ still say Flash 0.5× and do not name 1214. Router page for 1214 also still says Coding Plan 0.5×. **Repo still uses 0.5.** Live account drain was not measured. |
| API wallet 1214 ×0.20 | Verified as public router list price, not as a CacheDeep invoice | [router 1214](https://router.open-design.ai/models/deepseek-v4-1-flash-1214/): official $0.30 / $1.20 / $0.006 → $0.06 / $0.24 / $0.0012, labeled −80%. Matches the PR #46 screenshot note. Whether CacheDeep keys bill the Coding Plan or the API wallet was not checked. |
| API wallet eco ×0.35 | Verified as public router list price | [router eco](https://router.open-design.ai/models/deepseek-v4-1-flash-eco/): $0.105 / $0.42 / $0.0021, labeled −65%. |
| API wallet eco-1214 ×1.00 | Unverified | Router URL for `deepseek-v4-1-flash-eco-1214` returned 404. The ×1.00 figure exists only in the PR #46 screenshot note. Public router matrix lists `deepseek-v4.1-flash-eco`, not the `-1214` eco id. |
| Coding Plan multipliers equal API wallet multipliers | False | 0.42 or 0.50 is not 0.20. Eco 0.27 is not 0.35. Using one table for both ledgers will mis-state cost. |
| Official peak base miss $0.30, hit $0.006, output $1.20 per 1M | Verified | Preferences, `pricing.js`, OD router “official list”. Earlier spec half-prices are CacheDeep sell prices, not the official base. |

### CacheDeep stack claims

| Claim | Status | Evidence |
| --- | --- | --- |
| Greenfield Postgres gateway | False for this product | Live path is Caddy → routing-proxy → New API SQLite, plus sidecar JSON. |
| Redis concurrency leases | Not present | No Redis in repo or compose. Inflight is in-process in routing-proxy. |
| Admin at `/admin/plans` | False | Admin is `/admin/` with the tabs listed above. PR #47 adds 通行證 on that same admin page, still unmerged. |
| OPCPay can sell a native day card | False | Duration periods are week/month/quarter/year. Day needs our clock. Count project can sell a voucher; the live point project cannot. See `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/payment-card-plans-20261221.md`. |
| OPCPay refund API | False | Prior diagnosis: `refund=false`, `consumption_reversal=false`. PR #47 does not call them. |
| Second API key env | Spec direction matches PR #47 | `opcpay_pass_api_key`. Unset in the environments those notes describe. This review did not read secret files. |
| Stripe already live for Deep packs | Verified in docs | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/stripe-integration.md`. Pass checkout is not implemented. |
| ¥9.9 and ¥19.9 | Unverified as live SKUs | Not in repo or PR #47. Platform prices must be read from the count project after the pass key is set. |
| Public model and hidden eco | Verified on `main` | routing-proxy README and scrub. Eco still shares the OD channels. |

## 4. Old billing vs OpenDesign 1× pool — bug and gap list

The addendum’s model: one shared Coding Plan pool, charged in plan credits, with model multipliers. Official face is the usage value. Plan credit burn = face × multiplier. CacheDeep’s customer bill is a separate ledger.

| # | Gap | Why it matters for passes |
| --- | --- | --- |
| 1 | `route-mix.js` keeps separate Flash $160 and Eco $290 packs and adds them. | Eco and Flash draw the same Plus window. Adding the buckets overstates remaining capacity. A pass P&L built on this total will look safer than the seat is. |
| 2 | Route-mix burn uses full official face and ignores multipliers. | $1 of Flash face is not $1 of Coding Plan credit. Eco face is cheaper on the plan (0.27×) and, on the API wallet, eco is *more* expensive than 1214 (×0.35 vs ×0.20). A pass that forces eco to “save money” can cost more after plan overflow. |
| 3 | `providers.js` drain uses one $74 pool, which matches the window, but Flash multiplier is still 0.5. | If live 1214 drain is 0.42×, the local % falls too fast. If some traffic is still the unsuffixed id at 0.5×, 0.42 understates burn. Live channel mapping is unconfirmed while PR #46 is unmerged. |
| 4 | Drain uses peak face $0.30 / $1.20 / $0.006 for every hour. | DeepSeek official off-peak is half. Whether OpenDesign face follows DeepSeek’s peak/off-peak schedule is not established in CacheDeep code. If OD face drops off-peak and we keep peak face, drain is high. If OD face stays at the peak card all day, current code matches. Unverified. |
| 5 | Customer hit-free promo sets sell to $0. OD still charges hit face. | Pass users with high hit rates can look free on the CacheDeep usage board and still drain the $74 window. Caps must use upstream face, including hits. |
| 6 | No automatic view of Coding Plan → bonus → API wallet. | After the 7-day window, Plus continues onto the $20 top-model credits, then the API wallet, at different prices. A pass priced only on Coding Plan margin can go cash-negative on overflow. “Shield” needs a measured stop, not an assumption that overflow is free. |
| 7 | Admin provider % is a screenshot snapshot plus local logs. | There is still no public quota API. Pass sales cannot be admitted from a live OD balance read. Use conservative caps and the existing snapshot, and say the estimate is incomplete. |
| 8 | $160 month Flash face, $14 / $160 = 8.75% COGS. | Today’s Plus 1214 monthly-usage cell is $190, and the Coding Plan monthly max is $290 credits. Either update the face capacity from a fresh OD page plus the live multiplier, or stop using $160 in pass pricing. |
| 9 | Preferences still say Flash 0.5× (2026-11-23). | The lock is stale against the 2026-12-21 model-credits table. Do not change the preference in this review. Pass math should show both 0.50 and 0.42 until Kyle confirms the live drain. |
| 10 | PAYG and pass traffic share the same OD channels. | The spec’s “PAYG isolated pool, never starved by pass traffic” does not exist. Today’s only shared brake is proxy inflight 16 plus per-user RPM. A pass burst can occupy the same upstream slots PAYG uses. Isolation is a Phase 1 admission problem, not a second database. |

## 5. Gaps the spec missed

- **`/v1` is the product.** Console checkout does not meter API keys. Any pass that does not gate routing-proxy (or New API) leaves `sk-` traffic on the Deep wallet, which is exactly PR #47’s current behavior.
- **Redeem is not delivery of API use.** Count consume happens at redeem. Later requests must be gated by our clock and cap. Leftover platform counts after expiry stay visible on OPCPay. Support copy has to say that.
- **Consume-then-fail.** A successful count consume cannot be reversed. Delivery order needs one recovery rule before live redeem.
- **Day card is our clock.** OPCPay will not expire a count pack at 24h. Week/month native duration is a different project mode from 次数包. Do not mix a duration entitlement with a count voucher in one checkout without saying which ledger the buyer sees.
- **Request cap ≠ cost cap.** 200 requests can be tiny or enormous. Agent sessions already run for a long time on this gateway.
- **Shared inflight and OD concurrency.** Plus publishes 20 concurrent tasks per workspace. CacheDeep proxy default is 16 inflight for everyone. Pass pacing that ignores this will 524/503 PAYG users. See `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/concurrency-524.md`.
- **No TPM.** Token pacing has to be ours. New API rc.51 will not do it.
- **Sticky cache.** Multi-key polling kills DeepSeek prefix cache. Redis HRW is not required to keep today’s single-key channels sticky. Do not add round-robin keys as part of a pass launch.
- **Extension trial and bound-account chat** also spend the same upstream. A pass reservation that forgets those paths is incomplete. They are not the first pass customer, but they share the seat.
- **Finance currencies.** OPCPay pass = CNY, fee 1%. Stripe pass = HKD, cost 3.4%. Do not sum them. Deep sold stays a separate KPI.
- **Stripe refund/dispute.** Spec asks to revoke on refund/dispute. Current webhook ignores those events even for Deep packs. Pass revoke cannot be copied from existing code; it has to be added, and Deep-pack revoke is a separate decision.
- **Manual OPCPay refund.** No API. Admin needs a support state, not a fake refunded order.
- **JSON ledger limits.** Sidecar files are single-process read/modify/write. PR #47 uses an in-memory per-user lock. That is enough for one sidecar container. It is not a multi-instance lease. Do not introduce Redis until there are two writers.
- **Live vs git drift.** Admin deploys have previously wiped live tabs. Any Phase 1 ship has to diff live `server.js` and `admin.js` first.
- **SKU source of truth.** Prices and names come from live `product()` on the count project. Hardcoding ¥9.9 / ¥19.9 before that read will drift.
- **Fair-use copy.** Customer text must state the window, the cap, and that the model id stays `deepseek-v4.1-flash`. It must not promise unlimited, and must not name eco or OpenDesign.
- **Peak/off-peak.** PAYG price changes by window. A pass cap defined in Deep or in CacheDeep sell dollars will change meaning at the window boundary. Define the cap in official face or in tokens with hit/miss/output weights.
- **Hit-free promo end.** When `cacheHitFree` turns off, PAYG hit price returns to the 0.5× hit rate. Pass upstream cost does not change. P&L should not assume the promo lasts.
- **Account rotation.** Preferences say rotate new Go Plus accounts monthly. A week or month pass can outlive the seat that was priced. Expiry and cap must not assume one seat lasts the pass.
- **Welcome Deep, RPM, captcha, signup farm.** A cheap day card is a new abuse handle. Existing signup controls help, and they do not cap tokens inside a pass.

## 6. Recommended Phase 1

Fit the real stack. One sidecar, one routing-proxy, New API SQLite, JSON ledgers, existing admin page.

### Do in Phase 1

1. **Decide the product on top of PR #47, do not merge it as a finished pass.** Keep the second key, pay confirm, 1-count redeem, `deep=0`, no `settlePaid`, no refund API, admin ledger. Change the promise: redeem opens a capped window that covers `/v1`.
2. **Gate `api.cachedeep.com/v1` in routing-proxy.** Resolve the New API user from the existing read-only SQLite identity helper. If a pass is active and under cap, allow the request and record usage. If the pass is expired or capped, fall back to the Deep wallet (PAYG continues) or refuse with a CacheDeep error that does not mention eco or OpenDesign. Pick one fallback and write it into customer copy. Recommendation: fall back to PAYG so a capped pass does not brick a user who still has Deep.
3. **Replace “unlimited” with two finite caps.** Keep a request cap. Add an official-face cap: miss, hit, and output tokens × official peak (or the window’s official card, once OD face vs DeepSeek schedule is confirmed). Count hits even while customer hit price is $0. Store the counter on the pass ledger.
4. **Reserve PAYG capacity on the existing inflight gate.** Split the current `CD_MAX_INFLIGHT` budget so pass requests cannot take every slot. Per-user pass concurrency of 1 is enough for the pilot. Do not build Redis leases for one container.
5. **Pilot two day cards only, prices from live count `product()`.** Eco-priority and fast-then-downgrade can be internal routing after the soft cap. Customer sees one model id and a written fair-use limit. Do not publish 0.27×, eco, or OpenDesign.
6. **Admin on the existing 通行證 tab.** Show window, caps, in-window tokens, flash/eco mix, and official-face burn. Keep Finance Deep KPIs unchanged. Add a small pilot P&L: pass CNY net minus estimated Coding Plan drain (`face × current multiplier`) and a separate overflow line if the snapshot says the window is exhausted. Label multipliers as unconfirmed until Kyle checks a live OD usage page.
7. **Do not waive the wallet with global GroupRatio.** If the pilot must make pass traffic free of Deep, do it per request in the proxy/New API path and only while the cap remains. Leave PAYG `group_ratio` and the 0.5× sell lock alone.
8. **Stripe day card only if OPCPay count checkout is blocked.** If added, HKD only, webhook still confirms pay, and add refund/dispute handling before sale. OPCPay remains the CNY rail.
9. **Confirm three live facts before charging anyone:** count-project SKUs and prices; whether OD channels still send unsuffixed ids; which Coding Plan multiplier the live Plus seat actually drains for the id in use (0.50 vs 0.42). Eco upstream id stays unconfirmed until Kyle says which one the channel uses.

### Defer

- Postgres schema and a new gateway process.
- Redis leases, HRW sticky pools, SSE tok/s pacer.
- Week and month cards, native OPCPay duration project, auto-renew.
- Admin-editable plan builder at `/admin/plans`.
- Rebuilding provider accounting for every historical admin chart. Phase 1 only needs the pass P&L to stop using the split $160+$290+$20 remaining.
- Mapping Flash to `-1214` is PR #46, separate from passes. Do not bundle that deploy into the pass pilot.
- Automatic OPCPay refunds.
- Public pricing-page redesign and Deep pack changes.
- Changing locked PAYG sell price, Deep unit, cache-hit promo, or public model id.

### Suggested pilot stop rules

- Stop new pass sales if the active Plus snapshot is near the 7-day window, or if pass official-face burn in 24h exceeds a Kyle-set share of that window.
- Never let pass traffic take the last PAYG inflight slots.
- A pass with no configured token/face cap must not be sellable. The 200-request default may stay as a backstop only.

## Sources

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`
- `/agent/repos/RuiC-pixel-explainer` at `cd7b2fc`
- PR #47 files on `cursor/opcpay-pass-checkout-f0d1`, especially `opcpay-sidecar/lib/pass-config.js`, `pass-service.js`, `pass-routes.js`
- PR #46 note `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/upstream-model-1214-20261221.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/payment-card-plans-20261221.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-pass-integration-20261221.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-14-plan-margin.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/admin-providers.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/vps-live.md`
- https://open-design.ai/model-credits/
- https://open-design.ai/pricing/
- https://open-design.ai/help/billing/
- https://router.open-design.ai/models/deepseek-v4-1-flash-1214/
- https://router.open-design.ai/models/deepseek-v4-1-flash-eco/
