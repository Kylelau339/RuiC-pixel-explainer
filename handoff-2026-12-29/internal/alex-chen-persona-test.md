---
cursor:
  subagentId: "bc-f0db6510-1c45-5793-a5d1-bea5dbb83542"
---

# CacheDeep.com User Testing - Alex Chen Persona

## Persona + Goal
**Alex Chen** — Taiwan indie developer, first visit  
**Goal:** Understand if cheaper than official DeepSeek Flash, sign up, get API key, find Base URL and model name

## Paths Tried (Exact URLs)
1. `https://cachedeep.com/` → Auto-redirects to `/console/` login (no marketing site)
2. `https://cachedeep.com/console/` → Login page, Traditional Chinese + English mix
3. Header links ("Home", "Docs", "Status") → Non-functional, no navigation
4. "建立帳號" (Create account) link → Clicked multiple times, no form appeared

## Broken / Not Working

### BLOCKER
- **Homepage inaccessible:** Root redirects to login. Cannot view product, pricing, or docs pre-signup
- **Navigation broken:** All header links stay on login page
- **Signup link dead:** "建立帳號" does not open registration form
- **No public pricing:** Cannot compare vs official DeepSeek rates
- **Docs/quickstart locked:** Base URL, model name, examples require login

### MAJOR
- **Duplicate promo banners:** Two identical "Cache hits free" banners stacked (one dismissible, one permanent)
- **Language inconsistency:** "EN" selected but UI shows Traditional Chinese ("使用者名稱", "建立帳號", "忘記密碼？")
- **Captcha on page load:** Turnstile "Verifying..." blocks immediate exploration
- **"( New API )" confusing:** Login text mentions "New API" without context
- **"Deep" currency unexplained:** Promos reference "≥ 50 Deep" with no conversion to USD

### MINOR
- **Carousel pagination unclear:** Left panel cycles 3-4 slides, no manual controls
- **Mixed language buttons:** "Password" label but "顯示" (Show) button

## Confusing But Works
- Captcha toggle (Cloudflare ⇄ Puzzle) functional
- Language switcher changes header (not form content)
- Login fields accept input, password show/hide works
- Promo carousel auto-advances through slides

## What This Customer Really Wants
1. **Public homepage** with hero, pricing table (official vs CacheDeep), model name, Base URL code snippet
2. **Pre-signup pricing:** Official $0.30/1M in vs CacheDeep $0.15/1M miss + $0.003/1M cache hit
3. **Quickstart code block:** `curl https://api.cachedeep.com/v1/...` with model `deepseek-v4.1-flash`
4. **Working signup:** Email + password → Immediate API key (14-day free trial per HTML meta)
5. **OpenAI compatibility proof:** Drop-in replacement messaging

## Top 3 Product Advice

### 1. Create public marketing homepage (P0)
**Problem:** Root domain forces login before user can evaluate product.  
**Fix:** Add `/` homepage with hero, pricing table, model name + Base URL, CTA to `/console/register`. Make Docs/Status public.  
**Why:** Conversion killer — indie dev bounces immediately.

### 2. Fix navigation, make docs public (P0)
**Problem:** Header links don't navigate. Docs locked behind auth.  
**Fix:** "Docs" → public docs, "Status" → uptime page, "Pricing" → rate card. Only "Console" requires login.  
**Why:** Developer needs docs to evaluate API before signup.

### 3. Consolidate language, remove duplicate banners (P1)
**Problem:** Two identical banners + mixed EN/Chinese labels = unprofessional.  
**Fix:** One banner. If "EN" selected, translate ALL ("建立帳號" → "Create account"). Remove "( New API )" mention.  
**Why:** Taiwan dev expects consistent UI.

## Key Findings
- **Model name:** `deepseek-v4.1-flash` (found in left carousel)
- **Base URL:** `https://api.cachedeep.com/v1` (inferred from "OpenAI 相容 /v1")
- **Pricing hint:** "約官方一半" (half official) — no exact USD figures
- **Credit system:** "Deep" currency (not USD) — unexplained
- **Free promo:** "cache-hit input is free" launch period
- **Captcha:** Cloudflare Turnstile OR Puzzle (拼圖) for CN

## Test Result
❌ **Blocked — Could not complete goal**  
Cannot access homepage, pricing, docs, or signup. Would abandon to try competitor.

**Screenshots:** `/tmp/computer-use/` e673c, dd14b, b5851, c93ae, 7ba62, 69549 (.webp)

---
**Test Date:** Nov 17, 2026  
**Browser:** Desktop, EN selected → Traditional Chinese shown  
**Verdict:** Incomplete product, redirect misconfiguration, not eval-ready
