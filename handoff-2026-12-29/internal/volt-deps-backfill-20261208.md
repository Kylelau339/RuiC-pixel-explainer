---
cursor:
  subagentId: "bc-5470569b-a05d-5dbb-b088-2f71756084d2"
---

# Frontend volt deps backfill (2026-12-08)

**Goal:** Put missing Admin/console volt frontend deps into GitHub so a fresh clone can resolve `/admin` and console module imports.  
**Branch:** `cursor/volt-deps-backfill-84d2`  
**Base:** `main` @ `b09b3bf` (after #41 merge)  
**PR:** https://github.com/Kylelau339/RuiC-pixel-explainer/pull/42

**Source:** Project store mirror `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/`. VPS SSH `root@83.229.125.201` → Permission denied (publickey) — no fresh Live scrape; no Live write / redeploy.

**Evidence:** `internal/external-admin-audit-validate-20261208.md`, `internal/git-vs-live-completeness-20261208.md`.

## Files added (6)

| File | Why |
|------|-----|
| `site-announce.js` | imported by `admin.js`, `pricing-boot.js`, `console-app.js` |
| `site-announce.css` | linked from `admin/index.html`, `console.html` |
| `admin-live.js` | imported by `admin.js` (`payAdminFetch` / session helpers) |
| `currency.js` | imported by `finance-constants.js`, console modules |
| `overlay.css` | linked from `admin/index.html`, `console.html` |
| `overlay.js` | linked from `console.html` |

Store → repo md5 match for all six.

## Intentionally skipped

- No overwrite of already-tracked volt files (`admin.js`, `admin.css`, `finance-constants.js`, …)
- **No `admin.js` bug fixes** (wireTabs/wireFinance ordering, XSS, `tryHydrateFromBff`, usage race, PUT retry) — sibling worker owns those
- No Live redeploy
- Broader store-only landing/docs volt assets beyond these six

## Checks run

- Additive-only: 6 new files, 0 modified tracked files
- Secret scrub: no hardcoded API keys/tokens/secrets (session Bearer handling in `admin-live.js` is runtime-only)
- `node --check` syntax OK on the four `.js` files

## Bugbot / Security note

Bugbot NEUTRAL with 5 findings on pre-existing Live runtime code (`overlay.js` title rewrite / loader fallback; `currency.js` float rounding; `site-announce.js` cache split + promo `innerHTML`). Security SUCCESS with one MEDIUM comment (`announcement.link` href allowlist). Not fixed in this PR — additive backfill only (same stance as #41). Approval SUCCESS with non-blocking “human review” comment.

## Merge / tip

- Open PR count at start: **0** (#39/#40/#41 already merged)
- Final status: **MERGED** [#42](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/42) @ 2026-12-08 19:31 Asia/Hong_Kong
- Open PR count after merge: **1** (#43 sibling admin.js audit bugfixes — not this worker)
- `main` tip SHA: `a5f5fa42c95bf890d5ac83c04ae67c43557d7351`
