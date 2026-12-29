---
cursor:
  subagentId: "bc-2318f7c3-5cd2-5d73-9043-1984345e4378"
---

# CacheDeep Admin dashboard — handoff

## Outcome

All seven todos implemented as **Phase 1 mock** in the Project store. No Vercel deploy (prefs: verify first; no linked git repo on this run). No PR — workspace has no `repoUrl`.

## Confirmed paths

| Deliverable | Path |
|-------------|------|
| Durable plan | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/admin-dashboard-plan.md` |
| OpenAPI | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/admin-openapi.yaml` |
| Roadmap (Admin Now/Next) | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/roadmap.md` |
| Admin UI | `.../internal/frontend-template/admin.html` |
| Admin CSS/JS | `.../volt/admin.css`, `.../volt/admin.js` |
| Pricing mock + feed | `.../volt/pricing.json`, `pricing-feed.js`, `pricing-boot.js` |
| Admin BFF | `.../internal/admin-bff/` |
| Failover sidecar | `.../internal/admin-bff/sidecar/` |
| Notify skill | `.../skills/cachedeep-notify/SKILL.md` |
| Inbox badge (opt-in) | `.../volt/inbox-badge.js` (**not** wired into `console.html`) |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/admin-ops-shell.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/admin-pricing-feed.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/pricing-feed-json.png`

## Mock vs needs VPS

| Area | Status |
|------|--------|
| Public pricing feed | Mock JSON + BFF; FE last-known fallback |
| Admin ops / campaigns / notify / redeem UI | Mock client + BFF |
| New API redemption/users/models | Interface in `lib/newapi.js`; **live needs VPS** |
| Vault encrypt | Stub seal (not prod crypto); masked to FE |
| Failover sidecar | Sketch only; needs VPS + real upstreams |
| Announcements / invites | Shared stubs for customer console sibling |
| Deploy URL | **None** this run |

## Coordination notes

- Left `console.html` alone for sibling customer dashboard (`bc-6ac03a8d`).
- Avoided heavy edits to `overlay.js` / `dictionaries.js`; pricing via new `pricing-boot.js` + mutable `brand.js` nested fields.
- Shared APIs for console: `GET /api/public/announcements`, `GET|POST /api/user/invites`, `POST /api/public/invites/redeem`, `GET /api/user/inbox`.

## Local verify

```bash
node internal/admin-bff/server.js          # :8787
python3 -m http.server 8765 -d internal/frontend-template
open http://127.0.0.1:8765/admin.html
```
