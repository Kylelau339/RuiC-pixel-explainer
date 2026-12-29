---
cursor:
  subagentId: "bc-8e68fbea-261f-5584-a472-f7e8f941950a"
---

# Eco 1214 multiplier and plan windows

Read-only check on 2026-12-29, about 16:38–16:43 Asia/Taipei. No code, deploy, or routing change. No password, key, or session token is recorded here.

## Question 1. Is `deepseek-v4.1-flash-eco-1214` really 1×?

The public pages still do not list a Coding Plan multiplier for `deepseek-v4.1-flash-eco-1214`. The 1× figure is visible on Kyle's Go billing screenshot. This check did not re-open that logged-in billing table.

### Page Kyle named

Fetched `https://open-design.ai/zh/model-credits/?source_surface=console_pricing#allowances` at about 16:42 Asia/Taipei. The `#allowances` fragment is the section **2. 各套餐额度**. The same HTML is returned with or without `source_surface=console_pricing`. The page source does not contain `eco-1214`, `Eco 1214`, or `flash-eco-1214`.

Allowances on that section:

| Plan | 7-day Coding Plan window | 5-hour window |
| --- | --- | --- |
| Go | $55 | $18 |
| Go Plus | $74 | 不设此窗口 |
| Go Pro | $107 | 不设此窗口 |
| Go Max | $178 | 不设此窗口 |

Section 3 says the same rule: Go has both a 5-hour and a 7-day window; Plus, Pro, Max, and Ultra have only a 7-day window.

The multiplier table has Go / Go Plus / Go Pro / Go Max tabs. Only DeepSeek V4.1 Flash Eco carries separate `data-go-rate` and `data-plus-rate` values, and both are `0.27×`. The page script sets the Plus tab from `data-plus-rate` and every other tab from `data-go-rate`. Every other listed model has one rate and no per-plan attribute. Go and Plus therefore show the same multiplier for every model this page lists.

Visible Coding Plan multipliers, after the ended off-peak row is hidden. That hidden row is dated 2026-10-20 to 2026-10-27 and shows 0.21×.

| Model on the page | Go | Plus |
| --- | --- | --- |
| Kimi K3.2 Flash Eco | 0.42× | 0.42× |
| DeepSeek V4.1 Flash 1214 | 0.42× | 0.42× |
| DeepSeek V4.1 Flash Eco | 0.27× | 0.27× |
| Kimi K3.2 Flash | 0.6× | 0.6× |
| MiniMax M4 | 1× | 1× |
| MiniMax M3.1 Flash | 1× | 1× |
| Hunyuan 4 Flash | 1× | 1× |
| Hy4 Preview | 1× | 1× |
| DeepSeek V4 Flash | 1× | 1× |
| DeepSeek V4 Flash Vision Exp | 1× | 1× |
| DeepSeek V4 Pro | 1× | 1× |
| GLM-5.3 Flash | 1× | 1× |
| Kimi K2.7 Code | 1× | 1× |
| Hunyuan Hy4.1 Flash | 1× | 1× |
| Claude Haiku 5.5 | 4× | 4× |
| GPT-6 Luna | 4× | 4× |
| MiMo V2.6 Flash | 4× | 4× |
| MiMo V2.6 Pro | 4× | 4× |

`deepseek-v4.1-flash-eco-1214` is not in that table.

### Other public sources, same afternoon

| Source | What it says about eco-1214 |
| --- | --- |
| `https://open-design.ai/model-credits/` | Same multiplier list as the Chinese page. Eco 1214 absent. Flash 1214 is 0.42×. Eco is 0.27× on both `data-go-rate` and `data-plus-rate`. |
| `https://open-design.ai/pricing/plans.json` | Flash id `deepseek-v4-1-flash` named DeepSeek V4.1 Flash 1214 at `creditMultiplier` 0.42. Eco id `deepseek-v4-1-flash-eco` at 0.27. No eco-1214 model. Go `fiveHourMaxUsd` 18. Plus `fiveHourMaxUsd` null. |
| `https://open-design.ai/pricing.md` | Lists Flash 1214 at 0.42× and Eco at 0.27×. Eco 1214 absent. |
| `https://router.open-design.ai/models/deepseek-v4-1-flash-eco-1214/` | Official list price $0.30 / $1.20 / $0.006 per 1M tokens. No Coding Plan multiplier. |
| `https://amr-api.open-design.ai/api/v1/public/model-prices` | API wallet multiplier for `deepseek-v4.1-flash-eco-1214` is `1.0` (`default-1`). Flash 1214 wallet rate is `0.2`. Eco wallet rate is `0.35`. |

The 2026-12-28 note in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-review/cost-quota.md` still matches the public Coding Plan table: Flash 1214 0.42×, Eco 0.27×, eco-1214 unlisted. The older instruction to treat eco-1214 as 1.0 until confirmed is still the conservative default. The public pages did not newly confirm 1×.

### What the screenshot shows, and what was newly verified

Screenshot `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/checks/od-go-billing-multipliers.png` is a Go billing view. It shows `deepseek-v4.1-flash-eco-1214` at plan multiplier 1× and wallet multiplier 1×. Nearby rows on that screenshot: Flash 1214 plan 0.42× and wallet 0.2×; Flash plan 0.5× and wallet 0.2×; Eco plan 0.27× and wallet 0.35×.

Newly verified today:

- The Chinese allowances page, the English model-credits page, `plans.json`, and `pricing.md` still omit eco-1214.
- Go and Plus rates on the public multiplier table are the same for every listed model.
- The public wallet catalog independently lists eco-1214 wallet multiplier 1.0, which matches the screenshot's wallet column.
- A logged-in OpenDesign read was already possible from stored console credentials, with no password prompt. `vela billing funding-check --model deepseek-v4.1-flash-eco-1214` on the channel 1 Plus workspace and the channel 4 Go workspace returned `modelCovered: true` and `funding: coding_plan`. That response has no multiplier field. `billing summary` and `workspace-snapshot` also returned no model multiplier. `billing team-catalog` failed as unavailable.

So the public check did not confirm the circled 1× plan multiplier. The screenshot is still the only source that shows plan multiplier 1× for eco-1214. The wallet 1× on that screenshot matches the public wallet catalog.

### Live CacheDeep upstream ids

At about 16:42 Asia/Taipei, channels 1, 2, 4, 5, and 6 all map both `deepseek-v4.1-flash` and `deepseek-v4.1-flash-eco` to `deepseek-v4.1-flash-1214`.

Last 24 hours of consume logs:

| Requested model | Upstream model sent | Requests |
| --- | --- | ---: |
| `deepseek-v4.1-flash-eco` | `deepseek-v4.1-flash-1214` | 1,105 |
| `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` | 345 |
| Kimi route | `kimi-k3.2-flash-eco` | 72 |

No recent log sent `deepseek-v4.1-flash-eco-1214`. Route-mix for 2026-12-29 records the internal ability before the channel map: simple text as `deepseek-v4.1-flash-eco`, vision as `deepseek-v4.1-flash`. New API then rewrites both to `deepseek-v4.1-flash-1214`. Live traffic is therefore burning the published 0.42× Flash 1214 rate, not 0.27× Eco and not the unverified eco-1214 rate.

## Question 2. Which accounts have a 5-hour limit?

OpenDesign plan rules: only Go has a 5-hour window. Plus does not.

Live admin quota was readable. Stored OpenDesign logins for channels 1, 2, 4, 5, and 6 were already present. A fresh `funding-check` ran at 2026-12-29 16:41 Asia/Taipei. Credit units below use the live `creditsPerUsd` of 10,000, so 200,000 units are 20 credits.

| Channel | Live OpenDesign plan | 5-hour window | Window numbers at 16:41 Asia/Taipei |
| --- | --- | --- | --- |
| 1 | Plus | No | One 7-day window. Limit 200,000, used 27,855, remaining 172,145 (86.1%). Resets 2026-12-31 08:22 Asia/Taipei. |
| 2 | Plus | No | One 7-day window. Limit 200,000, used 34,892, remaining 165,108 (82.6%). Resets 2026-12-29 19:54 Asia/Taipei. |
| 4 | Go | Yes | 5-hour: limit 50,000, used 121, remaining 49,879, resets 2026-12-29 17:17 Asia/Taipei. 7-day: limit 150,000, used 1,866, remaining 148,134 (98.8%), resets 2027-01-05 01:17 Asia/Taipei. |
| 5 | Go | Yes | 5-hour: limit 50,000, used 0, remaining 50,000, resets 2026-12-29 19:29 Asia/Taipei. 7-day: limit 150,000, used 39, remaining 149,961 (99.9%), resets 2026-12-31 23:29 Asia/Taipei. |
| 6 | Go | Yes | 5-hour: limit 50,000, used 0, remaining 50,000, resets 2026-12-29 20:28 Asia/Taipei. 7-day: limit 150,000, used 4, remaining 149,996 (99.9%), resets 2027-01-01 00:28 Asia/Taipei. |

Channels 1 and 2 are the accounts with no 5-hour limit. Channels 4, 5, and 6 have a 5-hour limit of 50,000 units, which is 5 credits, beside a 7-day limit of 150,000 units, which is 15 credits.

The admin cards screenshot `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/checks/admin-od-quota-cards.png` shows the same split: channels 1 and 2 labeled Plus with 無5小時窗, channels 4, 5, and 6 labeled Go. The live read is the source for the plan and the window numbers above. Several console labels still say Go Plus on channels whose live OpenDesign tier is Go.

`billing summary` on channel 1 returned `membershipTier: plus`. On channel 4 it returned `membershipTier: go`. Channel 4 `workspace-snapshot` listed both a `5h` window and a `7d` window. Channel 1 `workspace-snapshot` listed only a `7d` window.
