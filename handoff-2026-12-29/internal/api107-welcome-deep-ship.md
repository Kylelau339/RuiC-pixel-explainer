---
cursor:
  subagentId: "bc-099db212-4a5a-5791-b21b-7e6fb9befb55"
---

# Ship: API-107 — Welcome 1.5 Deep for new accounts

Updated: 2026-11-18 (UTC) · **COMPLETE**

## Goal

Auto-credit **1.5 Deep** once per new account (`welcome:<userId>`), server-side only; console shows「新帳號贈送 1.5 Deep 試用」.

## Shipped

### Sidecar (`internal/opcpay-sidecar`)

| Piece | Detail |
|-------|--------|
| `lib/welcome.js` | Idempotent `grantWelcomeDeep` → `creditNewApiDeep` then persist `creditedKeys["welcome:<id>"]`; config `welcome_deep` (default **1.5**) |
| `POST /api/auth/register` | Proxies New API register, then welcome grant (never FE credit) |
| `POST /api/auth/welcome-credit` | Session/bearer retry; soft no-backfill via `assertNewAccount` (~1h); already → no-op |
| `lib/site-config.js` | `welcome_deep: 1.5` in defaults / normalize / merge; public `GET /api/site-config` exposes it |
| Secrets | Unchanged path `/opt/cachedeep/secrets/newapi-admin.env` |

### Console / prefs

| Piece | Detail |
|-------|--------|
| Copy | Credits panel muted line「新帳號贈送 1.5 Deep 試用」; signup flash mentions 1.5 Deep trial |
| FE | `registerUser` → `/api/auth/register`; optional `claimWelcomeCredit` after pay session |
| Prefs | Locked welcome = **1.5 Deep** on new account (`preferences.md`) |

### Deploy

| Item | Value |
|------|-------|
| Sidecar | Rebuilt `cachedeep-opcpay` on VPS (healthy) |
| FE | Synced into **mounted** stamp `frontend-next-20261118-052440-api104scrub3` (volt + `console/index.html` note) |
| Caddy | **`caddy reload` only** (no force-recreate / no empty stamp flip) |
| Config | `/opt/cachedeep/config/site.json` → `welcome_deep: 1.5` |

## Smoke

| Check | Result |
|-------|--------|
| New user id **32** (`w107_20261118113529`) grant pass 1 | `ok`, quota **75000** = **1.5 Deep** |
| Grant pass 2 | `already: true`, New API skipped |
| `POST /api/auth/welcome-credit` ×2 (pay session) | both `already: true`, key `welcome:32` |
| Live `GET /api/site-config` | `welcome_deep: 1.5` |
| Live `/console/` HTML | contains「新帳號贈送 1.5 Deep 試用」 |
| Screenshot | `media/console/welcome-deep-1.5.png` — **1.50 Deep** + welcome line |

## Out of scope (unchanged)

- No backfill for existing accounts  
- Invite free-card / 50 Deep threshold unchanged  
- Amount stays 1.5 (no raise)

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/welcome.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/site-config.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/README.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-api.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-payments.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/welcome-deep-1.5.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api107-welcome-deep-ship.md`
