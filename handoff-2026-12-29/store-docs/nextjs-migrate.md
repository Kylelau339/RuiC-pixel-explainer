# Next.js migrate — live

Updated: 2026-11-15 (UTC)

## Status

**Production frontend is Next.js** (`output: 'export'`) on the CacheDeep VPS, served by Caddy. Loopsii/Astro static under `internal/frontend-template/` remains the fidelity source; build ports it into `internal/cachedeep-web/`.

## URLs

| Path | Notes |
|------|--------|
| https://cachedeep.com/ | Landing (next-export marker in HTML) |
| https://cachedeep.com/console/ | Console (auth, keys, OPCPay) |
| https://cachedeep.com/admin/ | Admin (role ≥ 10 gate) |
| https://cachedeep.com/docs/ | Docs |
| https://cachedeep.com/status/ | Status |
| https://cachedeep.com/privacy/ | Privacy |
| `*.html` | Meta-refresh stubs → clean routes |

API unchanged: `/api/pay*`, `/api/auth*`, `/api/site-config*`, `/api/public/pricing`, `/api/pricing*`, `/api/admin-gate*` → sidecar `:8790`; New API user/token routes same-origin; `api.cachedeep.com/v1*` → routing proxy. Pricing SSOT: `docs/pricing-change-architecture.md`.

## Build / deploy

```bash
cd internal/cachedeep-web
npm install
npm run build   # port-from-template → next build → emit-static-html
# Deploy out/ (see scripts/deploy-vps.sh)
```

VPS layout:

- Live symlink: `/opt/cachedeep/frontend-live` → `/opt/cachedeep/frontend-next-<stamp>`
- Caddy mounts `frontend-live` as `/srv`
- Rollback copy: `/opt/cachedeep/frontend-pre-next`

```bash
# Rollback
ssh root@83.229.125.201 \
  'ln -sfn /opt/cachedeep/frontend-pre-next /opt/cachedeep/frontend-live && cd /opt/cachedeep/caddy && docker compose up -d --force-recreate'
```

## Security

- **No `NEXT_PUBLIC_*` secrets.** Public OK: Turnstile sitekey, `https://api.cachedeep.com/v1`.
- Vault only on VPS `/opt/cachedeep/secrets/*` (Resend, OPCPay, New API admin, Turnstile secret).
- `api.cachedeep.com` non-`/v1` / `/pay` / `/api` → **403** (New API admin SPA not public). Ops via SSH tunnel to `127.0.0.1:3001`.
- Admin UI at `/admin/` still gated by `/api/admin-gate/check` (role ≥ 10).
- Localhost BFF (`:8787`) only when page host is loopback — never on `cachedeep.com`.

## Smoke (earn-ready)

VPS script: `internal/cachedeep-web/scripts/e2e-smoke-vps.sh`

Verified 2026-11-15:

1. Landing next-export marker + brand + `deepseek-v4.1-flash`
2. Login (admin-created smoke user) + OTP/auth config (Turnstile + Resend live)
3. Create/reveal user `sk-` key
4. `POST /v1/chat/completions` → 200
5. OPCPay `product` → `purchase` → `status=READY` + `purchase_url` / QR
6. Admin gate 403 for role 1
7. Bundle grep: no Resend/OPCPay/upstream `sk-amr`/admin tokens
8. `api.cachedeep.com/` → 403

## Out of scope (unchanged)

- Postgres migration
- Dual upstream eco vs vision split (routing proxy MVP remains)

Stripe Checkout: see [`stripe-integration.md`](./stripe-integration.md).
