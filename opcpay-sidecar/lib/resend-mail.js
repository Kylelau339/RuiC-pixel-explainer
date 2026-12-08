/**
 * Resend transactional mail for sidecar (email-change OTP).
 * Env: RESEND_API_KEY (mock when missing), RESEND_FROM.
 * Never log API key or OTP codes.
 */
import { randomBytes } from "node:crypto";

const RESEND_API = "https://api.resend.com/emails";

/**
 * @typedef {'email_change'|'email_change_notify'|'verify_email'|'password_reset'} MailKind
 */

/**
 * 6-char alphanumeric OTP (matches New API / console preference).
 * @returns {string}
 */
export function createOtpCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/**
 * @param {{ kind: MailKind, to: string, code?: string, oldEmail?: string }} opts
 */
export async function sendTransactional(opts) {
  const key = process.env.RESEND_API_KEY || "";
  const from =
    process.env.RESEND_FROM || "CacheDeep <noreply@cachedeep.com>";
  let subject = "CacheDeep · 通知";
  let bodyText = "";
  if (opts.kind === "email_change") {
    subject = "CacheDeep · 更換 Email 驗證碼";
    bodyText = `您的驗證碼：${opts.code || "————"}\n\n若非本人操作，請忽略此信。驗證碼約 10 分鐘內有效。`;
  } else if (opts.kind === "email_change_notify") {
    subject = "CacheDeep · Email 變更通知";
    bodyText = `您的帳號 Email 已改為新地址。若非本人操作，請立即聯繫 CacheDeep@outlook.com。`;
  } else if (opts.kind === "password_reset") {
    subject = "CacheDeep · 重設密碼";
    bodyText = `重設碼：${opts.code || "————"}`;
  } else {
    subject = "CacheDeep · 驗證 Email";
    bodyText = `驗證碼：${opts.code || "————"}`;
  }

  if (!key) {
    return {
      ok: true,
      mock: true,
      id: `mock_${Date.now().toString(36)}`,
      to: opts.to,
      kind: opts.kind,
      // Echo code only in mock — never when live Resend.
      code: opts.code || null,
      message: "RESEND_API_KEY missing — mock send only",
    };
  }

  const res = await fetch(RESEND_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [opts.to],
      subject,
      text: bodyText,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return {
      ok: false,
      status: res.status,
      error: errText ? "resend_failed" : res.statusText || "resend_failed",
    };
  }
  const data = await res.json().catch(() => ({}));
  return {
    ok: true,
    mock: false,
    id: data.id,
    to: opts.to,
    kind: opts.kind,
  };
}
