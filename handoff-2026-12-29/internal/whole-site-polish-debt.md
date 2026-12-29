---
cursor:
  subagentId: "bc-efc10514-f091-50e0-9971-3f90b7f81ec6"
---

# CacheDeep whole-site polish debt — 8 ranked fixes

Evidence: live `cachedeep.com` (2026-11-22), `internal/frontend-template/` + `internal/cachedeep-web/`, ship notes API-104/112/123/126, `docs/website-i18n-finish.md`, `docs/seo-geo-plan.md`.

| Rank | Area | Fix | Why |
|------|------|-----|-----|
| **1** | Perf / motion | **Landing critical path:** defer/disable WebGL paper+fluid until after first paint; prefer native scroll (Lenis as enhancement only); drop ship of tweakpane/lil-gui/webgpu from prod graph; lazy `video/` (~5MB). | `out/index.html` ~362KB; `_astro/mount` ~540KB; Lenis+`cd-force-scroll` still needs `cd-native-scroll` fallback (API-104). Main-thread + LCP tax. |
| **2** | Console bugs | **Hard-stabilize console paint:** kill re-entrant `paintLive`/credits hydrate loops; keep flash/status next to action (not `#stubMsg` only); audit session refresh races after API-123. | `console-app.js` ~139KB monolith; prior flash/redeem/usage-empty incidents (API-92/108/112). Highest daily UX pain. |
| **3** | i18n / SEO | **Finish site-wide i18n (API-132):** wire home (today ~3 `data-i18n`), docs/auth/console/status; persist locale; reserve widths (no CLS). Extend sitemap hreflang to `zh-Hans` + `en`. | Kyle: unfinished. Sitemap currently zh-Hant + x-default only. |
| **4** | Design fidelity | **Pricing canvas SSOT:** keep amount/period layout in `paper.*.js` painter; always `refreshPricingPaper` after plan stamp / locale / toggle; never CSS-only under `.pricing.is-gl`. | Visible card is GL texture; DOM opacity 0 — classic overlap debt (`pricing-amount-1m-overlap-root-cause.md`). |
| **5** | Design fidelity | **Finish Loopsii scrub:** replace dashboard invoice/paid/overdue glyphs + `$N/yr` stack contracts with API-key/usage chrome; scrub EN islands (`Notes from early…`, leftover `Loopsii`); keep layout. | Live home still refs `invoice-*.svg`, notion/loom `data-app`, `$…/yr`. API-104 scrub incomplete. |
| **6** | SEO | **Index ops closure:** Kyle GSC verify + submit `sitemap.xml`; Cloudflare **www→apex 301**; keep `/admin` Disallow. | API-126 shipped markup; www still 200 (duplicate host); GSC not agent-doable. |
| **7** | Motion | **Loader ↔ scroll ↔ reduced-motion contract:** one handshake (release loader → start Lenis *or* native); honor `prefers-reduced-motion` by skipping GL/paper/lottie heavy paths; align Deep-stack logo intro/loop/outro. | Overlay timeout path + hybrid Lottie/Deep mark; reduced-motion CSS partial vs GL. |
| **8** | Perf / hygiene | **Port pipeline hygiene:** single stamp sync (template → emit → `frontend-live`); cache-bust map; strip dead `_astro` debug modules from deploy tree; optional CF cache for hashed `_astro/*`. | Stamp overlay race history (API-106); dual trees (`frontend-template` / `cachedeep-web`) drift. |

## Non-goals (this list)

Extension DeepSelect polish (separate loop). Admin ops UI. Eco as public model. Price/`group_ratio` changes.
