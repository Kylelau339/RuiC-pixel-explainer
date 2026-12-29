---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Deep stack logo + Kyle polish (local ship notes)

## Owned tasks

- **API-7** Animate and ship Deep stack logo
- **API-5** Complete and deploy CacheDeep frontend (loader / native nav / trim)

## Logo (B Deep stack)

Sources copied into template:

- `internal/frontend-template/volt/logo/b1-deep-stack.svg`
- `internal/frontend-template/volt/logo/b2-deep-stack-wordmark.svg`

Motion module: `volt/deep-stack-logo.js` + CSS phases on `.cd-stack`:

| Phase | Behavior |
|-------|----------|
| **intro** | Plates rise+settle bottom→top (lime → mid → top); dots fade in |
| **loop** | Lime plate soft breathe; hit-dots calm blink/pulse |
| **outro** | Plates collapse/fade; loader chip fades before main reveal |

Wiring:

- **Loader** — large mark + CacheDeep text on white chip (lime plate readable on `bg-main`); intro→loop on boot; outro inside `forceReleaseLoader` before hide
- **Nav / docs / console** — mark + word (`cd-brand`); nav mark settles to loop after release

## Kyle polish (same pass)

1. Loader→main: single hero chip; corner labels hidden until `cd-loader-released`; `nav_slide` transform reset (was y≈−55)
2. Lang / theme / Docs as native `.nav_link` siblings (`gap-20`); no floating pill
3. Page trimmed to hero + pricing + waitlist CTA (mid sections cut / CSS-hidden leftovers)

## Local verify (`:5180`)

- Loader phases: intro at ~400ms, loop by ~1.2s, released ~2.8s
- Overlaps title↔labels: **0**
- Nav links gap 15px; Pricing/Docs/Console · 繁/简/EN · theme
- `scrollH` ≈ 2548; sections: hero, pricing, waitlist

Screenshots under `/cursor/stores/self/media/frontend/` (`logo-loader-*`, `logo-nav`, `nav-full`, `lang-control`, `scroll-top`, `pricing`, `theme-dark`).

## Deploy

- **dpl:** `dpl_FBYMGDhKh7H4jb1UeWdMhHNB4bgw` (READY) — supersedes `dpl_Bjj9WJiRk671NkHAxb5ciEEvj8Bi`
- **URL:** https://volt-api-tan.vercel.app/
- Detail: `/cursor/stores/self/internal/deep-stack-deploy.md` (from [Upload files and deploy](bc-d41a47b6-8349-5c6d-97da-d34c1283ce96))
