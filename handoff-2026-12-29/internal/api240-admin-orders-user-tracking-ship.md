---
cursor:
  subagentId: "bc-4d2e95a1-ce23-56ca-a590-1efc285e73d7"
---

# Ship: API-240 — Admin orders user / 首充 / 贈送追蹤

Updated: 2026-12-05 04:13 Asia/Taipei · **MERGED + LIVE**

## Goal

Make Admin Finance 訂單 answer「邊個貨金」「首充有冇追蹤」「邊個送俾邊個」without removing money columns or rails.

## Merge

| Item | Value |
|------|-------|
| Feature PR | [#31](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/31) **MERGED** |
| Feature head | `581f14f69e36682fb3eeb8a8c37d8a901defa9c4` |
| Merge SHA | `fce4784d228becdfc73360d89acc9db2dd19859d` |
| Hotfix PR | [#32](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/32) **MERGED** — duplicate `requireSafeToken` import |
| Hotfix merge | `d1fe286447969eeb9b7d289ada042c7c6e863af2` |

## LIVE deploy

| Item | Value |
|------|-------|
| Stamp | `api240-20261204T195059Z` |
| Marker | `/opt/cachedeep/config/API240-ADMIN-ORDERS-USER-TRACKING.txt` |
| Backup | `/opt/cachedeep/backups/api240-20261204T195059Z/` |
| SSH | `internal/ssh/cachedeep-vps` (ed25519 `cachedeep-cursor-cloud`) — pubkey auth OK |
| Sidecar | `cachedeep-opcpay` **healthy** · `127.0.0.1:8790` |
| FE | `admin.js?v=api240` on `/opt/cachedeep/frontend-live` |

### Sidecar files pushed + rebuilt

- `lib/admin-orders-enrich.js` (new)
- `lib/first-topup-bonus.js`
- `lib/store.js`
- `lib/invite-qualify.js`
- `server.js` (hotfix: drop duplicate `requireSafeToken` import — boot crash on first push)

### FE overlay

- `volt/admin.js` → `/opt/cachedeep/frontend-live/volt/admin.js`
- `admin/index.html` script → `?v=api240`

## LIVE smoke

| Check | Result |
|-------|--------|
| `GET :8790/health` | 200 `opcpay-sidecar` · stripe ready |
| `GET /api/pay/admin/orders` | 200 · **14** rows · **14/14** have `user{id,username,email}` |
| FTB | `ord_ftb_184` → `relatedOrder` `ord_opc_purchase_mx8z774n_lij6yv6q` (opcpay 100 Deep) · user `mk69` |
| Invite parties | Feed currently has **no invite rail** rows (rails: ftb×1, opcpay×2, redeem×11) — UI/API ready |
| Public FE | `https://cachedeep.com/volt/admin.js?v=api240` 200 |

## Proof screenshots

| Artifact | Path |
|----------|------|
| LIVE table | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api240-live-orders-table.png` |
| LIVE FTB ↔ purchase | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api240-live-ftb-related.png` |
| HTML mirror | `…/media/admin/api240-live-orders-table.html` |

## First-topup fence (shipped)

Fence in invite-ladder `credited_keys`. Single lock: claim → abort-bounded `add_quota` → finalize. Migrate+clear any legacy `credits.json` fence. Preflight deletes claim. Ambiguous blocks retry. Stale after crash → local finalize only.

## Rollback

```bash
BK=/opt/cachedeep/backups/api240-20261204T195059Z
cp -a $BK/opcpay-sidecar/server.js /opt/cachedeep/opcpay-sidecar/
cp -a $BK/opcpay-sidecar/lib/* /opt/cachedeep/opcpay-sidecar/lib/
cp -a $BK/frontend-live/volt/admin.js /opt/cachedeep/frontend-live/volt/
cp -a $BK/frontend-live/admin/index.html /opt/cachedeep/frontend-live/admin/
cd /opt/cachedeep/opcpay-sidecar && docker compose up -d --build opcpay-sidecar
```

## Notes

- No peer-to-peer「贈送 Deep」wallet product; invite ladder rewards are the gift path (邀請人 → 被邀請人) when those rails appear.
- Enrichment falls back to raw orders if New API user lookup fails.
