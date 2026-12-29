---
cursor:
  subagentId: "bc-f3a87d2e-87e3-5f7e-b815-a1d563ccccbb"
---

# Ship: API-113 — Gmail register normalize

Updated: 2026-11-19 (Asia/Taipei) · **COMPLETE**

## Goal

At **register only**, normalize `@gmail.com` / `@googlemail.com` so dot-trick / `+alias` cannot mint many welcome accounts. Do **not** ban or zero existing dotted accounts.

## Behavior

| Rule | Detail |
|------|--------|
| Scope | `gmail.com` + `googlemail.com` only |
| Normalize | lowercase → strip `.` from local → strip `+tag` → domain `gmail.com` |
| Gate | `POST /api/auth/register` **before** New API create / welcome |
| Reject | HTTP **409**, `error: email_already_registered`, `message: 此電郵已註冊` |
| Typed email | Still forwarded to New API (OTP match); FE display unchanged |
| Existing users | Unchanged (status left enabled; no wipe) |

## Code

| Piece | Path |
|-------|------|
| Normalize + conflict scan | `internal/opcpay-sidecar/lib/gmail-normalize.js` (new) |
| Register gate | `internal/opcpay-sidecar/server.js` (`/api/auth/register`) |
| Docs | `internal/opcpay-sidecar/README.md` register row |

Conflict check: keyword search + full `listUsers` scan (New API keyword search cannot match dotted variants). Prefs already locked Gmail register normalize.

## Deploy

| Item | Value |
|------|-------|
| Sync | `gmail-normalize.js` + `server.js` + `README.md` → `/opt/cachedeep/opcpay-sidecar/` |
| Rebuild | `docker compose up -d --build` → `cachedeep-opcpay` **healthy** |
| FE | **No touch** |

## Smoke (live VPS)

| Check | Result |
|-------|--------|
| Register `c.u.r.a.t.o.r.cvn+api113@gmail.com` (canonical `curatorcvn`, already on id 60) | **409** `此電郵已註冊` |
| Register `kylelau345@googlemail.com` (existing `kylelau345@gmail.com`) | **409** `此電郵已註冊` |
| Distinct new Gmail + bad OTP | Uniqueness gate **passed** (upstream verification error only) |
| New user id **61** `grantWelcomeForUsername` | **1.5 Deep** (`quota=75000`), idempotency `welcome:61` |
| Existing dotted ids 45–60 | All `status=1` (not disabled) |

## Out of scope (unchanged)

- No ban / clear / zero of users 45–60 or other dotted Gmails  
- Welcome amount still 1.5; FEIYU6767 / shared promo logic untouched beyond uniqueness gate  

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/gmail-normalize.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/README.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api113-gmail-normalize-ship.md`
