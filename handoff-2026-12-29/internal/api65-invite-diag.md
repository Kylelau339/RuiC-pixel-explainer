---
cursor:
  subagentId: "bc-d8fa1e7a-a1bd-5872-b55f-c17c3df856b1"
---

# API-65 — Invite code diagnosis

## Host / method

- VPS `root@83.229.125.201` via `/tmp/cd-ssh/cachedeep-vps` (store `internal/ssh/cachedeep-vps`)
- DB: SQLite `/opt/cachedeep/new-api/data/one-api.db` (New API container `new-api`)

## Findings

| Check | Result |
|-------|--------|
| User | `kylelau339` **id=3**, role=100 (root), status=1 |
| `users.aff_code` (before) | **empty** (`''`) |
| `GET /api/user/self` (before) | `aff_code: ""` — matches DB; UI not dropping a present value |
| Other users | 8/9 had 4-char codes (`QTpM`, `OhsV`, …); only id=3 was empty |
| Cause | Root/admin account created before / outside register path that calls `User.Insert` aff mint; `self` never auto-mints |

## Stock New API fix path

- Endpoint: **`GET /api/user/aff`** → `controller.GetAffCode`
- If `AffCode == ""`, mints `common.GetRandomString(4)` and `Update`s the row; otherwise returns existing
- New registers already get `aff_code` in `User.Insert` / `InsertWithTx`

## One-shot (executed)

Called `GET /api/user/aff` as id=3 (admin token from `newapi-admin.env` on VPS only — value not logged):

| After | Value |
|-------|--------|
| DB `users.aff_code` | `qgBU` |
| `GET /api/user/self` | `aff_code: "qgBU"` |
| Empty-aff remaining | **none** |

## FE follow-up

Console should call `GET /api/user/aff` when mapped `inviteCode` is empty (session load / refresh), then show `/console/?invite=<code>` and disable copy until present.
