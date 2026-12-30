/**
 * Safe allowlisted email template renderer.
 * - Zero arbitrary script/template execution; strict placeholder allowlist.
 * - HTML-escapes interpolated values; validates URLs.
 * - Minimal CN-friendly (QQ/163/Outlook) multipart text + inline-CSS HTML (zero tracking pixels!).
 * - Blocks forbidden internal model IDs, upstream vendor names, and leaked secrets.
 */

export const ALLOWED_VARS = new Set([
  "username",
  "balance_deep",
  "threshold_deep",
  "comeback_deep",
  "saved_usd",
  "unsub_url",
  "console_url",
  "billing_url",
  "ticket_url",
  "ticket_subject",
  "reply_preview",
  "changelog_title",
  "changelog_summary",
  "changelog_url",
  "custom_subject",
  "custom_body",
  "public_origin",
  "support_email",
]);

const URL_VARS = new Set(["unsub_url", "console_url", "billing_url", "ticket_url", "changelog_url", "public_origin"]);

const CONTENT_PATTERNS = [
  { code: "internal_model_eco", re: /\bdeepseek-v4\.1-flash-eco\b|\bkimi-k3\.2-flash-eco\b|-eco\b/i },
  { code: "internal_model_1214", re: /\bdeepseek-v4\.1-flash-1214\b|-eco-1214\b|\b-1214\b/i },
  { code: "upstream_vendor", re: /\bopen-?design\b|\bamr-link\b/i },
  { code: "leaked_secret", re: /\bsk-[A-Za-z0-9]{16,}|\bnap_[A-Za-z0-9_-]{12,}|\bcdmcp_[A-Za-z0-9_-]{12,}|\bwhsec_[A-Za-z0-9+/=]{12,}/ },
];

const HTML_ONLY_PATTERNS = [
  { code: "tracking_pixel", re: /<img[^>]+(width\s*=\s*["']?1["']?|height\s*=\s*["']?1["']?)/i },
  { code: "script_tag", re: /<\s*script\b/i },
];

export function escapeHtml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(u, fallback = "https://cachedeep.com") {
  const s = String(u ?? "").trim();
  if (!s) return fallback;
  try {
    const parsed = new URL(s);
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:" ||
      (parsed.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/.test(parsed.hostname))
    ) {
      return s;
    }
  } catch {
    /* fallback */
  }
  return fallback;
}

/**
 * Scan subject/text/html for leaked internal routing IDs, vendor names, secrets, or tracking pixels.
 * @returns {{ ok: boolean, violations: string[] }}
 */
export function assertNoForbiddenContent(content, { html } = {}) {
  const text = String(content ?? "");
  const htmlText = html != null ? String(html) : text;
  const violations = [];
  for (const rule of CONTENT_PATTERNS) {
    if (rule.re.test(text) || (html != null && rule.re.test(htmlText))) violations.push(rule.code);
  }
  for (const rule of HTML_ONLY_PATTERNS) {
    if (rule.re.test(htmlText)) violations.push(rule.code);
  }
  return { ok: violations.length === 0, violations };
}

function interpolateText(tpl, vars) {
  return String(tpl ?? "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (!ALLOWED_VARS.has(key)) return "";
    const raw = vars[key];
    if (raw == null) return "";
    if (URL_VARS.has(key)) return safeUrl(raw, "");
    return String(raw).replace(/\r\n/g, "\n");
  });
}

function interpolateHtml(tpl, vars) {
  return String(tpl ?? "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (!ALLOWED_VARS.has(key)) return "";
    const raw = vars[key];
    if (raw == null) return "";
    if (URL_VARS.has(key)) return escapeHtml(safeUrl(raw, ""));
    const escaped = escapeHtml(String(raw).replace(/\r\n/g, "\n"));
    return key === "custom_body" || key === "reply_preview" ? escaped.replace(/\n/g, "<br>") : escaped;
  });
}

function footerCopy(locale, unsubUrl, supportEmail, isTransactional) {
  const sup = escapeHtml(supportEmail || "CacheDeep@outlook.com");
  if (isTransactional) {
    if (locale === "en") {
      return {
        text: `\n\n---\nCacheDeep · Transactional notification\nSupport: ${supportEmail || "CacheDeep@outlook.com"}`,
        html: `<hr style="border:none;border-top:1px solid #e5e5e0;margin:24px 0 12px"><p style="font-size:12px;color:#737373;line-height:1.5;margin:0">CacheDeep · 交易與工單通知 / Transactional notice · Support: ${sup}</p>`,
      };
    }
    if (locale === "zh-Hans") {
      return {
        text: `\n\n---\nCacheDeep · 此为账户或工单交易通知\n联系支持：${supportEmail || "CacheDeep@outlook.com"}`,
        html: `<hr style="border:none;border-top:1px solid #e5e5e0;margin:24px 0 12px"><p style="font-size:12px;color:#737373;line-height:1.5;margin:0">CacheDeep · 此为账户或工单交易通知 · 联系支持：${sup}</p>`,
      };
    }
    return {
      text: `\n\n---\nCacheDeep · 此為帳戶或工單交易通知\n聯繫支援：${supportEmail || "CacheDeep@outlook.com"}`,
      html: `<hr style="border:none;border-top:1px solid #e5e5e0;margin:24px 0 12px"><p style="font-size:12px;color:#737373;line-height:1.5;margin:0">CacheDeep · 此為帳戶或工單交易通知 · 聯繫支援：${sup}</p>`,
    };
  }

  const safeUnsub = escapeHtml(safeUrl(unsubUrl, ""));
  if (locale === "en") {
    return {
      text: `\n\n---\nCacheDeep · Reply: ${supportEmail || "CacheDeep@outlook.com"}\nUnsubscribe (one-click): ${safeUrl(unsubUrl, "")}`,
      html: `<hr style="border:none;border-top:1px solid #e5e5e0;margin:24px 0 12px"><p style="font-size:12px;color:#737373;line-height:1.5;margin:0">CacheDeep · Support: ${sup}<br><a href="${safeUnsub}" style="color:#555;">Unsubscribe from non-transactional emails</a></p>`,
    };
  }
  if (locale === "zh-Hans") {
    return {
      text: `\n\n---\nCacheDeep · 联系支持：${supportEmail || "CacheDeep@outlook.com"}\n退订此类邮件：${safeUrl(unsubUrl, "")}`,
      html: `<hr style="border:none;border-top:1px solid #e5e5e0;margin:24px 0 12px"><p style="font-size:12px;color:#737373;line-height:1.5;margin:0">CacheDeep · 联系支持：${sup}<br><a href="${safeUnsub}" style="color:#555;">一键退订此类非交易邮件</a></p>`,
    };
  }
  return {
    text: `\n\n---\nCacheDeep · 聯繫支援：${supportEmail || "CacheDeep@outlook.com"}\n退訂此類郵件：${safeUrl(unsubUrl, "")}`,
    html: `<hr style="border:none;border-top:1px solid #e5e5e0;margin:24px 0 12px"><p style="font-size:12px;color:#737373;line-height:1.5;margin:0">CacheDeep · 聯繫支援：${sup}<br><a href="${safeUnsub}" style="color:#555;">一鍵退訂此類非交易郵件</a></p>`,
  };
}

/**
 * Render subject, plain-text, and minimal HTML for an email template or ad-hoc broadcast.
 * Checks forbidden content before returning.
 */
export function renderEmailContent({ template, subjectOverride, textOverride, vars = {}, locale = "zh-Hant", isTransactional = false, unsubUrl = "", supportEmail = "CacheDeep@outlook.com" }) {
  const safeVars = {
    public_origin: "https://cachedeep.com",
    console_url: "https://cachedeep.com/console/",
    billing_url: "https://cachedeep.com/console/#credits",
    support_email: supportEmail,
    ...vars,
    unsub_url: unsubUrl,
  };

  const subjTpl = subjectOverride || template?.subject_tpl || "{{custom_subject}}";
  const textTpl = textOverride || template?.text_tpl || "{{custom_body}}";
  const htmlTpl = textOverride
    ? `<p style="white-space:pre-line">${escapeHtml(textOverride).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => `{{${k}}}`)}</p>`
    : template?.html_tpl || `<p>{{custom_body}}</p>`;

  const subject = interpolateText(subjTpl, safeVars).replace(/[\r\n]+/g, " ").trim().slice(0, 160);
  const foot = footerCopy(locale, unsubUrl, supportEmail, isTransactional);
  const text = `${interpolateText(textTpl, safeVars).trim()}${foot.text}`;
  const innerHtml = interpolateHtml(htmlTpl, safeVars);
  const html = `<!doctype html><html><body style="margin:0;padding:16px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans TC','PingFang SC',sans-serif;color:#141414;font-size:14px;line-height:1.65;"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e0;padding:24px;"><div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#141414;margin-bottom:16px;">CacheDeep</div>${innerHtml}${foot.html}</div></body></html>`;

  const check = assertNoForbiddenContent(`${subject}\n${text}`, { html });
  if (!check.ok) {
    const err = new Error(`forbidden_email_content:${check.violations.join(",")}`);
    err.code = "forbidden_email_content";
    err.violations = check.violations;
    throw err;
  }

  return { subject, text, html };
}
