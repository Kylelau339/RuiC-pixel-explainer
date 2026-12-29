---
cursor:
  subagentId: "bc-4f85a711-d167-5ea8-aa2c-c29b9d17d7c9"
---

# API-64 — Authorize Kyle SSH deploy key

## Host
`root@83.229.125.201` via deploy key (`/tmp/cd-ssh/cachedeep-vps`, sourced from project `internal/ssh/cachedeep-vps`).

## Result
| Item | Outcome |
|------|---------|
| Key already present? | **No** — only `cachedeep-cursor-cloud` was in `authorized_keys` |
| Action | **Appended** pubkey with comment `sw-auto-deploy` |
| `from=` restriction | N/A (key was missing; none removed) |
| `/root/.ssh` perms | Already `700 root:root` (reaffirmed) |
| `authorized_keys` perms | Already `600 root:root` (reaffirmed) |
| `PubkeyAuthentication` | Effective **yes** (`sshd -T`; commented in sshd_config = default yes) |
| `PermitRootLogin` | **yes** (no config change; sshd not restarted) |

## Smoke
```
ssh … 'grep sw-auto-deploy /root/.ssh/authorized_keys | sed "s/AAAAC3NzaC1.*/AAAAC3NzaC1…(redacted)/"'
→ ssh-ed25519 AAAAC3NzaC1…(redacted)
```

Authorized key comments now: `cachedeep-cursor-cloud`, `sw-auto-deploy`.

## Not done (out of scope)
- No password / New API password reset
- No private key material logged
- Kyle to retest from Windows with `~/.ssh/sw_auto_deploy`
