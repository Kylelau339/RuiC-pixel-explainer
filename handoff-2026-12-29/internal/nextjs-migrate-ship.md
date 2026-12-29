---
cursor:
  subagentId: "bc-4067aaa0-e6ae-514f-b883-e47d0e20c296"
---

# Next.js migrate ship note

## Done

- Scaffolded `internal/cachedeep-web/` — Next.js 16.4.6 App Router, `output: 'export'`, trailingSlash.
- Port pipeline: `scripts/port-from-template.mjs` copies `frontend-template` assets + extracts pages; `emit-static-html.mjs` writes fidelity HTML into `out/` (same brand, link-rewritten to `/console/` etc.); `public/*.html` redirect stubs.
- Atomic VPS cutover stamp `20261115-181132`:
  - `/opt/cachedeep/frontend-next-20261115-181132`
  - `/opt/cachedeep/frontend-live` → that dir
  - Rollback: `/opt/cachedeep/frontend-pre-next`
  - Caddy compose volume → `frontend-live`; pay/auth/v1 handles kept
- Security: `caddy-Caddyfile.prod` locks `api.cachedeep.com` admin SPA (403 unless `/v1*`, `/pay*`, `/api*`).
- E2E smoke **12 pass / 0 fail** via `scripts/e2e-smoke-vps.sh` (login, key, `/v1` chat, OPCPay QR READY, admin gate, secret grep, api lock).
- `*.html` redirects preserve `location.search` + `hash` (invite / pay=return / docs anchors).
- Prefs + `docs/nextjs-migrate.md` updated: FE Next.js **live**.

## Rollback

```bash
ln -sfn /opt/cachedeep/frontend-pre-next /opt/cachedeep/frontend-live
cd /opt/cachedeep/caddy && docker compose up -d --force-recreate
# Optional: restore Caddyfile.bak-pre-next-*
```

## Notes

- No GitHub `repoUrl` on this cloud run — artifacts live in Project store + VPS only (no PR).
- Build locally on fast disk (`/tmp/cachedeep-web`); store holds source. `npm run build` on store FUSE is slow — prefer sync-out pattern in `deploy-vps.sh`.
- Hard earn path remaining is real Alipay settle by Kyle (QR path already returns `purchase_url`); not a FE blocker.
