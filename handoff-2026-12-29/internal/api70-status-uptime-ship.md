---
cursor:
  subagentId: "bc-b3fdc49b-902c-5f2f-ba77-c35edbcdcda0"
---

# API-70 Status uptime history — ship

Live: https://cachedeep.com/status/  
Deploy: frontend `frontend-next-20261116-150042` → `frontend-live`; sidecar `cachedeep-opcpay` rebuilt; Caddy `/api/status-history*`.

## Done

1. **UI** `internal/frontend-template/status.html`
   - Overall banner「一切正常」/ 降級 / 中斷 / 暫無資料 (lime brand, light grid)
   -「服務狀態」+ 近 90 日 range
   - One row: `deepseek-v4.1-flash` · 模型服務 · green check · uptime % · day-segment bar
   -「立即檢查」→ `POST /api/status-history/probe`; live ms secondary
   - Still hides OPCPay / Site config / JSON / eco (API-61)

2. **Data** `internal/opcpay-sidecar/lib/status-history.js`
   - JSONL `/opt/cachedeep/data/status-history/probes.jsonl`
   - Probe: routing-proxy `/health` + New API `/api/status` (public flash only)
   - Cron ~5 min + live check writes samples; day cell = worst state
   - Empty history → grey segments +「暫無歷史；檢查後開始記錄」

3. **Routes**
   - `GET /api/status-history?days=90`
   - `POST|GET /api/status-history/probe`
   - Caddy handle → sidecar `:8790`

## Screenshots

- `/cursor/stores/self/media/frontend/api70-status-uptime.png` (after 立即檢查)
- `/cursor/stores/self/media/frontend/api70-status-uptime-idle.png` (history loaded, before click)

## Verify

- Puppeteer: banner「一切正常」, 90 segs / 1 ok day, live `4 ms · 正常`, uptime `100.00%`
- `curl` public history + probe 200; no eco in HTML

## Notes

- No GitHub `repoUrl` on this Project — store + VPS only (no PR), same as API-61.
- Build via `/tmp/cd-fe` (store FUSE blocks npm rename).
