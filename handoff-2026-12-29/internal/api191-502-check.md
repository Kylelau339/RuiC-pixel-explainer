---
cursor:
  subagentId: "bc-b9be53db-095f-5709-a83d-8a0dc5d8d66f"
---

# API-191 — Ongoing 502 reports check

**Verdict: transient, not ongoing.** Live edge healthy now. Last **24–48h** Caddy gateway **502 = 9** (all **2026-11-27 21:15–22:22 HKT**), tied to brief **opcpay / new-api restarts** — not a stuck outage. No CacheDeep fix applied (nothing currently broken).

Related: API-190 was **401 invalid token** (user key), not 502 — see `internal/api190-zcode-401-diagnosis.md`.

## Live (2026-11-28 ~09:29 HKT)

| Probe | Result |
|-------|--------|
| `https://cachedeep.com/` | **200** (CF orange; `cf-ray` HKG) |
| `https://cachedeep.com/api/status` | **200** |
| `https://api.cachedeep.com/api/status` | **200** (DNS-only / no CF on `api`) |
| routing `:8788/health` | `ok:true` |
| Containers | all **healthy**; RestartCount **0** since current start |

| Container | Started (UTC) | ≈ HKT | Notes |
|-----------|---------------|-------|-------|
| `cachedeep-caddy` | 2026-11-23 09:12 | +08 | Up ~4d |
| `cachedeep-routing` | 2026-11-27 14:22 | 22:22 | Recreate window |
| `new-api` | 2026-11-27 14:23 | 22:23 | Recreate window |
| `cachedeep-opcpay` | 2026-11-28 00:51 | 08:51 | Recreate this morning; no Caddy 502 in that second |

## Caddy 502/504 counts

Source: full retained `docker logs cachedeep-caddy` (since Caddy start ~4d).

| Window | 502 | 504 |
|--------|----:|----:|
| Retained (~4d) | **267** | **44** |
| Last **48h** | **9** | **0** |
| Last **24h** | **9** | **0** |
| Since 2026-11-28 00:00 HKT | **0** | **0** |

### Last 24–48h — all 9 events (HKT)

| Time | Host | Path | Cause |
|------|------|------|-------|
| 11-27 21:15 | cachedeep.com | `/api/pay/invitees` | `dial :8790 connection refused` (opcpay brief down) |
| 11-27 22:05 | cachedeep.com | `/api/user/self` | `:3001 connection reset` |
| 11-27 22:06 | api.cachedeep.com | `/v1/chat/completions` | `EOF` |
| 11-27 22:06 | cachedeep.com | `/api/user/self` | `EOF` |
| 11-27 22:06 | cachedeep.com | `/api/token/` | `:3001 connection reset` |
| 11-27 22:22×4 | cachedeep.com | `/api/status`, `/api/user/auth/refresh`, `/api/user/self` | **`dial :3001 connection refused`** during new-api restart |

Correlates with `new-api`/`routing` StartedAt **22:22–22:23 HKT**.

### Older spike (not last 48h; explains “keep seeing 502” memory)

- **2026-11-25 17:32–18:18 HKT**: large burst of Caddy 502 on `api…/v1/chat/completions` including **`dial :8788 connection refused`** (routing bounce) + many client `EOF`/write-reset during the flap.
- Much of the 4d total (267) is **client disconnect / EOF / i/o timeout** on large chat bodies (ZCode / WorkBuddy / harness) — Caddy surfaces those as 502 even when upstream was mid-stream; not “site down”.

## New API 5xx (last 24h) — often misread as “502”

| Status | Count | Note |
|-------:|------:|------|
| 502 | **0** | New API itself not emitting 502 |
| 503 | **321** | e.g. `No available channel…`, `/v1/responses` probes; also OD **524** channel errors surfaced as relay failures |
| 500 | **96** | App/relay errors (incl. abuse probes / OD issues) |

If reporters say “一直 502” while hitting chat, ask for **status code + request id** — many are **503/500/401**, not gateway 502.

## CF

- Apex/`www`: Cloudflare proxy (passes through origin 502 when origin is down for a second).
- `api.cachedeep.com`: DNS-only (grey) — 502s are origin Caddy directly.

## Classification

| Hypothesis | Result |
|------------|--------|
| Ongoing CacheDeep outage | **No** |
| Stuck routing/New API/Caddy | **No** |
| CF-only failure | **No** |
| Transient restart blips | **Yes** (Nov 27 ~22:22 HKT; older Nov 25 routing flap) |
| Client abort / huge body → Caddy 502 | **Yes** (historical noise) |

## Fix

**None applied** — live path OK; last true origin-refused 502s were restart seconds, not chronic.

**Ops hygiene (optional, not done):** avoid hard recreate of `new-api` / `cachedeep-routing` / `opcpay` under traffic; prefer compose recreate only when needed and expect ~1–5s of 502 on dependent ports (`3001`/`8788`/`8790`).

## Kyle 書面語 (short)

過去二十四至四十八小時，Caddy 僅錄得九次 502，全部集中於十一月二十七日晚上約九時十五分至十時二十二分（香港時間），對應付費／New API 容器重啟瞬間；今日（二十八日）起已無 gateway 502，網站與 API 探測均正常。較早前十一月二十五日曾有 routing 重啟造成的短暫尖峰。若仍看到錯誤，請提供 HTTP 狀態碼與 request id——近一日 New API 有較多 503／500（通道／上游），易被誤稱為 502；另 API-190 之 ZCode 問題實為金鑰 401，與此無關。
