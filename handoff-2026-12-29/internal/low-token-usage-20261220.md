---
cursor:
  subagentId: "bc-53dc9090-9b55-5159-b627-1ad850db58cc"
---

# Low token usage check — 2026-12-20 (Asia/Taipei)

Read-only. Live VPS `root@83.229.125.201` via store SSH key. No deploy, restart, or config change. Snapshot window ends **2026-12-20 22:38 Asia/Taipei**. Containers at check time: `cachedeep-routing` healthy (up since 2026-12-17 00:59 Taipei), `new-api` healthy, `cachedeep-opcpay` healthy, `cachedeep-caddy` up. Public `GET https://cachedeep.com/api/pay/health` → 200 `ok: true`. Unauthenticated `GET https://api.cachedeep.com/v1/models` → 401 Invalid token (expected).

## Verdict

**Connection problem: no.** The API was accepting and completing requests through the check time. Today has **0** New API error rows (`type=5`), **0** relay 5xx, and **0** Caddy 502s.

The screenshot row is **not** a failed connection and **not** a health probe. It is user `888` (user id **197**, not a token id) first chat call, **20:49:28 Taipei**. The Node client opened a stream, the gateway returned HTTP 200, upstream started answering, then the **client closed the stream** after about 1.1s (`client_gone` / `context canceled`, 5 SSE events received). New API still wrote a consume row: **12 prompt + 2 completion = 14 tokens**, cache miss, latency 1.0s. Cost **0.000 Deep** is display rounding of a real charge of **$0.000002** (quota 1).

Six minutes later the same account, same IP, completed two normal streams (20:55:52 and 20:55:59), including a **33,089 + 103** token call. The key worked.

Fleet volume today is lower than the Dec 15–16 peak, and in line with the last Sunday. One heavy account (`kylelau340`) is most of today’s calls. That is usage mix, not an outage.

## 1. What the single row is

Admin usage board columns match the screenshot: time, user (`888` / email / `id 197`), model, tokens, cache, cost to 3 decimals, latency. The board prints **user id**, not token id.

| Field | Evidence |
|---|---|
| Log | consume `logs.id=83071`, `type=2`, request id `202612201249271621139828268d9d61MM95LML` |
| Time | `created_at` → **2026-12-20 20:49:28 Asia/Taipei** |
| Account | user id 197, username `888`, email `3664834079@qq.com`, group `default` |
| Token | name `1`, token id **331** (created 20:49:06, key fetched 20:49:07). Token id 197 in the DB is a different pentest token and has no log at this time. |
| Path | `POST /v1/chat/completions`, stream, channel 4 |
| Client | IP `120.229.185.168`, User-Agent `node`, `Content-Length: 127` |
| Tokens | prompt **12**, completion **2**, cache_tokens **0** (未命中) |
| Billing path | `usage_billing_path=local`, `local_count_tokens=true` (upstream usage missing because the stream was cut) |
| Stream | New API: `stream ended: reason=client_gone end_error="context canceled", received=5`. GIN status **200**, duration **1.175s**. Caddy at 20:49:28: `aborting with incomplete response` / `reading: context canceled`, duration 1.146s |
| Route | routing log 20:49:27 Taipei (`2026-12-20T12:49:27Z`): `pool=text_simple`. Consume log stored internal eco id; public/scrubbed name is `deepseek-v4.1-flash` |
| Body | not stored (`content` null). 127-byte body + 12 prompt tokens is a short chat payload (greeting / first-key test). A minimal `hi` JSON body is about 89–93 bytes, so this request carried a little more than that bare minimum. It is not a long agent context and not DeepSelect trial traffic (that path uses the extension trial pool, not this user’s token). |
| Not a probe | health checks are `GET /api/status`. This IP did call `/api/status` at 20:43:13, then logged into the console, created token 331, and only then posted chat. |

Same account after that row:

| Time (Taipei) | Prompt | Completion | Cache | Quota | Stream | Latency |
|---|---:|---:|---|---:|---|---|
| 20:55:52 | 558 | 15 | hit 512 | 4 | done, HTTP 200, 1.26s | |
| 20:55:59 | 33089 | 103 | miss | 1256 | done, HTTP 200, 6.78s | |

Account created **20:47:11 Taipei**. Same second, admin quota add **150000** (3 Deep) by `kylelau339`. Wallet after the three calls: used_quota 1261.

### Why cost shows 0.000 Deep

Not a free-hit group, and not a billing bug.

- Row is a **cache miss**, so the live「命中完全不計費」promo (`CacheRatio[deepseek-v4.1-flash]=0`) does not apply.
- Off-peak `group_ratio=0.25`, `model_ratio=0.15`, `completion_ratio=4`.
- Raw quota ≈ `12×0.15×0.25 + 2×0.15×4×0.25 = 0.75`, stored as quota **1**.
- New API log: charged **$0.000002**. Deep = quota / 50000 → **0.00002 Deep**.
- Admin board formats cost with **3 decimal places**, so 0.00002 displays as **0.000**.

## 2. Volume: last 7 days vs today

Consume rows are New API `logs` `type=2`. Days are Asia/Taipei. Today is partial through **22:38**.

| Day | Calls | Tokens | Deep | Avg latency (s) | client_gone | type=5 errors | Distinct users |
|---|---:|---:|---:|---:|---:|---:|---:|
| 12-13 Sat | 552 | 63,712,827 | 18.553 | 14.39 | 1 | 0 | 3 |
| 12-14 Sun | 652 | 93,071,601 | 35.575 | 11.74 | 2 | 0 | 1 |
| 12-15 | 2,642 | 237,124,650 | 139.336 | 12.62 | 4 | 1 | 1 |
| 12-16 | 2,903 | 344,052,918 | 162.151 | 10.64 | 1 | 8 | 7 |
| 12-17 | 1,705 | 244,949,581 | 17.185 | 9.38 | 3 | 2 | 4 |
| 12-18 | 909 | 66,488,900 | 11.974 | 7.97 | 1 | 1 | 3 |
| 12-19 | 837 | 102,536,573 | 6.240 | 8.18 | 0 | 1 | 2 |
| **12-20 through 22:38** | **695** | **76,549,514** | **6.392** | **~10.1** (at 22:37, 692 calls) | **3** | **0** | **4** |

Prior 7 calendar days (12-13 through 12-19): **10,200 calls**, **1,151,937,050 tokens**, **391.014 Deep**, avg latency **10.78s**, p50 **7s**, p90 **21s**, p99 **60s**. Type=5 errors in that window: **13**.

Today vs yesterday through the same clock time (22:37): today **692 calls / 75.9M tokens**; yesterday **828 calls / 101.5M tokens**. Today is a bit lower than yesterday, and close to last Sunday’s full day (652 calls). The Dec 15–16 spike (2.6k–2.9k calls) has already faded across 12-18 and 12-19.

Today’s calls at 22:38, by user: `kylelau340` **676**, `kylelau345` 12, `aabb123` 3, `888` 3. Yesterday: `kylelau340` 835 of 837. Low site-wide tokens means the heavy account sent fewer / smaller jobs, plus a quiet Sunday pattern. It does not mean customers cannot connect.

Today latency (through 22:37): p50 **6s**, p90 **16s**, p99 **79s**, max **388s**, avg **10.05s**. A few long streams, same band as the prior week. Green console band is ≤50s; p99 above that is long jobs, not a timeout storm.

Today hourly consume stayed present from morning through 22:00 (peak hours 09 and 11). Hour 13 had 1 call. No multi-hour gap that looks like the gateway being down.

## 3. Connection failures

### Today (12-20)

- New API `type=5`: **0**.
- Relay 5xx: **0**. Relay 200 on `POST /v1/chat/completions`: **694** at the 22:37 scan (consume count moved to 695 by 22:38).
- Relay 401: **99**, almost all `Invalid token`. Paths: `GET /v1/models` 74, `POST /v1/chat/completions` 22, plus one each of `/v1/messages`, `/v1/responses`, `/v1/images/generations`. Several source IPs. This is bad or missing keys, not the server refusing connections. User `888`’s IP had **no** 401; all three of its chat calls were HTTP 200.
- `client_gone` consume rows: **3**. Two are long streams from `kylelau345` at 17:10:45 (181s) and 17:11:45 (41s). One is the 14-token row above.
- Caddy: **54** `aborting with incomplete response` / `context canceled` on `POST /v1/chat/completions` (51 User-Agent `OpenAI/Python 2.54.0`, 2 `Python-urllib/3.12`, 1 `node` — the screenshot request). **No** Caddy 502/503 today. These cancel warnings appear every day and track traffic (12-19: 106). They are clients closing SSE, not origin crashes.
- opcpay-sidecar: no error/5xx/timeout lines matched since Dec 17. Local and public health 200.
- routing-proxy: since the Dec 17 restart, logs are almost only `cd_msg_debug` with `applied: false` (4,021 such events; 0 error events). The proxy does not log per-request failures, so absence of error lines is weak proof by itself. Caddy + New API cover the request outcome.

### After the Dec 17 debug-header deploy

Routing container started **2026-12-17 00:59:10 Taipei**. At that same second Caddy logged the restart blip:

- 00:59:10 `reading: unexpected EOF`
- 00:59:10 **502** `EOF`
- 00:59:10 **502** `dial tcp 127.0.0.1:8788: connect: connection refused`

**No Caddy 502, connection refused, or dial error after that second through 22:38 on Dec 20.**

Upstream-facing error rows after Dec 17 (none today):

| Time (Taipei) | User | What |
|---|---|---|
| 12-17 19:13:58 | kylelau340 | upstream 503 |
| 12-17 21:07:05 | kylelau340 | 503 `workspace_billing_scope_unavailable` |
| 12-18 16:09:28 | mk69 | same 503 billing scope |
| 12-19 11:06:02 | kylelau340 | 400 `upstream_error` |

Those are isolated upstream errors on individual calls. They are not a connection block, and they did not continue today.

Channels at check time: ids 1, 2, 4, 5, 6 all `status=1` (enabled). `RetryTimes=4`.

## 4. Plain-language answer

People can still use the API. The 14-token row is one new user’s first Node request: a short prompt, stream started, client hung up after about a second, and the console still listed the partial usage. The fee is real but far below 0.001 Deep, so it prints as 0.000. The same user then completed larger calls successfully.

Today’s lower totals match a quieter Sunday and one heavy account doing less work than on Dec 15–16. Error and 5xx counts today are zero. The only 502s tied to the Dec 17 routing deploy happened in the restart second and did not recur.
