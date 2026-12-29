---
cursor:
  subagentId: "bc-b8db1b18-a99b-56ca-9ff7-586dce863ace"
---

# Ship: API-159 — Console session drop + token race + auth sticky

Updated: 2026-11-27 (Asia/Taipei) · **LIVE**

## Symptom (清清 / mainland)

1. Browser login expires every **1–2 minutes**, or dropping to homepage then returning forces re-login.
2. Create API token / signup: repeated clicks look like no response; refresh shows many tokens already created.
3. After register flow, choosing「已有帳號」and submitting login **jumps back to signup**.

## Root cause

| Issue | Cause |
|-------|--------|
| Session wipe on nav | Homepage / marketing CTAs use `/console/?auth=signup`. Console boot treated `?auth=` as screenshot mode and called **`clearApiSession()`**, wiping a valid New API session + early-returning before keepalive. |
| Felt like 1–2 min | Same wipe path when user leaves console → homepage → CTA back. Plus proactive refresh used absolute `access_expires_at` vs device clock (skew can fire early). Soft refresh failures (429/network) could clear too aggressively on boot. |
| Token spam | `keyForm` / quickstart had **no in-flight disable**; slow CN RTT → multi-submit → many `POST /api/token/`. |
| Login → signup flip | Stale URL `?auth=signup` stayed after「已有帳號」; panel mode was not pinned/URL-synced, so seed/re-entry could force signup. |

### Ruled out / still healthy

- Access JWT TTL remains **15m**; refresh cookie **~30d**, `HttpOnly`, `Path=/api/user/auth`, `SameSite=Strict`.
- `CRITICAL_RATE_LIMIT=80` / `GLOBAL_API_RATE_LIMIT=5000` (API-152); burst 30 refresh → **0×429**; Caddy still forwards `CF-Connecting-IP`.
- No Caddy cookie rewrite/strip.

## Fix (overlay-only FE)

| File | Change |
|------|--------|
| `volt/console-app.js` | **Removed** `clearApiSession()` on `?auth=`; logged-in boot always runs `bootSessionRefresh`; in-flight guards on login/signup/verify/keyForm/quickstart; pin login/signup panels on submit |
| `volt/console-auth.js` | Sticky `showAuthPanel` + `syncAuthQuery` (login clears `auth=`; signup sets it); pin on goto/submit |
| `volt/console-api.js` | `clientRefreshBy` skew-safe proactive refresh; soft-fail boot/ensure on 429/network; `createTokenWithKey({ idempotent: true })` for quickstart |
| Cache bust | `console-app.js?v=api159b` (api159 had a one-char `authPanelPinned` typo — fixed in b) |

Trees mirrored: `cachedeep-web/public` + `out` + `frontend-template`.

## Deploy

| Item | Value |
|------|-------|
| Symlink | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (**unchanged**) |
| Method | In-place volt overlay + console `index.html` bust + marker |
| Marker | `/opt/cachedeep/config/API159-CONSOLE-SESSION.txt` |
| Backup | `/opt/cachedeep/backups/api159-20261127T120207Z/` |
| md5 (live) | `console-api.js` `c1a7eadb…` · `console-app.js` `085e03c2…` · `console-auth.js` `aa31da9a…` |

## Smoke

### API (VPS → `https://cachedeep.com`)

Temp user `api159t007` (disabled after):

| Step | Result |
|------|--------|
| Login + Set-Cookie | refresh HttpOnly 30d + has_session |
| `GET /api/user/self` | 200 |
| Wait **150s** → cookie refresh | **success**; new access JWT |
| self with new Bearer | 200 |
| Hard refresh path (refresh again) | success |
| Burst 30 refresh | 30×200, **0×429** |

Evidence: `media/console/api159-smoke.json`, `media/console/api159-asset-proof.txt`

### Browser

| Check | Result |
|-------|--------|
| `?auth=signup` seeds signup | OK (`api159-auth-signup-seed.png`) |
| 「已有帳號」→ login + URL clears `auth=` | OK (`api159-auth-login-sticky.png`) |
| Stay on login ≥5s, no flip | OK (`api159-auth-login-still.png`) |
| Round-trip signup ↔ login | OK (`api159-auth-roundtrip.png`) |
| Scripts | `console-*.js?v=api159b` 200; no `authModePinned` ReferenceError |

Ignore pre-fix artifacts `api159-auth-click-create-account-nochange.png` / `api159-auth-signup-reseed.png` (broken api159 typo build).

## 清清 — hard refresh

1. Open `https://cachedeep.com/console/` → **hard refresh** (Ctrl/Cmd+Shift+R) so `console-app.js?v=api159b` loads.
2. Log in once.
3. Click homepage, then **控制台** / any CTA (even `?auth=signup`) — should **stay logged in**.
4. Leave the tab open **>3 minutes**, hard refresh again — still logged in.
5. Create token / quickstart: button disables while working; one click → one token (quickstart reuses name).

## Prefs

`preferences.md` — Console session refresh bullet updated (clientRefreshBy, no `?auth=` wipe, sticky panel, in-flight token create).

## Out of scope

- No New API access JWT TTL bump
- No `SESSION_COOKIE_SECURE` env change (cookies already work same-site HTTPS)
- Landing CTA hrefs still `?auth=signup` for logged-out signup intent (safe now)
