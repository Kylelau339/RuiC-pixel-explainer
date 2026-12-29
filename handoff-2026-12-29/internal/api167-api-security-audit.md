---
cursor:
  subagentId: "bc-bdb16775-8ff6-526b-a969-c433bcf57083"
---

# API-167 — Public `/v1` + key-auth security audit (internal)

Updated: 2026-11-27 (Asia/Taipei) · **diagnose only** — no live fix (no clear Critical)

User-facing: [`docs/api-security-audit.md`](../docs/api-security-audit.md)

## Method

- Live edge: `https://api.cachedeep.com` (+ `cachedeep.com` admin-gate/providers).
- VPS read: Caddyfile, routing-proxy, New API options/env, `free-api-promo.json`.
- Disposable user `cdapi167audit` (uid **82**): minted `sk-` via login+`/api/token/`, probes, then **status=2** + quota 0; key files removed from `/tmp` (never written to store).
- Sibling docs read: `docs/anti-abuse-auth.md` (API-166), `docs/anti-abuse-redeem.md` (API-165), API-149/152/153 notes. Signup anti-abuse doc not landed at write time.

## Stack (relevant)

```
Client → Caddy api.cachedeep.com
       → /v1*  routing-proxy :8788 → New API :3001
       → /api* New API :3001 (JSON only; UI 403)
```

## Probe log (no secrets)

| Check | Result |
|-------|--------|
| Empty / missing / wrong Bearer | 401 Invalid token |
| Valid sk chat + models | 200; models only `deepseek-v4.1-flash` |
| Client model `…-eco` | 400 |
| `x-cd-force-pool: eco` | 200; upstream eco |
| Response `model` field | **eco leaked** (JSON + stream) |
| Revoked token status=2 | 401 |
| sk → panel `/api/*` | 401 |
| JWT self / wrong New-Api-User | own uid only |
| JWT admin surfaces | 403 |
| api. Admin SPA paths | 403 |
| admin-gate / providers unauth | 401 missing_session |
| Parallel 40 chat | 39×200, 1×400; later request_count≈43 |
| max_tokens 1e6 | 200 |
| embeddings | 503 no channel (auth ok) |
| image http/127.0.0.1, 169.254, file:// | 400 upstream_error |
| body `base_url` | ignored |
| `/v1/../health`, `%2e%2e/health` | 403 (not route-mix) |
| Evil Origin CORS | ACAO `*` from New API |
| Good Origin CORS | duplicate ACAO cachedeep.com + `*` |
| `/api/pricing` | lists flash **and** eco; cache_ratio 0 |
| site-config freeApi | active false, rpm_enabled false |
| Env | CRITICAL=120/1200; GLOBAL=5000/180; SESSION_COOKIE_SECURE=true |
| Options | ModelRequestRateLimitEnabled=**false**; WorkerAllowHttpImageRequestEnabled=**false**; pass_through=false |

## Why no Critical fix

No auth bypass, no cross-account usage IDOR, no public Admin UI, no SSRF secret dump. High/Med items need product decisions (RPM numbers, max_tokens clamp, whether force-pool stays) — assignment: fix **only** clear Critical with backup.

## Suggested follow-up tickets

1. Always-on RPM/TPM for `/v1` (New API and/or proxy).  
2. Proxy rewrite eco→public in responses; filter pricing.  
3. Caddy strip upstream `Access-Control-*` on api host.  
4. Auth-gate or delete `x-cd-force-pool`.  
5. Clamp max_tokens.

## Cleanup

- uid 82 disabled; tokens 99/100 disabled (100 was status=2 mid-test).  
- `/tmp/api167_*` key files removed on VPS.
