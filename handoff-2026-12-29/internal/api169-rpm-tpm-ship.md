---
cursor:
  subagentId: "bc-fb5fdff8-2cbc-5a46-aea8-148c3d3f8d34"
---

# Ship: API-169 — Customer chat RPM (New API ModelRequestRateLimit)

Updated: 2026-11-27 (Asia/Taipei) · **LIVE**

## Scope

Turn on always-on per-user model request rate limits for `/v1` chat (High from API-167). Prefer New API `ModelRequestRateLimit*` / group overrides. Keep free-window proxy `rpm_enabled: false`. Do **not** invent routing-proxy RPM. Do **not** touch CriticalRateLimit / SESSION_COOKIE_* (.env stays API-166).

## Shipped defaults (1-minute window)

| Key | Value |
|-----|-------|
| `ModelRequestRateLimitEnabled` | `true` |
| `ModelRequestRateLimitDurationMinutes` | `1` |
| `ModelRequestRateLimitCount` | `180` (total incl. failures) |
| `ModelRequestRateLimitSuccessCount` | `90` (successful) |
| `ModelRequestRateLimitGroup` | `{"default":[180,90],"standard":[180,90],"promo":[180,90],"vip":[0,300],"svip":[0,600]}` |

Rationale: all live users are `default`; **90 success RPM** sits under free-window top (100) and stays agent-friendly; keyed by **user id** (not IP) so mainland NAT is fine; vip/svip higher (`0` total = unlimited total bucket, success capped).

## TPM gap

New API **v1.0.0-rc.51** has **no user/group TPM** in `ModelRequestRateLimit` (request-count only). Channel schema has no rpm/tpm columns on this build. Upstream tracking: QuantumNous/new-api **#7408** / **#7605**. Cost brake remains **wallet + token quota + tiny PreConsumedQuota**. No proxy TPM invented.

## Untouched (merge-safe)

| Surface | Status |
|---------|--------|
| `/opt/cachedeep/new-api/.env` | **unchanged** — sha256 match vs backup (`CRITICAL_RATE_LIMIT=120`, `SESSION_COOKIE_SECURE=true`, `SESSION_COOKIE_TRUSTED_URL=…`) |
| Free-window `rpm_enabled` | **false** (tiers retained) |
| Routing-proxy RPM code | not re-enabled |

## Backup / marker

- Backup: `/opt/cachedeep/backups/api169-20261127T133311Z/` (`one-api.db*`, `options-before.json`, `options-after.json`, `new-api.env`, `env.sha256`)
- Marker: `/opt/cachedeep/config/API169-RPM-TPM.txt`

## Smoke

Disposable uid **83** (`api169t*`) — status=2 after test.

| Check | Result |
|-------|--------|
| Options live | Enabled + 180/90 + group map |
| Tight `default` `[20,5]` probe | **429** `maximum 5 requests in 1 minutes` |
| Edge via routing-proxy `:8788` while limited | **429** (total/success message) |
| Restore prod group `[180,90]` | confirmed via `/api/option/` |
| `.env` hash | OK |
| Free RPM | still off |

## Docs

- User audit: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/api-security-audit.md` (High → Fixed for RPM; TPM residual noted)

## Out of scope

- Free-window ladder re-enable
- Proxy-invented TPM
- `max_tokens` clamp (separate)
- Raising PreConsumedQuota
