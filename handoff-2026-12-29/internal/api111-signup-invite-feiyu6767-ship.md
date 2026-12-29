# Ship: Signup invite FEIYU6767 → 5 Deep

Updated: 2026-11-19 (Asia/Taipei)

## Goal

Register with invite code **FEIYU6767** credits **5 Deep** (replaces default welcome 1.5).

## Behavior

- Code is **CacheDeep-only** (config + `lib/signup-invite.js` defaults). Not New API `aff_code`; not Credits shared promo.
- On `POST /api/auth/register`, special invite is stripped from New API upstream body; welcome grant uses `deep: 5` + note `signup:FEIYU6767`.
- Idempotency still `welcome:<userId>` (one welcome grant per account).
- Config: `/opt/cachedeep/config/signup-invites.json` (file overrides defaults).

## Also

- Revoked mistaken Credits shared promo row `FEIYU6767` (was created as redeem earlier).

## Deploy

- Sidecar rebuilt `cachedeep-opcpay` healthy with `signup-invite.js` + register path change.
