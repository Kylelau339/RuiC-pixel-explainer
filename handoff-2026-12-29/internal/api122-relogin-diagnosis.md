---
cursor:
  subagentId: "bc-0fb2ae45-f4fa-55ab-a93a-9265e11defc8"
---

# API-122 — Console forced re-login diagnosis

**Verdict:** Console re-login is caused by New API’s **15-minute access JWT** plus CacheDeep FE storing that token in `localStorage` with `credentials: "omit"` and **no `/api/user/auth/refresh`** — not by a mis-set multi-day TTL, Caddy cookie stripping, or FE stamp clears. **No TTL bump applied** (15m access is intentional; session is already 30d).

## Actual expiry values (live VPS `root@83.229.125.201`)

| Layer | Mechanism | Observed TTL | Source |
|-------|-----------|--------------|--------|
| New API access JWT | `access_token` / `access_expires_at` | **15 minutes** | New API `v1.0.0-rc.51` docs (`docs/authentication.md`); issue #6361 confirms same |
| New API refresh cookie | HttpOnly `new_api_refresh`, `Path=/api/user/auth`, `SameSite=Strict` | **≤ 30 days** (tied to `user_sessions.expires_at`) | Upstream auth model |
| New API login session row | `user_sessions.expires_at - created_at` | **2 592 000 s = 30 days** on **all 127** rows | Live SQLite `/opt/cachedeep/new-api/data/one-api.db` |
| Hint cookie | `new_api_has_session=1`, `Path=/`, non-HttpOnly | Same as refresh | Upstream auth model |
| OPCPay pay cookie | `cd_pay_session` HMAC, `SameSite=Lax`, no `Domain` | **14 days** (`MAX_AGE_SEC = 60*60*24*14`) | Live `/opt/cachedeep/opcpay-sidecar/lib/session.js` |
| Console FE store | `localStorage["cachedeep-newapi-session-v1"]` | Survives until 401 clear / logout / manual clear | Live `/opt/cachedeep/frontend-live/volt/console-api.js` |

New API container env: `SESSION_SECRET` / `CRYPTO_SECRET` set; **`SESSION_COOKIE_SECURE` unset** (OriginGuard for refresh/logout off). No env shortens session below 30d.

## Checks requested

### 1. New API session / JWT TTL
- Live image `calciumion/new-api:latest` → **v1.0.0-rc.51**.
- Server sessions are healthy at **30d**; repeated logins for users `3` / `10` create new active rows every few hours while older rows stay `active` until natural expiry — pattern matches “password again after idle”, not “server wiped sessions”.
- Only 2 revokes total (`password_changed`). Not a secret-rotation storm.

### 2. Pay-cookie / sidecar session secret TTL
- Pay cookie **14d**, HMAC with `CD_PAY_SESSION_SECRET`.
- Pay path uses `credentials: "include"` (`console-payments.js`) — orthogonal to console auth.
- Pay cookie expiry does **not** clear console login; console 401 clears localStorage independently.

### 3. FE localStorage vs cookie
- Console auth is **Bearer-only**:
  - Login saves `accessToken` (+ optional `expiresAt`) to `localStorage`.
  - `apiFetch` sets `Authorization` + `New-Api-User`.
  - **`credentials: "omit"`** on every New API call — browser **neither stores nor sends** `Set-Cookie` from login/refresh.
- Official New API SPA keeps access JWT in **memory**, refreshes via HttpOnly cookie + `POST /api/user/auth/refresh`, and does **not** persist access tokens in Web Storage.
- CacheDeep FE has **zero** calls to `/api/user/auth/refresh` (store + live `console-api.js`).
- On `401` / `AUTH_UNAUTHORIZED`, `refreshFromApi()` calls `clearApiSession()` → forced login UI.

### 4. SameSite / domain (`cachedeep.com` vs `api.`)
- FE on `cachedeep.com` uses same-origin `""` root → `/api/user*` via Caddy → `:3001` (good for cookies **if** `credentials` included).
- Refresh cookie: host-only to the host that set it, `Path=/api/user/auth`, `SameSite=Strict` — fine for same-site `https://cachedeep.com` → `/api/user/auth/refresh`.
- Cross-host `api.cachedeep.com` is same-site for SameSite, but FE prefers apex same-origin; not the current failure mode because cookies are never accepted under `omit`.

### 5. FE stamp deploys clearing storage
- Session key is stable: `cachedeep-newapi-session-v1` (no deploy stamp / version suffix).
- Stamp deploys do **not** clear `localStorage`. Ruled out.

### 6. Caddy cookie stripping
- Live `/opt/cachedeep/caddy/Caddyfile`: security headers + CORS; **no** `request_header -Cookie`, no `Set-Cookie` rewrite/strip.
- `/api/user*` (includes `/api/user/auth/refresh`) reverse_proxied to New API. Ruled out.

## Root cause (causal chain)

1. Login returns short-lived **access JWT (15m)** + Set-Cookie refresh (30d).
2. FE keeps only the access JWT in `localStorage` and uses `credentials: "omit"` → refresh cookie never lands.
3. After ~15m (or next tab open after idle), `/api/user/self` etc. return **401**.
4. FE treats 401 as hard logout and clears `localStorage` → user must re-enter password.
5. Server still has valid 30d `user_sessions` rows; each re-login mints another 30d session (matches DB gaps of ~0.3–25h for Kyle accounts).

## Smallest fix (recommended; not applied)

**Implement New API refresh in `volt/console-api.js` (and keep pay path as-is):**

1. Use `credentials: "include"` for `login`, `POST /api/user/auth/refresh`, and logout (or for all same-origin `/api/user*` calls).
2. Persist `session.sid` alongside the access token; send `X-Auth-Session: <sid>` on refresh/logout.
3. On boot / before `expiresAt - 60s` / on 401: call refresh once; update `accessToken` + `expiresAt`; **only** `clearApiSession()` if refresh returns 401 (invalid refresh), not on the first API 401.
4. Prefer not bumping access JWT TTL in New API — 15m is by design; server session is already 30d.

Optional hardening after refresh works: set `SESSION_COOKIE_SECURE=true` and `SESSION_COOKIE_TRUSTED_URL=https://cachedeep.com,https://www.cachedeep.com` (required together on HTTPS).

**Do not** “fix” by lengthening access TTL alone — without refresh + cookie accept, any finite access TTL still forces password re-entry after idle.

## Out of scope / not root cause

- Pay cookie 14d TTL
- Caddy cookie handling
- FE stamp / Cache-Control on static assets
- `SESSION_SECRET` rotation (New API up 3d; sessions still valid 30d)

## Evidence pointers

- Live FE: `/opt/cachedeep/frontend-live/volt/console-api.js` (`SESSION_KEY`, `credentials: "omit"`, no refresh)
- Store mirror: `/cursor/stores/self/internal/cachedeep-web/public/volt/console-api.js`
- Live sessions: `sqlite3 …/one-api.db` → TTL 2592000s
- Live pay TTL: `/opt/cachedeep/opcpay-sidecar/lib/session.js` `MAX_AGE_SEC`
- Upstream: [QuantumNous/new-api `docs/authentication.md`](https://github.com/QuantumNous/new-api/blob/main/docs/authentication.md)
)
