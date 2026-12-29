---
cursor:
  subagentId: "bc-87aba2d1-e47e-5e11-a18b-3953184dca0e"
---

# Ship: API-156 — Admin signup invite CRUD

Updated: 2026-11-26 (Asia/Hong_Kong) · **LIVE** (API + Admin UI; interactive Admin needs Kyle login)

## Root cause

Admin「邀請」tab only exposed **invite-program** settings (reward type / gate / card window). Signup invite codes (`FEIYU6767` → welcome Deep) lived in `/opt/cachedeep/config/signup-invites.json` with **no Admin list/create/edit/delete** — distinct from API-108 shared promos and New API one-shot redeem codes.

## Fix

| Layer | Change |
|-------|--------|
| `lib/signup-invite.js` | File becomes source of truth when present; `list` / `upsert` / `delete` with atomic write |
| Sidecar | `GET/POST /api/pay/admin/signup-invites`, `PUT/PATCH/DELETE …/:code` (admin role ≥10) |
| Admin FE | Invite tab: table + 建立／更新 form + 編輯／刪除; `admin.js?v=api156-01` |

## API smoke (VPS, admin token; no secrets logged)

```
LIST  → FEIYU6767:5
CREATE API156TEST deep=3.5 → ok created
EDIT   API156TEST deep=4   → ok
DELETE API156TEST          → ok
LIST  → FEIYU6767 only; config file updatedAt set
```

## Screenshots

| File | What |
|------|------|
| `media/admin/api156-admin-login-gate.png` | Live `/admin/#invite` login wall (no session in agent browser) |
| `media/admin/api156-invite-list.png` | Panel markup + FEIYU6767 row + CRUD affordances |
| `media/admin/api156-invite-form.png` | Create/update form close-up |

## Deploy

- Same backup tarball as API-155
- Sidecar image rebuild; FE overlay `admin/index.html` + `volt/admin.js`
- Stamp: `API156-INVITE-CRUD.txt`

## Note

Shared promo (API-108) stays under 兌換碼 tab — intentionally separate.
