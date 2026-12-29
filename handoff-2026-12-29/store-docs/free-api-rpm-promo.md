# Timed free API + 階梯 RPM (API-134 → API-149)

Updated: 2026-11-28 (Asia/Hong_Kong) — live status below; window dates unchanged.

## Live status（2026-11-28 12:10 Asia/Hong_Kong）

**三日全額免計費已結束，舊通道不可重入。**

| Flag / lever | Live |
|--------------|------|
| `promo.freeApi.active` | **`false`** |
| Sidecar `resolveFreeApiPromo` | `active=false`, `reason=after_window` |
| `billing-override.free_api_active` | **`false`** |
| `force_active` / `force_inactive` | `null` / `false` |
| New API `GroupRatio` | Restored: default/standard/pentest **0.25**, promo **0.225** — **no group at 0** |
| Post-window `group_ratio=0` consume | **1** request at **2026-11-26 00:00:06+08** (≤30s ticker lag); **0** after that |

Do not confuse with still-on **cache-hit free** (`promo.cacheHitFree` / `CacheRatio` flash=0) — that zeroes **cache-hit input only**, not all traffic.

Abuse cross-check: [`free-billing-abuse-check.md`](./free-billing-abuse-check.md).

## Window (locked)

| Item | Value |
|------|--------|
| Start | **2026-11-23 00:00:00** Asia/Hong_Kong (UTC+8) |
| End | **2026-11-25 23:59:59** Asia/Hong_Kong (UTC+8) |
| After end | Billing + RPM auto-return to normal (time-gated; no manual forget) |

Config SSOT: `/opt/cachedeep/config/free-api-promo.json`  
Store mirror: `internal/config/free-api-promo.json`

## Free = zero customer cost

**Mechanism:** New API `GroupRatio` for `default` / `standard` / `promo` → **`0`** while the window is active.

- Quota formula ∝ `model_ratio × … × group_ratio` — zero `group_ratio` zeroes miss / cache-hit / output for customers.
- Sidecar `syncNewApiGroupRatio` consults the free window; when active it writes `0` instead of peak/off-peak sell ratios.
- Dedicated ≤30s ticker tracks `active` edge.

## 階梯 RPM (API-149)

**Master switch:** `rpm_enabled` in `free-api-promo.json`. Set **`false`** → no free-window RPM for anyone (free cost / window unchanged). Set **`true`** to restore the ladder below. Tiers stay in config while off.

Per **New API account** (user id from Bearer → `tokens` → `users`; fallback auth fingerprint). Cumulative tokens during the free window only (when RPM on).

**Metric:** upstream `usage.total_tokens` when present, else `prompt_tokens + completion_tokens` (reported billed tokens, including cache-reported prompt when upstream includes them). Counted after successful 2xx chat responses. Streaming: tee SSE and parse final `usage`.

| Cumulative tokens | Hard RPM |
|------------------:|---------:|
| **0 – &lt; 1M** | **100** |
| **1M – &lt; 25M** | **65** |
| **25M – &lt; 70M** | **40** |
| **70M – &lt; 300M** | **30** |
| **≥ 300M** | **25** |

| Item | Value |
|------|--------|
| Where | `routing-proxy` on `/v1/chat/completions` (and `/chat/completions`) |
| Over limit | **HTTP 429** `free_api_rpm_limit` — 書面語 + English; headers `x-cd-free-api-rpm-limit`, `x-cd-free-api-rpm-tier`, `x-cd-free-api-tokens` |
| Outside window | Clamp **off** |
| Ledger | `/opt/cachedeep/data/free-api-usage/ledger.json` |

### Whitelist (no free-window RPM)

| Username | New API user id |
|----------|----------------:|
| `kylelau340` | **10** |
| `kylelau339` | **3** |

Resolve: routing-proxy mounts `one-api.db` read-only → Bearer key → `tokens.user_id` / `users.username`. Match against `rpm_bypass_usernames` + `rpm_bypass_user_ids` in config. Bypass sets `x-cd-free-api-rpm-bypass: 1`.

## Public flag

`GET https://cachedeep.com/api/site-config` → `promo.freeApi`:

```json
{
  "active": true,
  "rpm_limit": 100,
  "rpm_tiers": [
    { "upto_tokens": 1000000, "rpm": 100 },
    { "upto_tokens": 25000000, "rpm": 65 },
    { "upto_tokens": 70000000, "rpm": 40 },
    { "upto_tokens": 300000000, "rpm": 30 },
    { "upto_tokens": null, "rpm": 25 }
  ],
  "starts_at": "2026-11-23T00:00:00+08:00",
  "ends_at": "2026-11-25T23:59:59+08:00",
  "timezone": "Asia/Hong_Kong"
}
```

## How to disable early

1. Edit live JSON: `"enabled": false` **or** `"force_inactive": true`
2. Within ≤30s sidecar restores `GroupRatio`; routing-proxy stops clamping.

## Out of scope

- Homepage login popup UI / three-language marketing ad copy (Kyle-owned)
