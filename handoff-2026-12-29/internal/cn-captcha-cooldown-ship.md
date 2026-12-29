---
cursor:
  subagentId: "bc-c2cf6f09-2050-5ece-bf5f-2c7df20b21f9"
---

# Ship: Apps-on-device fix · OTP alnum · CN slide · cooldown · admin gate

Updated: 2026-11-15 (Asia/Hong_Kong) · **COMPLETE**

## 1. 「裝置上的應用程式 / Apps on device」— FIXED

**Cause:** Chrome Local Network Access (settings: `chrome://settings/content/loopbackNetwork`). Not Cursor; not `getInstalledRelatedApps`.

Public HTTPS pages were fetching **`http://localhost:8787`**:

| File | Trigger |
|------|---------|
| `volt/inbox-badge.js` (loaded on every `console.html`) | `fetch(BFF + /api/user/inbox)` with default `http://localhost:8787` |
| `volt/admin.js` | same BFF default on boot |

**Fix:** `resolveAdminBff()` — on public hosts never call loopback/private BFF; localhost default only when the page itself is local. Deployed live.

**Proof:** live `inbox-badge.js` / `admin.js` contain `resolveAdminBff`; no unconditional localhost fetch on `cachedeep.com`.

## 2. OTP alphanumeric — FIXED + live

New API emails codes like `4f9cde`. Input had `pattern="[0-9]{6}"` → HTML5「請符合要求的格式」.

**Path chosen:** accept **`[A-Za-z0-9]{6}`** on client (New API binary generates alnum; cannot change generator without rebuild). Digits-only mock scaffold kept for local `/api/auth` mock only.

**Live:** `pattern="[A-Za-z0-9]{6}"` + normalize/lowercase in `console-app.js`.

## 3. CN slide captcha + Turnstile split — DONE

Doc: [`docs/captcha-cn.md`](../docs/captcha-cn.md)

- **CN** (`CF-IPCountry=CN`): self-hosted slide (no GeeTest/Aliyun keys — **no Kyle blocker**)
- **Else:** Turnstile
- New API `turnstile_check` set **false** — CacheDeep owns captcha via sidecar + console UI

**Proof:** `X-CD-Country: CN` → `captchaMode:"slide"`; HK → turnstile.

## 4. Resend / OTP 60s cooldown — DONE

Server: sidecar `/api/auth/send-verification` + `/send-reset` → 429 `otp_cooldown`. UI countdown on resend/forgot.

**Proof:** first send 200, second 429 `retryAfterSec:60`.

## 5. Admin-only dashboard — DONE

- UI gate on `admin.html` (hidden shell until New API role ≥ 10)
- API: `GET /api/admin-gate/check` → 401 without session; root role 100 → ok

**Proof:** anonymous `admin-gate` **401**; root token → `isRoot:true`; page shows「Admin 僅限管理員」until admin session.

## Kyle keys?

| Item | Need Kyle? |
|------|------------|
| CN slide | **No** — self-hosted |
| GeeTest/Aliyun | No (not used) |
| Turnstile | Already on VPS `turnstile.env` |
| OTP | New API + Resend already live |

## Deploy paths

- Frontend → `/opt/cachedeep/frontend`
- Sidecar → `/opt/cachedeep/opcpay-sidecar` (rebuilt)
- Caddy → `/api/auth*`, `/api/admin-gate*` → `:8790`
