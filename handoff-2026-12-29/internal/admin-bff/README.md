# CacheDeep Admin BFF

Thin Node HTTP server in front of stock **New API**. Default **`CD_BFF_MODE=mock`** until VPS.

OpenAPI: [`docs/admin-openapi.yaml`](../../docs/admin-openapi.yaml)

## Run

```bash
cd internal/admin-bff
node server.js
# → http://127.0.0.1:8787
```

Health: `GET /health`  
Public pricing: `GET /api/public/pricing`

## Modules

| Path | Role |
|------|------|
| `server.js` | Routes matching Admin OpenAPI |
| `lib/newapi.js` | Interface to New API (mock vs live) |
| `lib/notify.js` | Notify send + inbox + idempotency |
| `lib/vault.js` | Encrypted supplier vault stub (masked to FE) |
| `lib/store.js` | In-memory mock state |
| `sidecar/` | Routing sidecar stub (vision + ComplexityScore + sticky); see `docs/routing-sidecar-plan.md` |

## Live mode (VPS later)

```bash
export CD_BFF_MODE=live
export NEW_API_BASE=https://api.<domain>
export NEW_API_ADMIN_TOKEN=...
node server.js
```

Real New API calls stay behind `lib/newapi.js`. Shapes for redemption / users / models already match the Admin contract.

## Security

- Notify rejects bodies containing `sk-…`
- Vault PUT accepts plaintext once; GET returns masked metadata only
- Sidecar unlock is in-process only — not exposed on HTTP

## Frontend

Admin UI: `internal/frontend-template/admin.html` (do not overload `console.html` — customer dashboard is owned elsewhere)  
Optional: `window.CD_ADMIN_BFF = "http://127.0.0.1:8787"` before loading `volt/admin.js`.

### Shared stubs for customer console

| Method | Path | Use |
|--------|------|-----|
| GET | `/api/public/announcements` | Marketing/console announcement strip |
| GET/POST | `/api/admin/announcements` | Admin manage announcements |
| GET/POST | `/api/user/invites` | Console invite codes |
| POST | `/api/public/invites/redeem` | Apply invite |
| GET | `/api/user/inbox` | Inbox badge (opt-in via `volt/inbox-badge.js`) |
