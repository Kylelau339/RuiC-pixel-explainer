---
date: 2026-11-18T05:41:00Z
version: restore-scrub3
build_stamp: api104-on-106
test_type: urgent_verification
---

# Restore-Scrub3 Verification Report

## Test Summary
**URL:** https://cachedeep.com/?v=restore-scrub3
**Build Stamp:** api104-on-106 (per HTML comment)
**Test Date:** 2026-11-18 05:41 AM
**Browser:** Chrome 1440x900

## Scroll Status: **NO (BROKEN)**

### Symptoms
1. **Loader completes via timeout** - Console shows: `[cachedeep] loader released (timeout-3.5s)` from overlay.js:627
2. **Hero section renders** - Main content visible, no longer stuck at "100%" loader
3. **Scroll completely disabled** - No scrollbar visible, keyboard/mouse scroll commands have no effect
4. **Page becomes unresponsive when DevTools opened** - Triggered "Page Unresponsive" browser dialog on first attempt

### Root Cause
**CSS Rule Active:**
```css
html.cd-force-scroll.lenis, html.cd-force-scroll.lenis body {
    overflow: hidden !important;
}
```
Source: `overlay.css:3-sq-01:521`

**HTML Classes Present:**
- `theme-light`
- `cd-loader-released` (replaces `is-loading`)
- `cd-force-scroll` ← **THIS IS THE PROBLEM**
- `lenis`

### Technical Analysis
1. The loader hit a 3.5-second timeout instead of completing naturally
2. JavaScript replaced `is-loading` with `cd-loader-released` but **failed to remove `cd-force-scroll`**
3. The `cd-force-scroll` class keeps `overflow: hidden !important` active on both html and body
4. Lenis scroll library cannot function with overflow:hidden
5. Unlike api104-scrub2 (which showed 404 errors), the `/api/users-count` endpoint **IS working** - counter shows "97 developers"

### Console Errors
- WebGL GPU stall warnings (non-critical)
- "2 issues" indicator
- No 404 errors for /api/users-count (endpoint working)

### What Works
✓ Loader clears (via timeout, not completion)
✓ Hero section renders
✓ Counter API endpoint works (97 developers displayed)
✓ Page doesn't completely freeze (until DevTools opened)

### What's Broken
✗ Scroll completely disabled
✗ Cannot reach .stack, .highlights, or .roadmap sections
✗ `cd-force-scroll` class not removed after loader timeout
✗ Page hangs when DevTools opened

## Screenshots Captured
- ✓ Hero section: `/cursor/stores/.../media/frontend/api104-restore-hero.png`
- ✗ .stack section: CANNOT ACCESS - scroll broken

## Conclusion
**restore-scrub3 is NOT FIXED.** While it progresses further than api104-scrub2 (loader clears and counter works), scrolling remains completely broken due to the `cd-force-scroll` class not being removed. The page is unusable for accessing content below the hero section.

### Recommended Fix
The loader timeout handler needs to remove the `cd-force-scroll` class along with `is-loading`. Current code removes `is-loading` but forgets `cd-force-scroll`, leaving overflow:hidden active.
