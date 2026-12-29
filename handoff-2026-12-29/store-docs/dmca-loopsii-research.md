---
cursor:
  subagentId: "bc-69b916d3-5329-5b26-8674-c909923c5ba8"
---

# DMCA research — Loopsii (Stas Bondar) vs CacheDeep

**Abuse report:** Cloudflare ID `bae0fb704850c10b`  
**Complainant:** Loopsii creator (Stas Bondar / stabondar)  
**Reported URLs:** `https://cachedeep.com/`, `www.cachedeep.com`, `https://volt-api-tan.vercel.app/`  
**Claimed original:** `https://loopsii.com/`  
**Task:** API-137 · researched 2026-11-23 (UTC)  
**Disclaimer:** This is **technical ops evidence and a differentiation checklist**, not legal advice. Counsel should review before any reply, counter-notice, or redesign commitment.

---

## Executive verdict (technical)

| Claim element | Finding |
|---------------|---------|
| Layout / section architecture copied | **Supported.** Same Astro landing skeleton (`intro` → `distraction` → `app-demo` → `dashboard` → `stack` → `highlights` → `folders` → `features` → pricing/roadmap/faq). CacheDeep swapped product copy; structure + motion contracts remain Loopsii. |
| Illustrations / icons / demo chrome | **Supported.** Byte-identical SVGs, Lottie, testimonial photo; shared hero mosaic system; `label-loop.svg` still named “loop”. |
| Interactive dashboard demo + sample data | **Supported in source / store.** Live CSS (`overlay.css`) hides `.dashboard` / `.app-demo` / mid sections, but HTML still embeds Loopsii demo strings (`Kestrel`, `Jul 2, 2026`, typo `Hight`, `Month income` / `7,100`, `Anna · Kickoff`, `data-loopsii-price`, etc.). JS bundles (`mount.*`, `tour.svelte.*`, `home.*`) still ship Loopsii demo app (`loopsii-demo-tour`). |
| JS bundles | **Supported.** Same content-hashed Astro filenames (e.g. `Layout.astro_…CYij4Z1e.js`, fonts `f1306f12…`, `home.wchYPtRT.js`). Layout JS is Loopsii-derived with CacheDeep patches. |
| Still runs Loopsii analytics with submitter’s project key | **Historically supported; emergency kill now live.** Live Layout previously (and Loopsii still) used PostHog project key `phc_qUUbDRGSfjDaj6cEm3aTRPWBAHQUNBsfUXKcfhqcM3e8` posting to `https://t.stabondar.com/i/v0/e/`. Marker `dmca136-analytics-kill-01` / `?v=dmca136-kill-01` now blanks the key, early-returns the tracker, and empties host — **dead code + residual strings remain**. Views since 2026-11-15 in complainant’s dashboard are consistent with pre-kill traffic. |
| Vercel mirror | **Already taken down.** `volt-api-tan.vercel.app` → HTTP **451** `x-vercel-error: DMCA_TAKEDOWN`. |

**Bottom line for ops:** Copy/scrub of brand words was never enough. CacheDeep’s marketing frontend is a **Loopsii Astro export fork** (`internal/frontend-template/` + `index.pristine.html` archive). Differentiation requires removing Loopsii JS/assets/demo/motion, not CSS-hiding them.

---

## Live host status (2026-11-23)

| Host | Status | Notes |
|------|--------|-------|
| `https://loopsii.com/` | 200 | Original. PostHog → `t.stabondar.com` + key above. |
| `https://cachedeep.com/` | 200 (Cloudflare) | Serving Next export stamp marker `api133-ship` + comment `dmca136-analytics-kill-01`. GTM `GTM-M3LJ8TJK` (CacheDeep’s own). |
| `https://www.cachedeep.com/` | 200 | Same origin via CF. |
| `https://volt-api-tan.vercel.app/` | **451 DMCA_TAKEDOWN** | Vercel notice page. No further FE needed there until counsel decides. |

CSP on CacheDeep is **report-only** (`connect-src` omits `t.stabondar.com`). Pre-kill, browser would still send PostHog beacons; report-only does not block.

---

## Evidence matrix

| # | Artifact | Loopsii | CacheDeep (live / store) | Strength |
|---|----------|---------|--------------------------|----------|
| A1 | PostHog project key `phc_qUUb…M3e8` | In `Layout…CYij4Z1e.js` | Same key was live; **now blanked** by `dmca136-kill` but function shell remains | **Smoking gun** (analytics claim) |
| A2 | Ingest host `https://t.stabondar.com` | Yes | Was identical; **now `Qs=``** | **Smoking gun** (submitter domain) |
| A3 | Layout filename hash `…CYij4Z1e.js` | Yes | Yes (same build id) | High |
| A4 | Font hashes `f1306f12…`, `fd349983…`, `181a2944…`, `5be90ff5…` | Yes | Yes | High |
| A5 | `data-loopsii-price` attribute | Yes | **Still present** in live HTML | High |
| A6 | Demo copy: `Kestrel`, `Jul 2, 2026`, `Hight`, `Month income`/`7,100`, `Anna · Kickoff`, `Brand guidelines`, `CMS / hosting access`, `1 hour 6 min` | Yes | **Still in live HTML** (often CSS-hidden) | High |
| A7 | Dashboard SVG set (`label-loop`, `invoice-paper`, `glyph-paid/awaiting/overdue`, `timer-circle`, `check-on`, …) | Yes | **Byte-identical** (see forensics) | High |
| A8 | `lotties/logo.json`, `folders/folder-209.svg`, highlight cursors/icons | Yes | **Byte-identical** | High |
| A9 | `testimonials/isabel.webp` (+ other headshots in store) | Yes | **Byte-identical** (Isabel still in tree; testimonial carousel CSS-hidden) | High |
| A10 | Cookie banner copy | Identical wording | Identical | Medium (common pattern, but same UI chrome) |
| A11 | Hero mosaic / grid labels / pill nav / Saans+Caveat type | Same system | Relabeled (TOKENS/USAGE/…) + Deep stack mark | High (look-and-feel) |
| A12 | Interactive demo JS (`mount.*`, `tour.svelte.*`, `loopsii-demo-tour`) | Yes | Still in `_astro/` on VPS/store | High |
| A13 | `index.pristine.html` | — | Untouched Loopsii archive in store (not shipped, but proves provenance) | Provenance |
| A14 | Mid-page copy scrub history (API-104 etc.) | — | Docs admit landing is Loopsii template with word swaps | Provenance |

### Asset SHA-256 (sample, live byte compare)

See `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/forensics/asset-sha256.txt`.

Examples:

- `label-loop.svg` → `200029beac55bf65e8b8e41e3ed778f2443b1443211c157a489ecd690da2c4b7` (identical)
- `invoice-paper.svg` → `cd998333cf28874d36ae2bb4a8b13451aa6a281d33ade2eb841bcf801c7819e3` (identical)
- `lotties/logo.json` → `c0580a876a71fdb9892efab565a4e236ef2c69e2011dcd8bf5342b0df8333c55` (identical)
- `testimonials/isabel.webp` → `7cda1cba2ee4c8945a8749f05f5b0f191cbab5e516672490652b4fbca75dbfe5` (identical)

`dashboard/logo-mark.svg` and `assets/img/cover.webp` **differ** (partial rebrand) — not a defense for the identical remainder.

---

## Inventory: Loopsii-derived vs CacheDeep-original

### Clearly Loopsii-derived (must treat as complainant IP / derivative)

| Area | Paths / signals |
|------|-----------------|
| Landing Astro export | `internal/frontend-template/index.html`, `index.pristine.html`, `_astro/*` (esp. `Layout…`, `home.*`, `mount.*`, `tour.svelte.*`, `FeatureIcon.*`, `hero-shapes.*`, `Testimonials.*`, `Pricing.*`, `AppDemoMount.*`) |
| Next port of same HTML | `internal/cachedeep-web/out/index.html`, `lib/generated/home.json`, `public/_astro/*` |
| Design tokens / motion | Saans VF + Caveat, lime/coral/steel palette, Lenis/GSAP loader frame, sticky section choreography |
| Dashboard / demo chrome | `dashboard/*`, `highlights/*`, `folders/*`, `lotties/*`, `testimonials/*`, `video/footer*.mp4` |
| Cookie / privacy chrome from template | Same banner string + layout |
| Patch tooling that preserves Loopsii contracts | `volt/patch-in-place.mjs` (forces `data-loopsii-price`), `DESIGN-MANIFEST.json`, API-104 notes requiring `[data-loopsii-price]` for Stack `initOffer()` |

### Mixed / reskinned (still high risk while shell remains)

| Area | Notes |
|------|-------|
| Hero headline + mosaic labels | CacheDeep copy; **same mosaic engine + grid chrome** |
| Pricing sheet / WebGL paper | Loopsii sheet markup; CacheDeep amounts via `volt/pricing-*` |
| FAQ / roadmap / features cards | Copy rewritten (API-104+); **same card icons** (`data-icon="client-portal"`, `meetings-hub`, `dictation`, …) |
| CSS hide layer | `volt/overlay.css` `display:none` on `.dashboard`, `.app-demo`, `.stack`, `.highlights`, `.folders`, `.features`, `.testimonials`, `.roadmap`, … — **hides, does not remove** |

### CacheDeep-original / low Loopsii risk (keep; restyle only as needed)

| Surface | Why |
|---------|-----|
| `/console/` | New API / sidecar auth, keys, usage, credits, invite — CacheDeep product UI |
| `/admin/` | Admin gate + finance/providers — CacheDeep ops |
| `/docs/`, `/status/`, `/pricing/` standalone pages | Mostly CacheDeep content (docs may share landing design language — restyle later) |
| `/deepselect/` | Chrome extension product page |
| `/privacy/`, `/terms/` | CacheDeep legal pages (review for any Loopsii leftover language) |
| Sidecar / routing / OPCPay / Stripe | `internal/opcpay-sidecar/`, `internal/admin-bff/`, VPS `/opt/cachedeep/` API — **not** from Loopsii |
| Brand mark Deep stack | `volt/logo/*`, `volt/deep-stack-logo.js` — original mark overlaid on Loopsii mosaic |
| GTM `GTM-M3LJ8TJK` | CacheDeep’s container (keep; unrelated to Loopsii PostHog) |

---

## Must-scrub list (priority order)

### P0 — Analytics / telemetry (do first; already partially done)

1. **Remove** PostHog cookieless tracker from Layout JS entirely (not just `return;` + empty `phc_` / `Qs`). Prefer delete module or ship a Layout rebuild **without** Loopsii analytics.
2. Grep deploy tree + CDN for: `phc_`, `t.stabondar.com`, `posthog`, `stabondar`, `loopsii-demo-tour`, `data-loopsii`.
3. Confirm Network tab: **zero** requests to `t.stabondar.com` (and any other third-party except intentional GTM/CF/Turnstile).
4. Keep CacheDeep GTM (`GTM-M3LJ8TJK`) only if counsel OK; do not reintroduce Loopsii keys.
5. Purge Cloudflare cache for `/_astro/Layout*.js` and `/`.

### P1 — Must-replace visuals / sections / demo

1. **Delete from ship tree** (not CSS-hide): `.dashboard`, `.app-demo`, demo `_astro` chunks (`mount.*`, `tour.svelte.*`, `AppDemoMount.*`, `dev-dashboard.*`), `dashboard/*`, Loopsii `testimonials/*`, `folders/*` Loopsii SVGs, `lotties/logo*.json` if Loopsii-authored, `video/footer*.mp4` if from template.
2. Replace hero: new composition (typography, mosaic or photography, nav) that fails the “remove brand → still looks like Loopsii” test.
3. Replace pricing UI chrome if it still uses Loopsii paper/WebGL sheet; rebuild as CacheDeep console-adjacent design.
4. Strip `data-loopsii-*`, `label-loop`, `LOOP` asset names, FeatureIcon `data-icon` ids that encode Loopsii features.
5. Remove sample data strings listed in A6 from any remaining HTML/JSON.
6. Stop shipping `index.pristine.html` anywhere public; keep offline legal hold only if counsel wants archive.

### P2 — Redesign scope recommendation (differentiation)

**Minimum viable differentiation (ops):** New marketing homepage that does **not** load any Loopsii `_astro` home/demo bundles; console/docs/admin unchanged behind same domain.

**Recommended scope:**

1. **New landing** (single composition): CacheDeep brand, one Flash/API headline, one CTA to `/console/` or docs, honest pricing strip — **no** freelancer PM demo, no sticky Loopsii section stack.
2. **Shared design system** for docs/status/DeepSelect that does **not** import Loopsii FeatureIcon/Lottie/dashboard packs.
3. **Leave product surfaces** (`/console`, `/admin`, API) intact — they are the defensible original work.
4. **Provenance hygiene:** Rename/retire `frontend-template` as “loopsii-fork-archive”; build production from CacheDeep-owned sources only.
5. Do **not** rely on overlay `display:none` as a compliance strategy — crawlers and complainants read raw HTML/JS.

---

## Hosting / reply checklist (high-level, non-legal)

For counsel / ops — **not** a legal script:

1. **Acknowledge** Cloudflare abuse ticket `bae0fb704850c10b`; track deadlines in CF / Vercel dashboards.
2. **Vercel:** Already 451 — document; do not redeploy the same Astro export to Vercel.
3. **Cloudflare / cachedeep.com:** Keep site up only if counsel agrees **and** P0 analytics scrub is verified; otherwise temporary holding page may be safer than a still-derivative landing.
4. **Do not** counter-notice while live FE still serves identical assets + Loopsii JS — fix first, then counsel decides.
5. **Preserve evidence:** store forensics under `media/dmca/forensics/` (this research); avoid destroying logs that show the kill timestamp.
6. **Customer comms:** If homepage goes holding-page, keep `/console` + `api.cachedeep.com` availability messaging ready.
7. **Third parties:** Confirm no other mirrors (GitHub Pages, old Vercel aliases, screenshot hosts) still serving the fork.

Machine-actionable ship bullets: [`internal/dmca-scrub-checklist.md`](../internal/dmca-scrub-checklist.md).

---

## Screenshot / forensics index

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/dmca/`

| File | What it shows |
|------|----------------|
| `01-loopsii-hero.png` | Loopsii hero + mosaic + cookie banner |
| `02-loopsii-dashboard-demo.png` | Loopsii interactive demo (Maya / tour) |
| `02b-loopsii-tilted-stack-a.png` | Loopsii tilted stack |
| `02c-loopsii-tilted-stack-b.png` | Loopsii “Everything around your work” |
| `03-cachedeep-hero.png` | CacheDeep hero — same mosaic/grid system, relabeled |
| `03b-cachedeep-hero-with-promo-modal.png` | CacheDeep hero + promo modal |
| `04-cachedeep-pricing-section-where-demo-was.png` | Live CacheDeep: demo CSS-hidden; pricing visible |
| `05-cachedeep-posthog-network.png` | Derived evidence panel (kill state / no live PH requests) |
| `06-vercel-451-dmca.png` | Vercel DMCA notice for `volt-api-tan` |
| `forensics/loopsii-Layout.js` | Loopsii Layout with live PostHog key + `t.stabondar.com` |
| `forensics/cachedeep-Layout-prekill-or-cached.js` | CacheDeep Layout snapshot containing the same `phc_` key (session evidence) |
| `forensics/cachedeep-Layout-live-dmca136-kill.js` | Live kill: empty key, early `return;/* dmca136-kill */` |
| `forensics/asset-sha256.txt` | Identical asset hashes |
| `forensics/identical-assets/*` | Copied SVG samples |

---

## Store / VPS provenance map

| Location | Role |
|----------|------|
| `internal/frontend-template/` | Loopsii Astro static fork + CacheDeep volt overlays (fidelity source) |
| `internal/frontend-template/index.pristine.html` | Untouched Loopsii HTML archive |
| `internal/cachedeep-web/` | Next.js port / emit / `out/` ship tree |
| VPS `/opt/cachedeep/frontend-live` | Live Caddy mount (per prior ship notes) |
| `docs/nextjs-migrate.md` | Explicitly: “Loopsii/Astro static under frontend-template remains the fidelity source” |
| Prior scrub ships | `internal/api104-loopsii-midpage-scrub-ship.md`, plans `scrub_loopsii_midpages_*`, `homepage_announce_fix_*` — copy scrub only |

GitHub `Kylelau339/RuiC-pixel-explainer` was checked as a possible mirror; this research did not find the Loopsii PostHog key there (product repo ≠ landing fork). Landing IP risk is concentrated in the **Project store FE trees** and VPS frontend stamp.

---

## What “done” looks like for differentiation (acceptance)

- [ ] Live HTML/JS: zero `phc_`, `stabondar`, `loopsii`, `data-loopsii`, Loopsii demo proper nouns.
- [ ] Live Network: zero `t.stabondar.com`.
- [ ] No byte-identical Loopsii dashboard/highlight/testimonial/lottie assets on the public origin.
- [ ] Homepage does not load Loopsii `_astro` home/demo modules.
- [ ] Side-by-side screenshot with loopsii.com fails a reasonable “same site, different words” test.
- [ ] Counsel sign-off before any public legal reply.
