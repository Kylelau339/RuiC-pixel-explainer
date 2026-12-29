---
cursor:
  subagentId: "bc-649e45d7-0089-509f-b495-f7d91c2aef9d"
---

# Logo replace — CacheDeep deep-stack

## Verdict

Template (Loopsii) favicons replaced with **B Deep stack**. Live nav / privacy / docs / console topbars already used deep-stack; favicon/apple-touch/ico were the remaining template marks. Deployed to VPS `83.229.125.201` → `/opt/cachedeep/frontend`.

## Audit (before)

| Location | Was |
| --- | --- |
| `index.html` `nav_logo` | CacheDeep deep-stack (OK) |
| Loader / intro mark (JS via `deep-stack-logo.js`) | CacheDeep deep-stack (OK) |
| `privacy.html` / `docs.html` / `console.html` / `admin.html` topbars | CacheDeep deep-stack (OK) |
| `favicon.svg` / `favicon.ico` / `apple-touch-icon.png` | **Loopsii** double-loop |
| `dashboard/logo-mark.svg` | **Loopsii** (section CSS-hidden, still replaced) |
| Lottie `lotties/logo*.json` | Upstream; hidden/overridden by overlay |

## Changes

- Regenerated from `media/logo/b1-deep-stack.svg`:
  - `/cursor/stores/self/internal/frontend-template/favicon.svg`
  - `/cursor/stores/self/internal/frontend-template/favicon.ico` (16+32)
  - `/cursor/stores/self/internal/frontend-template/apple-touch-icon.png` (120×120)
- Replaced `/cursor/stores/self/internal/frontend-template/dashboard/logo-mark.svg` with `b2-deep-stack-wordmark.svg`
- Synced `volt/logo/b1-deep-stack.svg` + `b2-deep-stack-wordmark.svg`
- Cache-bust: favicon / apple-touch hrefs → `?v=cd-b1` on `index` / `privacy` / `docs` / `console` / `admin`

## Deploy

```
ssh -i ~/.ssh/cachedeep-vps root@83.229.125.201
# tar stream → /opt/cachedeep/frontend (backup tarball left on host)
```

Verified live: `https://cachedeep.com/favicon.svg?v=cd-b1` is deep-stack (no Loopsii path data).

## Screenshots

| File | Shows |
| --- | --- |
| `/cursor/stores/self/media/logo-fix/nav-home.png` | Home nav deep-stack + CacheDeep |
| `/cursor/stores/self/media/logo-fix/home-viewport.png` | Home viewport: nav + hero mark |
| `/cursor/stores/self/media/logo-fix/nav-privacy.png` | Privacy topbar |
| `/cursor/stores/self/media/logo-fix/nav-docs.png` | Docs topbar |
| `/cursor/stores/self/media/logo-fix/nav-console.png` | Console topbar |
| `/cursor/stores/self/media/logo-fix/favicon-live-128.png` | Live favicon render |
| `/cursor/stores/self/media/logo-fix/favicon-live.svg` | Live favicon asset copy |

## Note

Hard-refresh / clear tab cache if an old Loopsii favicon still shows in the browser tab (CF `max-age=14400`; links use `?v=cd-b1`).
