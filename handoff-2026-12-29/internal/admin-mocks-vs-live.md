---
cursor:
  subagentId: "bc-c5fdc0ca-8544-5d26-bd2e-2419b51a4e8c"
---

# Admin UI mocks vs live APIs

Read-only inventory. Prod Admin at `/admin/` uses `cachedeep-web`; BFF is **not** on VPS (`CD_ADMIN_BFF` empty on public hosts → in-page mock).

## Sources

| Role | Path |
|------|------|
| Admin UI (prod shape) | `/cursor/stores/self/internal/cachedeep-web/public/volt/admin.js` · `…/public/admin.html` |
| Admin UI (template twin) | `/cursor/stores/self/internal/frontend-template/volt/admin.js` · `…/admin.html` |
| Admin BFF (mock :8787) | `/cursor/stores/self/internal/admin-bff/server.js` · `…/lib/{store,newapi,notify,vault}.js` |
| OpenAPI (BFF contract) | `/cursor/stores/self/docs/admin-openapi.yaml` |
| OPCPay / site-config / gate | `/cursor/stores/self/internal/opcpay-sidecar/server.js` · `…/lib/site-config.js` · `…/lib/admin-gate.js` |
| Live routing (separate) | `/cursor/stores/self/internal/routing-proxy/` |
| Plans | `/cursor/stores/self/docs/admin-dashboard-plan.md` · `…/finance-opcpay.md` · `…/announce-promo.md` · `…/roadmap.md` |

---

## Live today (VPS · opcpay-sidecar via Caddy)

| Endpoint | Admin UI use |
|----------|--------------|
| `GET /api/admin-gate/check` | Gate (role ≥ 10); fallback `api…/api/user/self` |
| `GET`/`PUT /api/site-config` | **公告／優惠** tab — announcement + `promo.cacheHitFree` |
| `GET /api/pay/admin/orders` | Finance merge into localStorage feed |
| `GET`/`PUT /api/pay/invite-program` | **No Admin UI wiring** (console/pay only) |
| `GET`/`POST /api/pay/admin/free-card-billing` (+ `/run`) | **No Admin UI wiring** |
| Pay/auth/health (`/api/pay/*`, `/api/auth/*`) | Customer paths; not Admin panels |

Also live outside Admin BFF: New API wallet/users/channels; `routing-proxy` on `api…/v1*` (not Admin-tunable from UI).

---

## Mock / stub (Admin still depends on these)

| Surface | What |
|---------|------|
| **Admin BFF entire surface** | Not deployed. On `cachedeep.com`, `resolveAdminBff()` → `""` → client `mockState` |
| Ops home | Hardcoded `$220` / `~$110`; health/campaign/redemptions from mock |
| Campaigns / templates | In-page + BFF mock CRUD |
| Notify send | BFF outbox mock; local “mock 佇列” on fail |
| Redemption create/revoke | BFF mock (`CD_BFF_MODE=mock`); UI falls back to local rows |
| Vault | Obfuscation stub; masked metadata only |
| Routing settings/metrics | BFF in-memory stub — **not** wired to `routing-proxy` |
| Public pricing via BFF | Mock; FE also uses `volt/pricing.json` / site-config promo overlay |
| Announcements / invites / inbox (OpenAPI) | BFF stubs only — **superseded live** for announce by site-config; invite program lives on pay sidecar |
| Finance seed | `seedMockOrders()` + localStorage; “加入 mock 訂單”; Stripe fee stub |
| Users / models OpenAPI | BFF only; Admin UI has **no** users/models panels |

BFF routes implemented (all mock-default): see `/cursor/stores/self/internal/admin-bff/server.js` — `/api/public/pricing`, `/api/admin/{ops/summary,campaigns*,notify/send,vault/suppliers*,redemption/codes*,users,models,routing/*,announcements}`, `/api/user/{inbox,invites}`, `/api/public/invites/redeem`.

---

## Gaps to make Admin usable now (priority)

1. **Ship or proxy Admin BFF on VPS** (or fold needed routes into sidecar) and set same-origin `/api/admin/*` — today public Admin never reaches `:8787`.
2. **`CD_BFF_MODE=live` + New API admin token** for redemption (and optional users/models) via `/cursor/stores/self/internal/admin-bff/lib/newapi.js`.
3. **Wire existing pay admin APIs into UI:** invite-program PUT, free-card-billing status/run (APIs exist; Admin tabs don’t call them).
4. **Finance:** prefer live `/api/pay/admin/orders` only (drop seed when live nonempty); tighten gate (`CD_PAY_ADMIN_TOKEN` / session); Stripe fee still stub.
5. **Ops summary:** replace placeholder balance/health with real meters or hide until live.
6. **Routing panel → `routing-proxy` config** (BFF `/api/admin/routing/*` is disconnected stub).
7. **Vault / dual upstream** still stub — needed for eco/vision split, not for announce/finance day-one.
8. **Site-config PUT auth:** ensure ops have `CD_SITE_ADMIN_TOKEN` in Admin (token field exists in client); without it PUT fails on prod.

### Already usable without BFF

- Gate + **公告／優惠** (site-config)
- Finance charts/table with **live OPCPay rows merged** (plus local noise until seed gated)
