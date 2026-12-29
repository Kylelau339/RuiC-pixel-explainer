# Free-window 階梯式 RPM — plan (API-149)

**Status:** **approved + shipping** (Kyle final table 2026-11-23).  
**Prior drafts discarded.** Window + `GroupRatio=0` unchanged.

## Approved tier table (exact)

| Cumulative tokens | Hard RPM |
|------------------:|---------:|
| **0 – &lt; 1M** | **100** |
| **1M – &lt; 25M** | **65** |
| **25M – &lt; 70M** | **40** |
| **70M – &lt; 300M** | **30** |
| **≥ 300M** | **25** |

## Metric

Upstream **`usage.total_tokens`** when present, else **`prompt_tokens + completion_tokens`**. Per New API **user id** (Bearer → `one-api.db`); fallback auth fingerprint. Ledger: `/opt/cachedeep/data/free-api-usage/ledger.json`.

## Whitelist (no free-window RPM)

| Username | user id |
|----------|--------:|
| `kylelau340` | 10 |
| `kylelau339` | 3 |

## Unchanged

Free window dates HKT; `GroupRatio=0` while active; outside window no free RPM clamp.
