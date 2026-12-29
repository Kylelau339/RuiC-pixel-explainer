---
cursor:
  subagentId: "bc-35e7c5f5-ef72-54bf-bee4-d649d6cb0cc3"
---

# Ship: API-149 — Free-window 階梯 RPM

Updated: 2026-11-23 (UTC) · **LIVE**

## Follow-up: RPM off for everyone

**`rpm_enabled: false`** in `/opt/cachedeep/config/free-api-promo.json` (2026-11-23). Free window + `GroupRatio=0` stay on. Ladder + whitelist retained in config for re-enable (`rpm_enabled: true`).

| Surface | When RPM off |
|---------|----------------|
| `/health` `free_api` | `rpm_enabled: false`, `rpm_limit: null`, `rpm_tiers: []`, `active: true` |
| site-config `promo.freeApi` | same (public + `:8790`) |
| Enforcement | 150× burst @ ≥300M tokens → **0** fails (`tier: rpm_disabled`) |

Re-enable: set `"rpm_enabled": true` (no code change required if image already supports the flag).

## Final tier table (Kyle) — saved for re-enable

| Cumulative tokens | Hard RPM |
|------------------:|---------:|
| **0 – &lt; 1M** | **100** |
| **1M – &lt; 25M** | **65** |
| **25M – &lt; 70M** | **40** |
| **70M – &lt; 300M** | **30** |
| **≥ 300M** | **25** |

Prior draft ladders discarded. Entry `rpm_limit` / site-config headline = **100**.

## Metric

- **What:** upstream `usage.total_tokens` when present, else `prompt_tokens + completion_tokens`
- **When:** after successful 2xx chat (non-stream parse JSON; stream tees SSE for `usage`)
- **Who:** New API **user id** (`Bearer` → `one-api.db` `tokens`/`users`); fallback auth fingerprint
- **Ledger:** `/opt/cachedeep/data/free-api-usage/ledger.json`

## Whitelist (no free-window RPM)

| Username | user id | How |
|----------|--------:|-----|
| `kylelau340` | **10** | DB lookup + `rpm_bypass_user_ids` / `rpm_bypass_usernames` |
| `kylelau339` | **3** | same |

Header: `x-cd-free-api-rpm-bypass: 1`

## Unchanged

- Window 2026-11-23 → 2026-11-25 23:59:59 Asia/Hong_Kong
- `GroupRatio=0` free cost via sidecar sync

## Deploy (overlay-only)

| Piece | Action |
|-------|--------|
| Config | `/opt/cachedeep/config/free-api-promo.json` |
| routing-proxy | overlay `server.js` + `lib/{free-api-rpm,free-api-usage,newapi-identity}.js` + compose mounts (usage dir + `one-api.db` ro) → build/recreate |
| opcpay-sidecar | overlay `lib/free-api-promo.js` → build/recreate (site-config `rpm_tiers`) |
| Backup | `/opt/cachedeep/backups/routing-proxy-api149-20261123T142957Z/` |
| FE | **not** touched |

## Live proof

| Check | Result |
|-------|--------|
| `/health` `free_api.rpm_tiers` | 1M/100, 25M/65, 70M/40, 300M/30, null/25 |
| `GET /api/site-config` `promo.freeApi` | same tiers, `rpm_limit: 100`, `active: true` |
| In-process bands | all five bands 429 after exact RPM (`pass: true`) |
| Whitelist burst 200 | `uid:10` / `kylelau340` → 0 fails |
| HTTP non-wl | `200` + `x-cd-free-api-rpm-limit: 100` + `tier: 0_to_1M` + usage recorded |
| HTTP wl | `200` + `x-cd-free-api-rpm-bypass: 1` |

## Store docs

- Prefs updated
- `docs/free-api-rpm-promo.md` + `docs/free-api-tiered-rpm-plan.md`
