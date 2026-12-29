---
cursor:
  subagentId: "bc-63e3025d-4ae3-5433-9dbb-c6c8d5672753"
---

# Ship: API-222 — New-customer welcome 1 Deep (was 1.5)

Updated: 2026-11-29 (Asia/Taipei) · **COMPLETE · LIVE**

## Goal

Default new-account welcome **1.5 Deep → 1.0 Deep**. Existing balances untouched. Invite overrides (e.g. FEIYU6767 → 5 Deep) unchanged.

## Conversion

| Amount | USD ledger | New API quota |
|--------|------------|---------------|
| **1 Deep** (new default) | $0.10 | **50 000** |
| 1.5 Deep (prior) | $0.15 | 75 000 |

Idempotency key unchanged: `welcome:<userId>`.

## Code / config changed

| Piece | Change |
|-------|--------|
| `internal/opcpay-sidecar/lib/welcome.js` | `WELCOME_DEEP_DEFAULT = 1` |
| `internal/opcpay-sidecar/lib/site-config.js` | default `welcome_deep: 1` |
| `/opt/cachedeep/config/site.json` | live `welcome_deep: 1` (bind-mount; grant path reads this first) |
| Console / i18n | EN / 繁 / 简：hero CTA、waitlist、credits welcome note、register flash、activate spend → **1 Deep** |
| Docs / pricing HTML fallbacks | 「新帳號贈送／免費試用 1 Deep」 |
| `preferences.md` | Welcome Deep lock → **1 Deep** |

## Deploy

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| Backup | `/opt/cachedeep/backups/api222-20261129T032629Z/` |
| Marker | `/opt/cachedeep/config/API222-WELCOME-1-DEEP.txt` |
| Sidecar | Host libs updated → `docker compose build` + recreate `cachedeep-opcpay` (**healthy**) |
| FE | Overlay onto mounted stamp `frontend-next-20261123-api141-auth-fit-motion` (symlink `/opt/cachedeep/frontend-live` unchanged) |
| FE stamp | `data-stamp="api222"` · `?v=api222` on console volt assets |
| Caddy | reload only (no stamp flip) |

## Smoke (no mass signup)

| Check | Result |
|-------|--------|
| Live `GET /api/site-config` (edge + localhost:8790) | `welcome_deep: 1` |
| Container `WELCOME_DEEP_DEFAULT` | `1` |
| Container `welcomeDeepAmount()` | `1` (reads site.json) |
| Live `/console/` | stamp `api222`; 「新帳號贈送 1 Deep 試用」 |
| Live `dictionaries.js?v=api222` | `1.5 Deep` count **0**; EN welcome note =「New accounts get 1 Deep trial」 |
| Docs / pricing | 「1 Deep」 welcome lines |
| FEIYU6767 | still **5 Deep** override (signup-invites defaults / config) |
| Protect list | **not modified** (kylelau339/340/345/346, xmidusa, uid 10) — no balance writes |

## Out of scope

- No backfill / clawback of prior 1.5 welcomes  
- No change to invitee rewards / first-topup bonuses / shared promo  
- No mass test account creation

## PR

- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/18 — **merged** (merge-after-live, same pattern as API-217/220)

## Soft rollback

1. Restore `site.json` + libs + FE from `/opt/cachedeep/backups/api222-20261129T032629Z/`  
2. Rebuild/recreate `cachedeep-opcpay`  
3. Set prefs welcome lock back to 1.5 if rolling product decision

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/welcome.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/site-config.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/dictionaries.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/dictionaries.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api222-welcome-1-deep-ship.md`
