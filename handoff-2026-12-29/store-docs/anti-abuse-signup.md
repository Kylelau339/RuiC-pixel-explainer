# Anti-abuse: signup / OTP / registration

Updated: 2026-12-05 (Asia/Taipei) · **LIVE** (API-164; API-188 denylist re-enabled; **API-217** CF-IP trust + OTP IP×email-hash; FEIYU666/KYLE108 revoked)

## Threats → defenses

| Abuse | Defense |
|-------|---------|
| Multi-submit register | FE in-flight disable (API-159/163) + sidecar IP rate limit (5/h) |
| OTP spam (many mailboxes) | IP rate limit on send (8/h) + 60s per-canonical-email cooldown |
| Captcha bypass (`skipCaptcha` / fake `resend_verify`) | Ignore client `skipCaptcha`; resend skip only with server captcha grant (30m) |
| Direct `/api/verification` (New API, no captcha) | Caddy → sidecar; captcha required; `api.cachedeep.com` returns 403 |
| Gmail dot / `+tag` farming | Canonical normalize (API-113) |
| Outlook / Yahoo / iCloud / Proton `+tag` farming | Same gate strips `+tag` (API-164); dots kept except Gmail |
| Slide ticket replay | One-time challenge + ticket burn |
| Disposable-email blocklist | **LIVE (API-188 re-enabled 2026-12-05)** — Kyle「ban all @euploading.com」; config `enabled: true`; gates on send/register. See [`euploading-signup-farm.md`](./euploading-signup-farm.md) |

## Tunables (sidecar env)

| Env | Default | Meaning |
|-----|---------|---------|
| `CD_OTP_COOLDOWN_SEC` | `60` | Per-mailbox send cooldown |
| `CD_AUTH_SEND_IP_MAX` / `_WINDOW_SEC` | `8` / `3600` | OTP sends per **trusted** IP |
| `CD_AUTH_SEND_IP_EMAIL_MAX` / `_WINDOW_SEC` | `3` / `600` | OTP sends per trusted IP × email-hash (API-217) |
| `CD_AUTH_REGISTER_IP_MAX` / `_WINDOW_SEC` | `5` / `3600` | Registers per trusted IP |
| `CD_AUTH_SLIDE_IP_MAX` / `_WINDOW_SEC` | `40` / `600` | Slide challenges per trusted IP |
| `CD_CAPTCHA_GRANT_TTL_SEC` | `1800` | Resend may skip captcha while grant live |

**API-217 IP trust:** Caddy `trusted_proxies` (Cloudflare ranges only) computes `{client_ip}` and injects `X-CD-Client-IP` (overwrites forgeable `CF-Connecting-IP` / XFF). Sidecar `clientIp()` trusts `X-CD-Client-IP` only — never bare CF/XFF on direct origin hits.

## Client contract

- Signup / forgot: captcha + `/api/auth/send-verification` or `/send-reset`.
- Verify-panel resend: `purpose: "resend_verify"` (grant required server-side).
- On `captcha_failed` after restart: return to signup for a fresh captcha send.
- Never fall back to `/api/verification` from the browser.

## Related

- Captcha geo / toggle: [`captcha-cn.md`](./captcha-cn.md)
- Auth mail: [`auth-mail-preference.md`](./auth-mail-preference.md)
- Session / refresh (API-166): [`anti-abuse-auth.md`](./anti-abuse-auth.md)
- Redeem (API-165): [`anti-abuse-redeem.md`](./anti-abuse-redeem.md)

## Residual (plan only)

1. **Broader disposable seed** — denylist seed includes common temp hosts beyond euploading; narrow via config if needed.
2. **Slide puzzle** — gap position remains public (UI notch); rate limit + one-time tickets mitigate automation; stronger puzzle is a later swap.
3. **In-memory limits** — cooldown / rate / grant reset on sidecar restart (acceptable; captcha re-required).
4. **Lifetime welcome / shared-promo farm** — welcome **1** stays (prefs lock). Shared promos **FEIYU666 / KYLE108 revoked** (API-217); other codes per Admin. Distinct real mailboxes + captcha still the residual farm path.
