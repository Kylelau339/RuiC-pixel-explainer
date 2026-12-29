# Resend setup — CacheDeep transactional mail

**From:** `CacheDeep <noreply@cachedeep.com>`  
**Secret name (Cursor vault only):** `RESEND_API_KEY`  
**Do not** paste API key values into chat, markdown, git, or the Project store.

## 1. Revoke any key that appeared in chat

If a Resend API key was ever pasted into Cursor chat (even a “test” key):

1. Open [Resend → API Keys](https://resend.com/api-keys)
2. **Revoke / delete** that key
3. Create a **new** key
4. Put the new value **only** in:
   - Cursor Secrets vault as `RESEND_API_KEY`
   - VPS host file `/opt/cachedeep/secrets/resend.env` (chmod 600) — never in store files

Coordinator may keep a short-lived test key on the VPS for smoke only; production should use a fresh vault key that never touched chat.

## 2. Cursor vault

| Name | Where | Notes |
|------|--------|--------|
| `RESEND_API_KEY` | Cursor → Cloud Agents / Secrets | Required |
| `RESEND_FROM` | Optional | Default on VPS: `CacheDeep <noreply@cachedeep.com>` |

Do not invent key values. Do not commit values.

## 3. Add domain in Resend dashboard

1. [Resend → Domains](https://resend.com/domains) → **Add domain** → `cachedeep.com`
2. Prefer region that matches your Resend account (existing Cloudflare CNAMEs already point at `*.forge.rmta.net` / `rsend-apne1`)
3. Set sending From to **`CacheDeep <noreply@cachedeep.com>`** once the domain is verified
4. Copy every DNS row Resend shows (type / name / value / TTL)

## 4. Paste DNS here for Cloudflare (we apply — no Resend MCP)

Paste the Resend domain DNS table into chat (records only — **not** the API key). We will add/update them on Cloudflare for `cachedeep.com`.

Expected shapes (exact values from **your** Resend dashboard):

| Type | Name (example) | Purpose |
|------|----------------|---------|
| TXT or CNAME | domain / `resend._domainkey` / etc. | Domain verify + DKIM |
| TXT | `@` or Resend SPF host | SPF (`include:amazonses.com` / Resend include — use dashboard value) |
| MX or CNAME | often `send` / `rsend` | Bounce / tracking (Resend “send” hosts) |
| TXT | `_dmarc` | DMARC (optional but recommended) |

### Already on Cloudflare (2026-11-15)

| Type | Name | Content |
|------|------|---------|
| CNAME | `send.cachedeep.com` | `send.forge.rmta.net` |
| CNAME | `rsend.cachedeep.com` | `rsend-apne1.forge.rmta.net` |

**Missing until Kyle pastes from Resend:** DKIM TXT/CNAME, SPF TXT, domain-verification TXT, DMARC (if Resend lists them). Zoho MX/SPF/DMARC are **gone** — do not re-add Zoho.

After we apply DNS → click **Verify** in Resend until green.

## 5. VPS wiring (done — path only)

| Item | Value |
|------|--------|
| Secret file | `/opt/cachedeep/secrets/resend.env` (chmod `600`, root-only) |
| Keys in file | `RESEND_API_KEY`, `RESEND_FROM` |
| Compose | `/opt/cachedeep/new-api/docker-compose.yml` → `env_file: /opt/cachedeep/secrets/resend.env` |
| Note | New API image does not send CacheDeep OTP itself; env is available in the container for auth/BFF adapters. Console OTP path still uses the frontend Resend adapter (`RESEND_API_KEY`) when that API is hosted. |

Do **not** put the key in `/opt/cachedeep/new-api/.env` (that file is easier to copy around). Keep secrets under `/opt/cachedeep/secrets/`.

Rotate: edit `resend.env` on the host → `docker compose -f /opt/cachedeep/new-api/docker-compose.yml up -d --force-recreate new-api`.

## 6. Checklist

- [ ] Revoke chat-exposed key; create new key
- [ ] Cursor vault `RESEND_API_KEY` = new key only
- [ ] Resend dashboard: add `cachedeep.com`
- [ ] Paste DNS records here (no API key)
- [ ] Cloudflare applied + Resend verified
- [ ] Smoke: send test to a personal inbox From `noreply@cachedeep.com`
- [ ] Site contact remains `CacheDeep@outlook.com` (human); Zoho abandoned

See also: [`email-official.md`](./email-official.md), [`vps-live.md`](./vps-live.md), [`auth-mail-preference.md`](./auth-mail-preference.md).
