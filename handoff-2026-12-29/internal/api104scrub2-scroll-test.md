---
cursor:
  subagentId: "bc-bfe2eb14-8151-544a-9904-f7ba67f330cc"
---

# api104scrub2 Scroll Test Results

**Test Date**: 2026-11-18 05:21 AM UTC  
**Test URL**: `https://cachedeep.com/?v=api104scrub2`  
**Method**: Hard refresh (Ctrl+Shift+R) in Chrome with DevTools

## Result: SCROLL STILL BROKEN ❌

### Symptoms

1. **Loader hangs at 100%**
   - Page stuck on lime-green loading screen showing "100 %"
   - Never transitions to main content
   - Hero section never becomes visible/interactive

2. **Scroll completely disabled**
   - HTML classes: `is-loading`, `lenis-stopped` 
   - Active CSS: `.is-loading body { overflow: clip; }`
   - No scrollbar visible
   - Scroll wheel and Page Down have no effect

3. **Version confirmed loaded**
   - HTML comment: `<!-- cachedeep-web next-export 2024-11-18T05:20:00.000Z api104-scrub2 -->`
   - This IS the hotfix version, but it's still crashing

### Console Errors

**Primary Error (likely root cause)**:
```
GET https://cachedeep.com/api/users-count 404 (Not Found)
  at Counter.XxkEbPYP.js:1
```

**Additional Warnings**:
- `No available adapters.` (WebGL/Canvas related)
- `Automatic fallback to software WebGL has been deprecated...`

### Technical Analysis

The loader appears to reach 100% but never fires the completion handler that would:
1. Remove `is-loading` class from `<html>`
2. Remove `lenis-stopped` class
3. Change `overflow: clip` to allow scrolling
4. Hide the loader overlay
5. Show main content

The 404 error for `/api/users-count` suggests a Counter component is failing, which may be blocking the loader completion Promise chain.

### Sections Status

**Cannot be screenshotted**: The `.stack`, `.highlights`, and `.roadmap` sections are:
- Not rendered in the DOM (loader never completes)
- Not visible in viewport
- Unreachable due to scroll being disabled

## Recommendation

The `data-loopsii-price` fix in api104scrub2 did NOT resolve the underlying issue. A different error (`/api/users-count` 404) is now blocking the page. The root cause may be:
1. Missing API endpoint deployment
2. Counter component initialization error
3. Loader completion logic needs defensive error handling

---
