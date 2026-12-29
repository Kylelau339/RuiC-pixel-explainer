---
cursor:
  subagentId: "bc-0d8a499b-8e40-50bb-a066-46e79540a603"
---

# Ship: API-203 — Invite console 3-slot UI + infra

**Status:** DONE overlay (no VPS deploy)  
**Agent:** bc-0d8a499b-8e40-50bb-a066-46e79540a603  
**OpenAPI:** `docs/invite-ladder/openapi.yaml`  
**When:** 2026-11-28 13:42 Asia/Taipei

## Delivered

### Console FE (`internal/frontend-template` → `internal/cachedeep-web`)

- Invite panel reduced to **exactly three business slots**: 已成功人數 / 下一階還差幾人 / 一鍵複製邀請連結.
- Helper line (not a 4th data column): 好友首次儲值滿 30 Deep…
- UI statuses: loading, empty link, load error + retry, syncing (`sync_state`), copy fail 書面語.
- Removed friends list, earnings bar, hit-card rack from Invite.
- Wired to `GET /api/pay/invite/summary` (+ `POST …/summary/retry`).
- i18n: en / zh-Hant / zh-Hans keys for ladder copy.
- Cache bust `?v=api203`.

### Sidecar overlay (`internal/opcpay-sidecar`)

- Routes: `GET /invite/summary`, `POST /invite/summary/retry`, `POST /invite/bind` (Agent3 bind), `GET /admin/invite/outbox`.
- `lib/invite-outbox.js`: local pending/done/dead + backoff + inviter sync_state + retry.
- Feature flags via program: `rewardsEnabled`, `hitCardEnabled=false`, `inviteLadderUiEnabled`, `grayscalePercent` (Agent5 hooks).
- Summary uses Agent2/3 store helpers (`buildInviteSummary`).

### Not in this ship

- VPS deploy / production cutover.
- Ledger qualify workers (Agent2) / risk graph core (Agent3) beyond shared surfaces.
- GitHub PR on RuiC-pixel-explainer (unrelated skill repo; work is Project store overlay).

## Verify locally

1. Console Invite tab shows 3 slots only.
2. Mock/error: retry button calls summary/retry.
3. Clipboard fail →「複製失敗，請手動選取連結。」
4. `sync_state=syncing` replaces numeric slots with「同步中」without expanding ledger.
