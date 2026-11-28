---
cursor:
  subagentId: "bc-5a3c184c-1654-5718-bd8d-a1c0618818c5"
---

# Ship: API-217 — Signup abuse P0 #4 (CF-IP forge + OTP + promos)

Updated: 2026-11-28 (Asia/Taipei) · **LIVE**

## Scope (ONLY #4)

| Item | Action |
|------|--------|
| Forgeable `CF-Connecting-IP` rate keys | Caddy `trusted_proxies` (CF ranges) + rewrite to `{client_ip}` as `X-CD-Client-IP`; sidecar `clientIp()` trusts that header only |
| OTP send limits | `checkSendCodeRateLimits` = real IP bucket + IP×email-hash (not domain) |
| Shared promos | **Revoke** `FEIYU666` / `KYLE108` (no clawback) |
| Welcome Deep | **Unchanged** 1.5 (prefs lock) |

Did **not** pull sibling unfinished imports (`findRedemptionByCode`, etc.).

## Live paths

| Piece | Path |
|-------|------|
| Sidecar | `/opt/cachedeep/opcpay-sidecar` — `lib/geo.js`, `lib/auth-rate-limit.js`, minimal `server.js` wire |
| Caddy | `/opt/cachedeep/caddy/Caddyfile` — global trusted_proxies + `(cd_upstream_client_ip)` |
| Promos | `/opt/cachedeep/opcpay-sidecar/data/promos.json` |
| Marker | `/opt/cachedeep/config/API217-SIGNUP-ABUSE.txt` |
| Backup | `/opt/cachedeep/backups/api217-20261128T133424Z/` (+ `api217-prewire-*`) |

CSP enforce + GTM (API-216) preserved in Caddyfile merge.

## Proof

| Check | Result |
|-------|--------|
| `clientIp` unit | Trusted `X-CD-Client-IP` wins; forged CF/XFF ignored on loopback; direct socket wins |
| tcpdump Caddy→sidecar | Forged `CF-Connecting-IP: 198.51.100.x` rewritten to real remote (`X-Cd-Client-Ip` ≠ forged) |
| Slide forge direct `:8790` | 40×200 then **429 at 41** despite distinct forged CF-IPs |
| Register via Caddy localhost | Distinct forged CF-IPs; attempts 1–5 → bad OTP; **6–7 → 429 `rate_limited`** |
| Promos | `FEIYU666` / `KYLE108` **revoked** (used 62/100, 57/100); `CD108LIVE` untouched |
| Health | `cachedeep-opcpay` healthy; `findRedemptionByCode` count **0** |

Media: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/security/api217-*`

## Tunables added

| Env | Default | Meaning |
|-----|---------|---------|
| `CD_AUTH_SEND_IP_EMAIL_MAX` / `_WINDOW_SEC` | `3` / `600` | OTP sends per real-IP + email-hash |

## Notes

- Cloud-agent egress rotates AWS NAT IPs, so external `--resolve` forge floods may not hit a single bucket; on-box same-IP proofs are authoritative.
- Welcome 1.5 left locked per prefs; abuse cut via promo revoke + IP trust.
