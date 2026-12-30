/**
 * Stateless HMAC-SHA256 One-Click Unsubscribe (RFC 8058) + safe GET confirmation page.
 * Security invariants:
 * - GET NEVER mutates database state (prevents Outlook/QQ/enterprise link scanners from auto-unsubscribing users).
 * - POST processes List-Unsubscribe=One-Click immediately with zero session requirement.
 * - Constant-time signature verification via timingSafeEqual; fails closed when secret is absent.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeEmailCanonical } from "./gmail-normalize.js";

export const UNSUB_TTL_SEC = 180 * 86_400;
const VALID_CATS = new Set(["all", "marketing", "lifecycle", "product_news", "promos", "low_balance"]);

function b64uEncode(buf) {
  return Buffer.from(buf).toString("base64url");
}

function b64uDecode(str) {
  return Buffer.from(String(str || ""), "base64url");
}

function escapeHtml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function signDigest(payloadB64, secret) {
  return createHmac("sha256", String(secret)).update(`v1.${payloadB64}`).digest();
}

/**
 * Create a signed stateless unsubscribe token.
 * @param {{ userId: number, email: string, category?: string, ttlSec?: number, nowSec?: number }} opts
 * @param {string} secret
 */
export function signUnsubscribeToken(opts, secret) {
  if (!secret || String(secret).length < 16) {
    throw new Error("missing_unsub_secret");
  }
  const cat = VALID_CATS.has(opts.category) ? opts.category : "all";
  const nowSec = Number.isFinite(opts.nowSec) ? Math.floor(opts.nowSec) : Math.floor(Date.now() / 1000);
  const ttlSec = Number.isFinite(opts.ttlSec) && opts.ttlSec > 0 ? Math.floor(opts.ttlSec) : UNSUB_TTL_SEC;
  const payload = {
    u: Number(opts.userId) || 0,
    e: normalizeEmailCanonical(opts.email || ""),
    cat,
    exp: nowSec + ttlSec,
  };
  if (!payload.e || !payload.e.includes("@")) {
    throw new Error("invalid_email");
  }
  const payloadB64 = b64uEncode(JSON.stringify(payload));
  const sigB64 = b64uEncode(signDigest(payloadB64, secret));
  return `v1.${payloadB64}.${sigB64}`;
}

/**
 * Verify a signed unsubscribe token with timing-safe comparison.
 * @param {string} token
 * @param {string} secret
 * @param {{ nowSec?: number }} [opts]
 */
export function verifyUnsubscribeToken(token, secret, opts = {}) {
  if (!secret || String(secret).length < 16) {
    return { ok: false, error: "missing_unsub_secret" };
  }
  const parts = String(token || "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) {
    return { ok: false, error: "invalid_token" };
  }
  const expected = signDigest(parts[1], secret);
  let actual;
  try {
    actual = b64uDecode(parts[2]);
  } catch {
    return { ok: false, error: "invalid_token" };
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, error: "invalid_signature" };
  }
  let payload;
  try {
    payload = JSON.parse(b64uDecode(parts[1]).toString("utf8"));
  } catch {
    return { ok: false, error: "invalid_payload" };
  }
  const nowSec = Number.isFinite(opts.nowSec) ? Math.floor(opts.nowSec) : Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload?.exp) || payload.exp < nowSec) {
    return { ok: false, error: "token_expired" };
  }
  const email = normalizeEmailCanonical(payload.e || "");
  if (!email || !email.includes("@")) {
    return { ok: false, error: "invalid_payload" };
  }
  return {
    ok: true,
    payload: {
      userId: Number(payload.u) || 0,
      emailCanonical: email,
      category: VALID_CATS.has(payload.cat) ? payload.cat : "all",
      exp: payload.exp,
    },
  };
}

export function buildUnsubscribeUrl(origin, token) {
  const base = String(origin || "https://cachedeep.com").replace(/\/+$/, "");
  return `${base}/api/email/unsubscribe?t=${encodeURIComponent(token)}`;
}

/**
 * RFC 8058 One-Click Unsubscribe headers for all non-transactional emails.
 */
export function buildRfc8058Headers({ origin, token, mailto = "CacheDeep@outlook.com" }) {
  const url = buildUnsubscribeUrl(origin, token);
  const parts = [`<${url}>`];
  const m = String(mailto || "").trim();
  if (m && m.includes("@") && !/[\r\n<>]/.test(m)) {
    parts.push(`<mailto:${m}?subject=unsubscribe>`);
  }
  return {
    "List-Unsubscribe": parts.join(", "),
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/**
 * Persist opt-out immediately for the verified user_id and/or canonical email.
 */
export function applyUnsubscribe(db, payload, { scope, via = "unsub_rfc8058" } = {}) {
  const targetScope = VALID_CATS.has(scope) ? scope : VALID_CATS.has(payload.category) ? payload.category : "all";
  const email = normalizeEmailCanonical(payload.emailCanonical || "");
  const uid = Number(payload.userId) || 0;
  const now = Date.now();

  const patch = {};
  if (targetScope === "all") {
    patch.product_news = 0;
    patch.promos = 0;
    patch.lifecycle_nudges = 0;
    patch.low_balance_enabled = 0;
  } else if (targetScope === "marketing") {
    patch.product_news = 0;
    patch.promos = 0;
  } else if (targetScope === "lifecycle") {
    patch.lifecycle_nudges = 0;
  } else if (targetScope === "product_news") {
    patch.product_news = 0;
  } else if (targetScope === "promos") {
    patch.promos = 0;
  } else if (targetScope === "low_balance") {
    patch.low_balance_enabled = 0;
  }

  const keys = Object.keys(patch);
  const setSql = keys.map((k) => `${k} = ?`).join(", ");
  const vals = keys.map((k) => patch[k]);

  if (uid > 0) {
    const existing = db.prepare("SELECT user_id FROM email_preferences WHERE user_id = ?").get(uid);
    if (existing) {
      db.prepare(`UPDATE email_preferences SET ${setSql}, updated_at = ?, updated_via = ? WHERE user_id = ?`).run(
        ...vals,
        now,
        via,
        uid
      );
    } else {
      db.prepare(`
        INSERT INTO email_preferences
          (user_id, email_canonical, locale, product_news, lifecycle_nudges, promos, low_balance_enabled, low_balance_deep, updated_at, updated_via)
        VALUES (?, ?, 'zh-Hant', ?, ?, ?, ?, 5.0, ?, ?)
      `).run(
        uid,
        email,
        patch.product_news ?? 0,
        patch.lifecycle_nudges ?? 1,
        patch.promos ?? 0,
        patch.low_balance_enabled ?? 1,
        now,
        via
      );
    }
  }
  if (email) {
    db.prepare(`UPDATE email_preferences SET ${setSql}, updated_at = ?, updated_via = ? WHERE email_canonical = ?`).run(
      ...vals,
      now,
      via,
      email
    );
  }
  return { ok: true, scope: targetScope, emailCanonical: email, userId: uid };
}

function maskEmail(email) {
  const [local = "", domain = ""] = String(email || "").split("@");
  if (!domain) return "—";
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

export function renderUnsubConfirmHtml({ token = "", emailCanonical = "", category = "all", done = false, error = "", origin = "https://cachedeep.com" } = {}) {
  const masked = maskEmail(emailCanonical);
  const base = escapeHtml(String(origin || "https://cachedeep.com").replace(/\/+$/, ""));
  const safeToken = escapeHtml(token);
  const safeCat = escapeHtml(category);

  let body;
  if (error) {
    body = `<h1>連結無效或已過期</h1><p>此退訂連結無法驗證（${escapeHtml(error)}）。您仍可登入控制台的「設定」頁面管理通知偏好。</p><p><a class="btn" href="${base}/console/">前往控制台</a></p>`;
  } else if (done) {
    body = `<h1>已更新退訂偏好</h1><p>帳號 <strong>${escapeHtml(masked)}</strong> 已退訂（類別：<code>${safeCat}</code>）。系統不會再寄送該類非交易信件；安全驗證碼、收據與工單回覆仍會正常寄送。</p><p><a class="btn" href="${base}/console/">返回控制台</a></p>`;
  } else {
    const actionUrl = `${base}/api/email/unsubscribe?t=${encodeURIComponent(token)}`;
    body = `<h1>確認退訂通知</h1>
      <p>帳號：<strong>${escapeHtml(masked)}</strong></p>
      <p>請點擊下方按鈕確認退訂。為避免信箱安全掃描誤觸，開啟本頁面不會自動修改設定。</p>
      <form method="POST" action="${escapeHtml(actionUrl)}">
        <input type="hidden" name="t" value="${safeToken}" />
        <button type="submit" name="scope" value="${safeCat}" class="btn primary">退訂此類通知（${safeCat}）</button>
        <button type="submit" name="scope" value="all" class="btn">退訂所有非交易信件</button>
      </form>
      <p class="muted">安全性驗證碼、付款收據與工單回覆不受退訂影響。</p>`;
  }

  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>CacheDeep · 通知退訂</title><style>body{margin:0;background:#0b0d0c;color:#f2f2ef;font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px}main{max-width:460px;width:100%;border:1px solid #2b2f2d;background:#141716;padding:28px}h1{font-size:20px;margin:0 0 12px}p{line-height:1.6;color:#c9c9c4;font-size:14px}form{display:flex;flex-direction:column;gap:10px;margin:20px 0}.btn{display:inline-block;padding:10px 14px;border:1px solid #444;background:transparent;color:#f2f2ef;text-decoration:none;text-align:center;font-size:14px;cursor:pointer}.btn.primary{background:#ed6f5c;border-color:#ed6f5c;color:#0b0d0c;font-weight:600}.muted{font-size:12px;color:#8e8e88}</style></head><body><main>${body}</main></body></html>`;
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  res.end(html);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

function parseFormBody(raw) {
  const params = new URLSearchParams(String(raw || ""));
  return Object.fromEntries(params.entries());
}

/**
 * HTTP handler for GET/POST /api/email/unsubscribe.
 */
export async function handleUnsubscribeRequest({ req, res, url, db, secret, origin = "https://cachedeep.com", readRawBody, nowSec }) {
  if (req.method === "GET") {
    const token = url.searchParams.get("t") || "";
    const check = verifyUnsubscribeToken(token, secret, { nowSec });
    if (!check.ok) {
      return sendHtml(res, 401, renderUnsubConfirmHtml({ error: check.error, origin }));
    }
    return sendHtml(
      res,
      200,
      renderUnsubConfirmHtml({
        token,
        emailCanonical: check.payload.emailCanonical,
        category: check.payload.category,
        done: false,
        origin,
      })
    );
  }

  if (req.method === "POST") {
    const rawBuf = readRawBody ? await readRawBody(req, 16 * 1024) : Buffer.alloc(0);
    const rawText = rawBuf.toString("utf8");
    const ctype = String(req.headers["content-type"] || "").toLowerCase();
    let form = {};
    if (ctype.includes("application/json")) {
      try {
        form = JSON.parse(rawText || "{}");
      } catch {
        form = {};
      }
    } else {
      form = parseFormBody(rawText);
    }

    const token = url.searchParams.get("t") || form.t || "";
    const check = verifyUnsubscribeToken(token, secret, { nowSec });
    if (!check.ok) {
      const wantsJson = String(req.headers.accept || "").includes("application/json");
      return wantsJson
        ? sendJson(res, 401, { ok: false, error: check.error })
        : sendHtml(res, 401, renderUnsubConfirmHtml({ error: check.error, origin }));
    }

    const isOneClick =
      String(form["List-Unsubscribe"] || "").trim() === "One-Click" ||
      rawText.includes("List-Unsubscribe=One-Click");
    const scope = isOneClick ? check.payload.category : VALID_CATS.has(form.scope) ? form.scope : check.payload.category;
    const via = isOneClick ? "unsub_rfc8058" : "unsub_web";
    const result = applyUnsubscribe(db, check.payload, { scope, via });

    const wantsJson = isOneClick || String(req.headers.accept || "").includes("application/json");
    if (wantsJson) {
      return sendJson(res, 200, { ok: true, scope: result.scope, via });
    }
    return sendHtml(
      res,
      200,
      renderUnsubConfirmHtml({
        emailCanonical: check.payload.emailCanonical,
        category: result.scope,
        done: true,
        origin,
      })
    );
  }

  return sendJson(res, 405, { ok: false, error: "method_not_allowed" });
}
