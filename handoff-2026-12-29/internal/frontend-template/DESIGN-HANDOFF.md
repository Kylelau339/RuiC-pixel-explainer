<!-- dmca138: Loopsii assets NON-SHIP — archive/offline only -->
# 6d72b89c-9e76-4862-88cd-e3c3511131c6 implementation handoff

This archive is the source of truth for turning the design into production code. Start from `index.html`, then preserve the visual system, responsive behavior, and interactions found in the exported files.

## Implementation target
- Build production UI from the exported design, not a loose reinterpretation.
- Preserve typography scale, spacing rhythm, color tokens, border radii, shadows, motion timing, and component states.
- Replace static placeholders only when the target app has real data or functional equivalents.
- Keep generated product UI free of OpenDesign chrome, preview labels, or design-process annotations.
- Treat this handoff as a visual contract: if implementation choices conflict, match the exported pixels and behavior first, then refactor internals.

## Source map
- Primary entry: `index.html`
- HTML screens detected: 1
- Stylesheets detected: 0
- Script/component files detected: 61
- Supporting assets detected: 68

## Responsive contract
Validate the implementation across this 2025–2026 viewport matrix:
- Mobile compact: 360×800
- Mobile standard: 390×844
- Mobile large: 430×932
- Foldable / small tablet: 600×960
- Tablet portrait: 820×1180
- Tablet landscape: 1024×768
- Laptop: 1366×768
- Desktop: 1440×900
- Wide desktop: 1920×1080

For responsive web exports, treat these as a modern breakpoint system for one adaptive web experience, not three fixed screenshots. Do not split responsive web into unrelated native app screens unless the project explicitly includes native targets. Use semantic layout thresholds, fluid `clamp()` type/spacing, and container queries where component width matters more than viewport width. Preserve any CSS media queries, container queries, fluid `clamp()` scales, and layout changes already present in the exported files.

## Design fidelity contract
- Extract reusable tokens before writing components: background, surface, foreground, muted text, border, accent, radius, shadow, spacing, type scale, and motion duration/easing.
- Map product screens, in-app modules/components, optional landing page, and optional OS widget surfaces before coding. Keep these surfaces separate in the target architecture.
- Match layout geometry: max-widths, gutters, grid columns, card proportions, sticky/fixed elements, and viewport-specific navigation.
- Preserve real copy, labels, and data shown in the export. Do not replace specific text with generic marketing filler.
- Preserve interactive affordances: hover, focus, pressed, disabled, loading, validation, copy/share, tab/accordion, modal/sheet, and keyboard states where present.
- Preserve accessibility semantics when converting: headings stay hierarchical, controls remain buttons/links/inputs, focus states stay visible.
- Do not keep prototype-only annotations, frame labels, or OpenDesign chrome in the production UI.

## CJX-ready UX contract
- Use `DESIGN-MANIFEST.json` as the machine-readable map for screens, app modules, OS widgets, landing pages, tokens, interactions, and viewport checks.
- Screen-file-first: when multiple user-facing surfaces exist, implement each HTML screen as its own route/file. Treat `index.html` as a launcher/overview when the manifest marks it that way, not as a combined final UI.
- If `landing.html`, app screens, platform screens, or OS widget files exist, preserve those boundaries in the target app instead of merging them into one page.
- A single self-contained `index.html` is acceptable only when the export truly contains one user-facing screen and its CSS/JS are structured enough to extract tokens, components, states, and behavior.
- If separate `css/` or `js/` files exist, treat them as source of truth for token/component/interactions before porting to React, Vue, SwiftUI, Compose, or another target stack.
- In-app modules/components are product UI blocks inside the app. OS widgets are home-screen/lock-screen/quick-access surfaces outside the app. Do not merge those concepts.

## Color and brand contract
- Use the exported design tokens and product/domain context as the color source of truth.
- Do not introduce warm beige / cream / peach / pink / orange-brown background washes unless they are already explicit brand/reference colors in the export.
- No obvious token stylesheet was detected; sample colors from the entry file and convert them into named tokens before coding.

## Implementation sequence for AI coding tools
1. Open `index.html` and `DESIGN-MANIFEST.json`; identify every screen file, launcher/overview file, app module, and interaction before coding.
2. If multiple HTML screens exist, map them to separate routes/surfaces first; do not merge `landing.html`, product app screens, platform screens, or OS widgets into one route.
3. Extract a token table from CSS/root styles and inline styles before building framework components.
4. Build product screens and domain-specific in-app modules from largest layout regions down to controls; avoid starting with isolated atoms that lose spatial intent.
5. Port responsive behavior across the modern viewport matrix and test each semantic breakpoint before cleanup.
6. Port interactions and states, then replace static placeholders only with real app data or functional equivalents.
7. Keep optional landing page and OS widget surfaces as separate surfaces if present.
8. Compare final screenshots against the export at 360×800, 390×844, 430×932, 820×1180, 1024×768, 1366×768, 1440×900, and 1920×1080 before declaring done.

## Entry points
- `index.html`

## Styles
- None detected

## Scripts/components
- `_astro/Accordion.BxPQyzN9.js`
- `_astro/all.PsIJz-JD.js`
- `_astro/AppDemoMount.DaqPm2Hs.js`
- `_astro/BlurImage.ByJwe9m-.js`
- `_astro/Button.Bmv-e2uY.js`
- `_astro/Camera.C3KXNr7C.js`
- `_astro/client.-4qFUABx.js`
- `_astro/Clock.DzdGTgAt.js`
- `_astro/Color.xVu7ktDx.js`
- `_astro/Cookies.F4ni2Kh7.js`
- `_astro/Counter.XxkEbPYP.js`
- `_astro/CustomEase.UF-dgUOG.js`
- `_astro/Debug.CP0S1b1p.js`
- `_astro/dev-dashboard.DztS0x4c.js`
- `_astro/dev-emoji.Wo8dWZ5h.js`
- `_astro/dev-footer.BVRFXZsi.js`
- `_astro/dev-grid.Y1yD-nlp.js`
- `_astro/dev-paper.BFHUsqsD.js`
- `_astro/dev-testimonials.DQX369Hq.js`
- `_astro/DrawSVGPlugin.Cwzmn1Lk.js`
- `_astro/FeatureIcon.C_qNrOo4.js`
- `_astro/fireworks.P37sEOjJ.js`
- `_astro/fluid.C0xjZOXr.js`
- `_astro/footer.MW6JWMPH.js`
- `_astro/fragment.DNjB-t19.js`
- `_astro/GL.Cas6IIyn.js`
- `_astro/grid.l1kqvQ-y.js`
- `_astro/GridBackground.DHglGhcd.js`
- `_astro/gsap.C3M4CBdQ.js`
- `_astro/hero-shapes.D3gjRbc3.js`
- `_astro/home.wchYPtRT.js`
- `_astro/Layout.astro_astro_type_script_index_0_lang.CYij4Z1e.js`
- `_astro/lil-gui.esm.dNDXYGhj.js`
- `_astro/lottie_light.min.SnzvVImU.js`
- `_astro/ModuleLoader.DqiG6bbt.js`
- `_astro/mount.BHNI6_ha.js`
- `_astro/Nav.6b5Gg35W.js`
- `_astro/NavMorph.Bj3K7fXW.js`
- `_astro/paper.BdJHLWxu.js`
- `_astro/ParallaxImage.Cqv3VStJ.js`
- `_astro/Plane.CXPNF1Te.js`
- `_astro/Pricing.x4rc6tP3.js`
- `_astro/Renderer.HD3ID7m7.js`
- `_astro/RenderTarget.CgxThfbt.js`
- `_astro/rolldown-runtime.XKyaHtl9.js`
- `_astro/Scroll.DBS6sgFT.js`
- `_astro/Sizes.B6Lx_ecQ.js`
- `_astro/spawn.DJsSsSXe.js`
- `_astro/Testimonials.DKwP3Tol.js`
- `_astro/Time.BkeOW0zQ.js`
- `_astro/Title.DxIypdUW.js`
- `_astro/touchScroll.CMLzDej2.js`
- `_astro/tour.svelte.CBso2Ywb.js`
- `_astro/Triangle.CJObBFvm.js`
- `_astro/tweakpane.CejtfnN4.js`
- `_astro/Vec2.Cn17CgjE.js`
- `_astro/webgl.Hw2TQnqQ.js`
- `_astro/webgpu.WTZMSXJQ.js`
- `_astro/WeightHover.X7qVT118.js`
- `_astro/World.DTKs8dpt.js`
- `_astro/yieldToMain.BqadWnoQ.js`

## Assets and supporting files
- `_astro/fonts/181a29443484632f.woff2`
- `_astro/fonts/5be90ff5e9e1a62d.woff2`
- `_astro/fonts/f1306f12b629075b.woff2`
- `_astro/fonts/fd3499837a53ca88.woff2`
- `api/geo`
- `api/users-count`
- `apple-touch-icon.png`
- `assets/img/cover.webp`
- `assets/img/photo-1.webp`
- `assets/img/photo-2.webp`
- `dashboard/check-off-2.svg`
- `dashboard/check-off.svg`
- `dashboard/check-on.svg`
- `dashboard/glyph-awaiting.svg`
- `dashboard/glyph-folder.svg`
- `dashboard/glyph-overdue.svg`
- `dashboard/glyph-paid.svg`
- `dashboard/glyph-upload-2.svg`
- `dashboard/glyph-upload.svg`
- `dashboard/icon-blocks.svg`
- `dashboard/icon-chevrons-left.svg`
- `dashboard/icon-clock.svg`
- `dashboard/icon-home.svg`
- `dashboard/icon-play.svg`
- `dashboard/icon-plus.svg`
- `dashboard/icon-search.svg`
- `dashboard/icon-timer.svg`
- `dashboard/icon-users.svg`
- `dashboard/invoice-paper.svg`
- `dashboard/label-loop.svg`
- `dashboard/logo-mark.svg`
- `dashboard/play-glyph.svg`
- `dashboard/tab-divider.svg`
- `dashboard/tab-underline.svg`
- `dashboard/timer-circle.svg`
- `favicon.ico`
- `favicon.svg`
- `folders/folder-196.svg`
- `folders/folder-204.svg`
- `folders/folder-205.svg`
- `folders/folder-206.svg`
- `folders/folder-207.svg`
- `folders/folder-208.svg`
- `folders/folder-209.svg`
- `highlights/cursor-arrow.svg`
- `highlights/cursor-hand.svg`
- `highlights/hatch.svg`
- `highlights/icon-gear-ask.svg`
- `highlights/icon-gear-search.svg`
- `highlights/icon-message.svg`
- `highlights/icon-mic.svg`
- `highlights/icon-pencil.svg`
- `highlights/icon-spark.svg`
- `highlights/line-dash-h.svg`
- `highlights/line-dash-v.svg`
- `highlights/line-today.svg`
- `image.png`
- `lotties/logo-left.json`
- `lotties/logo-loop.json`
- `lotties/logo-right.json`
- `lotties/logo.json`
- `testimonials/andres.webp`
- `testimonials/anna.webp`
- `testimonials/isabel.webp`
- `testimonials/marina.webp`
- `testimonials/nika.webp`
- `video/footer-dual.mp4`
- `video/footer.mp4`

## Coding checklist for AI tools
1. Inspect `index.html` and `DESIGN-MANIFEST.json` first and identify reusable components before coding.
2. Implement each user-facing screen file as its own route/surface; keep launcher, landing, app, platform, and OS widget files separate.
3. Extract design tokens into the target stack: colors, type scale, spacing, radius, shadows, and motion.
4. Implement layout with real 2025–2026 responsive breakpoints, fluid type/spacing, and container-query-aware component behavior; test with no horizontal overflow.
5. Preserve interactive controls, hover/focus/pressed states, form behavior, validation, and copy actions where present.
6. Implement domain-specific in-app modules with real states; do not flatten them into generic cards.
7. Keep landing page, product screens, and OS widget/quick-access surfaces separate when present.
8. Confirm the production result visually matches the exported design before refactoring internals.
9. Reject implementation shortcuts that flatten the design into generic cards, generic gradients, placeholder stats, or framework-default typography.
10. If a detail is ambiguous, keep the exported HTML/CSS/JS behavior rather than inventing a new pattern.
