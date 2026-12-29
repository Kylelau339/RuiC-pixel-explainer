# Status page redesign

Public `/status` is customer-facing: only show whether **`deepseek-v4.1-flash`** is reachable. Hide ops JSON, 文件/控制台 action links, New API / OPCPay / Site config rows. One「立即檢查」button.

## Uptime history (API-70)

DeepSeek-style day segments (light CacheDeep brand): overall banner +「服務狀態」+ uptime % + 90-day bar. History from sidecar `GET /api/status-history` + probes under `/opt/cachedeep/data/status-history/`. Live ms is secondary to the bar.
