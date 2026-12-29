---
cursor:
  subagentId: "bc-24e1a827-65ae-5893-af74-b7de6feff48f"
---

# OpenDesign remaining quota: options for the CacheDeep admin console

Checked 2026-12-28, 18:00–18:10 HKT. This builds on `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-review/cost-quota.md`. Nothing in the repository, any PR, or the VPS was changed, and no OpenDesign account was signed in to during that research. A later trial on one account is recorded under [Trial reading](#trial-reading).

## Summary

OpenDesign still has no quota API that works with the inference keys on the VPS. The real remaining figure is only available through an account sign-in.

The new finding is that OpenDesign ships its own command-line interface for this. `od workspace billing preflight --workspace <id> --json` returns each Coding Plan window's limit, used, remaining, and reset time. That makes an automated real reading possible without writing code against private endpoints. It still requires a broad account credential for each upstream account, so Kyle needs to approve it before anyone builds it.

**Recommendation**

- **Primary:** read the real figure with OpenDesign's own CLI on a schedule and feed it into the existing quota module as a snapshot.
- **Fallback:** keep the calibrated usage estimate already built in PR [#48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48), which takes over whenever a reading is missing or stale.

If Kyle does not want account credentials stored for this, the fallback becomes the primary method and manual or screenshot snapshots remain the only source of real readings.

## Ranked options

| Rank | Option | Accuracy | Reliability | Risk |
|---:|---|---|---|---|
| 1 | Official OpenDesign CLI collector feeding the estimate | Exact at each reading | Medium. Depends on a CLI that OpenDesign can change | Medium. Stores an account-level credential |
| 2 | Calibrated usage estimate with occasional manual snapshots | Good when the tier and multiplier are right. Blind to usage outside CacheDeep | High. Uses only our own logs | Low |
| 3 | Manual or screenshot snapshots alone | Exact when taken, then goes stale | Low. Depends on someone remembering | Low |
| 4 | Future public quota API | Exact | Unknown. Not shipped | Low once shipped |
| 5 | Direct calls to private control-plane endpoints with a copied control key or browser cookie | Exact | Low. Endpoints have already changed | High. Rejected |

Response headers, response bodies, and pre-exhaustion errors are not options because none of them carry a remaining-quota figure.

## What was checked

### OpenDesign public pages

| Source | Finding |
|---|---|
| [Router troubleshooting](https://router.open-design.ai/docs/troubleshooting/) and [Help FAQ](https://open-design.ai/help/faq/) | A public quota-query API and per-key aggregation are "not yet available and are tracked on our roadmap." |
| [Billing docs](https://router.open-design.ai/docs/billing/) and [billing help](https://open-design.ai/help/billing/) | Usage and reset times are viewed in the Cloud Console. No endpoint is documented. |
| [llms.txt](https://open-design.ai/llms.txt), [router llms-full.txt](https://router.open-design.ai/llms-full.txt), [help corpus](https://open-design.ai/help/llms-full.txt) | The only documented API paths are inference, model listing, and media tasks. The only webhook is for media task completion. |
| [pricing.md](https://open-design.ai/pricing.md) and [plans.json](https://open-design.ai/pricing/plans.json) | Machine-readable plan budgets and per-model `creditMultiplier` values. No account data. |
| [Model credits](https://open-design.ai/model-credits/) | Points to the Cloud Console for usage. |
| [Changelog](https://open-design.ai/updates/) and [GitHub releases](https://github.com/nexu-io/open-design/releases) | The changelog page stops at v0.25.0 (2026-10-15). Releases through v0.27.4 (2026-12-09) and the 1.0 beta mention only in-app quota display. |
| Status page | None found. `status.open-design.ai` does not exist in DNS, and `/status/` returns 404 on both sites. |
| Router pages and blog | Describe reading usage in the console. No integration for quota. |
| Cloud Console (`/cloud/dashboard`, `/cloud/usage-records`) | Returns an empty sign-in shell when logged out. |
| MCP integration | The documented MCP tools cover projects. No quota tool. |
| Notifications | No low-quota email or alert is documented. |

The feature request for an API-key quota endpoint, [nexu-io/open-design#8674](https://github.com/nexu-io/open-design/issues/8674), is still open with the label `needs-product-direction`. The last maintainer reply, on 2026-12-07, said it remains under review. Users there report that `/v1/usage` and `/v1/me` return 404 and that account endpoints reject inference keys.

### Logged-out public endpoints

| Endpoint | Result |
|---|---|
| `https://open-design.ai/pricing/plans.json` | 200. Plan limits and Coding Plan multipliers (1214 at 0.42, Eco at 0.27). |
| `https://amr-api.open-design.ai/api/v1/public/model-prices` | 200. List prices and API wallet rates for 64 models (1214 wallet rate 0.2, Eco 0.35). This endpoint is cited by third-party tools and is not in OpenDesign's docs. |
| `https://amr-api.open-design.ai/api/v1/public/media/catalog` | 200. Media catalog only. Its OpenAPI file has no billing paths. |
| `https://amr-link.open-design.ai/v1/models` | 401 `missing_api_key` without a key. |

These are useful for keeping the estimate's inputs current. None of them reports an account's usage.

### Live response headers

One small request was sent per channel at 18:05 HKT, spread across the three documented protocols.

| Channel | Request | Status | `x-request-id` | `CF-RAY` |
|---|---|---:|---|---|
| 1 | `/v1/chat/completions`, streaming, 1214 | 200 | `2ad645df-6cf5-4dd1-9d22-a5f48cf784ed` | `a70fbeb41d0ddd34-HKG` |
| 2 | `/v1/responses`, 1214 | 200 | `b3667377-23af-4bfb-a0bc-8af4cad74be1` | `a70fbebae8cd5dad-HKG` |
| 4 | `/v1/messages`, 1214 | 200 | `977b3b7b-d249-486f-a013-fbac4e93a5ab` | `a70fbec1f82acb25-HKG` |
| 5 | `/v1/chat/completions`, 1214 | 200 | `f8e9edbd-5793-4fac-a26a-3caeab22646d` | `a70fbec86de02637-HKG` |
| 6 | `/v1/chat/completions`, Eco | 200 | `f9ad9c87-17f0-4ee8-8513-81a2471002e6` | `a70fbecf280f20f5-HKG` |

Every response carried the same set of headers:

- `x-request-id`: the only OpenDesign-specific header.
- `Server: cloudflare`, `cf-cache-status: DYNAMIC`, `CF-RAY`, `alt-svc: h3=":443"; ma=86400`.
- `Server-Timing`: `cfCacheStatus;desc="DYNAMIC"` and `cfEdge;dur=3–8,cfOrigin;dur=999–1225`.
- `Nel` and `Report-To`: Cloudflare error reporting.
- `Date`, `Content-Type`, `Transfer-Encoding: chunked`, `Connection: close`.
- `Cache-Control: no-cache` on the stream, and `vary: Accept-Encoding` on the others.

No rate-limit, quota, reset, or credit header appeared. The bodies contained only token counts in `usage`.

### 402 exhaustion errors

The raw body seen in the reaper log is:

```json
{"error":{"code":"insufficient_balance","details":{"coding_plan_exhausted":true,"reset_at":"2026-12-10T15:29:28Z"},"message":"..."}}
```

All 4,646 `details` objects in the journal have exactly those two fields. New API stores only the message text in `logs.content`, which includes `Coding Plan quota resets at <time>`.

- 181 logged 402s form 11 episodes between 2026-11-26 and 2026-12-08. Another 29 were retried successfully on another channel and survive only in `request_policy`.
- A 402 means the Coding Plan, bonus credits, and API wallet are all empty. It gives the reset time and nothing about how much was left beforehand.
- `insufficient_balance` is not always exhaustion. [Issue #10193](https://github.com/nexu-io/open-design/issues/10193) shows the same code with the reason `first_recharge_required`. Treat it as exhaustion only when `coding_plan_exhausted` or the reset phrase is present.
- Near the limit, admission can flicker. On channel 4, five requests started and succeeded between 402s over 28 minutes on 2026-12-04. Several other successes logged just after a 402 had started before it.

### Errors before exhaustion

No earlier error reveals remaining quota. Across all 838 error logs, the only codes were 402, 404 `model_not_found`, 400 `tier_limit_exceeded`, 400 `upstream_error`, 503 billing-service errors, and assorted 5xx and timeout errors.

In the hour before each 402 episode there were 17 other errors in 4,138 requests (0.4%), against 1.3% over the surrounding two weeks. Eight of the 11 episodes had no errors at all in that hour.

One error does reveal the plan tier. `tier_limit_exceeded` includes the concurrency cap: 20 on channels 1 and 2, which is Go Plus, and 10 on channel 5, which is Go.

## Official CLI option

OpenDesign's open-source client includes these commands in v0.27.4 and on `main`:

```sh
od amr login
od amr status --json
od amr referral --json
od workspace billing --workspace-type personal --workspace <id> --json
od workspace billing preflight --workspace <id> --json
```

The preflight response is defined in [`packages/contracts/src/api/collab.ts`](https://github.com/nexu-io/open-design/blob/main/packages/contracts/src/api/collab.ts). It contains `tier`, `funding` (`coding_plan`, `wallet`, or `gateway`), `balanceUsd`, `generatedAt`, and for each window `durationSeconds`, `resetMode`, `limitCredits`, `usedCredits`, `remainingCredits`, `windowStart`, and `resetsAt`. `od amr referral` reports the number of available Reset Cards.

The underlying binary is `@powerformer/vela-cli` 0.1.15, which has Linux builds. Its help lists `vela billing preflight` and `vela billing funding-check`. A later trial confirmed that this works on a live account.

### Trial reading

Kyle approved one sign-in, and `od workspace billing preflight --workspace <id> --json` returned a live reading for the account's personal workspace at 2026-12-28 18:45 HKT. The trial used the OpenDesign v0.27.4 daemon with Vela 0.1.15 on a temporary Linux VM.

| Field | Value |
|---|---|
| Tier | `plus` |
| Window | 7 days, the only window returned |
| Remaining | 178,187 of 200,000 internal units (89.1%) |
| Reset time | 2026-12-31 08:22 HKT |

The account was then signed out and the credential was deleted from the VM. Logout removes only the local copy, so revocation on OpenDesign's side is unconfirmed. An earlier sign-in code that nobody approved expired after 15 minutes.

**Conversion to console credits**

- **10,000 internal units per credit (inference).** At this rate the reading is 17.82 of 20 credits. The preflight response does not include a conversion rate. OpenDesign's [billing contract](https://github.com/nexu-io/open-design/blob/84b2d940fc30b01360c2adf65c799c6c674f4d32/packages/contracts/src/api/collab.ts) defines an optional, server-owned `creditsPerUsd` on the separate billing summary and says clients fall back to their own default. The value 10,000 comes from the third-party [dsh-opendesign-go quota notes](https://github.com/EliteOtaku/dsh-opendesign-go/blob/eb47d311332d60944f72cacbb424cd34098553ff/docs/quota.md), which report that `billing summary` returned `creditsPerUsd: 10000` on 2026-10-19 and that sampled usage measured 10,067–11,880 units per computed USD. OpenDesign's own [test fixture](https://github.com/nexu-io/open-design/blob/84b2d940fc30b01360c2adf65c799c6c674f4d32/apps/daemon/tests/vela-billing.test.ts) also uses 10,000. The trial is consistent with this rate because 200,000 ÷ 10,000 equals the 20-credit Plus budget.
- **20 weekly credits for Plus (confirmed in code).** `DEFAULT_TIERS.plus.weekly` is 20 in [`admin-console/src/config.js`](https://github.com/Kylelau339/RuiC-pixel-explainer/blob/48f15f91292e702a608f98d449b78898333345c2/admin-console/src/config.js#L78) on PR #48. [`admin-console/src/upstream.js`](https://github.com/Kylelau339/RuiC-pixel-explainer/blob/48f15f91292e702a608f98d449b78898333345c2/admin-console/src/upstream.js#L188) uses it as the default `weeklyCredits`, and `admin-console/src/quota.js` uses `weeklyCredits` as the budget. An account can override this default.

The console can avoid relying on the conversion by storing `remainingCredits / limitCredits` as `remainingPct`, which is how OpenDesign's own [quota view](https://github.com/nexu-io/open-design/blob/84b2d940fc30b01360c2adf65c799c6c674f4d32/apps/web/src/collab/workspace-quota-view.ts) presents these windows.

**Limits to weigh**

- This is a first-party command, but OpenDesign has not published it as an integration. It is absent from the Help Center and from the top-level `od` help. The maintainer on #8674 describes it as part of the local desktop flow.
- Signing in creates a control key with access to workspace and billing data. [Issue #8870](https://github.com/nexu-io/open-design/issues/8870) reported that these keys could not be listed or revoked and was closed as stale.
- The client can break when the backend changes. v0.27.4 rejects the newer `ultra_400` tier, and a clock about 9 seconds off made preflight fail (#10193). Third-party tools also report that older billing commands started returning 403 on 2026-10-19.
- Each daemon holds one account, so five accounts need five isolated profiles.
- The Docker image does not appear to bundle Vela, and there is no prebuilt Linux desktop release. A Linux setup would need Vela installed separately.
- OpenDesign's [terms](https://open-design.ai/terms/) prohibit reverse engineering and reselling its hosted services without authorization. Using the vendor's CLI avoids reverse engineering, but the resale clause applies to the relay itself regardless of how quota is read.

**How to build it if approved**

1. Run the collector outside the request path. Poll every 15–30 minutes, and back off on failure.
2. Prefer running it on Kyle's own machine and pushing only the numbers to the console, so the account credentials never sit on the VPS.
3. Store readings separately from the manual snapshot history. That history keeps 30 entries, and calibration compares consecutive entries, so frequent polling would erase history and stop calibration.
4. Between readings, subtract our logged usage from the last real reading. Show the reading's age.
5. On any failure, keep the last reading, mark it stale, and fall back to the estimate. Never show a failed read as 0%.
6. Use `funding: wallet` to flag wallet overflow directly.

A possible way to reduce exposure is a separate OpenDesign login invited to each workspace as a Member, since Members can view usage. I could not verify that a Member's preflight shows the same windows.

## Fallback estimate

The estimate in `admin-console/src/quota.js` on PR #48 already covers window resets, 402 detection, calibration, and confidence. Independent evidence supports its units: a user who compared their own ledger with the console bar found 90.5% against 90% ([#10115](https://github.com/nexu-io/open-design/issues/10115)).

Suggested refinements:

- Refresh multipliers from `plans.json` and wallet rates from the price catalog, and alert when they change. OpenDesign calls the multipliers promotional.
- Require sustained recovery before clearing exhaustion. Ignore requests that started before the 402, and wait for several successes with no further 402.
- Infer or check the tier from `tier_limit_exceeded` concurrency caps.
- Honor `resetMode` when a real reading is available. The contract allows both `activity_triggered` and `anchored_recurring` windows.
- Record one real snapshot per account per week when no collector is running. The only snapshot on the live VPS is from 2026-11-26.

## What other relay operators do

| Operator or project | Approach |
|---|---|
| [New API](https://docs.newapi.ai/en/docs/guide/feature-guide/admin/channel) | Checks balances only for supported upstreams. Otherwise it auto-disables a channel on quota errors and retries the next one. |
| [LiteLLM](https://docs.litellm.ai/docs/proxy/provider_budget_routing) | Tracks spend locally and skips deployments over a configured budget. Cools down failing deployments and falls back to another provider. |
| [CLIProxyAPI](https://help.router-for.me/configuration/options) | Moves to the next credential on quota errors and cools the failed one down, using the upstream reset time when given. |
| [sub2api](https://github.com/Wei-Shaw/sub2api) | Counts usage locally against known limits, pauses accounts at a threshold until reset, and ignores stale snapshots so an account is not paused forever. |
| 9router | Uses short cooldowns. [Issue #5968](https://github.com/decolua/9router/issues/5968) notes that short cooldowns keep hitting exhausted accounts. A proposal for a per-account reserve is [open](https://github.com/decolua/9router/pull/5161). |
| OpenDesign users on #8674 | Show local usage counters plus a link to the OpenDesign console. |

The pattern that keeps service reliable is to separate measurement from routing. Routing reacts to actual failures, and quota readings only steer traffic ahead of time.

For CacheDeep that means:

- Keep the current failover. `RetryTimes` is 4 and 402 auto-disables the channel.
- Hold an exhausted channel until its `reset_at`. The live reaper probes every 5 minutes and sent 910 probes to channel 2 during one exhaustion. PR #48's reaper records `reset_at`, which makes this possible.
- Shift traffic away from an account below a reserve, such as 10%, but still use it if every account is low.
- Keep a paid fallback outside the Coding Plan for the case where every account is empty. A small API wallet balance on one account, or a separate pay-as-you-go upstream, would do this. OpenDesign spends wallet balance automatically once the plan runs out.

## Decisions for Kyle

- Whether to allow an account-level OpenDesign sign-in for automated quota readings, and whether it runs on his machine or the VPS.
- Whether to fund a fallback outside the Coding Plan.
- Whether to ask OpenDesign support about #8674 or an enterprise arrangement for quota access.
