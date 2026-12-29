---
cursor:
  subagentId: "bc-a906d193-7c01-5a03-bb88-fd565e52120f"
---

# API-157 — New-user connect smoke (detail)

Updated: 2026-11-27 17:08 Asia/Taipei (UTC+8) · VPS `root@83.229.125.201`

## Verdict

**PASS** (re-smoke). Kyle verified Resend domain `cachedeep.com`. Full path:

signup captcha → send OTP → register → login → create key → `POST https://api.cachedeep.com/v1/chat/completions` (`deepseek-v4.1-flash`) → balance/usage.

Disposable: username `cdsmoke157r415`, user id **75**, email on disposable `euploading.com` mailbox (mail.tm). Welcome **1.5 Deep**. Key deleted; user `status=2` disabled. No secrets in this doc.

## Timeline

| When (Asia/Taipei) | Outcome |
|--------------------|---------|
| Earlier same calendar day | **FAIL** at send-verification — Resend「domain is not verified」 |
| After Kyle verified domain | **PASS** end-to-end |

## Method (re-smoke)

| Approach | Used |
|----------|------|
| Puzzle `/api/auth/slide/*` | Yes |
| Disposable mailbox OTP | Yes — mail delivered after send 200 |
| Live register via `/api/auth/register` | Yes |
| Browser screenshots (forms/docs only) | Yes — `api157-re-*` |
| Turnstile interactive | Not required (puzzle path) |

## Step results (re-smoke)

| Step | Result | Evidence |
|------|--------|----------|
| Docs Base URL | PASS | Live docs + `api157-re-docs-baseurl.png` |
| Username check | PASS | `available` |
| Send verification | PASS | HTTP **200** JSON `ok:true`; OTP subject「CacheDeep email verification」 |
| Register | PASS | HTTP 200; `welcome_deep:1.5`; welcome idempotency `welcome:75` |
| Login | PASS | `group=default`, quota 75000, refresh cookies |
| API key | PASS | token id 83; reveal via POST `…/key`; then **deleted** |
| `/v1/models` | PASS | `["deepseek-v4.1-flash"]` |
| Chat | PASS | HTTP 200; content `OK`; `x-cd-route-pool: text_simple` → `deepseek-v4.1-flash-eco`; usage prompt 35 / completion 13 |
| Balance/usage | PASS | quota 75000→74993; used 7; consume log type 2 |

## Notes / non-blockers

- Routing still sends most short text to internal eco (`T_simple=75`). Channels include eco; public model id stays flash.
- Prefer `max_tokens` ≥ ~64–256 for short prompts (earlier: `max_tokens:16` could yield empty `choices` while billing reasoning).
- Sidecar **422** mail-error mapping from prior fix remains deployed (CF no longer masks Resend failures as opaque 502).

## Cleanup

- `DELETE` tokens for user 75 (sqlite on VPS after console DELETE 403 on expired session).
- User 75 disabled (`status=2`).
- Local `/tmp` OTP/password/access scrubbed.

## Artifacts

| Path | Role |
|------|------|
| `docs/new-user-connect-smoke.md` | User-facing PASS summary |
| `media/console/api157-re-signup.png` | Signup form |
| `media/console/api157-re-login.png` | Login form |
| `media/console/api157-re-docs-baseurl.png` | Docs Base URL |
| `media/console/api157-verify-send-fail.png` | Historical fail (pre-verify) |
