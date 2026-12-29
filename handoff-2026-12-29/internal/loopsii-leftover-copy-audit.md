---
cursor:
  subagentId: "bc-b92fa9ed-25ac-5228-a478-a8e911b05d3e"
---

# Loopsii / desktop-notes leftover copy audit

**Verdict: leftover template yes** — Loopsii/freelancer desktop-notes product copy still ships in homepage HTML (source + built + live), mostly inside CSS-hidden sections. Visible CacheDeep mid/hero/pricing are mostly clean; HTML source and i18n/`_astro` demos still carry leftovers.

## Visibility model

Live + store `overlay.css` hides:

`.distraction, .app-demo, .dashboard, .folders, .testimonials, .roadmap, .faq, .outro, .highlights, .features, .stack`

So leftover strings below are **in the homepage DOM / HTML response**, but **not painted** when overlay CSS loads. They remain crawlable/view-source and can flash if CSS fails.

Checked live: `https://cachedeep.com/` (2026-11-18) still contains these strings; `/volt/overlay.css?v=api83-sq-01` still has the hide block; `/volt/dictionaries.js` still has `why.sub`.

## Phrase → files → render status

### `Everything around your work, handled`

| Path | Notes |
|------|--------|
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/index.html` (~L34) | `.highlights` heading |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/index.pristine.html` (~L11) | raw Loopsii |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/lib/generated/home.json` (`bodyHtml`) | ported body |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/out/out/index.html` (~L33) + `index.txt` / `__next.*.txt` | built |
| **Live** `https://cachedeep.com/` | present in HTML |

**Rendered?** No (CSS-hidden `.highlights`). Still in live HTML.

### `Your API spend shouldn’t need a second spreadsheet`

| Path | Line / role |
|------|-------------|
| `.../frontend-template/index.html` | `.stack_title` in `.stack` |
| `.../frontend-template/volt/dictionaries.js` | L50 `"why.sub"` (en); L350 zh-Hant `API 花費不該再靠第二份試算表`; L654 zh-Hans `API 花费不该再靠第二份电子表格` |
| `.../frontend-template/volt/patch-in-place.mjs` | L76 replacement *to* this string from Loopsii “Your workflow shouldn’t cost this much” |
| Same trio under `cachedeep-web/public/volt/` and `cachedeep-web/out/out/volt/` | shipped copies |
| `home.json` + `out/out/index.html` | embedded in body |
| Live homepage HTML + live `dictionaries.js` | yes |

**Rendered?** Stack heading: no (`.stack` hidden). `why.sub` is dictionary-only today (no `data-i18n="why.sub"` on live HTML), so i18n does not re-inject it into visible nodes — but the hardcoded `.stack_title` text remains in HTML.

### `Hold fn` / Mac dictation

Exact live/source body text:

> Hold fn and dictate emails, briefs, and prompts in any app on your Mac, minus the ums and uhs.

| Path | Notes |
|------|--------|
| `frontend-template/index.html` | `.highlights` card “Talk instead of typing” |
| `index.pristine.html` | same + FAQ “Yes. In Loopsii for Mac, hold fn…” |
| `patch-in-place.mjs` L243 | regex stripping residual “CacheDeep for Mac, hold fn…” FAQ answers |
| `home.json` / `out/out/index.html` / **live HTML** | yes |

**Rendered?** No (`.highlights` hidden). “Mac voice input” / “voice input” as exact phrases: **not found**.

### Loom / Bonsai / Toggl

Still in patched `.stack` competitor grid (`data-app="loom|bonsai|toggl"`, swap labels, link ids):

- `frontend-template/index.html`, `index.pristine.html`
- `cachedeep-web/lib/generated/home.json`
- `cachedeep-web/out/out/index.html` (+ Next txt siblings)
- **Live homepage HTML**

Partial relabel only (e.g. Loom role → “Request logs”, Toggl → “Token usage”); brand names remain.

**Rendered?** No (`.stack` hidden).

### `not a second spreadsheet` (rebranded but template-flavored)

- Features card: `Docs, pricing, and console answers in one place—not a second spreadsheet.` (`.features`, hidden)
- Testimonials quote(s): `…billing review takes minutes—not a second spreadsheet.` (`.testimonials`, hidden)
- Present in template `index.html`, `home.json`, built `out/`, **and live HTML**

### `Ask Loopsii`

| Location | Status |
|----------|--------|
| `index.pristine.html` | full Loopsii |
| Patched `index.html` / live | rewritten to `Ask CacheDeep` in features |
| `_astro/mount.BHNI6_ha.js`, `tour.svelte.CBso2Ywb.js` (template + `public/` + `out/out/`) | still hardcodes aria-labels / UI “Ask Loopsii” |
| `patch-in-place.mjs` L54 | find/replace source string |

**Rendered?** Demo UI sits under `.app-demo` (hidden). Bundled JS still contains the string.

### `Heard from the early ones.`

Only in pristine + as patch source (`patch-in-place.mjs` L98 → “Notes from early API users.”). Patched/built/live use the API rewrite (still inside hidden `.testimonials`).

### `subscription` / `desktop-notes` / `desktop notes` / `Mac voice` / `voice input`

**No matches** in frontend-template / cachedeep-web trees for those exact phrases.

### Other Loopsii residue (supporting)

- `index.pristine.html`: full freelancers / Mac / invoices / Start Timer / all-in-one app copy (source of truth for patch).
- `patch-in-place.mjs` (template + public + out): large from→to table still *names* Loopsii Mac, invoices, time tracking, freelancers (build tool, not rendered).
- `_astro/*` demo: `Start Timer`, Loopsii tour strings (hidden `.app-demo`).

## Source vs built vs live

| Layer | Leftover present? |
|-------|-------------------|
| Source template HTML (`frontend-template/index.html`) | Yes |
| Pristine Loopsii (`index.pristine.html`) | Yes (full original) |
| i18n (`volt/dictionaries.js` ×3 copies) | Yes (`why.sub` spreadsheet metaphor) |
| Built Next export (`cachedeep-web/out/out/`) | Yes (HTML + volt + `_astro`) |
| Generated `lib/generated/home.json` | Yes |
| Live `https://cachedeep.com/` HTML | **Yes** |
| Visually painted homepage (w/ overlay.css) | **Mostly no** for these leftovers |

## Short verdict

**Leftover template: yes.** Spreadsheet / “everything around your work” / Hold-fn Mac dictation / Loom·Bonsai·Toggl stack copy are still embedded in homepage HTML end-to-end (including live), plus `why.sub` in dictionaries. They live in unused/CSS-hidden Loopsii sections, not in the injected CacheDeep mid/hero that users normally see — but they are not purged from the document or live response.
