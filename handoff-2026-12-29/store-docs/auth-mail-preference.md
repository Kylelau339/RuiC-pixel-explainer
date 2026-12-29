# Auth mail + Turnstile

**Transactional email:** [Resend](https://resend.com) only (`RESEND_API_KEY`). Cloudflare Email Routing is **not** used for OTP.

Used for:

- First-register email verification (6-digit / 6-char alphanumeric code)
- Forgot-password reset code
- Console **email change** OTP (sidecar `POST /api/auth/email-change/*` → Resend to the **new** mailbox; see [`account-settings.md`](./account-settings.md))

**CAPTCHA:** Cloudflare Turnstile on login / signup / forgot for non-CN. Mainland China → self-hosted slide (`docs/captcha-cn.md`). Verify panel has no widget (captcha already passed on signup). OTP cooldown **60s** via `/api/auth/*`.

| | |
|--|--|
| Widget | **CacheDeep console** (created via Cloudflare MCP) |
| Site key (public) | `0x4AAAAAAGBxLHsjdGZxpRTP` |
| Domains | `localhost`, `127.0.0.1`, `volt-api-tan.vercel.app` |
| Secret | Cursor / Vercel env only — never in frontend or chat |

Scaffold:

- Server: `internal/auth/resend.js`, `internal/auth/captcha.js`
- Vercel handlers: `internal/frontend-template/api/auth/*` (+ `api/_lib/*`)
- Browser: `volt/console-auth.js` + `console-app.js` (defaults FE sitekey to the public key above when env missing)

Mock when `TURNSTILE_SECRET_KEY` / `RESEND_API_KEY` are unset. Never invent key values.

Out of scope: Gmail OAuth; Admin Turnstile; Cloudflare Email as OTP sender.

---

## Kyle: paste secrets (once)

Widget + sitekey already exist. Paste **values** only (do not invent):

1. Open Cursor → Cloud Agents / **Secrets** settings (or the secrets prompt when publishing).
2. Paste:
   - `TURNSTILE_SITEKEY` = `0x4AAAAAAGBxLHsjdGZxpRTP`
   - `TURNSTILE_SECRET_KEY` = value from `internal/turnstile-cachedeep-keys-once.md` (one-time; do not paste into chat)
   - `RESEND_API_KEY` = from [Resend API Keys](https://resend.com/api-keys) → Cursor vault only (never chat/store). Revoke any chat-pasted key first — see [`resend-setup.md`](./resend-setup.md)
   - `RESEND_FROM` = optional (production target `CacheDeep <noreply@cachedeep.com>`; VPS default matches)
3. Mirror the same names on Vercel project **volt-api** → Settings → Environment Variables (Production + Preview), then redeploy.
4. **Delete** `internal/turnstile-cachedeep-keys-once.md` after pasting.

**Cursor bind path:** `internal/frontend-template` via `cursor-cloud-bind-app-secrets` — requires a run with a GitHub/Origin repo (this Project store-only run cannot bind). Names: `TURNSTILE_SITEKEY`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`.

### Recreate widget (Cloudflare Dashboard — if needed)

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Turnstile** → **Add widget**
2. Name: `CacheDeep console`
3. Domains: `volt-api-tan.vercel.app`, `localhost`, `127.0.0.1`, plus future prod hostname
4. Mode: **Managed** → copy Site Key + Secret Key → paste as above

Do **not** put `TURNSTILE_SECRET_KEY` or `RESEND_API_KEY` in client JS. Site key is public (safe in browser / `/api/auth/config`).

### Resend DNS (later)

When the production domain is on Cloudflare: add Resend SPF/DKIM records (see `docs/deploy-handoff.md`).

### Behaviour

| Secret state | UI | Server |
|--------------|----|--------|
| Secret unset | Real managed widget still loads (public sitekey); local static may fall back to checkbox stub if `api.js` blocked | `verifyTurnstile` / Resend mock-ok / mock-send; OTP hint shown |
| Secret set | Real `api.js` widget; submit token | siteverify rejects fail; Resend sends real mail; mock OTP hint **hidden** |

API:

- `GET /api/auth/config` — public sitekey + live flags
- `POST /api/auth/verify-turnstile` — `{ token }`
- `POST /api/auth/send-code` — `{ kind, to, code?, turnstileToken }` (verify-panel resend uses `purpose: "resend_verify"` to skip captcha)

### Proof

Local: `media/frontend/auth-turnstile-login.png`, `auth-turnstile-signup.png`, `auth-turnstile-forgot.png`.
