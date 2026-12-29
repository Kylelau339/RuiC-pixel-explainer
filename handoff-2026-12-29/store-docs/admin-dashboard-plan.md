# CacheDeep Admin dashboard plan

> Durable copy of the approved plan. Do not treat the artifacts/plans file as the source of truth after this doc exists.

## Status

**Admin live slice (2026-11-16):** Users / Finance / 公告／優惠 / 邀請 / 兌換碼 (Deep face value) go through **opcpay-sidecar** + New API admin token — not localhost BFF. Campaigns / notify / vault remain stub. Stock New API remains the money/token gateway (do not fork its React admin).

Related:

- [`backend-runbook.md`](./backend-runbook.md)
- [`backend-api-contract.md`](./backend-api-contract.md) (New API gateway)
- [`admin-openapi.yaml`](./admin-openapi.yaml) (CacheDeep Admin / public BFF)
- [`roadmap.md`](./roadmap.md)

## Architecture (locked)

```mermaid
flowchart LR
  subgraph public [Public]
    Landing[Landing_docs]
    UserDash[User_console]
  end
  subgraph admin [CacheDeep_Admin]
    AdminUI[Admin_UI]
    AdminAPI[Admin_BFF]
    NotifyAPI[Notify_API]
  end
  subgraph gateway [New_API]
    NA[New_API_core]
    Channels[Channels_tokens_codes]
  end
  subgraph secrets [Secrets]
    Vault[Encrypted_supplier_vault]
  end
  Landing -->|GET_public_pricing| AdminAPI
  UserDash -->|session_inbox| AdminAPI
  AdminUI --> AdminAPI
  AdminAPI --> NA
  AdminAPI --> Vault
  NotifyAPI --> AdminAPI
  AgentSkill[Agent_notify_skill] --> NotifyAPI
  NA --> Channels
  Sidecar[Failover_router] --> Vault
  Sidecar --> Upstream1[Primary]
  Sidecar --> Upstream2[Backup]
```

- **Brand:** CacheDeep · Deep stack · lime `#c4f041` · Saans · grid paper
- **Public model:** `deepseek-v4.1-flash` only
- **Pricing lead (locked):** 「約官方一半。快取命中價格再低。」
- **Billing base:** `model_ratio=0.15`, `completion_ratio=4`, `cache_ratio=0.02`; sell via `group_ratio`

## Feature map

| Area | Plan |
|------|------|
| Redemption codes | New API 兑换码 / top-up; Admin create/list/revoke; user console redeem |
| Live pricing | `GET /api/public/pricing`; Admin publishes snapshot; FE fetch + last-known fallback |
| Campaigns | CRUD + holiday / grand-opening templates; pricing badge when active |
| Notifications | Inbox + unread badge; Admin composer (all / one / group); Notify API + agent skill |
| Supplier vault | Encrypt at rest (libsodium/age); masked metadata only to FE; primary/backup + routing pools |
| Routing | Admin toggles `T_simple`, sticky TTL, enable heuristic; see `docs/routing-sidecar-plan.md` |
| Models / users | Wrap New API user + model/channel APIs |
| Ops home | Balance, upstream health, active campaign, recent redemptions, pricing preview, routing settings |
| Audit / roles | Who changed price/keys/users; `superadmin` vs `ops` (Later polish) |

## Notify API + skill

- Auth: Admin service token (not user `sk-`); scopes `notify:user` / `notify:group` / `notify:broadcast`
- Body: `{ audience: { type, ids? }, title, body, severity?, deepLink? }`
- `Idempotency-Key` required; broadcast needs confirm + rate limit
- Never put supplier secrets or raw `sk-` in message bodies
- Skill: store `skills/cachedeep-notify/SKILL.md`

## Security

- Decrypt supplier credentials only in gateway/sidecar process
- Admin session separate from user console
- Public pricing is read-only, no secrets

## Phases

1. **Contract + mock** — OpenAPI; mock Admin UI shell; wire landing/docs to mock pricing feed (`volt/pricing.json` / BFF)
2. **New API live** (needs VPS) — redemption + users + channels via Admin BFF; sync `group_ratio` → published pricing
3. **Campaigns + inbox** — templates, badges, Admin send + Notify API + agent skill
4. **Vault + routing sidecar** — vision hard rule + ComplexityScore pools + sticky; encrypted keys (stub in `internal/admin-bff/sidecar/`)
5. **Ops dashboard polish** — health, audit, margin, previews, Routing panel (`T_simple` / sticky TTL / enable heuristic)

## Out of scope (this plan)

- Buying VPS/domain
- Full payment gateway (Stripe etc.) — redemption / manual top-up first
- Live traffic on routing sidecar (VPS); borderline flash classifier

## Store layout (implementation)

| Path | Role |
|------|------|
| `docs/admin-openapi.yaml` | Public + Admin BFF OpenAPI |
| `internal/frontend-template/admin.html` | Admin UI shell |
| `internal/frontend-template/volt/admin.css` / `admin.js` | Admin craft + client |
| `internal/frontend-template/volt/pricing.json` | Static mock public pricing |
| `internal/frontend-template/volt/pricing-feed.js` | Fetch layer + last-known fallback |
| `internal/admin-bff/` | Node mock BFF (default mock until VPS) |
| `internal/admin-bff/sidecar/` | Routing sidecar stub (score / sticky / pools / metrics) |
| `docs/routing-sidecar-plan.md` | Durable routing + New API vs LiteLLM verdict |
| `skills/cachedeep-notify/SKILL.md` | Agent notify skill |
| `GET /api/public/announcements` + invite stubs | Shared with customer console (sibling); Admin owns BFF shapes |
