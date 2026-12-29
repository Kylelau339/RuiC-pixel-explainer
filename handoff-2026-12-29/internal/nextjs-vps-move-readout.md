---
cursor:
  subagentId: "bc-dcaa2c29-d28c-57af-b8c5-eb78a55fe70d"
---

# Next.js VPS move — read-only readout

## Frontend-template structure

Live prototype (Loopsii/Astro static), not Next yet:

| Path | Role |
|------|------|
| `/cursor/stores/self/internal/frontend-template/` | Store mirror of prod static |
| `…/index.html` (+ `index.pristine.html`) | Marketing landing (~370KB) |
| `…/console.html`, `admin.html`, `docs.html`, `status.html`, `privacy.html` | App pages |
| `…/volt/` | CacheDeep JS/CSS (auth, API client, admin, i18n, pricing) |
| `…/_astro/`, `assets/`, `dashboard/`, `media/`, `lotties/`, `folders/`, `video/` | Bundled assets |
| `…/api/auth/*`, `…/api/_lib/*` | Vercel-style serverless stubs (prod = sidecar) |
| `…/vercel.json` | Temp host headers only |

VPS today: `/opt/cachedeep/frontend` served by Caddy `root * /srv` (`/cursor/stores/self/docs/vps-live.md`).

## Client JS — API keys / base URLs

| File | What appears |
|------|----------------|
| `/cursor/stores/self/internal/frontend-template/volt/brand.js` | `API_BASE = "https://api.cachedeep.com/v1"` (public docs URL) |
| `/cursor/stores/self/internal/frontend-template/volt/console-api.js` | `API_ROOT = "https://api.cachedeep.com"`; on `cachedeep.com`/`www`/`localhost` → same-origin `""` so `/api/*` hits Caddy |
| `/cursor/stores/self/internal/frontend-template/volt/admin.js` | Same root fallback; BFF only `http://localhost:8787` on loopback; prod uses `/api/site-config` etc. |
| `/cursor/stores/self/internal/frontend-template/volt/console-auth.js` | Public Turnstile sitekey hardcoded; secret never in client |
| `/cursor/stores/self/internal/frontend-template/volt/dictionaries.js` + `docs.html` | Docs copy with Base URL + `sk-…` placeholders |

**Not in client JS:** `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, `opcpay_api_key`, `CD_NEWAPI_ADMIN_TOKEN`, upstream DeepSeek channel keys. Those live under `/opt/cachedeep/secrets/*` / sidecar env.

Session: New API `accessToken` in `localStorage` (`cachedeep-newapi-session-v1`). User `sk-` tokens from New API token API — expected in console after login, not upstream vendor keys.

## Caddy routes

Mirror: `/cursor/stores/self/internal/caddy-Caddyfile.prod` → live `/opt/cachedeep/caddy/Caddyfile`.

**cachedeep.com / www**

- `/api/pay*`, `/api/site-config*`, `/api/auth*`, `/api/admin-gate*` → `127.0.0.1:8790` (opcpay-sidecar)
- `/api/user*`, `/api/token*`, `/api/verification*`, `/api/reset_password*`, `/api/status`, `/api/log/*`, `/api/data/*` → `127.0.0.1:3001` (New API)
- else → static `/srv` (SPA `try_files`)

**api.cachedeep.com**

- CORS: Origin `https://(www.)?cachedeep.com` only
- `/pay*` → `:8790`
- `/v1*` → `:8788` (routing-proxy)
- else → `:3001` (New API admin UI + rest)

## Preferences — Next.js lock

`/cursor/stores/self/preferences.md` L10: **Production frontend is Next.js** (not long-term Astro/Loopsii).  
`/cursor/stores/self/docs/deploy-handoff.md`: prefer `output: 'export'` into Caddy; optional small Node if Route Handlers needed. Vercel = temporary only.

## Must move for Next on VPS without downtime

Keep **unchanged** during cutover: Caddy host blocks for `api.*`, sidecar `:8790`, routing-proxy `:8788`, New API `:3001`, secrets, `site.json`.

Move / replace only the **site surface**:

1. Port pages + `volt/*` behavior into Next (marketing, console, admin, docs, status, privacy).
2. Build: prefer static export → stage dir (e.g. `/opt/cachedeep/frontend-next`) then **atomic symlink swap** of `/srv` or compose volume — do not rewrite API `handle` blocks.
3. Preserve public paths users hit today: `/`, `/console.html` (or redirects), `/admin.html`, `/docs.html`, `/status.html`, `/privacy.html`, `/_astro/*`, `/volt/*` assets — or 301 map old → new.
4. Retire Vercel `api/auth/*` stubs; browser must keep calling same-origin `/api/auth*`, `/api/pay*`, `/api/site-config*` (already sidecar).
5. Keep hardcoded public Base URL or env `NEXT_PUBLIC_*` = `https://api.cachedeep.com/v1` — do not put server secrets in `NEXT_PUBLIC_`.
6. CORS: if Next runs on same hosts, no change; if preview host, widen CORS carefully or stay same-origin only.
7. Memory: 2C/4G — prefer export over long-running Next Node next to New API/PG/Redis (`deploy-handoff.md`).

## Security risks

| Risk | Notes |
|------|--------|
| Upstream / vault keys in browser | Admin channel form accepts `api_key` in `/cursor/stores/self/internal/frontend-template/volt/admin.js` — treat as sensitive; never log/persist plaintext; BFF must strip `apiKey` (see admin-bff middleware). |
| `api.cachedeep.com` leakage | Public by design for `/v1` + CORS from site; **do not** orange-cloud proxy if streaming breaks; grey `api` DNS. New API root UI on `api` exposes register/admin surface — protect with root password + no PAT in frontend. |
| Secret leakage paths | Never ship `RESEND_API_KEY` / Turnstile secret / OPCPay / `CD_NEWAPI_ADMIN_TOKEN` via Next public env or client bundles. Sitekey OK. |
| Session / user `sk-` in localStorage | XSS ⇒ token theft; CSP + no third-party script free-for-all. |
| Localhost BFF | Prefer preference: never default `localhost:8787` on public hosts (already guarded in `admin.js`). |
| Widening CORS on `api` | Would let arbitrary origins call with stolen Bearer; keep Origin allowlist tight. |
