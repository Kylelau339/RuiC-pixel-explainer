---
cursor:
  subagentId: "bc-7ea2e51e-47b3-54b9-9572-3fc3bd118b8c"
---

# Ship: Captcha user toggle (Turnstile ｜ 拼圖)

Updated: 2026-11-16 (UTC) · **COMPLETE**

## What shipped

Per-session UI switch on login / signup / forgot: **「Cloudflare 驗證｜拼圖」**.

| Piece | Behavior |
|-------|----------|
| Default | CN → puzzle; else Turnstile (`/api/auth/config` `defaultCaptchaKind`) |
| Override | User flip anytime; `localStorage` key `cachedeep-captcha-kind-v1` |
| Server | Accepts `captcha_kind: turnstile\|puzzle` (+ token/ticket). **Not** IP-forced |
| Config | Always returns live `turnstileSitekey` so CN can flip to Cloudflare |

## Proof (VPS localhost sidecar)

- `X-CD-Country: CN` → `defaultCaptchaKind:"puzzle"` + `turnstileSitekey` present
- CN + `captcha_kind:turnstile` empty → `missing_captcha` (Turnstile path, not slide-forced)
- CN + `captcha_kind:puzzle` empty → `missing_slide_ticket`
- HK + puzzle challenge → verify → `send-reset` **200** with `captcha_kind:puzzle`

Live FE: `https://cachedeep.com/console/` has `captcha-toggle-01` + toggle labels.

## Deploy

| Target | Stamp / note |
|--------|----------------|
| Frontend | `/opt/cachedeep/frontend-next-20261116-103137` ← `frontend-live` |
| Sidecar | `cachedeep-opcpay` rebuilt healthy (`:8790`) |
| Docs | `docs/captcha-cn.md`, `preferences.md` |

## Source

- `internal/frontend-template/console.html`, `volt/console-auth.js`, `volt/console-app.js`, `volt/console.css`
- `internal/opcpay-sidecar/server.js` (`verifyCaptchaForAuth` + `/api/auth/config`)
- Build: `internal/cachedeep-web` port-from-template → Next export → `deploy-vps.sh`

## Out of scope

Admin global force; GeeTest keys. No GitHub repo on this Project — store + VPS only (no PR).
