---
name: Homepage trust logos and live price contrast
overview: "主頁：顯眼實時價 vs 官方 $0.30（倍率賣點排版）＋ Stripe/微信付款標誌 ＋ Hermes/WorkBuddy/dsh 等平台標誌；鎖定「官方一半」文案，詳細價仍歸 docs。"
todos:
  - id: locate-sections
    content: "Locate done: #trust for logos; price contrast near existing pricing/compact card (not hero dump)"
    status: completed
  - id: price-contrast-design
    content: "Design live Ours vs Official $0.30/$0.006/$1.20 peak card: big Ours, struck/muted official, clear ×0.5 (peak) / ×0.25 off-peak multiplier; typography hierarchy"
    status: completed
  - id: price-contrast-ship
    content: "Ship 顯眼實時價對比；數字必須接後端真實價 API（現有 live pricing feed / Admin 定價），禁止硬編碼我方價；官方 $0.30 對照可鎖定；lead「官方一半價。快取命中價格再低。」；詳表 docs-only"
    status: completed
  - id: payment-assets
    content: "Add Stripe + WeChat Pay marks under media/frontend (Alipay optional)"
    status: completed
  - id: payment-row
    content: "Ship #trust payment strip: Stripe + WeChat (+ Alipay if space) + short 書面語 accepts line"
    status: completed
  - id: agent-assets
    content: "Reuse media/docs WorkBuddy/dsh/OpenCode; source Hermes logo; brand-safe sizing"
    status: completed
  - id: agent-row
    content: "Ship #trust agent strip: Hermes · WorkBuddy · dsh (+ OpenCode if fits)"
    status: completed
  - id: i18n-deploy
    content: "繁/简/EN; deploy frontend-live cache-bust; desktop+mobile screenshots of price+logo blocks"
    status: completed
---

# Homepage trust logos + live price contrast

## Goal

主頁清楚證明三件事：

1. **價格優勢：** 顯眼顯示我哋實時價，對比官方 peak **$0.30 / $0.006 / $1.20**，並標倍率（peak **0.5×** → $0.15/$0.003/$0.60；off-peak **0.25×**）  
2. **付款：** Stripe + 微信（可選支付寶）  
3. **平台：** Hermes、WorkBuddy、dsh 等  

Hero 鎖定句唔塞長價表；詳表仍只喺 docs。

## Constraints

- Live markup source: `internal/frontend-template/index.html` → VPS `/opt/cachedeep/frontend-live` (Next `cachedeep-web` is shell)
- UI 書面語；hero 鎖定文案不動
- Brand first / no hero cards clutter; logo strips only in mid/trust
- Payment truth: Stripe HKD enables WeChat; OPCPay Alipay parallel（`docs/stripe-integration.md`）
- Prefer official brand marks; no fake certifications

## Locate (done)

- Slot: expand **`#trust`** (after `#features`, before `#deepselect`)
- Existing: WorkBuddy / dsh / OpenCode in `media/docs/*-logo.*`
- Missing: WeChat, Hermes homepage marks; Stripe needs homepage-ready asset

## Proposed layout

| In `#trust` | Content |
|-------------|---------|
| Payment strip | Stripe + WeChat (+ Alipay optional) · short 「支援…」line |
| Agent strip | Hermes · WorkBuddy · dsh ·（OpenCode if fits） |

## Out of scope

- New payment backends  
- Redesign pricing tables  
- Admin / console Credits UI（已有 Stripe）

## Verify

Hard-refresh cachedeep.com；desktop + mobile screenshots of both rows.
