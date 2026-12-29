---
cursor:
  subagentId: "bc-32975c27-72ab-51c2-86c7-fe031d6eae37"
---

# Server wipe + login promo i18n ship

## Done

1. **Wipe** — Backup `/opt/cachedeep/backups/one-api.db.pre-wipe-20261115-131147`; cleared users/tokens/sessions (users=0). Options kept.
2. **Server persist** — `console-app.js` drops localStorage `users` registry / seed paths; auth/keys/balance from New API only (`liveUser` cache).
3. **Login i18n** — Auth promo slides formal zh (「專注」not「專打」); zh promo lines formal Chinese (no English “Promo on…”).
4. **Loud promo** — `[data-cd-promo-band]` lime band + louder announce when `cacheHitFree`.
5. **Turnstile** — Domains: cachedeep.com / www / api (+ localhost/vercel). Secret → `/opt/cachedeep/secrets/turnstile.env`; `turnstile_check=true`.
6. **Deploy** — Frontend on `/opt/cachedeep/frontend` (`wipe-promo-02`). Screenshots `media/frontend/wipe-promo-*.png`.

## Kyle action

- **`setup: false` still** — Root wizard never completed (no root before wipe). Kyle must set admin password at https://api.cachedeep.com. See `docs/user-wipe-root-setup.md`.

## No PR

VPS + Project store only (no application git repo in this run).
