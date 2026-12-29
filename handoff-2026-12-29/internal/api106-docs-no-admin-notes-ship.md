---
cursor:
  subagentId: "bc-eff09bdd-37ce-5b5d-a4fd-83bb6e42d744"
---

# Ship: API-106 — scrub Admin notes from public docs

Updated: 2026-11-18 (UTC) · **COMPLETE**

## Goal

Public docs / console customer copy must never show Admin、管理員備註、or「控制台／Admin」ops voice. Keep useful cache-hit tips for customers only.

## Before → after

| Surface | Before | After |
|---------|--------|-------|
| `docs.cache.raise.lead` (zh-Hant) | `…控制台／Admin 顯示同一公式…` | `…控制台顯示同一公式…` |
| `docs.cache.raise.lead` (en) | `Console and Admin use the same formula…` | `The console shows the same formula…` |
| `docs.cache.raise.lead` (zh-Hans) | `…控制台／Admin 显示同一公式…` | `…控制台显示同一公式…` |
| `docs.cache.hook` (all langs) | New API `CacheRatio[…]` billing-hook ops note | Customer promo copy: hit free while promo on; restores listed rate when off |
| Console invite blurb (`console-auth.js`) | `（由 Admin 擇一）` | `（活動擇一發放）` |
| Orders method label | `管理員儲值` | `人工儲值` |

Admin UI (`admin.html` / `volt/admin.js`) still has CacheRatio / 管理員 gate copy — intentional, not public.

## Live

| Item | Value |
|------|-------|
| **Rebase stamp (complete, for API-104)** | **`frontend-next-20261118-052746-api106docs`** (223 files; `index.html` verified before use) |
| Live symlink | still **`frontend-next-20261118-052440-api104scrub3`** — content overlaid from api106 (no flip to empty dir) |
| Marker | `cachedeep-web next-export … api106-docs-no-admin` |
| Caddy | **`caddy reload` only** (no `--force-recreate`) |
| CF purge | zone `ed36135ee4a3f99f9b86459dde0d0558` — `/docs` + `/volt/` files + prefixes |
| Incident | Earlier `…-052333-api106docs` was emptied by race rsync; sibling restored scrub3; this ship rebuilt a full tree and overlaid scrub3 in place |

## Proof

| Check | Result |
|-------|--------|
| Live `#cache-raise` text | `控制台顯示同一公式` — **no** Admin |
| Grep live stamp public HTML/JS | no `控制台／Admin` / `Console and Admin` / `管理員備註` / `由 Admin` outside `/admin/` |
| Screenshot | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/cache-hit-tips-no-admin.png` |

## Source

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/docs.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/dictionaries.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-auth.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- Ported via `internal/cachedeep-web` (`public/volt/`, `lib/generated/docs.json`)

## Out of scope

No GitHub PR (store → VPS only). Admin dashboard ops notes unchanged.
