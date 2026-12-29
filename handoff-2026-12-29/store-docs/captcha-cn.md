# Captcha: Mainland China vs elsewhere

Updated: 2026-11-16 (UTC)

## Choice

| Region | Default widget | Why |
|--------|----------------|-----|
| **Mainland China** (`CF-IPCountry=CN`) | **Self-hosted puzzle / 拼圖** | No Google; no GeeTest/Aliyun vendor keys; works on VPS; privacy-friendly |
| **Everyone else** | Cloudflare **Turnstile** | Already wired; free-friendly; keys on VPS |

**User toggle (live).** Login / signup / forgot show「Cloudflare 驗證｜拼圖」. Default follows geo above; user can flip anytime; last pick stored in `localStorage` (`cachedeep-captcha-kind-v1`). Server accepts either kind — **not** IP-forced.

**Not chosen**

- **GeeTest / Aliyun** — need Kyle merchant API keys; blocked until pasted (would be a ship blocker)
- **hCaptcha China** — third-party account + privacy surface
- **Google reCAPTCHA** — blocked/unreliable in CN

Self-hosted puzzle is the default CN path so launch is **not** blocked on vendor signup. Optional later: swap challenge backend to GeeTest if Kyle adds keys; keep the same `/api/auth/*` contract.

## How it works

1. Browser calls `GET /api/auth/config` (opcpay-sidecar via Caddy).
2. Sidecar reads Cloudflare `CF-IPCountry` (fallback: `X-CD-Country` for tests).
3. Response: `captchaMode` / `defaultCaptchaKind` (CN → `slide`/`puzzle`, else `turnstile`), plus `turnstileSitekey` whenever Turnstile is live (so CN users can flip to Cloudflare).
4. UI mounts Turnstile or puzzle from localStorage override → geo default.
5. Puzzle: `POST /api/auth/slide/challenge` → returns **bg + piece images + opaque sealed token only** (no plaintext `gap` / `target`; API-218) → UI → `POST /api/auth/slide/verify` (tolerance ±3, one-time, 60s TTL, IP rate; rejects body `gap`) → short-lived HMAC ticket.
6. Signup / forgot / send-code go through `/api/auth/send-verification` or `/api/auth/send-reset` with `captcha_kind: turnstile|puzzle` + Turnstile token **or** slide ticket + **60s OTP cooldown**.

## Secrets

| Name | Where | Notes |
|------|-------|-------|
| `TURNSTILE_SITEKEY` / `TURNSTILE_SECRET_KEY` | `/opt/cachedeep/secrets/turnstile.env` | Turnstile path |
| `CD_PAY_SESSION_SECRET` (reuse) | opcpay-session.env | HMAC for slide tickets (or set `CD_SLIDE_CAPTCHA_SECRET`) |
| GeeTest / Aliyun | — | **Not required** |

## Files

- Sidecar: `internal/opcpay-sidecar/lib/{geo,slide-captcha,turnstile,otp-cooldown}.js` + `server.js` (`verifyCaptchaForAuth`)
- FE: `volt/slide-captcha.js`, `volt/console-auth.js`, `console.html`
- Preference: `preferences.md`
