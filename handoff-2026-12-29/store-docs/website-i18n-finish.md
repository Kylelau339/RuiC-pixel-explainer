# Finish CacheDeep website i18n (API-132)

Kyle: whole website i18n not finished.

## Scope

Complete i18n across live site surfaces under `internal/cachedeep-web/` (and any volt/console/admin public strings that ship with FE):

- Landing (home, pricing, features, footer, announce)
- Docs
- Auth (login/signup/forgot)
- Customer console
- Status (if public)
- DeepSelect extension marketing mentions if any on site

Languages: **简体中文 / 繁體中文 / English** at minimum (match product prefs: public Chinese is 書面語). Language switcher must work site-wide and persist.

## Method

1. Audit current i18n: what’s wired vs hardcoded.
2. Finish missing keys/pages; no leftover zh-only or en-only islands on primary flows.
3. Deploy to VPS frontend-live (same stamp process as prior FE ships).
4. Proof screenshots: home + docs + console in each locale (or switcher demo).
5. Ship note `internal/api132-website-i18n-ship.md`.

## Out of scope

- Admin-only ops UI (unless already public)
- Extension popup (separate DeepSelect work)
