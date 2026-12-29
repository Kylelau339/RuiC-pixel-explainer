---
cursor:
  subagentId: "bc-3997bd27-2c07-5042-969c-bd7aec523a0a"
---

# API-91 — dsh annotated quickstart (简/繁/EN)

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Stamp

| Item | Value |
|------|-------|
| Stamp | **`frontend-next-20261117-093241-api91dsh`** |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Prior live | `frontend-next-20261117-092840-api92` (parallel; volt/ identical; HTML same sans export comment — no unique api92 loss) |
| Method | Full Next `out/` via `scripts/deploy-vps.sh` |
| Cache-bust | `docs.css` / `overlay.js` `?v=api91-dsh-01`; console css/app keep `api92-01` from parallel merge in template |

## Deliverables

### Screenshots (red rectangles)

| Path |
|------|
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-console-create-key.png` |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-dsh-provider.png` |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/dsh-quickstart-values.png` |

Served at `/media/docs/…` (also under `internal/frontend-template/media/docs/`).

### Docs + console

- Docs section `#dsh` with 4 steps + figures; lang switch 繁/简/EN via `dictionaries.js`
- Console 快速開始: create-key + dsh provider shots + link `/docs/#dsh`
- Store write-up: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/dsh-quickstart.md`

### Facts locked

- Base URL `https://api.cachedeep.com/v1`
- Model `deepseek-v4.1-flash`
- Bearer `sk-…` from console
- Protocol `openai-completions`

## Smoke

| Check | Result |
|-------|--------|
| https://cachedeep.com/docs/#dsh | `#dsh` section + 3 PNGs |
| `/media/docs/dsh-quickstart-*.png` | HTTP 200 ×3 |
| `dictionaries.js` | `docs.dsh.title` ×3 locales |
| Console quick panel | screenshots + dsh CTA |
| No secrets in shots | masked `sk-…` / password field only |
