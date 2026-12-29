---
cursor:
  subagentId: "bc-49192eea-85e2-5ef1-a709-c09ea78ebd37"
---

# Console vs landing design gap (CacheDeep frontend-template)

Source: `/cursor/stores/self/internal/frontend-template/` (mirrored under this Project store).

## Verdict

Landing is motion-heavy brand craft (Saans + Caveat + lime accent palette + GSAP/WebGL/Lottie). Console already shares Saans / lime / ink tokens via `overlay.css`, but the logged-in surface reads as a sparse admin dashboard: white bordered panels, KPI card grid, tables, native form controls — little of the landing’s color orbit, scroll choreography, or expressive type.

---

## 1. Design tokens / visual language

### Landing (`index.html` `:root` + motion stack)

| Token | Value |
|---|---|
| Title/body | `--font-title` / `--font-body` → **Saans VF** |
| Hand | `--font-hand` → **Caveat VF** (landing-only accent) |
| Mono | **Geist Mono** |
| Accent | `--color-main: #c4f041` (+ `--color-lime-light`) |
| Palette | apricot `#f3bd77`, sky `#bce6fa`, sage `#aac2aa`, coral `#fa8e66`, steel `#9ec3d5`, grey `#f0f0f0` |
| Motion | Lenis smooth scroll, GSAP, WebGL fluid, Lottie logos, fireworks, hero morphs, intro orbit shapes |

### Console (shared + local)

| Token | Where |
|---|---|
| `--volt-ink/paper/main(#c4f041)/muted/border/surface` | `volt/overlay.css` L10–18 |
| `--volt-sans` Saans, `--volt-mono` Geist Mono | same |
| Body: `#f7f7f5` + 48px ink grid | `volt/console.css` L8–18 |
| Panels: white, 1.5px ink-mix border, **radius 4px** | `console.css` L133–142 |
| KPI tiles: lime-tinted mini-cards, radius 4px | `console.css` L191–222 |
| Pill buttons / tabs (999px) | `console.css` L170–188, L261–288 |
| Caveat / apricot/sky/sage orbit colors | **unused** in console |
| Motion | Auth panel slide/fade only (`cd-auth-in/out` 0.28–0.32s); promo fade 220ms. **No** GSAP/scroll/chart motion on dash |

**What feels dashboard-y / sparse:** tab pills → white `cd-panel` → 3-col KPI grid → tables; flat forms; no hero imagery, hand font, or multi-hue shapes; overview has no chart/sparkline.

---

## 2. API key form UX (exact today)

**Create form** — `console.html` L262–287:

- `名稱` → `#keyName` text
- `總額度 USD（0=不限）` → `#keyQuota` number, default `50`
- `日限額 USD（0=不限）` → `#keyDaily` number step 0.5, default `5`
- `超限行為` → **native `<select class="volt-input">`** `#keyOnLimit`: `告警` (`alert`) / `硬停` (`stop`)
- Submit: `建立令牌`

Layout: `.cd-field-row` auto-fit grid (`console.css` L519–524).

**List + edit** — `console-app.js` `renderTokens` L319–349; edit via `prompt()` L912–925:

- Labels again: `總額度 USD（0 = 不限）`, `日限額 USD（0 = 不限）`, `超限：alert 或 stop` (English enum in prompt)
- Row shows `額度 $N|∞`, `日限 …`, `超限：硬停|告警`; near-limit / hard-stop badges

**Change spots:** form markup `console.html` L262–287; submit L830–857; edit prompts L912–925; row template L334–344; select styling `console.css` L159–168.

---

## 3. Signup invite / referral field?

**No.** Signup fields (`console.html` L99–139): Email, 使用者名稱, 密碼 (+ strength), 確認密碼, Turnstile stub. **No invite/referral input.**

Referral is **URL-only**: `?invite=CODE` read in `console-app.js` L647–680 → sets `referredBy`. Promo copy mentions invite (`console-auth.js` L24–28) but no form field.

**Change spots:** add field in `console.html` ~L130; wire in signup handler L626–680; optional i18n in `dictionaries.js`.

---

## 4. Invite / referral copy elsewhere

| Location | What |
|---|---|
| `dictionaries.js` L118 / L274 / L430 | `"console.invite": "Copy invite link"` (+ zh-Hant/zh-Hans) |
| `console-app.js` L29–44 `INVITE_PROGRAM`, L113–116 announcement, L429–478 `renderInvite`, L574+ grants, L992–996 copy |
| `console.html` L194 tab, L361–386 invite panel | 邀請碼 / 連結 / 好友 / 免計卡 |
| `console-auth.js` L24–28 | Promo slide “Invite / 好友首充 ≥ $5” |

No signup-side “enter invite code” dictionary key.

---

## 5. Overview section structure

**Dash = health chip + 6 KPI cards only. No charts.**

- Markup: `console.html` L198–231 (`volt-kpi` × 6: 餘額 / 累計花費 / 今日呼叫 / 今日消耗 / 平均延遲 / 有效金鑰)
- Render: `console-app.js` `renderDash` L293–305
- Styles: `console.css` L191–222

Usage tab (`console.html` L292–310) is a **table**, not charts. Charts would be net-new under dash and/or usage.

---

## 6. Priority change map

| Goal | Files / lines |
|---|---|
| Bring landing color/type/motion into console shell | `console.css` L8–19, L133–222; borrow Caveat + apricot/sky/sage from landing tokens; optional light motion beyond auth L697–708 |
| Richer overview (charts / composition) | `console.html` L198–231; `console-app.js` L293–305; new CSS under `.volt-kpi` / `.cd-panel` |
| Polish API key form (custom over-limit UI, clearer 0=不限) | `console.html` L262–287; `console-app.js` L830–857, L912–925; `console.css` L159–168, L519–524 |
| Signup invite code input | `console.html` L99–139; `console-app.js` L647–680; `dictionaries.js` invite keys |
| Align invite copy | `dictionaries.js` L118/274/430; invite panel `console.html` L361–386 |

Tokens source of truth for shared brand: `volt/overlay.css` L10–18 (keep lime `#c4f041` / Saans; extend with landing secondary hues if polish requires).
