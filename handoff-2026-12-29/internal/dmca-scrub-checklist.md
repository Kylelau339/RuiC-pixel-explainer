---
cursor:
  subagentId: "bc-69b916d3-5329-5b26-8674-c909923c5ba8"
---

# DMCA scrub checklist — machine-actionable (ship worker)

Parent research: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/dmca-loopsii-research.md`  
Abuse ID: `bae0fb704850c10b` · Task API-137 → ship follow-on  
Not legal advice. Execute in order. Do **not** redeploy Loopsii Astro export to Vercel.

Trees:

- Template: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/`
- Next emit: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/`
- Live: VPS `/opt/cachedeep/frontend-live` (Caddy `/srv` mount — sync in-place; see API-104 notes)

**API-138 progress (2026-11-23):** Live stamp `frontend-next-20261123-dmca138-scrub`. Layout hard-delete marker `dmca138-analytics-removed`. Ship note `internal/api138-dmca-scrub-ship.md`. Caddy **force-recreate** required after symlink flip.

---

## P0 — Analytics kill (verify / finish)

- [x] Confirm live Layout has **no** `phc_` substring (empty string is not enough long-term — delete tracker function).
- [x] Confirm live Layout has **no** `t.stabondar.com`.
- [x] Confirm live Layout has **no** callable PostHog path (prefer full removal over `return;/* dmca136-kill */`).
- [x] Grep both trees + live stamp:
  ```bash
  rg -n 'phc_|t\.stabondar\.com|posthog|stabondar|loopsii-demo-tour|data-loopsii' \
    internal/frontend-template internal/cachedeep-web \
    --glob '!**/node_modules/**'
  ```
- [x] Browser Network on `https://cachedeep.com/`: zero requests to `t.stabondar.com`.
- [x] Keep `GTM-M3LJ8TJK` only (CacheDeep GTM). Do not add Loopsii analytics.
- [x] Cloudflare purge: `/`, `/_astro/*`, especially `Layout.astro_astro_type_script_index_0_lang.CYij4Z1e.js*`.
- [x] Marker: bump beyond `dmca136-analytics-kill-01` when hard-deleting tracker (e.g. `dmca137-layout-strip`).

**Known bad constants (must never reappear):**

- `phc_qUUbDRGSfjDaj6cEm3aTRPWBAHQUNBsfUXKcfhqcM3e8`
- `https://t.stabondar.com`
- `https://t.stabondar.com/i/v0/e/`

---

## P1 — Remove Loopsii demo / assets from ship tree

### Delete or stop shipping (public `out/` + VPS stamp)

- [x] `_astro/mount.*.js`
- [x] `_astro/tour.svelte.*.js`
- [x] `_astro/AppDemoMount.*.js`
- [x] `_astro/dev-dashboard.*.js`
- [x] `_astro/Testimonials.*.js` / `dev-testimonials.*.js` (if unused)
- [x] `dashboard/**` (all Loopsii demo SVGs including `label-loop.svg`, `invoice-paper.svg`, glyphs)
- [x] `testimonials/**` (Isabel/Marina/Anna/Andres/Nika webps)
- [x] `folders/**` Loopsii folder SVGs
- [x] `lotties/logo.json` `logo-left.json` `logo-right.json` `logo-loop.json` if Loopsii-authored
- [x] `video/footer.mp4` `video/footer-dual.mp4` if from template
- [x] `highlights/**` Loopsii illustration pack (replace if hero still needs marks — use new art)

### HTML surgery (`index.html` → emit → `out/index.html`)

- [x] Remove DOM for: `.dashboard`, `.app-demo`, `.distraction` (if unused), `.stack`, `.highlights`, `.folders`, `.features` Loopsii cards, `#testimonials`, Loopsii `.roadmap` shell if still present.
- [x] Remove attributes: `data-loopsii-price`, any `data-loopsii-*`.
- [x] Remove leftover sample strings: `Kestrel`, `Jul 2, 2026`, `Hight`, `Month income`, `7,100`, `Anna · Kickoff`, `Brand guidelines`, `CMS / hosting access`, `1 hour 6 min`, `Homepage v2`, `Northwind` / `p-northwind`, `Maya` demo names if present.
- [x] Do **not** “fix” by only editing `overlay.css` `display:none` — delete nodes.

### Patch scripts

- [x] `volt/patch-in-place.mjs`: stop rewriting to `data-loopsii-price`; delete Loopsii compatibility shims.
- [x] `home.*.js` Stack `initOffer()`: remove dependency on `[data-loopsii-price]` or stop shipping `home.*` with landing.
- [x] `DESIGN-MANIFEST.json` / `DESIGN-HANDOFF.md`: mark Loopsii assets as non-ship.

### Archive only (never public)

- [x] Keep `index.pristine.html` offline for counsel if needed; ensure not under Caddy root.
- [x] Do not publish `/opt/cachedeep/**/index.pristine.html`.

---

## P2 — Visual differentiation (landing)

- [x] New hero: brand-first CacheDeep; new type and/or mosaic; **no** Loopsii geometric pack reuse.
- [x] New cookie banner component (do not keep identical Loopsii pill copy/layout).
- [x] Pricing: CacheDeep-owned UI (table or console-like); drop Loopsii WebGL paper if still linked.
- [x] Nav/footer: CacheDeep-only links (`/docs` `/console` `/status` `/deepselect`); no Loopsii section anchors.
- [x] Fonts: if Saans/Caveat came only via Loopsii pack, replace or re-license cleanly; document source.
- [x] Side-by-side acceptance: screenshot vs loopsii.com → store under `media/dmca/post-scrub/`.

---

## P3 — Surfaces to leave alone (unless they import Loopsii assets)

- [x] `/console/` — product UI (verify no Loopsii `_astro` demo imports).
- [x] `/admin/` — admin UI.
- [x] `/docs/` `/status/` `/deepselect/` `/privacy/` `/terms/` — content OK; restyle only if they pull Loopsii CSS/icons.
- [x] Sidecar / New API / routing proxy — out of scope for DMCA FE scrub.
- [x] Do not touch `GTM-M3LJ8TJK` install except if counsel says pause all analytics.

---

## Deploy / verify commands (sketch)

```bash
# After editing template + emit/export:
# 1) Build/emit cachedeep-web out/
# 2) Sync into mounted live stamp (not symlink-only):
#    rsync -a --delete out/ /opt/cachedeep/frontend-live/
# 3) caddy reload
# 4) CF purge

curl -sL https://cachedeep.com/ | rg -n 'phc_|stabondar|data-loopsii|Kestrel|loopsii' && echo FAIL || echo HTML_CLEAN
curl -sL https://cachedeep.com/_astro/Layout.astro_astro_type_script_index_0_lang.CYij4Z1e.js \
  | rg -n 'phc_|stabondar|posthog' && echo FAIL || echo LAYOUT_CLEAN
curl -sI https://volt-api-tan.vercel.app/ | rg -n '451|DMCA'
```

- [x] Ship note: `internal/api138-dmca-scrub-ship.md` (API-138) with stamp name, purge id, grep proof, screenshot paths.
- [ ] Update research doc checkbox section when acceptance met.

---

## Do-not-do

- [x] Do not redeploy `frontend-template` / `volt-api-tan` to Vercel.
- [x] Do not counter-notice while identical assets/JS remain public.
- [x] Do not “rebrand” by search-replace Loopsii → CacheDeep inside `_astro` demo bundles and ship them.
- [x] Do not leave `phc_` key in comments or empty-string constants that can be restored.
- [x] Do not delete complainant evidence under `media/dmca/forensics/` — preserve.
