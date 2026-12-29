---
title: New-user connect smoke (API-157)
updated: 2026-11-27
timezone: Asia/Hong_Kong
verdict: PASS — full path after Resend domain verify
---

# New-user connect smoke

Live check: **register → verify → login → API key →** `POST https://api.cachedeep.com/v1/chat/completions` **with** `deepseek-v4.1-flash` **→ console balance/usage.**

**Verdict: PASS** (re-smoke after Kyle verified Resend domain `cachedeep.com`). Disposable user `cdsmoke157r415` · welcome **1.5 Deep** · chat **200** · usage decremented. Smoke key deleted; account disabled.

Earlier run failed at send-OTP while the domain was unverified; that blocker is cleared.

## Pass / fail by step (re-smoke)

| Step | Result | Notes |
|------|--------|-------|
| Docs Base URL / quickstart | **PASS** | `https://api.cachedeep.com/v1` + `deepseek-v4.1-flash` |
| Username check | **PASS** | available for `cdsmoke157r415` |
| Captcha (puzzle) | **PASS** | slide challenge → ticket |
| Send verification email | **PASS** | `POST /api/auth/send-verification` → **200**; OTP in disposable inbox (~4–8s) |
| Register | **PASS** | sidecar 200; `welcome_deep: 1.5`; `group=default` |
| Login | **PASS** | access JWT + refresh cookies |
| Create API key | **PASS** | create + `POST /api/token/:id/key` reveal |
| `/v1/models` | **PASS** | `["deepseek-v4.1-flash"]` only |
| Chat completions | **PASS** | 200; content `OK`; routed eco (`text_simple`); `max_tokens:256` |
| Console balance / usage | **PASS** | 75000 → 74993 quota; consume log on eco |
| CORS | **PASS** | (prior check; unchanged) |

## What Kyle should try

1. Optional manual: browser signup with a real inbox → same Base URL / model / key flow.
2. Clients: keep **`max_tokens` ≥ ~64–256** for short prompts (tiny limits can still empty `choices` when reasoning fills the budget).
3. No further Resend DNS work needed for this path unless a new domain/key is rotated.

## Prior live fix (kept)

Sidecar maps New API mail `success:false` to **422 JSON** (avoids Cloudflare opaque 502). Backup from that ship: `/opt/cachedeep/backups/api157-pre-20261127-042449.tgz`.

## Media

**Re-smoke**

- `media/console/api157-re-signup.png`
- `media/console/api157-re-login.png`
- `media/console/api157-re-docs-baseurl.png`

**Earlier (fail)**

- `media/console/api157-verify-send-fail.png` (Resend domain unverified)

Detail: `internal/api157-new-user-connect-smoke.md`
