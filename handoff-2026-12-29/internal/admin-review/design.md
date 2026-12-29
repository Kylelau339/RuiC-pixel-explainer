---
cursor:
  subagentId: "bc-a5e8d978-bb75-50e5-a60b-5fdfd20f15c4"
---

# CacheDeep admin console: design and UX audit

Reviewed [PR #48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48) on `cursor/admin-one-console-3c78` at `43f34bf` on 28 Dec 2026 (HKT). No repository, PR, or VPS state was changed.

Paths are relative to `/agent/repos/RuiC-pixel-explainer/admin-console/`.

## Verdict

The new console is a clear break from the old `/admin/`. The old lime, grid-paper, pill-tab layout and the customer-console login gate are gone. In their place is a coherent sidebar shell, a consistent card and table system, and a working dark theme. It reads as a competent internal dashboard. It does not yet feel like a finished operator product.

The biggest gaps are unsafe one-click changes to live billing, an overview that hides the problems an operator opened it to find, charts that scale poorly, and list, refresh, and error handling that can mislead. The Chinese copy is written Chinese (書面語) with no colloquial Cantonese, but terminology drifts and many raw English identifiers remain.

## How it was tested

- Ran the console locally on an expanded copy of `test/fixture.js`: 80 customers, 5 channels, 30 days of logs, orders, intents, probes, and routing data. Separate instances covered empty data and read-only mode.
- Opened all 22 pages and tabs in Chrome at 1440×900 and 390×844, plus 1100, 1280×640, and 1920 widths and dark mode. Checked owner, operator, and viewer roles.
- Exercised dialogs, confirmations, filters, pagination, refresh, delayed and failed requests, offline, and session loss.
- Cross-checked against the build screenshots from the live snapshot in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/one-console/` and the old admin screenshots in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/`.
- Related findings are in `operations.md` and `cost-quota.md` beside this file. Where they overlap, this report covers the interface side.

## Ranked fixes

### P0: Fix before operators use it

#### 1. Confirm every change that moves money or alters live service

Several live changes apply on one click or a generic 儲存 button.

- The cache-hit-free switch writes immediately (`public/assets/pages/pricing.js:13-16`, `125`).
- Disabling a service token writes immediately (`public/assets/pages/logs.js:61`).
- Balance changes up to 100,000 Deep show no resulting balance (`public/assets/pages/customers.js:14-18`).
- Price, group ratio, Welcome Deep, invite rewards, and retry policy save without a before-and-after summary (`public/assets/pages/pricing.js:18-27`, `83-92`, `128`; `public/assets/pages/network.js:20-30`).
- Promo and redeem codes do not show the total Deep being issued (`public/assets/pages/pricing.js:63-76`).
- Saving a campaign schedules it at once (`public/assets/pages/pricing.js:40-60`, `src/campaigns.js:32-36`).
- Disabling a customer uses the normal teal button and does not name the customer or the effect (`public/assets/pages/customers.js:25-28`). Operator disable, password reset, and TOTP reset share one ordinary form (`public/assets/pages/settings.js:41-45`).
- Revoking a redeem code says only 撤銷此兌換碼？ (`public/assets/pages/pricing.js:158`), and `confirmDo` always labels the button 確認 (`pricing.js:94`).

**Fix:** Add a shared review step to `formDialog` (`public/assets/ui.js:207-251`) that lists old → new values and the consequence, with a verb-labelled, danger-styled submit. Route live switches through `confirmBox`. Preview the new balance, the new per-million-token prices, and total Deep issued. Save campaigns as drafts and schedule them separately. See `operations.md` items 4, 9, and 11 for the server-side limits.

#### 2. Rebuild the retry and rate-limit editor

The form prefills the global limits, defaults the group to `default`, and writes both the global limit and that group's limit on every save (`public/assets/pages/network.js:20-30`, `src/actions.js:197-213`). The group field is free text. A stored 0 is replaced by 60, and 0 cannot be entered even though live `vip` and `svip` use it for unlimited.

**Fix:** Show per-group limits as an editable table with a group picker, treat 0 as 不限, keep retry and auto-disable in a separate form, and send only changed fields.

#### 3. Stop filters from showing the wrong rows

Customer, order, log, token, and audit lists apply responses in arrival order. When the first response was delayed, selecting 已停用 and then 會員 left the 會員 filter selected over the disabled-customer rows (`public/assets/pages/customers.js:61-80`, `orders.js:32-48`, `logs.js:26-41`, `logs.js:52-71`, `settings.js:56-64`). Token and audit search failures are unhandled and silent (`logs.js:71`, `settings.js:64`).

**Fix:** Add one shared list loader in `public/assets/ui.js` that aborts or ignores stale requests, dims the table while loading, and shows an inline error with retry.

#### 4. Put what needs attention at the top of 總覽

The page promises 需要處理的事項, but upstream alerts sit below the fold at 1440×900 and about two screens down on mobile (`public/assets/pages/overview.js:29-36`). Accounts with no snapshot sort last even when their channel was auto-disabled (`src/app.js:137-139`). Overview counts every alert while 上游 counts only critical ones (`overview.js:7`, `upstream.js:11`). A 15.74% 24-hour uptime on the live snapshot is shown in plain black (`overview.js:11`).

**Fix:** Add an attention strip under the status header listing critical alerts, failed services, and low uptime, each linking to the fix. Sort accounts by severity, then remaining quota. Use one alert count on both pages. Colour uptime and channel availability by threshold.

#### 5. Separate paid orders from grants and abandoned checkouts

Redeem codes and bonuses are stored as `paid`, so they display 已付款 and inflate the 已付款 total (`src/finance.js:159-160`, `src/app.js:278-279`, `public/assets/pages/shared.js:30`). The 已發放 label exists but is never used. The fourth KPI is a hardcoded 2 (`public/assets/pages/orders.js:35`). Live data has 52 pending intents against 17 paid rows, and they dominate the default list.

**Fix:** Map non-payment rows to 已發放, default the list to 全部付款, replace the hardcoded KPI with paid revenue, and make the KPI cards act as status filters. Expire or collapse stale intents.

### P1: Core product quality

#### 6. Rebuild the charts

`barChart` and `lineChart` (`public/assets/ui.js:262-305`) scale a fixed 760-wide SVG. Axis text is about 16px on the finance page, about 23px at 1920px wide, about 7.6px in half-width cards, and under 5px on mobile.

- Any negative value centres zero and wastes half the plot (`ui.js:268-269`).
- Ticks use the raw maximum, giving labels such as $9.9 and $4.9.
- Values are available only through native `title` tooltips, which touch devices cannot use, and the default tooltip rounds values of $10 or more to whole dollars.
- 今日 draws one lonely group of bars, and 24 小時 draws two partial days (`public/assets/pages/finance.js:17`).
- Missing intervals are dropped in customer usage, cache hit rate, network series, and the 全部 finance range (`src/app.js:238-252`, `finance.js:43`, `src/network.js:186`, `src/finance.js:97`).
- An all-zero series draws axes labelled $0.0, $0.0, $0.
- Null latency points plot as 0 (`ui.js:299`).
- Error responses such as 503 use the same teal as 200 (`public/assets/pages/models.js:25-28`, `58`).

**Fix:** Size the SVG to its container with fixed-size text. Use an asymmetric, rounded y-axis. Add a shared hover and tap tooltip showing every series. Fill missing buckets, break lines on nulls, and show an empty state when all values are zero. Use hourly buckets for 今日 and 24 小時. Draw profit as a line over revenue and cost bars, and colour error codes red. Fix the cache-hit axis at 0–100%.

#### 7. Make refresh keep context and show freshness

重新整理, range changes, and every save rebuild the page from skeletons and jump to the top (`public/assets/app.js:103-135`). Only the notification badge polls (`app.js:145`), so the status header and relative times go stale. There is no last-updated time. The refresh button sits to the right of the primary action (`app.js:127`).

**Fix:** Refresh in place and preserve scroll. Show 更新於 HH:MM beside an icon refresh button placed before the primary action. Auto-refresh 總覽 and 速度與網絡 while visible and no dialog is open, without extending the idle session (`operations.md` item 10).

#### 8. Show feedback above dialogs

Toasts render underneath modal dialogs (`public/assets/ui.js:177-181`, `public/assets/app.css:261`). After adjusting a balance, 餘額已更新 is completely hidden by the customer drawer.

**Fix:** Render toasts in the top layer with the popover API, or show inline confirmation inside the open dialog. Give busy buttons a spinner and a progress label.

#### 9. Fix search and filter layout and persistence

The intended 240px search width is overridden by the more specific input selector, so search takes a full row on every list (`public/assets/app.css:164-171`). Filters and ranges live only in memory and reset on reload. There is no clear-filters action. Orders have no date range, and logs cannot filter by customer even though the API supports `user` (`src/app.js:379`).

**Fix:** Raise the selector specificity. Store filters, range, and page in the URL. Add 清除篩選, a date range on orders, and a customer filter on logs. Make the group pills on 客戶與會員 filter the list (`public/assets/pages/customers.js:67`).

#### 10. Make tables usable for scanning

- No column sorting, sticky headers, or page-size choice (`public/assets/ui.js:134-146`). Changing page leaves the viewport at the bottom.
- Clickable rows cannot be reached by keyboard and have no affordance beyond the cursor.
- Orders repeat 方案 and Deep, and show 已退款 twice (`public/assets/pages/orders.js:40-44`).
- Customer 累計消耗 and 7 天用量 omit the Deep unit (`public/assets/pages/customers.js:74-75`).
- Logs use minute precision and show only channel IDs (`public/assets/pages/logs.js:30-35`).
- Redeem codes, invite relations, and notifications have no search or paging (`public/assets/pages/pricing.js:154`, `174`; `notifications.js:18`).
- Row actions float mid-table instead of aligning right.

**Fix:** Add sortable headers, a sticky header, a compact density, and scroll-to-top on paging. Put a focusable link in the first cell. Right-align action columns. Add seconds to log times and channel names to log rows.

#### 11. Adapt the layout for mobile and mid-size screens

- Wide tables scroll sideways with no cue, hiding status and actions. On 訂單 the status column is off-screen, and the recent-orders table on 總覽 wraps every value.
- The menu button scrolls away, and the drawer has no Escape handling or `aria-expanded` (`public/assets/app.js:89`, `115`).
- The active tab can be off-screen, as on 價格與優惠 → 邀請 (`public/assets/ui.js:154-156`).
- Mobile login loses all branding (`public/assets/app.css:274`).
- Flow arrows point right on a vertical stack (`app.css:244-246`).
- At 1100px, upstream cards drop to one full-width column and the order and channel tables overflow (`app.css:268-271`).
- At 640px tall, the sidebar footer and 設定與審計 are below the fold (`app.css:87-104`).
- On wide screens content stretches without limit (`app.css:105`).

**Fix:** Use stacked row cards or a pinned first column with hidden secondary columns on phones. Make the mobile header sticky. Scroll the active tab into view. Keep two upstream columns between 860 and 1180px. Compact the sidebar on short screens and cap content width.

#### 12. Handle errors and loading states properly

- A network failure shows 載入失敗：Failed to fetch, and a render bug shows the raw JavaScript message (`public/assets/ui.js:33-48`, `public/assets/app.js:131-133`).
- Any failure while checking the session shows the login page (`app.js:147-151`).
- Session expiry returns to login with no explanation (`app.js:143`).
- The pricing tab crashes if `official_peak` is missing, as in the repo's own fixture (`public/assets/pages/pricing.js:103-105`).
- Logs and settings tabs give no feedback while the next tab loads (`logs.js:77-80`, `settings.js:70-73`).
- The customer drawer error has no retry (`customers.js:54`).
- Empty states are plain grey text, and empty lists still show a pager (`ui.js:103`, `142-146`).
- Zero traffic shows —s / —s and 0.00% error rate (`public/assets/pages/network.js:56-57`).

**Fix:** Translate network and server errors, add a request timeout, and show a retry screen for non-401 boot failures. Explain expired sessions. Switch tabs immediately and load inside them. Add contextual empty states with a next action, and hide the pager when there is one page.

#### 13. Clarify upstream accounts

- The large percentage has no label saying it is an estimate (`public/assets/pages/upstream.js:93`).
- Accounts without a snapshot say 尚未記錄快照 twice and show three empty metric boxes (`upstream.js:95-100`).
- The margin value in the mini metrics is shrunk and greyed by `.mini span` (`public/assets/app.css:227`). The same bug affects customer usage.
- Stale age reads 快照已過 763 小時 (`src/upstream.js:138`).
- Screenshot upload is a bare native file input with no paste or preview (`upstream.js:59`).
- Two competing reset-time fields are shown at once (`upstream.js:45-46`).
- Active channels display old reaper reasons (`upstream.js:192`).
- Failover order can only be changed by editing priority numbers one channel at a time (`upstream.js:186-189`).
- 新增帳號 stays the primary header action on the channels tab (`upstream.js:213`).

**Fix:** Label the figure 估算剩餘, show reset as a countdown, and use days for long ages. Give unsnapshotted accounts a single setup prompt. Scope the mini label selector. Add a drop and paste zone with a preview. Show channel reasons only when disabled. Add move up and down for failover order. Make header actions follow the active tab.

#### 14. Reorganise 成本與營收

The four KPIs have equal weight, and the profit formula is only a hint (`public/assets/pages/finance.js:11-15`). 用量經濟 mixes usage, margin, plan fees, and liability in one list (`finance.js:29-39`). The static pack table sits at the bottom of an analytics page (`finance.js:58-63`).

**Fix:** Present revenue − fees − cost = profit as one summary. Add comparison with the previous period and a month-to-date range. Split usage economics into labelled groups. Move pack prices to 價格與優惠. Apply the accounting corrections in `cost-quota.md`.

#### 15. Tighten the customer drawer

The drawer is one long scroll of stacked cards (`public/assets/pages/customers.js:30-52`). Token status is raw English (`customers.js:49`). Credit records show raw keys, oldest first, and keep the oldest 30 (`customers.js:50`, `src/app.js:246-248`). Inviter and invitee names are not links. There is no link to the customer's full logs or orders.

**Fix:** Use tabs for 概覽, 用量, 訂單, 金鑰, and 日誌. Translate token status and credit sources, sort credits newest first, and link related customers, logs, and orders.

### P2: Polish and consistency

#### 16. Unify Chinese terminology and translate raw values

- 帳號 and 帳戶, 帳號池 and 資源池, 令牌 and 金鑰, 雙重驗證 and 兩步驗證, 營運台 and 管理後台 are mixed (`public/assets/app.js:19`, `117`; `public/assets/pages/logs.js`; `src/auth.js:180`; `src/app.js:566`).
- 渠道 means both upstream channels and payment rails (`public/assets/pages/orders.js:39`). Use 付款方式 for rails.
- Raw identifiers remain: `model_ratio`, `group_ratio`, `T_simple`, `max_tokens` (`models.js:15-17`, `34`, `41-43`; `pricing.js:19-26`, `103-111`; `network.js:79`), announcement severity `info` (`pricing.js:130`), invite statuses (`pricing.js:174-176`), channel snapshot states (`network.js:88`), audit actions (`settings.js:59`), probe results (`network.js:17`), `invitee_first_topup` (`shared.js:27`), and intent status in order notes (`src/finance.js:192`).
- Welcome Deep is the only English card title (`pricing.js:127`).

**Fix:** Keep one glossary and label maps in `public/assets/pages/shared.js`. Show Chinese labels and keep the technical key as secondary text where operators need it.

#### 17. Raise contrast and accessibility

- `--ink-3` is 2.56:1 on white and 3.66:1 in dark mode, and is used for KPI hints, table subtext, and chart labels (`public/assets/app.css:7`, `36`).
- The teal accent is 3.74:1 against white, affecting primary buttons, links, and tabs (`app.css:9`).
- The dark-mode danger button is 2.77:1 (`app.css:157`).
- Disabled switches look enabled (`app.css:186-192`).
- Dialogs focus the close button first and have no accessible name (`public/assets/ui.js:184-193`).
- Segmented controls and the active nav item lack `aria-pressed` and `aria-current`.

**Fix:** Darken `--ink-3` and the light accent, fix the dark danger colour, style disabled switches, focus the first field, and add the missing ARIA attributes.

#### 18. Reduce banner and unfinished-state noise

Dashed 未完成 boxes sit above the customer and order lists (`customers.js:68`, `orders.js:52`). A missing log file is labelled 未完成 (`network.js:31`). The read-only banner repeats on every page (`app.js:117`).

**Fix:** Keep the required unfinished labels, but place them beside the affected control or in a tooltip on the relevant KPI. Treat missing logs as an error state. Move read-only status to a compact header badge.

#### 19. Improve forms

- Required fields are unmarked, and the refund note is required only by the server (`orders.js:15`, `src/app.js:289`).
- The refund debit checkbox is visible while 申請中 is selected, where it does nothing (`orders.js:16`).
- Long forms such as campaigns and channels have no sections.
- Operators see pricing fields they cannot save (`pricing.js:48-50`, `src/app.js:435-438`).
- The account form does not update plan defaults when the pool changes (`upstream.js:30-34`).
- Generated redeem codes have no copy or download button (`pricing.js:75`).
- TOTP setup has no QR code (`settings.js:21`).
- Announcements have no preview (`pricing.js:29-38`).

**Fix:** Mark required fields, add conditional fields and sections, disable owner-only fields with a reason, and add copy, QR, and preview support.

#### 20. Make notifications actionable

Alerts do not link to the affected account or service, and the body repeats the title (`public/assets/pages/notifications.js:18-23`, `src/app.js:483`). Rule toggles look immediate but need 儲存規則, and unsaved changes are silently dropped (`notifications.js:26-28`). 發送測試 sends a real email without confirmation (`notifications.js:12`).

**Fix:** Link each alert to its source, add an unread filter, save toggles immediately or mark unsaved changes, and confirm test emails.

#### 21. Scope range controls to what they affect

On 速度與網絡 the range control appears on the status and policy tabs, which ignore it (`public/assets/pages/network.js:13`). On 模型, 今日 means the last 24 hours for performance and the current UTC day for routing (`src/app.js:306-309`, `src/network.js:96`).

**Fix:** Show the range control only on the tab it affects. Use Hong Kong days consistently and label each range accurately.

#### 22. Refine the shell and visual hierarchy

- Every section uses the same card weight, and KPI cards are not clickable.
- The 增長 nav group holds one item (`public/assets/app.js:25`).
- The login panel reads like marketing copy (`app.js:60-64`).
- The mark is a new layered icon instead of the chosen CacheDeep Deep stack logo (`public/assets/mark.svg`; `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/logo/b1-deep-stack.svg`).
- The theme button says 切換主題 without showing the current mode (`app.js:96`).
- Session devices show raw user-agent strings (`settings.js:29`).
- Audit details are raw JSON and targets are bare IDs (`settings.js:60-61`).

**Fix:** Link KPI cards to their filtered pages, merge single-item nav groups, simplify the login screen, reuse the CacheDeep logo, and humanise session and audit entries.

#### 23. Align uptime with the public status page

The console counts only `ok` probes (`src/network.js:27-40`), while the public status page gives degraded samples half credit (`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/status-history.js:223-231`). Days without probes are omitted from the bar strip.

**Fix:** Use the same formula or label the difference, and show missing days as grey bars.

## What works well

- The layout, spacing, and component set are consistent across all pages.
- Dark mode is complete and readable apart from the contrast issues above.
- Role-based hiding of actions and the read-only mode are applied throughout.
- The upstream estimate disclaimer required by the plan is present.
- Latency colours follow the locked bands.
- No page caused horizontal page overflow at 390px.
