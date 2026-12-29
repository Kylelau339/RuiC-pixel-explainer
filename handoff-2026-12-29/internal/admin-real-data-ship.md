---
cursor:
  subagentId: "bc-0829e140-2b50-5ece-b55b-ba260ad112f8"
---

# Admin real data + Console usage/redeem ship

**Date:** 2026-11-16 (UTC)  
**Task:** API-56 Admin real data live (+ Kyle follow-ups: user ops, console usage, Deep redeem)

## Shipped

### Sidecar (`internal/opcpay-sidecar/`)

- New API helpers: list/search/update users, credit/debit Deep, manage enable/disable (password step-up), redemptions (Deep → quota)
- Routes (admin session role ≥ 10):
  - `GET/PUT /api/pay/admin/users[/:id]`
  - `GET …/orders`, `POST …/credit|debit|manage`
  - `GET/POST /api/pay/admin/redemptions`, `POST …/:id/revoke`
- Finance orders: live-only + optional `user_id` filter
- Invite program PUT + free-card billing require admin session
- VPS: rebuilt `cachedeep-opcpay` image; compliance options set (`payment_setting.compliance_*`); PAT scopes added `redemption:*`, `wallet:*`

### Admin FE (`frontend-template` → `cachedeep-web`)

- **用戶** tab: list/search, detail drawer, edit email/group/display/Deep override, credit/debit, disable/enable (password), per-user orders
- **兌換碼**: face value **Deep** (not USD); live create/list/revoke — no OPEN-DEMO mocks
- Finance: dropped mock seed / “加入 mock 訂單”
- Invite tab wired to live program + billing run

### Console FE

- Removed subtitle「（對接 CacheDeep New API）。」 (zh/en/zh-CN)
- 數據看板: removed mock copy; loads real `/api/log` usage rows; maps `quota`/`cache_tokens`/`use_time`
- Auto-refresh balance+usage every **8s** on 總覽 / 數據看板 / 餘額
- Redeem → live `POST /api/user/topup` (credits New API wallet)

## Smoke (root PAT, VPS)

| Check | Result |
|-------|--------|
| Admin gate | `role=100` ok |
| List users | `total=3` |
| Credit/debit Deep user 11 | +1 / −1 Deep ok |
| Create redemption 5 Deep | code minted |
| `POST /api/user/topup` | `data=250000` quota (+5 Deep) |
| Public FE `/admin/` | users tab + 面額 Deep |
| Console subtitle / mock usage | gone |

## Notes

- Disable/enable needs operator password (New API `admin.user.manage` proof). Quota edit/credit/debit do not.
- Cloudflare 1010 blocks non-browser UAs on `cachedeep.com`; browsers OK.
- No GitHub repo on this run (`repoUrl: null`) — shipped in Project store + VPS only.

## Paths

- `/cursor/stores/self/internal/opcpay-sidecar/lib/newapi.js`
- `/cursor/stores/self/internal/opcpay-sidecar/server.js`
- `/cursor/stores/self/internal/frontend-template/volt/admin.js`
- `/cursor/stores/self/internal/frontend-template/volt/admin-live.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-api.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-app.js`
- FE live: `/opt/cachedeep/frontend-next-20261116-131110`
