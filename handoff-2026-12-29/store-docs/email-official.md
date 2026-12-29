# CacheDeep official / human email

**Status: Zoho abandoned.** Do not re-add Zoho MX / SPF / DKIM / verification TXT for `cachedeep.com`.

| Role | Address |
|------|---------|
| Human / privacy / support contact | **`CacheDeep@outlook.com`** (Outlook.com) |
| Transactional From (verify / reset) | **`CacheDeep <noreply@cachedeep.com>`** via Resend |

## Abandoned: Zoho custom-domain mail

Previous plan for `official@cachedeep.com` on Zoho Mail + Outlook IMAP/SMTP is **cancelled**.

Cloudflare for `cachedeep.com` (confirmed 2026-11-15):

- No Zoho MX
- No Zoho SPF / DMARC TXT
- No Zoho verification / DKIM TXT leftovers

Do not host inbound mail on the VPS. Do not resume Zoho unless product explicitly reopens that track.

## Transactional mail

App verify-email and forgot-password use **Resend** only.

- Vault / secret name: `RESEND_API_KEY` (Cursor Secrets vault — never paste into chat or store files)
- VPS host file (chmod 600): `/opt/cachedeep/secrets/resend.env` — wired into New API Compose `env_file` (path only; value never in git/store)
- Setup checklist + DNS paste target: [`resend-setup.md`](./resend-setup.md)
- Auth preference: [`auth-mail-preference.md`](./auth-mail-preference.md)

## Notes

- Site privacy/contact mailto → `CacheDeep@outlook.com`.
- Do not merge Zoho into SPF. When Resend domain DNS is live, SPF/DKIM should be Resend-only (plus whatever else product needs later).
