# Next.js migrate + earn-ready overnight

See executable plan: overnight migrate Loopsii → Next.js on VPS, harden API edge, smoke until publish/earn-ready.

Full plan file used for agent execution: attach `nextjs_migrate_launch_overnight` when confirming.

## Goal

- Live **Next.js** frontend; same brand/URLs.
- Register → top-up → call `deepseek-v4.1-flash` → Deep billing works.
- Upstream keys and New API admin not publicly scrapable; no secrets in client.

## Todos

1. Scaffold Next from `internal/frontend-template`
2. Port all pages + volt
3. Atomic Caddy cutover
4. Security harden (admin UI lock, no secret leakage)
5. E2E smoke + fix until green
