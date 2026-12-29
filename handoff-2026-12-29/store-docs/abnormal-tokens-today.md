# Abnormal tokens / errors — 2026-11-28 (Asia/Taipei)

Updated: 2026-11-28 21:08 Asia/Taipei · Source: live New API `one-api.db` + container logs · **metrics only** (no stream-fix)

Deep conversion: New API `quota` ÷ 50 000 ≈ Deep (1 Deep = $0.1; 500 000 quota ≈ $1).

## Day totals (00:00–now)

| Metric | Value |
|--------|------:|
| Successful consume (`type=2`) | **3 668** |
| Prompt tokens | 285 375 563 |
| Completion tokens | 6 726 564 |
| Total tokens | **292 102 127** |
| Quota billed (consume) | 1 529 019 |
| Deep (consume) | **≈ 30.58** |
| Error rows (`type=5`) | **373** |
| Error-row quota fields | 0 (errors don’t store burned tokens; wallet pre-consume is refunded on fail) |
| Top-up / admin rows (`type=1`) | 230 (quota increases; not traffic) |

### Error classes (all day)

| Class | Count | Notes |
|-------|------:|-------|
| Cloudflare **52x** (mostly 524) | **205** | Overnight; almost all `kylelau339` / `ext-trial-pool-v2` |
| OD / upstream **402** `insufficient_balance` | **65** | Clustered **19:00–20:00** (account1 empty → pre API-210 failover) |
| Plan **concurrency limit** (`tier_limit_exceeded`, 20) | **93** | Overnight OD plan concurrency |
| Other 400/500 | 8 | `upstream_error`, empty content, etc. |
| Auth / other | remainder | sparse |

No tokens/usernames matched `workbuddy` / `buddy` in today’s logs.

## Hourly (consume Deep + errors)

| Hour (TP) | Consume n | Deep | Errors |
|----------:|----------:|-----:|-------:|
| 00 | 82 | 0.84 | — |
| 01 | 176 | 1.96 | 30 |
| 02 | 225 | 2.41 | 104 |
| 03 | 214 | 1.34 | 105 |
| 04 | 105 | 0.86 | 59 |
| 05 | 41 | 0.05 | 1 |
| 09–11 | 75 | ~1.07 | 2 |
| **12** | **305** | **2.36** | 2 |
| 13 | 183 | 0.47 | — |
| **14** | **469** | **4.10** | — |
| **15** | **440** | **5.13** | 5 |
| 16 | 248 | 1.58 | — |
| **17** | **393** | **3.61** | — |
| 18 | 29 | 0.34 | — |
| **19** | **459** | **2.58** | **16** (402) |
| **20** | **173** | **1.52** | **49** (402) |
| 21 | 51+ | 0.37+ | — |

Afternoon traffic spike: **14:00–17:00** and again **19:00**. Error spike matching customer “afternoon start” narrative for hard fails is mainly **19–20h 402** (OD wallet), not 524.

## Afternoon (12:00+) focus

| Signal | n | Deep / notes |
|--------|--:|--------------|
| Errors | 72 | **65× 402**, 6 other, 1 auth |
| `stream_end:client_gone` (consume logged) | **14** | **≈ 1.57 Deep** already billed on partial streams |
| use_time 25–45s consume | **528** | ≈ **6.47 Deep** (longish turns; not all failures) |
| Multi-channel failover success (`use_channel` len>1) | 2 | post–RetryTimes fix samples |

### Who dominates afternoon consume

| user_id | username | requests | Deep |
|--------:|----------|--------:|-----:|
| 77 | `xmidusa` | **462** | **4.23** |
| 86 | `yiye` | 234 | 1.07 |
| 118 | `aaa` | 192 | 1.04 |
| 88 | `abu` | 160 | 0.43 |
| many `cdp*` | farm-ish | ~47–60 each | ~0.38–0.45 |

### `client_gone` (interrupted streams with billing)

Dominated by **uid 77 `xmidusa`** (10/14). Tokens: `sfsxfbxdb`, `idor-*`. Also `aaa` / `cdpj08c4edss`. These are the clearest “任务被中断” ledger footprints (partial output billed, client disconnect).

## Failed / interrupted Deep (best estimate)

| Path | Deep |
|------|-----:|
| Error rows (`type=5`) | **~0** stored (refund on fail) |
| Partial stream `client_gone` (day) | **≈ 1.57** |
| Overnight 524 / concurrency errors | no token burn in error rows; trial-pool noise |

**Net abnormal burn customers would notice:** mainly **~1.6 Deep** on interrupted streams + soft UX hits from **402** before failover (refunded, but failed turns). Overnight **524 / concurrency** dominated by internal `ext-trial-pool-v2`, not typical paying afternoon traffic.

## WorkBuddy

No explicit WorkBuddy token/username in today’s DB. If the customer uses a CacheDeep key under another name, map via the account they reply with. Concurrent-plan `tier_limit_exceeded (20)` overnight is upstream OD concurrency — relevant if their backend fans out many parallel calls.

## Ops pointers

- VPS proof backups from API-210 still under `/opt/cachedeep/backups/api210-*`
- Live: ch1 often auto-disabled empty; ch2 serving (post API-210)
- Soft 402→503 scrub LIVE; clients should not see raw 402 after that ship
