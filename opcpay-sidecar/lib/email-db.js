/**
 * Lifecycle & Notification Email SQLite Store (node:sqlite, WAL, single-writer in opcpay-sidecar).
 * DB path: CD_EMAIL_DB_PATH or <dataDir>/email.db.
 * Never store secrets or API keys here.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_EMAIL_SETTINGS = Object.freeze({
  enabled: true,
  dailyCap: 90,
  otpReserve: 10,
  fromAuth: "CacheDeep <noreply@cachedeep.com>",
  fromNews: "CacheDeep <noreply@cachedeep.com>",
  replyTo: "CacheDeep@outlook.com",
  publicOrigin: "https://cachedeep.com",
  batchSize: 50,
  triggers: Object.freeze({
    welcome48h: true,
    lowBalance: true,
    lowBalanceDeep: 5,
    abandon2h: true,
    winback14d: true,
    winback30d: true,
    comebackDeep: 2,
    comebackEnabled: true,
    ticketReply: true,
  }),
});

export const SEEDED_TEMPLATES = Object.freeze([
  // --- welcome_nudge_48h (lifecycle) ---
  {
    id: "welcome_nudge_48h:zh-Hant:1",
    slug: "welcome_nudge_48h",
    locale: "zh-Hant",
    category: "lifecycle",
    subject_tpl: "您的 1 Deep 免費試用額度尚未使用",
    text_tpl:
      "您好 {{username}}，\n\n您的 CacheDeep 帳戶內仍有 {{balance_deep}} Deep 免費試用額度（1 Deep = $0.10）。\n只需將現有 OpenAI 相容客戶端的 Base URL 改為 https://api.cachedeep.com/v1，即可在 30 秒內完成第一筆呼叫。\n\n前往控制台建立金鑰並快速測試：\n{{console_url}}\n\n支援模型：deepseek-v4.1-flash（高峰與離峰皆約官方半價）與 kimi-k3.2-flash（232K 上下文，僅支援 /v1/chat/completions）。",
    html_tpl:
      "<p>您好 {{username}}，</p><p>您的 CacheDeep 帳戶內仍有 <strong>{{balance_deep}} Deep</strong> 免費試用額度（1 Deep = $0.10）。</p><p>只需將 OpenAI 相容客戶端的 Base URL 改為 <code>https://api.cachedeep.com/v1</code>，即可完成第一筆呼叫。</p><p><a href=\"{{console_url}}\">前往控制台建立金鑰並測試</a></p><p style=\"color:#666;font-size:13px;\">支援模型：deepseek-v4.1-flash（雙時段皆約官方半價）與 kimi-k3.2-flash（232K 上下文，僅支援 /v1/chat/completions）。</p>",
  },
  {
    id: "welcome_nudge_48h:zh-Hans:1",
    slug: "welcome_nudge_48h",
    locale: "zh-Hans",
    category: "lifecycle",
    subject_tpl: "您的 1 Deep 免费试用额度尚未使用",
    text_tpl:
      "您好 {{username}}，\n\n您的 CacheDeep 账户内仍有 {{balance_deep}} Deep 免费试用额度（1 Deep = $0.10）。\n只需将现有 OpenAI 兼容客户端的 Base URL 改为 https://api.cachedeep.com/v1，即可在 30 秒内完成第一笔调用。\n\n前往控制台创建密钥并快速测试：\n{{console_url}}\n\n支持模型：deepseek-v4.1-flash（高峰与离峰均约官方半价）与 kimi-k3.2-flash（232K 上下文，仅支持 /v1/chat/completions）。",
    html_tpl:
      "<p>您好 {{username}}，</p><p>您的 CacheDeep 账户内仍有 <strong>{{balance_deep}} Deep</strong> 免费试用额度（1 Deep = $0.10）。</p><p>只需将 OpenAI 兼容客户端的 Base URL 改为 <code>https://api.cachedeep.com/v1</code>，即可完成第一笔调用。</p><p><a href=\"{{console_url}}\">前往控制台创建密钥并测试</a></p><p style=\"color:#666;font-size:13px;\">支持模型：deepseek-v4.1-flash（双时段均约官方半价）与 kimi-k3.2-flash（232K 上下文，仅支持 /v1/chat/completions）。</p>",
  },
  {
    id: "welcome_nudge_48h:en:1",
    slug: "welcome_nudge_48h",
    locale: "en",
    category: "lifecycle",
    subject_tpl: "Your 1 free Deep trial credit is ready to use",
    text_tpl:
      "Hi {{username}},\n\nYour CacheDeep account still has {{balance_deep}} Deep waiting (1 Deep = $0.10).\nPoint any OpenAI-compatible client to https://api.cachedeep.com/v1 to send your first call in 30 seconds.\n\nCreate a key and run a live test in your console:\n{{console_url}}\n\nAvailable models: deepseek-v4.1-flash (half official rate peak & off-peak) and kimi-k3.2-flash (232K context, /v1/chat/completions only).",
    html_tpl:
      "<p>Hi {{username}},</p><p>Your CacheDeep account still has <strong>{{balance_deep}} Deep</strong> waiting (1 Deep = $0.10).</p><p>Point any OpenAI-compatible client to <code>https://api.cachedeep.com/v1</code> to send your first call in 30 seconds.</p><p><a href=\"{{console_url}}\">Open Console &amp; Run a Test</a></p><p style=\"color:#666;font-size:13px;\">Models: deepseek-v4.1-flash (half official peak &amp; off-peak) and kimi-k3.2-flash (232K context, /v1/chat/completions only).</p>",
  },

  // --- low_balance (lifecycle utility) ---
  {
    id: "low_balance:zh-Hant:1",
    slug: "low_balance",
    locale: "zh-Hant",
    category: "lifecycle",
    subject_tpl: "CacheDeep 餘額提醒：剩餘 {{balance_deep}} Deep",
    text_tpl:
      "您好 {{username}}，\n\n您的帳戶餘額已低於提醒門檻（{{threshold_deep}} Deep），目前剩餘 {{balance_deep}} Deep。\n為避免執行中的開發工具或代理流程中斷，建議提前補充餘額。\n\n前往儲值：\n{{billing_url}}\n\n您可隨時於控制台「設定」調整此門檻或關閉餘額提醒。",
    html_tpl:
      "<p>您好 {{username}}，</p><p>您的帳戶餘額已低於設定門檻（{{threshold_deep}} Deep），目前剩餘 <strong>{{balance_deep}} Deep</strong>。</p><p>為避免開發工具或代理流程中斷，建議提前補充餘額。</p><p><a href=\"{{billing_url}}\">前往控制台儲值</a></p><p style=\"color:#666;font-size:13px;\">您可隨時於控制台設定頁面調整提醒門檻或關閉此通知。</p>",
  },
  {
    id: "low_balance:zh-Hans:1",
    slug: "low_balance",
    locale: "zh-Hans",
    category: "lifecycle",
    subject_tpl: "CacheDeep 余额提醒：剩余 {{balance_deep}} Deep",
    text_tpl:
      "您好 {{username}}，\n\n您的账户余额已低于提醒阈值（{{threshold_deep}} Deep），当前剩余 {{balance_deep}} Deep。\n为避免运行中的开发工具或代理流程中断，建议提前充值。\n\n前往充值：\n{{billing_url}}\n\n您可随时在控制台“设置”调整此阈值或关闭余额提醒。",
    html_tpl:
      "<p>您好 {{username}}，</p><p>您的账户余额已低于设定阈值（{{threshold_deep}} Deep），当前剩余 <strong>{{balance_deep}} Deep</strong>。</p><p>为避免开发工具或代理流程中断，建议提前充值。</p><p><a href=\"{{billing_url}}\">前往控制台充值</a></p><p style=\"color:#666;font-size:13px;\">您可随时在控制台设置页面调整提醒阈值或关闭此通知。</p>",
  },
  {
    id: "low_balance:en:1",
    slug: "low_balance",
    locale: "en",
    category: "lifecycle",
    subject_tpl: "Low balance alert: {{balance_deep}} Deep remaining",
    text_tpl:
      "Hi {{username}},\n\nYour CacheDeep balance has dropped to {{balance_deep}} Deep (below your {{threshold_deep}} Deep alert threshold).\nTop up ahead of time to keep your coding tools and agent loops running smoothly.\n\nTop up your balance:\n{{billing_url}}\n\nYou can adjust or mute this alert anytime in Console Settings.",
    html_tpl:
      "<p>Hi {{username}},</p><p>Your CacheDeep balance has dropped to <strong>{{balance_deep}} Deep</strong> (below your {{threshold_deep}} Deep threshold).</p><p>Top up ahead of time to avoid interrupting running tools or agents.</p><p><a href=\"{{billing_url}}\">Top Up in Console</a></p><p style=\"color:#666;font-size:13px;\">Adjust or mute this alert anytime in Console Settings.</p>",
  },

  // --- winback_14d (lifecycle) ---
  {
    id: "winback_14d:zh-Hant:1",
    slug: "winback_14d",
    locale: "zh-Hant",
    category: "lifecycle",
    subject_tpl: "近期問候：CacheDeep 最新功能與穩定性更新",
    text_tpl:
      "您好 {{username}}，\n\n有一段時間沒看到您的 API 呼叫了，想向您簡單同步近期的改進：\n- deepseek-v4.1-flash 高峰與離峰皆維持官方半價，前綴快取命中單價低至 1/50。\n- 已提供 kimi-k3.2-flash（232K 上下文、全日固定價，僅支援 /v1/chat/completions）。\n- 您的帳戶目前餘額為 {{balance_deep}} Deep，餘額不會過期。\n\n若上次使用時遇到延遲、參數相容或計費疑問，歡迎直接回覆這封信告訴我們。\n\n前往控制台：\n{{console_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><p>有一段時間沒看到您的 API 呼叫了，向您同步近期的更新：</p><ul><li><code>deepseek-v4.1-flash</code> 高峰與離峰皆維持官方半價，快取命中單價低至 1/50。</li><li>已支援 <code>kimi-k3.2-flash</code>（232K 上下文、全日固定價，僅支援 /v1/chat/completions）。</li><li>您的目前餘額為 <strong>{{balance_deep}} Deep</strong>，餘額不會過期。</li></ul><p>若之前使用遇到任何延遲、參數或計費疑問，歡迎直接回信聯繫我們。</p><p><a href=\"{{console_url}}\">前往控制台</a></p>",
  },
  {
    id: "winback_14d:zh-Hans:1",
    slug: "winback_14d",
    locale: "zh-Hans",
    category: "lifecycle",
    subject_tpl: "近期问候：CacheDeep 最新功能与稳定性更新",
    text_tpl:
      "您好 {{username}}，\n\n有一段时间没看到您的 API 调用了，向您同步近期的改进：\n- deepseek-v4.1-flash 高峰与离峰均维持官方半价，前缀缓存命中单价低至 1/50。\n- 已提供 kimi-k3.2-flash（232K 上下文、全日固定价，仅支持 /v1/chat/completions）。\n- 您的账户当前余额为 {{balance_deep}} Deep，余额不会过期。\n\n若上次使用时遇到延迟、参数兼容或计费疑问，欢迎直接回复这封邮件告诉我们。\n\n前往控制台：\n{{console_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><p>有一段时间没看到您的 API 调用了，向您同步近期的更新：</p><ul><li><code>deepseek-v4.1-flash</code> 高峰与离峰均维持官方半价，缓存命中单价低至 1/50。</li><li>已支持 <code>kimi-k3.2-flash</code>（232K 上下文、全日固定价，仅支持 /v1/chat/completions）。</li><li>您的当前余额为 <strong>{{balance_deep}} Deep</strong>，余额不会过期。</li></ul><p>若之前使用遇到任何延迟、参数或计费疑问，欢迎直接回信联系我们。</p><p><a href=\"{{console_url}}\">前往控制台</a></p>",
  },
  {
    id: "winback_14d:en:1",
    slug: "winback_14d",
    locale: "en",
    category: "lifecycle",
    subject_tpl: "Checking in: recent CacheDeep improvements",
    text_tpl:
      "Hi {{username}},\n\nWe noticed you haven't sent requests recently and wanted to share a quick update:\n- deepseek-v4.1-flash remains half official pricing in both peak and off-peak windows, with cache hits at 1/50 input rate.\n- kimi-k3.2-flash is live with 232K context at a flat all-day rate (/v1/chat/completions only).\n- Your current balance is {{balance_deep}} Deep and does not expire.\n\nIf you ran into latency, compatibility, or billing friction last time, just reply to this email.\n\nOpen console:\n{{console_url}}",
    html_tpl:
      "<p>Hi {{username}},</p><p>We noticed you haven't sent requests recently and wanted to share a quick update:</p><ul><li><code>deepseek-v4.1-flash</code> stays half official pricing in both peak and off-peak windows, with cache hits at 1/50 input rate.</li><li><code>kimi-k3.2-flash</code> is live with 232K context at a flat all-day rate (<code>/v1/chat/completions</code> only).</li><li>Your current balance is <strong>{{balance_deep}} Deep</strong> and never expires.</li></ul><p>If anything got in your way last time, simply reply to this email.</p><p><a href=\"{{console_url}}\">Open Console</a></p>",
  },

  // --- winback_30d_2deep (lifecycle, prior-paid comeback credit) ---
  {
    id: "winback_30d_2deep:zh-Hant:1",
    slug: "winback_30d_2deep",
    locale: "zh-Hant",
    category: "lifecycle",
    subject_tpl: "好久不見：已為您發放 {{comeback_deep}} Deep 回歸體驗額度",
    text_tpl:
      "您好 {{username}}，\n\n感謝您過去對 CacheDeep 的支持！由於您已超過 30 天未呼叫服務，我們已為您的帳戶自動補入 {{comeback_deep}} Deep 回歸體驗額度（目前餘額約 {{balance_deep}} Deep，不可提現、無使用期限）。\n\n歡迎隨時回來測試最新的回應速度與快取節費效果。若您對功能或計費有任何建議，歡迎直接回覆這封信。\n\n立即返回控制台：\n{{console_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><p>感謝您過去對 CacheDeep 的支持！由於您已超過 30 天未呼叫服務，我們已為您的帳戶自動發放 <strong>{{comeback_deep}} Deep</strong> 回歸體驗額度（目前餘額約 {{balance_deep}} Deep，不可提現）。</p><p>歡迎回來實測最新的回應速度與快取節費效果；若有任何建議，歡迎直接回信告訴我們。</p><p><a href=\"{{console_url}}\">立即返回控制台</a></p>",
  },
  {
    id: "winback_30d_2deep:zh-Hans:1",
    slug: "winback_30d_2deep",
    locale: "zh-Hans",
    category: "lifecycle",
    subject_tpl: "好久不见：已为您发放 {{comeback_deep}} Deep 回归体验额度",
    text_tpl:
      "您好 {{username}}，\n\n感谢您过去对 CacheDeep 的支持！由于您已超过 30 天未调用服务，我们已为您的账户自动补入 {{comeback_deep}} Deep 回归体验额度（当前余额约 {{balance_deep}} Deep，不可提现、无使用期限）。\n\n欢迎随时回来测试最新的响应速度与缓存节费效果。若您对功能或计费有任何建议，欢迎直接回复这封邮件。\n\n立即返回控制台：\n{{console_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><p>感谢您过去对 CacheDeep 的支持！由于您已超过 30 天未调用服务，我们已为您的账户自动发放 <strong>{{comeback_deep}} Deep</strong> 回归体验额度（当前余额约 {{balance_deep}} Deep，不可提现）。</p><p>欢迎回来实测最新的响应速度与缓存节费效果；若有任何建议，欢迎直接回信告诉我们。</p><p><a href=\"{{console_url}}\">立即返回控制台</a></p>",
  },
  {
    id: "winback_30d_2deep:en:1",
    slug: "winback_30d_2deep",
    locale: "en",
    category: "lifecycle",
    subject_tpl: "Welcome back: we added {{comeback_deep}} Deep to your account",
    text_tpl:
      "Hi {{username}},\n\nThank you for supporting CacheDeep in the past. Since it has been over 30 days since your last API call, we added {{comeback_deep}} Deep as a comeback credit (current balance ~{{balance_deep}} Deep; non-withdrawable).\n\nFeel free to test our latest latency and cache-hit savings anytime. Reply directly if you have feedback.\n\nOpen console:\n{{console_url}}",
    html_tpl:
      "<p>Hi {{username}},</p><p>Thank you for supporting CacheDeep. Since it has been over 30 days since your last call, we added <strong>{{comeback_deep}} Deep</strong> as a comeback credit (balance ~{{balance_deep}} Deep; non-withdrawable).</p><p>Feel free to benchmark our latest latency and cache-hit savings anytime, or reply directly with feedback.</p><p><a href=\"{{console_url}}\">Return to Console</a></p>",
  },

  // --- checkout_abandon (lifecycle) ---
  {
    id: "checkout_abandon:zh-Hant:1",
    slug: "checkout_abandon",
    locale: "zh-Hant",
    category: "lifecycle",
    subject_tpl: "您的 CacheDeep 儲值尚未完成",
    text_tpl:
      "您好 {{username}}，\n\n我們注意到您剛才開啟的儲值訂單尚未完成付款。如已付款，系統通常會於數分鐘內自動入帳，請勿重複下單。\n若您中途遇到付款疑問，可返回控制台繼續結帳（支援支付寶 OPCPay 與 Stripe HKD 信用卡／微信支付）。\n\n小提醒：全員首次付費累計滿 50 Deep，系統額外贈送 10 Deep。\n\n前往控制台儲值頁：\n{{billing_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><p>我們注意到您剛才開啟的儲值訂單尚未完成付款。如您已完成付款，系統會在數分鐘內自動入帳，請勿重複下單。</p><p>若需繼續結帳，可返回控制台（支援支付寶 OPCPay 與 Stripe HKD 信用卡／微信支付）。全員首次付費累計滿 50 Deep，系統另贈 <strong>10 Deep</strong>。</p><p><a href=\"{{billing_url}}\">前往控制台儲值頁</a></p>",
  },
  {
    id: "checkout_abandon:zh-Hans:1",
    slug: "checkout_abandon",
    locale: "zh-Hans",
    category: "lifecycle",
    subject_tpl: "您的 CacheDeep 充值尚未完成",
    text_tpl:
      "您好 {{username}}，\n\n我们注意到您刚才发起的充值订单尚未完成付款。如已付款，系统通常会在数分钟内自动入账，请勿重复下单。\n若您中途遇到付款疑问，可返回控制台继续结账（支持支付宝 OPCPay 与 Stripe HKD 信用卡／微信支付）。\n\n小提示：全员首次付费累计满 50 Deep，系统额外赠送 10 Deep。\n\n前往控制台充值页：\n{{billing_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><p>我们注意到您刚才发起的充值订单尚未完成付款。如您已完成付款，系统会在数分钟内自动入账，请勿重复下单。</p><p>若需继续结账，可返回控制台（支持支付宝 OPCPay 与 Stripe HKD 信用卡／微信支付）。全员首次付费累计满 50 Deep，系统另赠 <strong>10 Deep</strong>。</p><p><a href=\"{{billing_url}}\">前往控制台充值页</a></p>",
  },
  {
    id: "checkout_abandon:en:1",
    slug: "checkout_abandon",
    locale: "en",
    category: "lifecycle",
    subject_tpl: "Your CacheDeep top-up wasn't completed",
    text_tpl:
      "Hi {{username}},\n\nIt looks like your recent top-up checkout wasn't finished. If you already completed payment, your balance updates automatically within minutes — please do not pay twice.\n\nIf you want to resume checkout, head back to your console (Alipay via OPCPay, or card & WeChat Pay via Stripe HKD). Note: first-time cumulative top-ups of 50+ Deep receive +10 bonus Deep.\n\nResume in console:\n{{billing_url}}",
    html_tpl:
      "<p>Hi {{username}},</p><p>It looks like your recent top-up checkout wasn't finished. If you already paid, your balance updates automatically — please do not pay twice.</p><p>Resume anytime in your console (Alipay/OPCPay or Stripe HKD card/WeChat Pay). First-time cumulative top-ups of 50+ Deep receive <strong>+10 bonus Deep</strong>.</p><p><a href=\"{{billing_url}}\">Open Billing in Console</a></p>",
  },

  // --- ticket_reply (transactional — bypasses marketing opt-out) ---
  {
    id: "ticket_reply:zh-Hant:1",
    slug: "ticket_reply",
    locale: "zh-Hant",
    category: "transactional",
    subject_tpl: "工單回覆：{{ticket_subject}}",
    text_tpl:
      "您好 {{username}}，\n\n您的支援工單「{{ticket_subject}}」有新回覆：\n\n{{reply_preview}}\n\n前往控制台檢視完整對話並回覆：\n{{ticket_url}}\n\n（為保護帳戶安全，請勿在訊息或信件中貼上 API 金鑰或密碼。）",
    html_tpl:
      "<p>您好 {{username}}，</p><p>您的支援工單「<strong>{{ticket_subject}}</strong>」有新回覆：</p><blockquote style=\"border-left:3px solid #ddd;padding:6px 12px;margin:12px 0;color:#333;\">{{reply_preview}}</blockquote><p><a href=\"{{ticket_url}}\">前往控制台檢視完整對話</a></p><p style=\"color:#666;font-size:12px;\">為保護帳戶安全，請勿在訊息或信件中貼上 API 金鑰或密碼。</p>",
  },
  {
    id: "ticket_reply:zh-Hans:1",
    slug: "ticket_reply",
    locale: "zh-Hans",
    category: "transactional",
    subject_tpl: "工单回复：{{ticket_subject}}",
    text_tpl:
      "您好 {{username}}，\n\n您的支持工单“{{ticket_subject}}”有新回复：\n\n{{reply_preview}}\n\n前往控制台查看完整对话并回复：\n{{ticket_url}}\n\n（为保护账户安全，请勿在消息或邮件中粘贴 API 密钥或密码。）",
    html_tpl:
      "<p>您好 {{username}}，</p><p>您的支持工单“<strong>{{ticket_subject}}</strong>”有新回复：</p><blockquote style=\"border-left:3px solid #ddd;padding:6px 12px;margin:12px 0;color:#333;\">{{reply_preview}}</blockquote><p><a href=\"{{ticket_url}}\">前往控制台查看完整对话</a></p><p style=\"color:#666;font-size:12px;\">为保护账户安全，请勿在消息或邮件中粘贴 API 密钥或密码。</p>",
  },
  {
    id: "ticket_reply:en:1",
    slug: "ticket_reply",
    locale: "en",
    category: "transactional",
    subject_tpl: "New reply on ticket: {{ticket_subject}}",
    text_tpl:
      "Hi {{username}},\n\nThere is a new reply on your support ticket \"{{ticket_subject}}\":\n\n{{reply_preview}}\n\nView the full thread and reply in your console:\n{{ticket_url}}\n\n(Never paste API keys or passwords into tickets or emails.)",
    html_tpl:
      "<p>Hi {{username}},</p><p>There is a new reply on your support ticket <strong>{{ticket_subject}}</strong>:</p><blockquote style=\"border-left:3px solid #ddd;padding:6px 12px;margin:12px 0;color:#333;\">{{reply_preview}}</blockquote><p><a href=\"{{ticket_url}}\">View Full Thread in Console</a></p><p style=\"color:#666;font-size:12px;\">Never paste API keys or passwords into tickets or emails.</p>",
  },

  // --- changelog_update (marketing — strict opt-in) ---
  {
    id: "changelog_update:zh-Hant:1",
    slug: "changelog_update",
    locale: "zh-Hant",
    category: "marketing",
    subject_tpl: "CacheDeep 更新日誌：{{changelog_title}}",
    text_tpl:
      "您好 {{username}}，\n\n{{changelog_title}}\n\n{{changelog_summary}}\n\n閱讀完整更新內容：\n{{changelog_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><h3 style=\"margin:8px 0;\">{{changelog_title}}</h3><p>{{changelog_summary}}</p><p><a href=\"{{changelog_url}}\">閱讀完整更新內容</a></p>",
  },
  {
    id: "changelog_update:zh-Hans:1",
    slug: "changelog_update",
    locale: "zh-Hans",
    category: "marketing",
    subject_tpl: "CacheDeep 更新日志：{{changelog_title}}",
    text_tpl:
      "您好 {{username}}，\n\n{{changelog_title}}\n\n{{changelog_summary}}\n\n阅读完整更新内容：\n{{changelog_url}}",
    html_tpl:
      "<p>您好 {{username}}，</p><h3 style=\"margin:8px 0;\">{{changelog_title}}</h3><p>{{changelog_summary}}</p><p><a href=\"{{changelog_url}}\">阅读完整更新内容</a></p>",
  },
  {
    id: "changelog_update:en:1",
    slug: "changelog_update",
    locale: "en",
    category: "marketing",
    subject_tpl: "CacheDeep Changelog: {{changelog_title}}",
    text_tpl:
      "Hi {{username}},\n\n{{changelog_title}}\n\n{{changelog_summary}}\n\nRead the full update:\n{{changelog_url}}",
    html_tpl:
      "<p>Hi {{username}},</p><h3 style=\"margin:8px 0;\">{{changelog_title}}</h3><p>{{changelog_summary}}</p><p><a href=\"{{changelog_url}}\">Read Full Update</a></p>",
  },
]);

function defaultDataDir() {
  return process.env.CD_PAY_DATA_DIR || path.resolve(__dirname, "..", "data");
}

export function defaultEmailDbPath() {
  return process.env.CD_EMAIL_DB_PATH || path.join(defaultDataDir(), "email.db");
}

function ensureFilePermissions(filePath) {
  if (filePath === ":memory:") return;
  try {
    let mode = 0o600;
    if (fs.statSync(path.dirname(filePath)).mode & 0o2000) mode = 0o640;
    fs.chmodSync(filePath, mode);
  } catch {
    /* best effort */
  }
}

export function utcDayBoundsMs(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return { start, end: start + 86_400_000, day: new Date(start).toISOString().slice(0, 10) };
}

/**
 * Open and migrate the dedicated email SQLite database.
 * @param {{ dbPath?: string, seed?: boolean }} [opts]
 */
export function openEmailDb(opts = {}) {
  const dbPath = opts.dbPath || defaultEmailDbPath();
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") ensureFilePermissions(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS email_preferences (
      user_id INTEGER PRIMARY KEY,
      email_canonical TEXT NOT NULL,
      locale TEXT NOT NULL DEFAULT 'zh-Hant',
      product_news INTEGER NOT NULL DEFAULT 0,
      lifecycle_nudges INTEGER NOT NULL DEFAULT 1,
      promos INTEGER NOT NULL DEFAULT 0,
      low_balance_enabled INTEGER NOT NULL DEFAULT 1,
      low_balance_deep REAL NOT NULL DEFAULT 5.0,
      updated_at INTEGER NOT NULL,
      updated_via TEXT NOT NULL DEFAULT 'system'
    );
    CREATE INDEX IF NOT EXISTS idx_email_prefs_canonical ON email_preferences(email_canonical);

    CREATE TABLE IF NOT EXISTS email_suppressions (
      email_canonical TEXT PRIMARY KEY,
      reason TEXT NOT NULL CHECK(reason IN ('hard_bounce','complaint','manual','disposable','invalid')),
      source_event_id TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS email_templates (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      locale TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('transactional','lifecycle','marketing')),
      subject_tpl TEXT NOT NULL,
      text_tpl TEXT NOT NULL,
      html_tpl TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at INTEGER NOT NULL,
      UNIQUE(slug, locale, version)
    );
    CREATE INDEX IF NOT EXISTS idx_email_tpl_lookup ON email_templates(slug, locale, active);

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('broadcast','automation','changelog')),
      template_slug TEXT NOT NULL,
      subject_override TEXT,
      text_override TEXT,
      segment_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL CHECK(status IN ('draft','previewed','queued','sending','paused','completed','cancelled')),
      total_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      cursor_user_id INTEGER NOT NULL DEFAULT 0,
      dry_run INTEGER NOT NULL DEFAULT 0,
      daily_cap INTEGER NOT NULL DEFAULT 90,
      created_by TEXT NOT NULL DEFAULT 'system',
      approved_at INTEGER,
      created_at INTEGER NOT NULL,
      finished_at INTEGER,
      last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_email_campaigns_status ON email_campaigns(status, created_at);

    CREATE TABLE IF NOT EXISTS email_send_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id TEXT,
      user_id INTEGER,
      email_canonical TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('transactional','lifecycle','marketing')),
      trigger_key TEXT,
      dedupe_key TEXT UNIQUE,
      provider TEXT NOT NULL DEFAULT 'resend',
      provider_msg_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('queued','sent','skipped','failed','bounced','complained')),
      skip_reason TEXT,
      error_code TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      sent_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_email_log_campaign ON email_send_log(campaign_id, status);
    CREATE INDEX IF NOT EXISTS idx_email_log_provider ON email_send_log(provider_msg_id);
    CREATE INDEX IF NOT EXISTS idx_email_log_sent_at ON email_send_log(sent_at, status, category);
    CREATE INDEX IF NOT EXISTS idx_email_log_user ON email_send_log(user_id, created_at);

    CREATE TABLE IF NOT EXISTS email_webhook_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      email_canonical TEXT,
      payload_hash TEXT NOT NULL,
      processed_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at INTEGER NOT NULL
    );
  `);

  if (opts.seed !== false) {
    seedDefaults(db);
  }

  return {
    db,
    dbPath,
    close() {
      db.close();
    },
  };
}

function seedDefaults(db) {
  const now = Date.now();
  const hasSettings = db.prepare("SELECT 1 FROM email_settings WHERE key = 'config'").get();
  if (!hasSettings) {
    db.prepare(
      "INSERT INTO email_settings(key, value_json, updated_by, updated_at) VALUES ('config', ?, 'system', ?)"
    ).run(JSON.stringify(DEFAULT_EMAIL_SETTINGS), now);
  }

  const upsertTpl = db.prepare(`
    INSERT OR IGNORE INTO email_templates
      (id, slug, locale, category, subject_tpl, text_tpl, html_tpl, version, active, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 'system', ?)
  `);
  for (const t of SEEDED_TEMPLATES) {
    upsertTpl.run(t.id, t.slug, t.locale, t.category, t.subject_tpl, t.text_tpl, t.html_tpl, now);
  }
}

let singleton = null;
export function getEmailDb() {
  if (!singleton) singleton = openEmailDb();
  return singleton;
}

export function resetEmailDbForTests() {
  try {
    singleton?.close();
  } catch {
    /* ignore */
  }
  singleton = null;
}

export function normalizeSettings(raw = {}, prev = DEFAULT_EMAIL_SETTINGS) {
  const clampNum = (v, min, max, fallback) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const safeAddr = (v, fallback) => {
    const s = String(v ?? "").trim();
    if (!s || s.length > 160 || /[\r\n]/.test(s) || !/@/.test(s)) return fallback;
    return s;
  };
  const safeOrigin = (v, fallback) => {
    const s = String(v ?? "").trim().replace(/\/+$/, "");
    try {
      const u = new URL(s);
      if (u.protocol === "https:" || (u.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/.test(u.hostname))) {
        return `${u.protocol}//${u.host}`;
      }
    } catch {
      /* fallback */
    }
    return fallback;
  };

  const pt = prev.triggers || DEFAULT_EMAIL_SETTINGS.triggers;
  const rt = raw.triggers && typeof raw.triggers === "object" ? raw.triggers : {};
  const bool = (v, fallback) => (typeof v === "boolean" ? v : v === 1 || v === "1" || v === "true" ? true : v === 0 || v === "0" || v === "false" ? false : fallback);

  const dailyCap = Math.trunc(clampNum(raw.dailyCap, 1, 100_000, prev.dailyCap));
  const otpReserve = Math.trunc(clampNum(raw.otpReserve, 0, Math.min(dailyCap, 5_000), prev.otpReserve));

  return {
    enabled: bool(raw.enabled, prev.enabled),
    dailyCap,
    otpReserve,
    fromAuth: safeAddr(raw.fromAuth, prev.fromAuth),
    fromNews: safeAddr(raw.fromNews, prev.fromNews),
    replyTo: safeAddr(raw.replyTo, prev.replyTo),
    publicOrigin: safeOrigin(raw.publicOrigin, prev.publicOrigin),
    batchSize: Math.trunc(clampNum(raw.batchSize, 1, 100, prev.batchSize)),
    triggers: {
      welcome48h: bool(rt.welcome48h, pt.welcome48h),
      lowBalance: bool(rt.lowBalance, pt.lowBalance),
      lowBalanceDeep: Math.round(clampNum(rt.lowBalanceDeep, 0.1, 500, pt.lowBalanceDeep) * 100) / 100,
      abandon2h: bool(rt.abandon2h, pt.abandon2h),
      winback14d: bool(rt.winback14d, pt.winback14d),
      winback30d: bool(rt.winback30d, pt.winback30d),
      comebackDeep: Math.round(clampNum(rt.comebackDeep, 0, 50, pt.comebackDeep) * 100) / 100,
      comebackEnabled: bool(rt.comebackEnabled, pt.comebackEnabled),
      ticketReply: bool(rt.ticketReply, pt.ticketReply),
    },
  };
}

export function getEmailSettings(db) {
  const row = db.prepare("SELECT value_json, updated_by, updated_at FROM email_settings WHERE key = 'config'").get();
  if (!row) return { ...DEFAULT_EMAIL_SETTINGS, triggers: { ...DEFAULT_EMAIL_SETTINGS.triggers } };
  try {
    return normalizeSettings(JSON.parse(row.value_json), DEFAULT_EMAIL_SETTINGS);
  } catch {
    return { ...DEFAULT_EMAIL_SETTINGS, triggers: { ...DEFAULT_EMAIL_SETTINGS.triggers } };
  }
}

export function saveEmailSettings(db, patch = {}, by = "admin") {
  const prev = getEmailSettings(db);
  const next = normalizeSettings(patch, prev);
  db.prepare(
    `INSERT INTO email_settings(key, value_json, updated_by, updated_at)
     VALUES ('config', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(JSON.stringify(next), String(by || "admin").slice(0, 64), Date.now());
  return next;
}

export function getUserPrefs(db, userId, emailCanonical = "") {
  const uid = Number(userId);
  let row = uid > 0 ? db.prepare("SELECT * FROM email_preferences WHERE user_id = ?").get(uid) : null;
  if (!row && emailCanonical) {
    row = db.prepare("SELECT * FROM email_preferences WHERE email_canonical = ? ORDER BY updated_at DESC LIMIT 1").get(emailCanonical);
  }
  if (!row) {
    return {
      user_id: uid || 0,
      email_canonical: emailCanonical || "",
      locale: "zh-Hant",
      product_news: 0,
      lifecycle_nudges: 1,
      promos: 0,
      low_balance_enabled: 1,
      low_balance_deep: DEFAULT_EMAIL_SETTINGS.triggers.lowBalanceDeep,
      updated_at: null,
      updated_via: "default",
    };
  }
  return row;
}

export function upsertUserPrefs(db, userId, emailCanonical, patch = {}, via = "console") {
  const uid = Number(userId);
  if (!(uid > 0)) throw new Error("invalid_user_id");
  const cur = getUserPrefs(db, uid, emailCanonical);
  const locale = ["zh-Hant", "zh-Hans", "en"].includes(patch.locale) ? patch.locale : cur.locale;
  const flag = (v, fb) => (v == null ? fb : v ? 1 : 0);
  const lowDeep = patch.low_balance_deep != null && Number.isFinite(Number(patch.low_balance_deep))
    ? Math.min(500, Math.max(0.1, Math.round(Number(patch.low_balance_deep) * 100) / 100))
    : Number(cur.low_balance_deep) || 5;
  const next = {
    user_id: uid,
    email_canonical: String(emailCanonical || cur.email_canonical || "").trim().toLowerCase(),
    locale,
    product_news: flag(patch.product_news, cur.product_news),
    lifecycle_nudges: flag(patch.lifecycle_nudges, cur.lifecycle_nudges),
    promos: flag(patch.promos, cur.promos),
    low_balance_enabled: flag(patch.low_balance_enabled, cur.low_balance_enabled),
    low_balance_deep: lowDeep,
    updated_at: Date.now(),
    updated_via: String(via || "console").slice(0, 32),
  };
  db.prepare(`
    INSERT INTO email_preferences
      (user_id, email_canonical, locale, product_news, lifecycle_nudges, promos, low_balance_enabled, low_balance_deep, updated_at, updated_via)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      email_canonical = excluded.email_canonical,
      locale = excluded.locale,
      product_news = excluded.product_news,
      lifecycle_nudges = excluded.lifecycle_nudges,
      promos = excluded.promos,
      low_balance_enabled = excluded.low_balance_enabled,
      low_balance_deep = excluded.low_balance_deep,
      updated_at = excluded.updated_at,
      updated_via = excluded.updated_via
  `).run(
    next.user_id,
    next.email_canonical,
    next.locale,
    next.product_news,
    next.lifecycle_nudges,
    next.promos,
    next.low_balance_enabled,
    next.low_balance_deep,
    next.updated_at,
    next.updated_via
  );
  return next;
}

export function isSuppressed(db, emailCanonical, nowMs = Date.now()) {
  if (!emailCanonical) return true;
  const row = db
    .prepare("SELECT reason, expires_at FROM email_suppressions WHERE email_canonical = ?")
    .get(String(emailCanonical).trim().toLowerCase());
  if (!row) return false;
  if (row.expires_at != null && row.expires_at <= nowMs) return false;
  return row.reason;
}

export function addSuppression(db, { emailCanonical, reason, sourceEventId = null, note = "", expiresAt = null }) {
  const email = String(emailCanonical || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return false;
  const allowed = new Set(["hard_bounce", "complaint", "manual", "disposable", "invalid"]);
  const r = allowed.has(reason) ? reason : "manual";
  db.prepare(`
    INSERT INTO email_suppressions(email_canonical, reason, source_event_id, note, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(email_canonical) DO UPDATE SET
      reason = excluded.reason,
      source_event_id = COALESCE(excluded.source_event_id, email_suppressions.source_event_id),
      note = excluded.note,
      created_at = excluded.created_at,
      expires_at = excluded.expires_at
  `).run(email, r, sourceEventId, String(note || "").slice(0, 200), Date.now(), expiresAt);
  return true;
}

export function removeSuppression(db, emailCanonical) {
  const email = String(emailCanonical || "").trim().toLowerCase();
  return db.prepare("DELETE FROM email_suppressions WHERE email_canonical = ?").run(email).changes > 0;
}

export function listSuppressions(db, { limit = 100, offset = 0, q = "" } = {}) {
  const lim = Math.min(200, Math.max(1, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  if (q) {
    const like = `%${String(q).trim().toLowerCase()}%`;
    const total = db.prepare("SELECT COUNT(*) AS n FROM email_suppressions WHERE email_canonical LIKE ? OR reason LIKE ?").get(like, like).n;
    const items = db
      .prepare("SELECT * FROM email_suppressions WHERE email_canonical LIKE ? OR reason LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?")
      .all(like, like, lim, off);
    return { total, items };
  }
  const total = db.prepare("SELECT COUNT(*) AS n FROM email_suppressions").get().n;
  const items = db.prepare("SELECT * FROM email_suppressions ORDER BY created_at DESC LIMIT ? OFFSET ?").all(lim, off);
  return { total, items };
}

export function getActiveTemplate(db, slug, locale = "zh-Hant") {
  const loc = ["zh-Hant", "zh-Hans", "en"].includes(locale) ? locale : "zh-Hant";
  let row = db
    .prepare("SELECT * FROM email_templates WHERE slug = ? AND locale = ? AND active = 1 ORDER BY version DESC LIMIT 1")
    .get(slug, loc);
  if (!row && loc !== "zh-Hant") {
    row = db
      .prepare("SELECT * FROM email_templates WHERE slug = ? AND locale = 'zh-Hant' AND active = 1 ORDER BY version DESC LIMIT 1")
      .get(slug);
  }
  return row || null;
}

export function listTemplates(db) {
  return db
    .prepare("SELECT * FROM email_templates WHERE active = 1 ORDER BY slug ASC, locale ASC")
    .all();
}

export function saveTemplate(db, { slug, locale, category, subject_tpl, text_tpl, html_tpl }, by = "admin") {
  const s = String(slug || "").trim();
  const loc = ["zh-Hant", "zh-Hans", "en"].includes(locale) ? locale : "zh-Hant";
  const cat = ["transactional", "lifecycle", "marketing"].includes(category) ? category : "lifecycle";
  if (!/^[a-z0-9_]{2,48}$/.test(s)) throw new Error("invalid_template_slug");
  const cur = db
    .prepare("SELECT COALESCE(MAX(version), 0) AS v FROM email_templates WHERE slug = ? AND locale = ?")
    .get(s, loc);
  const nextVer = (cur?.v || 0) + 1;
  const id = `${s}:${loc}:${nextVer}`;
  db.prepare("UPDATE email_templates SET active = 0 WHERE slug = ? AND locale = ?").run(s, loc);
  db.prepare(`
    INSERT INTO email_templates
      (id, slug, locale, category, subject_tpl, text_tpl, html_tpl, version, active, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    s,
    loc,
    cat,
    String(subject_tpl || "").slice(0, 200),
    String(text_tpl || "").slice(0, 12000),
    String(html_tpl || "").slice(0, 20000),
    nextVer,
    String(by || "admin").slice(0, 64),
    Date.now()
  );
  return db.prepare("SELECT * FROM email_templates WHERE id = ?").get(id);
}

export function countSentToday(db, nowMs = Date.now()) {
  const { start, end } = utcDayBoundsMs(nowMs);
  return db
    .prepare(
      "SELECT COUNT(*) AS n FROM email_send_log WHERE status IN ('sent','bounced','complained') AND sent_at >= ? AND sent_at < ?"
    )
    .get(start, end).n;
}

export function countSentNonTransactionalToday(db, nowMs = Date.now()) {
  const { start, end } = utcDayBoundsMs(nowMs);
  return db
    .prepare(
      "SELECT COUNT(*) AS n FROM email_send_log WHERE category != 'transactional' AND status IN ('sent','bounced','complained') AND sent_at >= ? AND sent_at < ?"
    )
    .get(start, end).n;
}
