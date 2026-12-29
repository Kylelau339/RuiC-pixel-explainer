---
cursor:
  subagentId: "bc-f3122365-f34a-5969-aba0-cddb10a7a161"
---

# API-227 — 502 spike check

Checked live VPS `83.229.125.201` around 2026-11-29 21:50 Asia/Taipei.

## Result

- **Yes**, there were **2 recent 502s** in Caddy within the last **30 minutes** (also 2 in last 2 hours).
- Peak times: **2026-11-29 21:49:12** and **21:50:42** Asia/Taipei.
- Visible source: **36.22.251.190**
- Route: **POST `https://api.cachedeep.com/v1/chat/completions`**
- User-Agent: **`python-requests/2.33.1`**
- Request size: **~2.26 MB** body (`Content-Length: 2255241`)
- Caddy error: upstream read/reset while proxying to **routing-proxy `127.0.0.1:8788`** (`read: connection reset by peer`), request durations ~15.5–16.0s.

## Other services

- `cachedeep-opcpay`: no recent 5xx in last 30m / 2h.
- `cachedeep-routing`: no recent log output.
- `new-api`: no explicit 502 spike seen from the last 30m scan; some app `500` entries exist in its own logs, but not a burst matching the two Caddy 502s.

## Scope

Read-only log check only. No production changes.
