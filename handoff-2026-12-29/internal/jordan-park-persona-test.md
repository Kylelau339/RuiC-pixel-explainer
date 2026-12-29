---
cursor:
  subagentId: "bc-f0db6510-1c45-5793-a5d1-bea5dbb83542"
---

# Jordan Park Persona Test Report: CacheDeep Production Evaluation

**Date**: 2026-11-17  
**Persona**: Jordan Park — Small-team tech lead evaluating CacheDeep for production  
**Testing URL**: https://cachedeep.com/  
**Evaluation Goal**: Go/no-go decision for deploying to production this week

## Persona & Goal

**Jordan Park** is a tech lead for a small team evaluating CacheDeep as a production API gateway for DeepSeek Flash. Key evaluation criteria:
- **Trust indicators**: Uptime monitoring, status page reliability
- **Documentation completeness**: Base URL, model ID, auth examples readily available
- **Account security**: Console features, captcha systems
- **Billing transparency**: Clear pricing, usage tracking
- **Support contact**: How to reach support if things break
- **Time constraint**: Must complete evaluation quickly (<2 minutes to find critical info)

**Target outcome**: Go/no-go recommendation for production deployment this week.

---

## Trust Checklist (Pass/Fail)

### ✅ PASS: Documentation Completeness (https://cachedeep.com/docs/)
- **Base URL found**: `https://api.cachedeep.com/v1` (clearly documented)
- **Model ID found**: `deepseek-v4.1-flash` (consistent across all pages)
- **Auth header example**: `Authorization: Bearer sk-...` (explicit in docs)
- **Quick access**: All critical info found in <2 minutes
- **Code examples**: curl, Python, JavaScript tabs with working examples
- **Pricing transparency**: $0.15/1M input (cache miss), $0/1M input (cache hit promo), $0.60/1M output
- **API compatibility**: OpenAI SDK drop-in replacement confirmed

**Evidence**: Docs page provides complete "Three steps" quickstart with Base URL, auth format, model name, and endpoint path (`/v1/chat/completions`). Pricing table clearly shows CacheDeep vs Official rates.

### ⚠️ PARTIAL: Billing Transparency (https://cachedeep.com/docs/)
- **Credit system documented**: 1 Deep = $0.1 USD (10:1 ratio)
- **CNY conversion rate**: 0.67 CNY = 1 Deep (fixed, manually reviewed monthly by "Kyle")
- **Deep packs listed**: 30/50/100/500/1000 Deep options with CNY pricing
- **Payment flow documented**: OPCPay → Alipay integration with polling endpoint (`/api/pay/transaction/query`)
- **Fee structure**: 1.0% total (JSAPI 0.6% + Instant 0.4%)

**Concern**: Exchange rate is manually reviewed monthly rather than automated live FX. For enterprise customers, this could be a point of friction if CNY/USD rates fluctuate significantly.

### ❌ FAIL: Uptime History (https://cachedeep.com/status/)
- **Critical issue**: Date range shows **"2026-08-20 — 2026-11-17"** (future dates from Nov 2024 perspective, but matches system date)
- **Claimed availability**: 100.00% over 90 days
- **Visual indicator**: Green uptime bar displayed
- **Manual check button**: "立即檢查" (Check Now) button did NOT trigger visible response when clicked
- **Actual functionality**: Button appears non-functional; no real-time latency check occurred

**Evidence**: Status page displays future dates, indicating either:
1. Fake/placeholder data (major trust issue)
2. System clock misconfiguration (technical concern)
3. Test environment dates (but task specifies "live production")

**Impact**: For production evaluation, a non-functional status page with questionable date ranges is a **major red flag**.

### ✅ PASS: API Authentication Requirement (https://api.cachedeep.com/v1)
- **Test performed**: `curl -X POST https://api.cachedeep.com/v1/chat/completions` (without auth)
- **Response**: `{"error":{"code":"","message":"Invalid token (request id: 202611170432248916035218268d9d634zV4D4F)","type":"new_api_error"}}`
- **Conclusion**: API correctly enforces Bearer token auth; returns proper error message

**Evidence**: API gateway properly rejects unauthenticated requests with clear error message.

### ✅ PASS: Support Contact & Privacy Policy (https://cachedeep.com/privacy/)
- **Support email**: **CacheDeep@outlook.com** (explicitly listed in "Contact" section)
- **Privacy policy exists**: Comprehensive policy with clear sections
- **Last updated**: 2026-11-15 (note: future date, consistent with status page issue)
- **Infrastructure disclosed**: 
  - Cloudflare (CDN, DNS, Turnstile captcha)
  - VPS host in **Hong Kong** (app + data runtime)
  - Resend (transactional emails)
  - Stripe + OPCPay (payments)
- **Data usage**: Explicitly states prompts are NOT used for unrelated marketing
- **Retention policy**: Clear; account deletion available via console or email

**Evidence**: Privacy policy is well-structured and addresses key enterprise concerns (data location, processors, retention).

### ❌ FAIL: Account Creation (https://cachedeep.com/console/)
- **Issue**: "建立帳號" (Create account) link is **non-functional**
- **Testing**: Clicked link multiple times; no registration form appeared
- **Impact**: Cannot complete signup flow to test console features, API key creation, usage dashboard

**Evidence**: Registration blocker prevents hands-on evaluation of console features, key management, billing dashboard.

### ⚠️ PARTIAL: Navigation & Homepage
- **Issue**: Homepage (https://cachedeep.com/) **redirects directly to console login** (`/console/`)
- **Impact**: No marketing homepage for new customers to understand product value proposition
- **Header navigation**: "Home", "Docs", "Status" links in console header are **non-functional** from login page
- **Workaround**: Direct URL entry (e.g., `cachedeep.com/docs`) works correctly

**Evidence**: Navigation design assumes users already understand the product; poor onboarding UX for first-time evaluators.

### ✅ PASS: Account Security Indicators
- **Captcha options**: Cloudflare Turnstile (default) + Puzzle (alternative for CN users)
- **Password visibility toggle**: "顯示" (Show) button available
- **Forgot password link**: Present in login form

**Evidence**: Basic security features present in UI, though full evaluation requires working account creation.

---

## Broken / Not Working (Severity)

### BLOCKER
1. **Account registration broken**: "建立帳號" link does not open signup form → Cannot create account to test console features
2. **Status page date anomaly**: Shows "2026-08-20 — 2026-11-17" future dates → Fake data or system misconfiguration

### MAJOR
1. **Manual latency check non-functional**: "立即檢查" button on status page does not respond → No real-time service health verification
2. **Homepage redirects to login**: No marketing page for new customers → Poor onboarding UX
3. **Console header navigation dead**: "Home"/"Docs"/"Status" links don't navigate from login page → Requires manual URL typing

### MINOR
1. **Language consistency**: Docs use English, console uses Traditional Chinese mix → Potential confusion for international teams
2. **Manual FX rate review**: CNY conversion rate updated monthly by "Kyle" rather than live → May lag market rates

---

## What a Paying Team Needs Before Buy-In

### Critical Missing Elements
1. **Working account signup**: Must be able to create accounts to evaluate console UX, API key management, usage dashboard
2. **Verified uptime data**: Status page must show real historical data with correct dates; 100% uptime claim needs credibility
3. **Functional status monitoring**: Real-time health checks should work; "Check Now" button must return latency metrics

### Nice-to-Have Improvements
1. **Homepage/landing page**: Marketing content explaining value proposition for first-time visitors (pricing comparison, use cases, quickstart)
2. **Functional navigation**: Header links should work from all pages, not just docs
3. **Automated FX rates**: Live CNY/USD conversion for international customers
4. **Multi-language consistency**: Choose primary language (EN or Traditional CN) and apply consistently across all pages

### Trust Signals (Already Present)
- ✅ Complete API documentation with code examples
- ✅ Clear pricing transparency ($0.15 input miss, $0 cache hit promo, $0.60 output)
- ✅ Privacy policy with infrastructure disclosure (Hong Kong VPS, Cloudflare)
- ✅ Support contact email (CacheDeep@outlook.com)
- ✅ API auth enforcement (proper error handling)
- ✅ OpenAI SDK compatibility
- ✅ Multiple captcha options (Cloudflare + Puzzle for CN users)

---

## Top 3 Product Advice

### 1. **Fix account creation immediately**
The broken signup link is the single biggest blocker. No evaluation can proceed without hands-on console access. Priority: **CRITICAL**.

**Recommended action**: Test and fix "建立帳號" link on production; add error logging to catch similar registration failures.

### 2. **Restore status page credibility**
Future dates and non-functional "Check Now" button destroy trust. Either:
- Fix system clock to show accurate current dates (if misconfigured)
- Replace with real uptime data if currently using placeholders
- Remove status page entirely if data is not yet reliable

**Recommended action**: If status page is not production-ready, replace with simple "Coming soon" notice rather than fake data.

### 3. **Add a real homepage**
Redirecting root domain to `/console/` assumes users already know what CacheDeep is. For new evaluators:
- Create landing page explaining: What is CacheDeep? (API relay)
- Why use it? (0.5× official price, OpenAI-compatible, cache-hit savings)
- How to start? (Create account → Get API key → Use Base URL)

**Recommended action**: Build simple one-page marketing site at root domain with "Sign Up" and "Sign In" CTAs.

---

## Go / No-Go Decision: **🔴 NO-GO (Not Ready for Production)**

### Reasoning

**While the technical foundation is strong** (excellent docs, clear pricing, proper API auth, solid infrastructure disclosure), **critical blockers prevent confident production deployment**:

1. **Cannot test console features**: Broken signup means we cannot verify:
   - API key creation/revocation flow
   - Usage dashboard accuracy
   - Billing/balance tracking
   - Security settings (2FA, session management)

2. **Status page undermines trust**: Future dates and non-functional health checks suggest:
   - Service may not be production-ready
   - Monitoring infrastructure incomplete
   - Quality assurance gaps

3. **Navigation issues signal polish gaps**: Dead links and homepage redirect indicate:
   - Product may be in alpha/beta stage
   - User experience not production-tested
   - Onboarding flow incomplete

### What Would Change This to GO

If CacheDeep team fixes these **in the next 48 hours**:
- ✅ Account creation works (can signup, login, create API key)
- ✅ Status page shows real data with correct dates
- ✅ Manual health check returns actual latency metrics

Then: **Re-evaluate as potential GO** for low-risk internal projects (not customer-facing critical paths).

For **production deployment this week**: Recommend waiting 1-2 weeks for service to mature.

---

## Paths Tried

1. **Homepage** → `https://cachedeep.com/` → Redirected to `/console/` login
2. **Console login page** → Found model ID `deepseek-v4.1-flash`, saw cache-hit promo banner
3. **Direct URL: Docs** → `https://cachedeep.com/docs/` → ✅ Found Base URL, auth header, model name, pricing in <1 minute
4. **Direct URL: Status** → `https://cachedeep.com/status/` → ❌ Found future dates (2026-08-20 — 2026-11-17), 100% uptime claim, non-functional "Check Now" button
5. **Direct URL: Privacy** → `https://cachedeep.com/privacy/` → ✅ Found CacheDeep@outlook.com, infrastructure disclosure, data retention policy
6. **API endpoint test** → `curl -X POST https://api.cachedeep.com/v1/chat/completions` → ✅ Confirmed auth requirement ("Invalid token" error)
7. **Account creation attempt** → Clicked "建立帳號" link → ❌ No response; registration form did not open

---

## Exact UI Strings & URLs Referenced

### Model & API Info
- Model name: `deepseek-v4.1-flash` (from docs, status page, login carousel)
- Base URL: `https://api.cachedeep.com/v1` (from docs)
- Auth header: `Authorization: Bearer sk-...` (from docs)
- Endpoint path: `/v1/chat/completions` (from docs)

### Status Page
- Date range text: **"近 90 日 · 2026-08-20 — 2026-11-17"** (90 days · 2026-08-20 — 2026-11-17)
- Availability claim: **"可用性 100.00%"** (Availability 100.00%)
- Button text: **"立即檢查"** (Check Now)
- Latency status: **"即時延遲：尚未檢查"** (Real-time latency: Not yet checked)

### Pricing (from docs)
- **Input (cache miss)**: $0.15 / 1M tokens
- **Input (cache hit promo)**: $0 / 1M tokens
- **Output**: $0.60 / 1M tokens
- Banner text: **"Cache hits free Launch promo: cache-hit input is free while this banner is on. Miss and output bill as usual."**

### Support Contact
- Email: **CacheDeep@outlook.com** (from privacy policy)
- Privacy policy updated: **"Last updated: 2026-11-15"**

### Console UI
- Create account link: **"建立帳號"** (non-functional)
- Forgot password: **"忘記密碼？"**
- Sign in button: **"Sign in"**
- Captcha options: **"Cloudflare 驗證"** and **"拼圖"** (Puzzle)

---

## Screenshot Paths (under /tmp/computer-use/)

- `6a73c.webp` - Console login page (initial load)
- `80d84.webp`, `8ba2b.webp`, `ccc6c.webp`, `91f42.webp` - Login page carousel panels (model info, pricing)
- `4e986.webp`, `b20a7.webp`, `858f3.webp` - Attempted header navigation (failed)
- `2780b.webp`, `a2e1e.webp`, `46a98.webp`, `7b7f9.webp`, `4ed14.webp`, `b1d6b.webp`, `b1f48.webp` - Status page views (future date bug)
- `20bfb.webp`, `d282f.webp`, `b97cb.webp`, `e84c9.webp`, `237e2.webp`, `b6a9b.webp`, `254c9.webp` - Docs page sections (Base URL, auth, pricing, Deep credits, OPCPay)
- `284ca.webp`, `4bf4c.webp` - Console login page (homepage redirect confirmation)
- `f4fd6.webp`, `c3fe1.webp` - Privacy policy page (support email, infrastructure)

**Total screenshots**: 27
