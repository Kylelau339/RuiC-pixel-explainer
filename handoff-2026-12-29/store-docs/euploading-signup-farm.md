# `@euploading.com` signup farm (API-188)

Updated: 2026-12-05 (Asia/Taipei) · **CONTAINED** · domain denylist **LIVE** (re-enabled)

## Verdict

`@euploading.com` signup is **blocked live** again (Kyle 2026-12-05「ban all @euploading.com sign up」).  
New farm accounts found after the Nov revert were **disabled + zero Deep**. Older uids 75/91–103 are **gone from DB** (prior wipe/containment).

## Timeline

| When (Asia/Taipei) | Action |
|--------------------|--------|
| 2026-11-28 ~07:58 | First contain 14 accounts; denylist shipped |
| 2026-11-28 ~08:51 | Denylist **reverted** (Kyle「no need block」); farm left disabled |
| 2026-12-05 ~23:26–22:48 | New signups uids **186–188** on `@euploading.com` |
| 2026-12-05 ~23:33+ | Re-contain 186–188; denylist **re-enabled LIVE** |

## Audit (2026-12-05 re-enable)

| Metric | Value |
|--------|-------|
| `@euploading.com` now | **3** (uids **186, 187, 188**) |
| All disabled + quota 0 | **yes** |
| Tokens disabled | 7 (uid 186×6, uid 188×1) |
| Prior farm 75/91–103 | **not in DB** |
| Non-euploading touched | **no** |

### New accounts (created Asia/Taipei 2026-12-05)

| uid | email | notes |
|-----|-------|-------|
| 186 | `zephyrx@euploading.com` | had tokens / small used quota |
| 187 | `cdprobe6551@euploading.com` | probe |
| 188 | `cdprobe3388@euploading.com` | probe + token |

Backup: `/opt/cachedeep/backups/api188-euploading-reenable-20261205-153307/`

## 16.50 Deep composition (historical Nov farm)

`1.5 welcome + 5×FEIYU666 + 5×KYLE108 + 5×CD108LIVE` — see prior ship note. New Dec accounts had tiny quota (~0.1 Deep scale / 5000 points), not the 16.50 stack.

## Domain denylist (LIVE)

| Piece | Status |
|-------|--------|
| Config | `/opt/cachedeep/config/disposable-email-domains.json` → `"enabled": true`, domains include `euploading.com` |
| Module | `lib/disposable-email.js` (seed + config; kill-switch aware) |
| Gates | send-verification / send-code / send-reset / `/api/auth/register` / legacy verification / **stock `/api/user/register`** |
| Reject | **403** `disposable_email_blocked` ·「暫不支援此電郵域名，請使用常用電郵註冊」 |
| Stock register bypass | Closed: Caddy → sidecar (cachedeep) / **403** on `api.cachedeep.com` |
| `+tag` / case | Domain match after lowercase — `x+y@EUPLOADING.COM` blocked |

### LIVE smoke (2026-12-05)

| Check | Result |
|-------|--------|
| Loopback `newfarm@euploading.com` | **403** disposable |
| Loopback `x+y@EUPLOADING.COM` | **403** disposable |
| Loopback `ok.user@gmail.com` | **400** `missing_captcha` (not domain-blocked) |
| Public `alias+z@euploading.com` | **403** disposable |

Stamp: `/opt/cachedeep/config/API188-EUPLOADING-FARM.txt` (`euploading_blocked=true`)

## Related

- Ship: `internal/api188-euploading-denylist-reenable-ship.md`
- Prior ship: `internal/api188-euploading-farm-ship.md`
- [`anti-abuse-signup.md`](./anti-abuse-signup.md)
