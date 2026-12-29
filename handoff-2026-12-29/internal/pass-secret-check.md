---
cursor:
  subagentId: "bc-a3963fe0-015e-5ded-b281-4d638918eada"
---

# OPCPay pass secret check

Read-only check on 2026-12-28 (Asia/Hong_Kong) of VPS `root@83.229.125.201`. Source: `cursor/opcpay-pass-checkout-f0d1` at `fc095a8`. Only names and presence are recorded here.

## Result

- `opcpay_pass_api_key` is **missing** everywhere on the VPS. The expected file `/opt/cachedeep/secrets/opcpay-pass.env` does not exist.
- `CD_NEWAPI_ADMIN_TOKEN` is **present** in the sidecar. The branch has no separate pass-only admin token; this is the admin token the pass engine requires.
- The Project store has an uploaded OPCPay key file in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/uploads/` named `onepay-opc_<redacted>-key_<redacted>.txt`, dated 2026-12-21 14:43 HKT. It holds one bare value with no variable name, and that value differs from the live point-project `opcpay_api_key`. It is likely the pass key Kyle supplied, but nothing labels it as the pass project key.

## Required

| Name | Sidecar env (`cachedeep-opcpay`) | Compose files | `/opt/cachedeep/secrets` |
|---|---|---|---|
| `opcpay_pass_api_key` | missing | missing | missing |
| `CD_NEWAPI_ADMIN_TOKEN` | present | present via `env_file` in `/opt/cachedeep/opcpay-sidecar/docker-compose.yml` | present in `/opt/cachedeep/secrets/newapi-admin.env` (also in `newapi-admin.env.bak-api98-rotate-20261117155012`) |

`NEW_API_TOKEN` is a fallback alias for `CD_NEWAPI_ADMIN_TOKEN` and is missing everywhere.

## Existing shared variables the pass feature uses

| Name | Sidecar env | Compose files | `/opt/cachedeep/secrets` |
|---|---|---|---|
| `CD_NEWAPI_ADMIN_USER_ID` | present | present via `env_file` in sidecar compose | present in `newapi-admin.env` |
| `CD_NEWAPI_BASE` | present | present in sidecar and routing compose | missing |
| `CD_PAY_SESSION_SECRET` | present | present via `env_file` in sidecar compose | present in `opcpay-session.env` |
| `CD_PAY_ADMIN_TOKEN` | present | present via `env_file` in sidecar compose | present in `site-admin.env` |
| `CD_SITE_ADMIN_TOKEN` | present | present via `env_file` in sidecar compose | present in `site-admin.env` |
| `CD_PAY_DATA_DIR` | present | present in sidecar compose; missing in routing compose | missing |
| `CD_NEWAPI_DB_PATH` | missing | present only in `/opt/cachedeep/routing-proxy/docker-compose.yml` | missing |

`CD_PAY_ADMIN_TOKEN` and `CD_SITE_ADMIN_TOKEN` are the deprecated shared-token fallback for `/api/pay/admin/*`, which includes the pass admin routes.

## Optional pass settings

All of these are missing in the sidecar env, every compose file, and `/opt/cachedeep/secrets`:

- `OPCPAY_PASS_ENV_FILE` (defaults to `/opt/cachedeep/secrets/opcpay-pass.env`)
- `CD_PASS_ENGINE_PATH`
- `CD_PASS_INTERNAL_SECRET`
- `CD_PASS_SIDECAR_URL`
- `CD_PAYG_RESERVED_SLOTS`
- `CD_PASS_LEASE_TTL_MS`
- `CD_PASS_USAGE_CAP_REQUESTS`
- `CD_PASS_SKU_CAPS`
- `CD_PASS_WINDOW_HOURS`

Compose files checked: `/opt/cachedeep/{opcpay-sidecar,routing-proxy,new-api,caddy}/docker-compose.yml`. Also checked: `/opt/cachedeep/new-api/.env` and the `cachedeep-routing`, `new-api`, and `cachedeep-caddy` container environments. No file under `/opt/cachedeep` (excluding `backups` and `node_modules`), `/root`, `/etc/environment`, or `/etc/systemd/system` mentions `opcpay_pass`, `OPCPAY_PASS`, or `CD_PASS_`.

## Deployment notes

- `/opt/cachedeep/secrets` is not mounted in `cachedeep-opcpay`. Creating `opcpay-pass.env` is not enough; it must also be added to the sidecar compose `env_file` list.
- `cachedeep-routing` and `cachedeep-opcpay` run on separate Docker networks, so the proxy's default `http://127.0.0.1:8790` will not reach the sidecar. The proxy needs `CD_PASS_SIDECAR_URL`, both sides need `CD_PASS_INTERNAL_SECRET`, and the proxy needs access to the sidecar data directory for `CD_PAY_DATA_DIR`.
- The New API database is mounted only in `cachedeep-routing`, so the sidecar's own token lookup is unavailable. The proxy normally supplies the user id.

## Cursor secrets

- App secrets visible to this worker: none.
- This worker's environment has no user-supplied secret names injected.
- This worker has no tool that lists the Cloud Agents Secrets page, so that page could not be checked directly.
