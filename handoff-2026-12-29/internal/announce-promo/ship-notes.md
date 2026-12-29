---
cursor:
  subagentId: "bc-1beae339-bf57-5feb-bbd3-011a8058ac35"
---

# Announce + promo ship notes

## Deployed

- `/opt/cachedeep/config/site.json` + `billing-override.json`
- Sidecar: `/api/site-config` GET public, PUT admin (`CD_SITE_ADMIN_TOKEN` in `/opt/cachedeep/secrets/site-admin.env`)
- Caddy: `handle /api/site-config*` → 8790
- Frontend: announce bar, admin 公告／優惠, docs rewrite, `status.html`
- Billing hook: New API `CacheRatio[deepseek-v4.1-flash]` → 0 when promo on (override file written; live option sync needs `CD_NEWAPI_ADMIN_TOKEN`)

## Store mirrors

- `internal/config/site.json`
- `internal/opcpay-sidecar/` (server + lib/site-config.js)
- `internal/frontend-template/` (docs/status/admin/console/index + volt/*)
- `docs/announce-promo.md`
- `preferences.md` note

## Verify

```bash
curl -sS https://cachedeep.com/api/site-config
curl -sS https://cachedeep.com/api/pay/health
curl -sS -o /dev/null -w '%{http_code}\n' https://cachedeep.com/status.html
```

No GitHub CacheDeep repo — VPS-only ship (no PR).
