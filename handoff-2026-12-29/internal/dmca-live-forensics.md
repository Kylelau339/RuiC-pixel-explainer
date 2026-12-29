---
cursor:
  subagentId: "bc-c452e3b6-5677-5d7e-85f6-70ce6d89ad94"
---

# DMCA live forensics + emergency analytics kill

**Abuse:** bae0fb704850c10b · **When:** 2026-11-23 UTC · **Track:** API-136 parallel emergency scrub

## Verdict

Live CacheDeep was still shipping **Loopsii PostHog-compatible analytics** inside the Astro Layout bundle (`t.stabondar.com` + project key `phc_qUUb…` + `$lib: loopsii-landing`). That is **killed on LIVE now**. Network proof after CF purge: **0** requests to `stabondar` / `loopsii.com`. Remaining Loopsii debt is **demo/markup/class leftovers** for API-138 redesign — not live third-party analytics.

## Live tree

| Item | Value |
|------|-------|
| Symlink | `/opt/cachedeep/frontend-live` → `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` |
| Method | In-place patch into mounted stamp + `caddy reload` (no stamp flip) |
| Stamp comment | `<!-- cachedeep dmca136-analytics-kill-01 -->` |
| Layout cache-bust | `?v=dmca136-kill-01` on index script tag |
| CF purge | zone `ed36135ee4a3f99f9b86459dde0d0558` — Layout file + `/_astro` prefixes |

## Finding 1 — Loopsii analytics (KILLED)

**File:** `_astro/Layout.astro_astro_type_script_index_0_lang.CYij4Z1e.js`  
**Boot path:** Layout constructor → `mc()` + `vc()` → `fc()` `sendBeacon`/`fetch` to custom host.

| Pre-kill | Post-kill |
|----------|-----------|
| `Zs=phc_qUUbDRGSfjDaj6cEm3aTRPWBAHQUNBsfUXKcfhqcM3e8` | `Zs=`` |
| `Qs=https://t.stabondar.com` · `$s=…/i/v0/e/` | emptied |
| `$lib: loopsii-landing` | `cachedeep-landing-killed` |
| `hc=app.loopsii.com` (CTA rewrite) | emptied |
| `fc()` sends events | **early `return`** |
| hostname allowlist `loopsii.com` | forced `false` |

**Also patched in store mirrors:**  
`internal/frontend-template/_astro/…`, `internal/cachedeep-web/out/_astro/…`, `internal/cachedeep-web/public/_astro/…` (+ index stamps).

**Backup on VPS:** `Layout….js.bak-dmca136-20261123065014` (still contains pre-kill strings — evidence only).

### Network proof (headless Chrome, `navigator.webdriver` spoofed off)

Hosts observed loading `https://cachedeep.com/?dmca136proof=4`:

- `cachedeep.com`
- `fonts.googleapis.com` / `fonts.gstatic.com`
- `static.cloudflareinsights.com`
- `www.googletagmanager.com` (**GTM-M3LJ8TJK only**)
- `www.google-analytics.com` (`G-NGCGJFJHBF` via CacheDeep GTM — **not** Loopsii)

**`stabondarHits: []`**

Artifacts:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/forensics-network-proof.json`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/forensics-all-requests.json`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/forensics-homepage.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/forensics-layout-live.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/forensics-layout-kill-snippet.txt`

## Finding 2 — Analytics inventory (store + live)

| Signal | Live FE | Store `frontend-template` / `cachedeep-web` | Sidecar (`opcpay` / `routing-proxy`) |
|--------|---------|---------------------------------------------|--------------------------------------|
| GTM IDs | **only** `GTM-M3LJ8TJK` (82 hits) | same | none |
| `umami` / `plausible.io` / `clarity.ms` | none | none | none |
| `t.stabondar.com` / `phc_qUUb…` | **was live → killed** | **was → killed** in Layout mirrors | none |
| `loopsii.com` / `app.loopsii.com` | killed in Layout (comments only remain as kill markers) | same | none |

No Loopsii analytics keys in sidecar.

## Finding 3 — Branding leftovers (NOT killed — needs redesign / API-138)

Surgical analytics kill only. Still present on LIVE (and store):

| Location | What | Notes |
|----------|------|-------|
| `volt/patch-in-place.mjs` | 44× Loopsii **source→replace** strings | Build tool, not served as UX copy |
| `_astro/mount.BHNI6_ha.js` | Demo UI: “Ask Loopsii”, aria-labels, templates | Demo mount — redesign |
| `_astro/tour.svelte.CBso2Ywb.js` | Demo tour copy + `loopsii-demo-*` keys | Demo |
| `_astro/home.wchYPtRT.js` | `.stack_app--loopsii`, `[data-loopsii-price]` | **JS contracts** — keep until stack rewrite (API-104) |
| `index.html` | CSS classes `stack_app--loopsii`, `data-loopsii-price` | Same contract |
| `volt/overlay.js` / `overlay.css` | Comment references only | Harmless |
| `_astro/Cookies.F4ni2Kh7.js` | `localStorage` key `loopsii-cookies` | Rename later |
| `_astro/dev-dashboard.DztS0x4c.js` | clears `loopsii-demo-*` keys | Dev helper |
| `index.pristine.html` (store only) | Full Loopsii export archive | **Do not ship** |

No emergency kill applied to demo/mount branding (out of scope; risk of breaking scroll/stack animations).

## Finding 4 — `volt-api-tan.vercel.app`

| Check | Result |
|-------|--------|
| DNS | Resolves (`64.29.17.3`, `216.198.79.3`) |
| HTTP | **451** `x-vercel-error: DMCA_TAKEDOWN` |
| Body | `This content has been blocked for legal reasons` / `DMCA_TAKEDOWN` |

Not a clean “paused” project state — Vercel is serving a **DMCA takedown block**. Still resolves at DNS.

Proofs: `media/dmca/forensics-volt-api-headers.txt`, `media/dmca/forensics-volt-api-body.txt` (research also has `06-vercel-451-dmca.png`).

## What we killed vs what still needs redesign

### Killed now
1. Live Loopsii → `t.stabondar.com` PostHog pipeline (key + host + send + CTA host).
2. Store Layout mirrors + index stamp / cache-bust.
3. CF edge cache of poisoned Layout URL (was still HIT with pre-kill body until purge).

### Still needs redesign (API-138 / research matrix)
1. Demo workspace (`mount` / `tour`) Loopsii copy & assets.
2. CSS/DOM contracts `stack_app--loopsii` / `data-loopsii-price` (replace carefully — animation deps).
3. `loopsii-cookies` / `loopsii-demo-*` storage keys.
4. `patch-in-place.mjs` Loopsii vocabulary (internal).
5. Broader visual/fidelity separation from Loopsii template (full redesign — not this track).
6. Confirm Vercel project deletion/pause beyond 451 block (ops).

## Ops notes

- Prefer **in-place sync into mounted stamp** + `caddy reload`; never empty-stamp flip.
- Relative `_astro` imports load Layout **without** query string — CF purge of the bare URL is mandatory after Layout body changes.
- CSP `connect-src` is still **Report-Only**; do not rely on it to block analytics.
