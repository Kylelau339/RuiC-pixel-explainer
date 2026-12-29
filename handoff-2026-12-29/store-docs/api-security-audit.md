# CacheDeep public API security audit (`/v1` + key auth)

Updated: 2026-11-27 (Asia/Taipei) · **API-167** audit · **API-168** eco scrub · **API-169** customer RPM (**LIVE**) · **API-170** CORS/force-pool (**LIVE**) · **API-171** max_tokens policy (**LIVE**, clamp off) · **API-172** hide OD traces (**LIVE**) · **API-174** soft 503 / retry (**LIVE**)

**Scope:** live `https://api.cachedeep.com/v1/*` (chat, models, embeddings) + Bearer `sk-` auth, rate limits, IDOR / admin exposure, CORS, SSRF via image/base URL, cost abuse, eco rewrite / failover side effects.  
**Out of scope (sibling workers):** signup OTP abuse, promo redeem stacking, console/Admin session cookies — see [anti-abuse-auth.md](./anti-abuse-auth.md), [anti-abuse-redeem.md](./anti-abuse-redeem.md). Prompt injection N/A.

**Plain answer for Kyle:** No unauthenticated `/v1` bypass, no IDOR to other users’ usage/admin with a customer `sk-` or user JWT, Admin UI on `api.` stays **403**, revoked/empty/wrong keys → **401**. **Eco id scrubbed** (API-168). **Customer RPM on** via New API ModelRequestRateLimit (API-169; **TPM still absent** on rc.51 — wallet is the token brake). **CORS `*` stripped; force-pool ignored** (API-170). **OD / upstream provider traces stripped** from `/v1` headers + bodies (API-172). **Upstream 502/503 flaps retry** + soft CacheDeep `service_unavailable` (API-174; no fake 200). Remaining Med: public pricing eco leak.

---

## Severity table

| Sev | Finding | Evidence (live) | Fix / recommend |
|-----|---------|-----------------|-----------------|
| **High → Fixed (RPM)** | **No effective customer RPM on `/v1` chat** (TPM still gap) | Was: `ModelRequestRateLimitEnabled=false`; parallel **40** → **39×200**. **API-169 LIVE:** Enabled; **180** total / **90** success per min; groups `default/standard/promo=[180,90]`, `vip=[0,300]`, `svip=[0,600]`. Free-window proxy RPM stays **off**. | RPM done — `internal/api169-rpm-tpm-ship.md`. **TPM** not in New API rc.51 (upstream #7408/#7605); wallet remains token brake. |
| **Med → Fixed** | **Eco model id leaked in chat/stream bodies** | Was: eco-routed replies returned `"model":"deepseek-v4.1-flash-eco"`. **API-168 LIVE:** JSON + SSE scrub to `deepseek-v4.1-flash` while `x-cd-upstream-model` may still show eco. Models list already hid eco; client `…-eco` → **400**. | Done — see `internal/api168-hide-eco-model-ship.md`. |
| **Med** | **Public pricing lists internal eco** | `GET https://api.cachedeep.com/api/pricing` includes `deepseek-v4.1-flash-eco` (+ `cache_ratio:0` while cache-hit free). | Filter eco from public pricing (or serve only CacheDeep SSOT `/api/public/pricing`). |
| **Med → Fixed** | **Client can force eco pool** | Was: `x-cd-force-pool: eco` → forced eco. **API-170 LIVE:** header ignored + stripped. | Done — `internal/api170-cors-force-pool-ship.md`. |
| **Med → Fixed** | **CORS: New API emits `Access-Control-Allow-Origin: *` on `/v1`** | Was: evil Origin → `ACAO: *`; good Origin duplicate. **API-170 LIVE:** allowlist only; upstream CORS stripped. | Done — `internal/api170-cors-force-pool-ship.md`. |
| **Med → Fixed (policy)** | **Huge `max_tokens` accepted** | Kyle: no artificial edge clamp — model may use full budget. **API-171 LIVE:** `CD_MAX_TOKENS_CAP=off`; sanitize garbage; reject only `>1e9`. | Done — `internal/api171-max-tokens-clamp-ship.md`. |
| **Med → Fixed** | **OpenDesign upstream traces on `/v1`** | Was: success chat forwarded OD `x-request-id`, OD Cloudflare hop (`server`/`cf-ray`/`nel`/`report-to`), New API `x-new-api-version` / `x-oneapi-request-id`, OD `resp_*` completion ids. **API-172 LIVE:** stripped/rewritten; error `new_api_error` → `api_error`; models `owned_by=cachedeep`. No `open-design` / `amr-link` in public probes. | Done — `internal/api172-hide-od-traces-ship.md`. |
| **Med → Fixed (UX)** | **Hard opaque 503 / “no available channel…” on flaps** | Transient OD / ability races returned raw New API 503 (group/distributor text). **API-174 LIVE:** proxy retries 1–2× then CacheDeep `service_unavailable` + `retryable`; one-channel-down smoke stays **200**. | Done — `internal/api174-503-soft-fallback-ship.md` · [gateway-resilience.md](./gateway-resilience.md). |
| **Low** | **`/api/status` public config dump** | Version, register flags, Turnstile **site** key, OAuth toggles, etc. No admin secrets observed. | Expected for New API SPA; optionally slim fields on public edge. |
| **Low** | **Embeddings / non-chat `/v1` pass-through** | Auth required; embeddings → soft **503** `service_unavailable` (API-174 map; not open). | Keep single public model; deny unused endpoints at proxy if desired. |
| **Info** | **Channel failover side effects** | Multi-OD in New API (API-153); **API-174** proxy retries help flaps. Eco+Flash share OD channels. | Sticky/affinity + don’t expose force-pool. |

**No Critical** found in this pass (no auth bypass, no cross-user usage IDOR, no public Admin SPA, no confirmed SSRF data exfil).

---

## Auth matrix (`sk-` / empty / wrong / revoked)

| Case | Result |
|------|--------|
| No `Authorization` | **401** `Invalid token` |
| `Bearer ` empty | **401** |
| Wrong `sk-…` | **401** |
| Valid `sk-` | **200** chat / models |
| Disabled token (`status=2`) | **401** |
| `sk-` → `/api/user/self`, `/api/log/`, `/api/channel/`, `/api/token/`, `/api/option/` | **401** (LLM keys ≠ panel JWT) |
| User access JWT → self | **200** own data only |
| User JWT + `New-Api-User: <other>` | Still **own** user (no escalate) |
| User JWT → `/api/user/3`, `/api/channel/`, `/api/option/`, admin `/api/log/` | **403** insufficient privilege |
| `api.cachedeep.com/` `/login` `/channel` `/dashboard` | **403** “Admin UI is not public” |
| `cachedeep.com/api/admin-gate/check`, `/api/providers` unauth | **401** `missing_session` |

---

## Limits that exist (and which are off)

| Layer | Setting (live) | Applies to | Status |
|-------|----------------|------------|--------|
| Free-window 階梯 RPM | tiers 100→25 by cumulative tokens; whitelist uids 3/10 | `/v1/chat/completions` via routing-proxy | **OFF** (`rpm_enabled: false`; window ended) |
| New API model request RL | **Enabled**; 180 total / **90** success / 1 min; group map (API-169) | `/v1` model calls (per user id) | **ON** |
| New API user/group TPM | n/a on rc.51 | tokens/min | **OFF** (gap; wallet only) |
| New API CriticalRateLimit | **120 / 1200s** per client IP | login / register / refresh / logout | **ON** (API-152/166; shared bucket; **untouched** by API-169) |
| New API GlobalAPIRateLimit | **5000 / 180s** per IP | panel `/api/*` | **ON** (raised for Admin BFF) |
| Wallet / token quota | user `quota` + token `remain_quota` | billed usage | **ON** (cost / soft TPM brake) |
| Pre-consume | `PreConsumedQuota=500` | chat | **ON** but tiny |
| CORS allowlist (Caddy) | only `https://(www.)cachedeep.com` | `api.` preflight + responses | **ON** (API-170: `header_down` strips New API `*`) |
| Image HTTP fetch | `WorkerAllowHttpImageRequestEnabled=false` | vision `image_url` | **ON** (http/file/169.254 → upstream_error in probes) |

---

## Eco rewrite / failover

| Behavior | Live |
|----------|------|
| Public model | `deepseek-v4.1-flash` only in `/v1/models` |
| Client asks for `…-eco` | **400** |
| Auto rewrite | `T_simple` only → upstream eco (API-170: client force-pool ignored); headers `x-cd-route-pool`, `x-cd-upstream-model` |
| Response body | **API-168:** scrubbed to public `deepseek-v4.1-flash` (stream + non-stream) |
| OD failover | New API channels 1+2 (API-153); **API-174** proxy retries New API on 502/503/connection so another channel can win; exhausted → soft CacheDeep 503 |

---

## Cost abuse notes

- Parallel flood: **RPM capped** at 90 success / 180 total per user-minute (API-169). Sustained token burn still limited by wallet (no native TPM).
- `max_tokens` not clamped at edge.
- Free Deep / promo stacking is **redeem worker** scope ([anti-abuse-redeem.md](./anti-abuse-redeem.md)); gateway still will serve if balance &gt; 0.
- `base_url` in chat body ignored (`global.pass_through_request_enabled=false`).

---

## SSRF

| Probe | Result |
|-------|--------|
| `image_url` `http://127.0.0.1:3001/api/status` | vision route → **400** upstream_error |
| `https://169.254.169.254/…` | **400** upstream_error |
| `file:///etc/passwd` | **400** upstream_error |
| Body `base_url` | ignored; chat still **200** via normal channel |

No response body showed internal status/secrets in these probes. Residual risk is upstream provider fetch policy, not CacheDeep admin SSRF.

---

## Recommended hardenings (priority)

1. **Enable per-user RPM/TPM** on New API — **RPM done API-169**; TPM still gap (wallet).  
2. **Filter eco from public pricing** (response `model` scrub **done** — API-168).  
3. **Strip New API CORS** at Caddy; single allowlist. — **done API-170**  
4. **Remove or auth-gate `x-cd-force-pool`**. — **done API-170** (strip/ignore)  
5. **`max_tokens` edge policy** — **done API-171** (clamp off by Kyle; insane reject only).  
6. **Hide OD / upstream provider traces on `/v1`** — **done API-172**.  
7. **Soft 503 + upstream retry** — **done API-174** ([gateway-resilience.md](./gateway-resilience.md)).  

Internal probe notes: `internal/api167-api-security-audit.md`. Ships: `internal/api168-hide-eco-model-ship.md`, `internal/api169-rpm-tpm-ship.md`, `internal/api170-cors-force-pool-ship.md`, `internal/api171-max-tokens-clamp-ship.md`, `internal/api172-hide-od-traces-ship.md`, `internal/api174-503-soft-fallback-ship.md`.
