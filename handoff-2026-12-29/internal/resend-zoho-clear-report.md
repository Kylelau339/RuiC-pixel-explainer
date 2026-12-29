---
cursor:
  subagentId: "bc-d4224a5b-6b99-5ab2-8f8a-697954e02c00"
---

# Zoho clear + Resend vault / VPS wire

## Cloudflare DNS (`cachedeep.com`)

Confirmed clean of Zoho (2026-11-15):

- MX: none
- TXT: none (no Zoho SPF / DMARC / zb* / DKIM)
- Present Resend-related CNAMEs only: `send` → `send.forge.rmta.net`, `rsend` → `rsend-apne1.forge.rmta.net`
- Nothing deleted this run (already gone)

## VPS

- SSH key: copied store `internal/ssh/cachedeep-vps` → `~/.ssh/cachedeep-vps` chmod 600
- Secret file (coordinator-written): `/opt/cachedeep/secrets/resend.env` chmod 600 — names `RESEND_API_KEY`, `RESEND_FROM` (appended From; value never copied to store)
- Compose: `/opt/cachedeep/new-api/docker-compose.yml` `env_file` includes that path
- Pitfall fixed: do **not** also set `RESEND_API_KEY=${RESEND_API_KEY:-}` under `environment:` — empty host interpolation overwrote `env_file`
- After recreate: container `KEY_SET`, `RESEND_FROM=CacheDeep <noreply@cachedeep.com>`, `/api/status` success, healthy
- New API image does not natively send CacheDeep OTPs; env is available for adapters

## Docs / prefs updated

- `/cursor/stores/self/docs/email-official.md` — Zoho abandoned
- `/cursor/stores/self/docs/resend-setup.md` — **created** (revoke/vault/DNS paste/VPS path)
- `/cursor/stores/self/docs/vps-live.md` — email section
- `/cursor/stores/self/docs/auth-mail-preference.md` — vault + From
- `/cursor/stores/self/preferences.md` — Resend + contact
- `/cursor/stores/self/internal/new-api/docker-compose.yml` — commented prod `env_file` path only

## Blocked / next for Kyle

1. Paste Resend dashboard DNS rows for `cachedeep.com` (DKIM/SPF/verify/DMARC) — no API key
2. Prefer revoke chat-exposed key + vault new `RESEND_API_KEY` for prod
3. We apply DNS on Cloudflare (no Resend MCP)
