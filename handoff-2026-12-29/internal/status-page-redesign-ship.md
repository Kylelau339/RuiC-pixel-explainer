---
cursor:
  subagentId: "bc-e1bdd22e-7f3e-578f-9a7e-c5af3edb47a6"
---

# API-61 Status page customer redesign — ship

Live: https://cachedeep.com/status/  
Deploy: full cutover `frontend-next-20261116-140833`, then surgical status HTML refresh (plain script + same-origin `/api/status`).

## Done

1. **Template** `internal/frontend-template/status.html`
   - Nav: brand + 首頁 + Status + language (no 文件/控制台)
   - One row: `deepseek-v4.1-flash` · meta「模型服務」
   - One button「立即檢查」; note that opening page ≠ OK
   - Status pill = badge (`pointer-events: none`, `cursor: default`)
   - Removed JSON `<pre>`, OPCPay row, Site config row, ops gateway copy
2. **Port/build** via `/tmp/cd-fe` → `lib/generated/status.json` + Next export
3. **Deploy** `scripts/deploy-vps.sh` then status-only patch for probe reliability
4. **Verify** Puppeteer: click → pill `正常 · 291ms`

## Screenshots

- `/cursor/stores/self/media/frontend/status-idle.png`
- `/cursor/stores/self/media/frontend/status-ok.png`

## Notes

- No GitHub `repoUrl` on this run — store + VPS only (no PR).
- Did not edit `/opt/cursor/artifacts/plans/status_page_redesign_3ba83930.plan.md`.
- Global site-announce banner still appears (site-wide promo, not the removed Site config row).
