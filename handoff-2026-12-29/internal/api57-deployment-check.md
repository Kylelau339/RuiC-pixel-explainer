---
cursor:
  subagentId: "bc-644fcdb3-33ce-5271-b8b7-aa730b8c82d0"
---

# API57 Deployment Verification Report

**Date:** 2026-11-16 13:53 UTC  
**Site:** https://cachedeep.com/  
**Task:** Verify live deployment of API57 changes (speed section, hero/pricing copy updates)

## Summary

**PARTIAL DEPLOYMENT VERIFIED** - Site structure and sections are live, but **language defaulting to English instead of zh-Hant**.

### What's Live ✓
1. **Hero section** - Present with updated copy (English: "about half official" near 0.5x)
2. **Speed section (`.cd-speed`)** - Successfully injected between hero and pricing
   - Title: "Fast response"  
   - Body text about low-latency routing
   - Latency line: "Path RTT · 1003 ms"
   - CTA button: "Check status" linking to /status/
3. **Pricing heading** - Updated copy "About half official. Cache-hit price is even lower."
4. **Loader** - Completes successfully (`cd-loader-released` class present)

### Issue ⚠️
**Language Detection Problem:** Site consistently serves **English** (`lang="en"`) despite:
- Multiple attempts to click "繁" language switcher in nav
- Setting `localStorage.setItem('cd-lang', 'zh-Hant')` via DevTools console
- Multiple page reloads
- Browser showing zh-Hant toggle available in UI

**Expected:** Default language should be zh-Hant per assignment requirements  
**Actual:** English version loads and persists

### Screenshots NOT Taken
Could not capture required zh-Hant screenshots:
- `/media/frontend/api57-hero-zh.png` - Would show 「約官方」 not「約官方高峰」
- `/media/frontend/api57-speed-zh.png` - Would show 「快速響應」 section
- `/media/frontend/api57-pricing-zh.png` - Would show 「約官方一半。快取命中價格再低。」
- `/media/frontend/api57-status.png` - Status page

### English Version Observations
- Hero lead: "~0.5x official peak" (contains "peak" - would be「高峰」in Chinese)
- Speed section: "Fast response" with "Check status" CTA
- Pricing: "About half official. Cache-hit price is even lower."
- All structural elements correct, just wrong language

### Possible Causes
1. zh-Hant deploy not yet rolled out / rolled back
2. Language detection based on geo/IP (test environment might force EN)
3. Cookie/localStorage language preference mechanism not working as expected
4. Browser Accept-Language header override

### Verification Actions Attempted
- Clicked language switcher "繁" button multiple times
- Used DevTools console to set data-lang attribute
- Set localStorage cd-lang value and reloaded
- Multiple fresh page loads
- Checked HTML lang attribute in DOM (confirmed "en")

## Recommendation
Verify zh-Hant language switching mechanism on production or confirm if English-first rollout was intentional.
