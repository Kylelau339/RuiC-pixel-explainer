---
cursor:
  subagentId: "bc-64e9ad1f-90a1-5f2c-ab0e-8bee5c1496f4"
---

# Ship: API-192 — Concurrency ≈20 → CF 524 harden

Updated: 2026-11-28 09:46 Asia/Hong_Kong (UTC+8) · **LIVE**

## Goal

Explain why ~20 concurrent chat completions surface **524**, and harden with **soft reliability** (no fake capacity). Mainland-502 geo correlation is **out of scope** (sibling worker).

## Diagnosis

| Question | Answer |
|----------|--------|
| Is it CacheDeep Cloudflare on `api`? | **No** — `api.cachedeep.com` is DNS-grey |
| Is it Caddy read/write timeout? | **No** — already **24h** (API-180) |
| Bottleneck? | **OD upstream Cloudflare 524** (~100s / ~2m5s GIN duration); HTML title `open-design.ai \| 524: A timeout occurred` |
| Why ~20? | Shared OD accounts saturate; dual channel both 524 under stampede; New API passed **524** through; API-174 did **not** soft-map/retry 524 (and retrying would cost another ~100s each) |
| Free-auth infer? | **Yes** — welcome/trial still hit same OD pool (e.g. `ext-trial-pool-v2` in 524 logs) |

Log anchors (HKT 2026-11-28): bursts e.g. 02:38 / 04:29; many `channel error … status code: 524` on channels **#1 and #2**.

## Fix (overlay-only)

| Piece | Change |
|-------|--------|
| Soft-map | Upstream **520–524** → client **503** CacheDeep JSON `service_unavailable` + `retryable` + `Retry-After:5`; detail `upstream_timeout`; header `x-cd-upstream-edge: timeout` |
| Soft admit | `CD_MAX_INFLIGHT=16`, wait 12s, queue 40; shed → 503 + `x-cd-inflight: shed` |
| No 524 retry | Avoid 2m×N; keep API-174 502/503/504 retries |
| Caddy | **Unchanged** (wrong lever) |

Preserved: API-168/170/171/172/174/180/181 knobs.

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api192-20261128T014149Z/` |
| Live `server.js` md5 | `d03f164b744753ff0059ec79a664ed18` (disk = image) |
| Marker | `/opt/cachedeep/config/API192-CONCURRENCY-524.txt` |
| Compose env | `CD_MAX_INFLIGHT=16` `CD_INFLIGHT_WAIT_MS=12000` `CD_INFLIGHT_QUEUE_MAX=40` |

## Smoke (2026-11-28 ~09:45 HKT)

Disposable tokens `api192-smoke*` — **status=2, quota 0**; keys not stored.

| Probe | Result |
|-------|--------|
| Health | `soft_map_cf_edge=520-524`, `inflight.max=16`, API-174/181 intact |
| Soft admit (temp `MAX_INFLIGHT=2`, wait 500ms) | 2 holds → probes **503×3 shed** + 1×200; bilingual soft JSON |
| Restore | `inflight.max=16` again |

Proof: `media/network/api192-health-inflight.json`

## Docs

- `docs/concurrency-524.md` — customer/ops verdict
- Links from reliability docs (pointers)
- Store mirror: `internal/routing-proxy/{server.js,docker-compose.yml,README.md}`

## Kyle 書面語（短）

約二十路併發出現的 524，來自上游供應商門口的 Cloudflare 逾時（約一百秒），不是本站 `api` 灰雲或 Caddy 逾時。免費用戶同樣可推理，但與付費共用上游容量。已上線：524 改為可重試的 CacheDeep 503，並以軟併發門檻（預設十六）排隊／限流，避免再把上游打爆；不謊稱無限容量。
