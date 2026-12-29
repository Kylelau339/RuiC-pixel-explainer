---
cursor:
  subagentId: "bc-d8fa1e7a-a1bd-5872-b55f-c17c3df856b1"
---

# API-65 — Invite code repair ship

## Verdict

**Fixed.** `kylelau339` invite code is `qgBU`; console Invite shows `/console/?invite=qgBU`; copy enabled when present.

## Cause

Root user id=3 had empty `users.aff_code` (bootstrap path never minted). UI mapped empty → `—` + `?invite=`.

## Backend

| Step | Result |
|------|--------|
| Diag | `/cursor/stores/self/internal/api65-invite-diag.md` |
| One-shot | Stock `GET /api/user/aff` as id=3 → minted `qgBU`; DB + `/api/user/self` agree |
| New users | Unchanged — New API `User.Insert` already assigns 4-char `aff_code` |

## Frontend

Template (source of truth):

- `internal/frontend-template/volt/console-api.js` — `fetchOrMintAffCode` / `ensureAffCode`
- `internal/frontend-template/volt/console-app.js` — mint on refresh when empty; `/console/?invite=`; disable copy +「尚未產生，請重新整理」
- `internal/frontend-template/console.html` — empty hint + disabled copy default

Ported into `internal/cachedeep-web/public/volt/*` + generated `lib/generated/console.json` (surgical pages extract; full `npm install` failed on store FS `ENOSYS rename`).

## Deploy

- Tree: `/opt/cachedeep/frontend-next-20261116-142939`
- Symlink + **Caddy recreate** (bind-mount does not follow symlink flip alone)
- Live: `https://cachedeep.com/console/` script `?v=api65-01`

## Smoke

| Check | Result |
|-------|--------|
| `#inviteCodeOut` | `qgBU` |
| `#inviteLinkOut` | `https://cachedeep.com/console/?invite=qgBU` |
| `#copyInviteBtn` disabled | `false` |
| Screenshot | `/cursor/stores/self/media/frontend/api65-invite.png` |

## PR

No CacheDeep GitHub repo in this Project; delivery is store + VPS cutover (same as prior FE ships).
