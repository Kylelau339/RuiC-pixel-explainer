# CacheDeep VPS live

Updated: 2026-11-16 (API-71 mem/net tune)

| Item | Value |
|------|-------|
| Domain | `cachedeep.com` |
| VPS IPv4 | `83.229.125.201` |
| OS | Debian 13 |
| Stack | Docker: Caddy (host net) + New API (`127.0.0.1:3001`) + routing-proxy (`127.0.0.1:8788`) + opcpay (`127.0.0.1:8790`) + static FE via `frontend-live` |
| HTTPS | Let’s Encrypt via Caddy for `@`, `www`, `api` |
| Paths | `/opt/cachedeep/{frontend-live,new-api,caddy,opcpay-sidecar,routing-proxy,secrets}` |
| OPCPay | Docker `cachedeep-opcpay` → `127.0.0.1:8790`; Caddy `/api/pay*` + `api…/pay*` |
| Stripe | Same sidecar; secrets `/opt/cachedeep/secrets/stripe.env` (**`KEY=value`**). Charge `deep×0.1×1.03`; Admin cost 3.4%. Live `stripe/status` → **`configured: true`** (2026-11-17; sk/pk/whsec present). Checkout `managed_payments.enabled=false`. FE live `frontend-next-20261117-015426-api78` (API-78: pricing Deep-wallet caption removed). See `docs/stripe-integration.md`. |
| Swap | **2GB** `/swapfile` (confirmed) |
| Cloudflare | `api` **DNS-only grey**; `@`/`www` orange; Cache Rules: never cache `/api*` `/v1*`; static assets cacheable |

## Memory (API-71 · 2026-11-16)

### Before → after (`free -h`)

| | Mem used | Mem available | Swap used |
|--|--------:|-------------:|----------:|
| Before | 743Mi | 3.1Gi | 780Ki / 2.0Gi |
| After | 676Mi | 3.2Gi | 780Ki / 2.0Gi |

Disk reclaim: **6.1G → 5.0G** used (pruned chrome/redis images + old `frontend-next-*`; keep last 2 only).

### Docker mem limits

| Container | Limit | Reservation | Notes |
|-----------|------:|------------:|-------|
| `new-api` | 1024m | 128m | bind `127.0.0.1:3001` only |
| `cachedeep-opcpay` | 384m | 64m | `NODE_OPTIONS=--max-old-space-size=256` |
| `cachedeep-routing` | 384m | 64m | `NODE_OPTIONS=--max-old-space-size=256`; stream pipe (no full-buffer) |
| `cachedeep-caddy` | 128m | 32m | host net; `/v1*` `flush_interval -1` + long timeouts |

Steady after stats (approx): Caddy ~20Mi / 128Mi · opcpay ~19Mi / 384Mi · routing ~18Mi / 384Mi · new-api ~33Mi / 1Gi.

Detail / smoke: [`../internal/api71-vps-tune.md`](../internal/api71-vps-tune.md).

## URLs

- Site: https://cachedeep.com
- Console: https://cachedeep.com/console.html
- API admin / gateway: https://api.cachedeep.com (register live; root exists as user id 3 / PAT in `newapi-admin.env` — do not print token)

## User data

- **Canonical accounts:** New API SQLite on VPS (`/opt/cachedeep/new-api/data/one-api.db`). Console does **not** use a localStorage user registry as source of truth.
- **2026-11-15 wipe:** smoke users/tokens cleared; backup under `/opt/cachedeep/backups/one-api.db.pre-wipe-*`. See [`user-wipe-root-setup.md`](./user-wipe-root-setup.md).

## Ops

```bash
ssh root@83.229.125.201
cd /opt/cachedeep/new-api && docker compose ps
cd /opt/cachedeep/caddy && docker compose logs -f --tail=50
```

## Email

- **Human / privacy contact:** `CacheDeep@outlook.com` (Outlook.com) — live on the site.
- **Transactional From:** `CacheDeep <noreply@cachedeep.com>` via Resend.
- **Zoho abandoned** — MX/SPF/DMARC/Zoho TXT removed from Cloudflare (confirmed). Do not re-add.
- **Secret:** Cursor vault `RESEND_API_KEY` only. VPS file `/opt/cachedeep/secrets/resend.env` (chmod 600) → New API Compose `env_file` (no key in store/git).
- Setup / DNS paste checklist: [`resend-setup.md`](./resend-setup.md). Policy: [`email-official.md`](./email-official.md).

Resend domain `cachedeep.com` **verified** (ap-northeast-1). Turnstile widget domains include `cachedeep.com` / `www` / `api`; `turnstile_check` enabled. Channel + flash ratios set (2026-11-15). **Still needed:** Postgres/Redis; Kyle real Alipay once; separate eco/vision upstream URLs.

## Promo / announce

- Live config: `/opt/cachedeep/config/site.json` → `GET /api/site-config`. Loud lime promo band on console when `promo.cacheHitFree`. Details: [`announce-promo.md`](./announce-promo.md).
