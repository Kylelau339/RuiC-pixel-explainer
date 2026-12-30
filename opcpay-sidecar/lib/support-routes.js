/**
 * Support ticket-chat HTTP handler for opcpay-sidecar:
 *   1) Customer API:      /api/support/*
 *   2) Admin API:         /api/pay/admin/tickets*  (or /admin/tickets* after prefix strip)
 *   3) Local Agent API:   /api/support-agent/*     (NEVER exposed on public Caddy!)
 *
 * Security invariants:
 * - Zero refund / credit / API-key / raw SQL tools on /api/support-agent/*
 * - Triple-gated safe mode: send_reply ALWAYS demotes to draft unless
 *   ai_send_enabled === "1" AND token.safe_mode === 0 AND ticket.ai_mode === "human_approved"
 *   AND category not billing/account AND priority not urgent AND zero risk_flags.
 * - Header-only Bearer cdmcp_... token auth (query ?token= rejected 401).
 * - Plain-text storage with secret scrubbing & magic-byte attachment validation.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  AI_MODES,
  ALLOWED_SCOPES,
  ALLOWLIST_TAGS,
  DEFAULT_MCP_SCOPES,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  openSupportDb,
  sha256Hex,
} from "./support-db.js";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  SECURITY_NOTICE,
  detectRisks,
  hasSecretPattern,
  maskEmailForMcp,
  scrubObjectDeep,
  scrubSecrets,
  stripControlChars,
  validateAttachmentBytes,
  wrapUntrustedMessageForMcp,
} from "./support-scrub.js";
import { consoleAuthorized } from "./console-auth.js";
import { sessionFromRequest, payUserIdForApiId } from "./session.js";
import { requireAdminSession, fetchSelfAsUser } from "./admin-gate.js";
import { getUserById, hasNewApiAdmin } from "./newapi.js";
import { toNewApiUserId } from "./free-cards.js";

const DEFAULT_JSON_BODY_MAX = 128 * 1024;
const ATTACHMENT_JSON_BODY_MAX = 7 * 1024 * 1024;
const MAX_TOKEN_TTL_DAYS = 90;
const RESEND_API = "https://api.resend.com/emails";

const ROLE_RANK = { viewer: 1, operator: 2, owner: 3 };
const PUBLIC_MODELS_ALLOWLIST = new Set(["deepseek-v4.1-flash", "kimi-k3.2-flash"]);

function jsonSend(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(payload);
}

function readRawBody(req, maxBytes = DEFAULT_JSON_BODY_MAX) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error("payload_too_large"), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req, maxBytes = DEFAULT_JSON_BODY_MAX) {
  const buf = await readRawBody(req, maxBytes);
  if (!buf.length) return {};
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw Object.assign(new Error("invalid_json"), { status: 400 });
  }
}

function clientIpFrom(req) {
  return String(
    req.headers["x-cd-client-ip"] ||
      req.headers["cf-connecting-ip"] ||
      req.headers["x-real-ip"] ||
      req.socket?.remoteAddress ||
      ""
  ).trim();
}

function isLoopbackIp(ip) {
  const raw = String(ip || "").trim().toLowerCase();
  return raw === "127.0.0.1" || raw === "::1" || raw === "::ffff:127.0.0.1";
}

function hasProxyHeaders(headers) {
  return Boolean(
    headers["x-forwarded-for"] ||
      headers.forwarded ||
      headers.via ||
      headers["cf-connecting-ip"] ||
      headers["x-real-ip"]
  );
}

function safeEqualHex(a, b) {
  const ab = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ab.length !== bb.length || ab.length === 0) return false;
  return timingSafeEqual(ab, bb);
}

function createSlidingLimiter() {
  const buckets = new Map();
  function hit(key, max, windowMs) {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    let b = buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + windowMs };
    }
    if (b.count >= max) {
      buckets.set(key, b);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
    }
    b.count += 1;
    buckets.set(key, b);
    return { ok: true, remaining: max - b.count };
  }
  return { hit };
}

function normalizeRole(r) {
  const v = String(r || "").toLowerCase();
  return ROLE_RANK[v] ? v : "viewer";
}

function normalizeTags(input) {
  const arr = Array.isArray(input) ? input : [];
  const out = [];
  for (const raw of arr) {
    const tag = String(raw || "").trim().toLowerCase();
    if (ALLOWLIST_TAGS.includes(tag) && !out.includes(tag)) out.push(tag);
  }
  return out;
}

function scrubContextSnapshot(ctx) {
  if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) return {};
  const out = {};
  if (ctx.order_id != null && /^[A-Za-z0-9_-]{1,64}$/.test(String(ctx.order_id))) {
    out.order_id = String(ctx.order_id);
  }
  if (ctx.request_id != null && /^[A-Za-z0-9_-]{1,80}$/.test(String(ctx.request_id))) {
    out.request_id = String(ctx.request_id);
  }
  if (ctx.model && PUBLIC_MODELS_ALLOWLIST.has(String(ctx.model))) {
    out.model = String(ctx.model);
  }
  if (Number.isFinite(Number(ctx.paid_deep))) {
    out.paid_deep = Math.round(Number(ctx.paid_deep) * 100) / 100;
  }
  if (ctx.tier && /^[A-Za-z0-9_-]{1,24}$/.test(String(ctx.tier))) {
    out.tier = String(ctx.tier);
  }
  return scrubObjectDeep(out);
}

async function defaultSendResendEmail({ to, subject, text, replyTo, idempotencyKey }) {
  const key = process.env.RESEND_API_KEY || "";
  const from = process.env.RESEND_FROM || "CacheDeep Support <noreply@cachedeep.com>";
  if (!key) {
    return { ok: true, mock: true, id: `mock_${Date.now().toString(36)}` };
  }
  const headers = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = String(idempotencyKey);
  const res = await fetch(RESEND_API, {
    method: "POST",
    headers,
    body: JSON.stringify({
      from,
      to: [to],
      ...(replyTo ? { reply_to: replyTo } : {}),
      subject,
      text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    return { ok: false, status: res.status, error: "resend_failed" };
  }
  const data = await res.json().catch(() => ({}));
  return { ok: true, mock: false, id: data.id || null };
}

/**
 * Normalize pathname to detect customer / admin / agent support routes.
 * Works whether mounted before or after `/api/pay` prefix stripping.
 */
export function matchSupportPath(rawPathname) {
  const p = String(rawPathname || "");
  if (p === "/api/support" || p.startsWith("/api/support/")) {
    return { surface: "customer", sub: p.slice("/api/support".length) || "/" };
  }
  if (p === "/api/support-agent" || p.startsWith("/api/support-agent/")) {
    return { surface: "agent", sub: p.slice("/api/support-agent".length) || "/" };
  }
  if (p === "/api/pay/admin/tickets" || p.startsWith("/api/pay/admin/tickets/")) {
    return { surface: "admin", sub: p.slice("/api/pay/admin/tickets".length) || "/" };
  }
  if (p === "/admin/tickets" || p.startsWith("/admin/tickets/")) {
    return { surface: "admin", sub: p.slice("/admin/tickets".length) || "/" };
  }
  return null;
}

/**
 * Create a self-contained support handler.
 * @param {object} [opts]
 */
export function createSupportHandler(opts = {}) {
  const store = opts.store || openSupportDb({ dbPath: opts.dbPath, uploadsDir: opts.uploadsDir });
  const db = store.db;
  const limiter = createSlidingLimiter();
  const alertDebounce = new Map(); // ticket_id -> lastAlertMs
  const tokenRejects = new Map(); // token_hash_prefix -> { count, cooldownUntil }

  const sendMail = opts.sendMail || defaultSendResendEmail;
  const notifyAdmin = opts.notifyAdmin || null;
  const alertTo = opts.alertTo || process.env.CD_ADMIN_ALERT_TO || "CacheDeep@outlook.com";
  const replyTo = opts.replyTo || "CacheDeep@outlook.com";
  const consoleSupportUrl = opts.consoleSupportUrl || "https://cachedeep.com/console/#support";
  const allowNonLoopbackAgentForTest = Boolean(opts.allowNonLoopbackAgentForTest);

  const lookupCustomerEmail =
    opts.lookupCustomerEmail ||
    (async (newApiUserId) => {
      if (!hasNewApiAdmin()) return "";
      try {
        const u = await getUserById(newApiUserId);
        return String(u?.email || "").trim();
      } catch {
        return "";
      }
    });

  const resolveCustomerSession =
    opts.resolveCustomerSession ||
    (async (req) => {
      const cookieSess = sessionFromRequest(req);
      if (cookieSess?.userId) {
        const apiId = Number(toNewApiUserId(cookieSess.userId));
        if (apiId > 0) {
          return {
            userId: payUserIdForApiId(apiId),
            newApiUserId: apiId,
            username: cookieSess.username || "",
            email: "",
          };
        }
      }
      const auth = String(req.headers.authorization || "");
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const apiUserHdr = String(req.headers["new-api-user"] || req.headers["x-new-api-user"] || "").trim();
      if (bearer && apiUserHdr) {
        try {
          const self = await fetchSelfAsUser({ accessToken: bearer, userId: apiUserHdr });
          const apiId = Number(self.id);
          if (apiId > 0) {
            return {
              userId: payUserIdForApiId(apiId),
              newApiUserId: apiId,
              username: String(self.username || ""),
              email: String(self.email || ""),
            };
          }
        } catch {
          return null;
        }
      }
      return null;
    });

  const resolveAdmin =
    opts.resolveAdmin ||
    (async (req) => {
      if (consoleAuthorized(req.headers)) {
        const op = stripControlChars(req.headers["x-cd-admin-operator"] || "console-admin", 64) || "console-admin";
        const role = normalizeRole(req.headers["x-cd-admin-role"] || "viewer");
        return { username: op, role, kind: "console_token" };
      }
      const auth = String(req.headers.authorization || "");
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const apiUserHdr = String(req.headers["new-api-user"] || req.headers["x-new-api-user"] || "").trim();
      if (bearer && apiUserHdr) {
        try {
          const me = await requireAdminSession({ accessToken: bearer, userId: apiUserHdr });
          return {
            username: String(me.username || `admin_${me.id}`),
            role: me.isRoot ? "owner" : "operator",
            kind: "newapi_admin",
          };
        } catch {
          return null;
        }
      }
      return null;
    });

  function hasRole(admin, required) {
    return (ROLE_RANK[admin?.role] || 0) >= (ROLE_RANK[required] || 99);
  }

  function getTicketByPublicId(publicId) {
    const id = String(publicId || "").trim();
    if (!/^[A-Za-z0-9-]{4,48}$/.test(id)) return null;
    return db.prepare("SELECT * FROM tickets WHERE public_id = ?").get(id) || null;
  }

  function mergeRiskFlags(existingJson, extraFlags) {
    const cur = new Set(store.safeJsonArray(existingJson));
    for (const f of extraFlags || []) cur.add(String(f));
    return [...cur].sort();
  }

  function serializeCustomerTicket(row) {
    return {
      public_id: row.public_id,
      subject: row.subject,
      category: row.category,
      priority: row.priority,
      status: row.status,
      unread_count: Number(row.unread_by_customer || 0),
      last_message_at: row.last_message_at,
      last_customer_msg_at: row.last_customer_msg_at,
      last_admin_msg_at: row.last_admin_msg_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      closed_at: row.closed_at,
      context: scrubContextSnapshot(store.safeJsonObject(row.context_json)),
    };
  }

  function serializeCustomerMessage(msg, attachments = []) {
    return {
      id: msg.id,
      sender_type: msg.sender_type === "ai_agent" ? "admin" : msg.sender_type,
      sender_display: msg.sender_type === "customer" ? "您" : msg.sender_type === "system" ? "系統" : "CacheDeep Support",
      body_text: msg.body_text,
      created_at: msg.created_at,
      attachments: attachments.map((a) => ({
        id: a.id,
        original_name: a.original_name,
        mime_type: a.mime_type,
        size_bytes: a.size_bytes,
      })),
    };
  }

  function serializeAdminTicket(row) {
    return {
      id: row.id,
      public_id: row.public_id,
      user_id: row.user_id,
      newapi_user_id: row.newapi_user_id,
      user_email_masked: maskEmailForMcp(row.user_email_snapshot),
      subject: row.subject,
      category: row.category,
      priority: row.priority,
      status: row.status,
      assignee: row.assignee,
      tags: store.safeJsonArray(row.tags_json),
      channel: row.channel,
      ai_mode: row.ai_mode,
      unread_by_customer: Number(row.unread_by_customer || 0),
      unread_by_admin: Number(row.unread_by_admin || 0),
      risk_flags: store.safeJsonArray(row.risk_flags_json),
      context: store.safeJsonObject(row.context_json),
      last_message_at: row.last_message_at,
      last_customer_msg_at: row.last_customer_msg_at,
      last_admin_msg_at: row.last_admin_msg_at,
      first_response_at: row.first_response_at,
      sla_due_at: row.sla_due_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      closed_at: row.closed_at,
    };
  }

  function serializeMcpTicket(row) {
    return {
      public_id: row.public_id,
      newapi_user_id: row.newapi_user_id,
      user_email_masked: maskEmailForMcp(row.user_email_snapshot),
      subject: scrubSecrets(stripControlChars(row.subject, 200)).text,
      category: row.category,
      priority: row.priority,
      status: row.status,
      tags: store.safeJsonArray(row.tags_json),
      ai_mode: row.ai_mode,
      unread_by_admin: Number(row.unread_by_admin || 0),
      risk_flags: store.safeJsonArray(row.risk_flags_json),
      last_message_at: row.last_message_at,
      created_at: row.created_at,
      closed_at: row.closed_at,
    };
  }

  function attachmentsByMessage(ticketId) {
    const rows = db
      .prepare("SELECT * FROM ticket_attachments WHERE ticket_id = ? ORDER BY id ASC")
      .all(ticketId);
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.message_id)) map.set(r.message_id, []);
      map.get(r.message_id).push(r);
    }
    return map;
  }

  function listDraftCountsByTicket(ticketIds) {
    if (!ticketIds.length) return new Map();
    const placeholders = ticketIds.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT ticket_id, COUNT(*) AS cnt FROM ticket_messages WHERE approval_status = 'draft' AND deleted_at IS NULL AND ticket_id IN (${placeholders}) GROUP BY ticket_id`
      )
      .all(...ticketIds);
    return new Map(rows.map((r) => [Number(r.ticket_id), Number(r.cnt)]));
  }

  async function notifyOwnerDebounced(ticket, snippet) {
    const debounceMin = Math.max(1, Number(store.getSetting("email_debounce_min", "10")) || 10);
    const last = alertDebounce.get(ticket.id) || 0;
    const now = Date.now();
    if (now - last < debounceMin * 60_000) return { skipped: "debounced" };
    alertDebounce.set(ticket.id, now);
    if (notifyAdmin) {
      try {
        await notifyAdmin({ ticket: serializeAdminTicket(ticket), snippet });
      } catch {
        /* non-fatal */
      }
    }
    try {
      const safeSub = stripControlChars(ticket.subject, 80);
      const safeSnip = scrubSecrets(stripControlChars(snippet, 300)).text;
      await sendMail({
        to: alertTo,
        subject: `[CacheDeep 工單] #${ticket.public_id} ${safeSub}`,
        text: `新工單訊息：${ticket.public_id}\n分類：${ticket.category}\n主旨：${safeSub}\n內容摘要：${safeSnip}\n\n前往營運台：https://admin.cachedeep.com/admin/#/tickets?id=${encodeURIComponent(ticket.public_id)}`,
        idempotencyKey: `ticket-alert:${ticket.public_id}:${Math.floor(now / (debounceMin * 60_000))}`,
      });
    } catch {
      /* non-fatal */
    }
    return { sent: true };
  }

  async function notifyCustomerReply(ticket, msgRow) {
    const to = String(ticket.user_email_snapshot || "").trim();
    if (!to || !to.includes("@")) return { skipped: "no_email" };
    const safeSub = stripControlChars(ticket.subject, 80);
    const snippet = scrubSecrets(stripControlChars(msgRow.body_text, 400)).text;
    const link = `${consoleSupportUrl}/${encodeURIComponent(ticket.public_id)}`;
    try {
      const res = await sendMail({
        to,
        replyTo,
        subject: `[CacheDeep #${ticket.public_id}] 客服已回覆：${safeSub}`,
        text: `您好，CacheDeep 客服已回覆您的工單 ${ticket.public_id}：\n\n${snippet}\n\n查看完整對話並回覆：\n${link}\n\n如需進一步協助，也可回覆郵件至 ${replyTo}。`,
        idempotencyKey: `ticket-msg:${msgRow.id}`,
      });
      if (res?.ok) {
        db.prepare("UPDATE ticket_messages SET email_notified_at = ? WHERE id = ?").run(Date.now(), msgRow.id);
      }
      return res;
    } catch {
      return { ok: false, error: "mail_exception" };
    }
  }

  function serveAttachmentFile(res, att) {
    const resolvedDir = path.resolve(store.uploadsDir);
    const fullPath = path.resolve(store.uploadsDir, att.storage_key);
    if (!fullPath.startsWith(resolvedDir + path.sep)) {
      return jsonSend(res, 404, { ok: false, error: "not_found" });
    }
    if (!fs.existsSync(fullPath)) {
      return jsonSend(res, 404, { ok: false, error: "file_missing" });
    }
    const buf = fs.readFileSync(fullPath);
    const dlName = String(att.original_name || "attachment").replace(/["\r\n]/g, "_");
    res.writeHead(200, {
      "Content-Type": att.mime_type,
      "Content-Length": String(buf.length),
      "Content-Disposition": `attachment; filename="${dlName}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "private, no-store",
    });
    res.end(buf);
    return undefined;
  }

  function insertPublicReplyAndUpdateTicket({ ticket, senderType, senderId, senderDisplay, bodyText, clientMsgId = null }) {
    const now = Date.now();
    const clean = scrubSecrets(stripControlChars(bodyText, 4000));
    if (!clean.text.trim()) {
      return { error: "empty_body", status: 400 };
    }
    if (clientMsgId) {
      const existing = db.prepare("SELECT * FROM ticket_messages WHERE client_msg_id = ?").get(String(clientMsgId));
      if (existing) return { message: existing, deduplicated: true, ticket };
    }
    const info = db
      .prepare(`
        INSERT INTO ticket_messages(
          ticket_id, sender_type, sender_id, sender_display, visibility,
          approval_status, approved_by, approved_at, body_text, body_sha256,
          client_msg_id, risk_flags_json, created_at
        ) VALUES (?, ?, ?, ?, 'public', 'sent', ?, ?, ?, ?, ?, '[]', ?)
      `)
      .run(
        ticket.id,
        senderType,
        senderId,
        senderDisplay,
        senderType === "admin" ? senderId : null,
        senderType === "admin" ? now : null,
        clean.text,
        sha256Hex(clean.text),
        clientMsgId ? String(clientMsgId) : null,
        now
      );
    const firstResp = ticket.first_response_at || now;
    db.prepare(`
      UPDATE tickets SET
        status = CASE WHEN status IN ('closed','resolved') THEN status ELSE 'waiting_customer' END,
        unread_by_customer = unread_by_customer + 1,
        unread_by_admin = 0,
        last_message_at = ?,
        last_admin_msg_at = ?,
        first_response_at = ?,
        updated_at = ?
      WHERE id = ?
    `).run(now, now, firstResp, now, ticket.id);
    store.indexSearchDoc(ticket.id, ticket.public_id, ticket.subject, clean.text);
    const message = db.prepare("SELECT * FROM ticket_messages WHERE id = ?").get(Number(info.lastInsertRowid));
    const nextTicket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticket.id);
    return { message, ticket: nextTicket, internalRedacted: clean.internalRedacted, secretRedacted: clean.secretRedacted };
  }

  // ==================== 1. CUSTOMER API ====================
  async function handleCustomer(req, res, sub, url) {
    const ip = clientIpFrom(req);
    const reqId = randomUUID().slice(0, 12);

    if (req.method === "GET" && sub === "/meta") {
      return jsonSend(res, 200, {
        ok: true,
        categories: TICKET_CATEGORIES,
        sla: {
          "zh-Hant": store.getSetting("sla_text_zh"),
          "zh-Hans": store.getSetting("sla_text_zh_hans"),
          en: store.getSetting("sla_text_en"),
        },
        maxAttachmentBytes: 5 * 1024 * 1024,
        maxAttachmentsPerMessage: MAX_ATTACHMENTS_PER_MESSAGE,
        allowedMimes: ["image/png", "image/jpeg", "image/webp", "text/plain"],
      });
    }

    const session = await resolveCustomerSession(req);
    if (!session?.userId) {
      return jsonSend(res, 401, { ok: false, error: "auth_required" });
    }

    if (req.method === "GET" && sub === "/unread") {
      const row = db
        .prepare(`
          SELECT
            COALESCE(SUM(unread_by_customer), 0) AS unread_count,
            SUM(CASE WHEN status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS open_count
          FROM tickets WHERE user_id = ?
        `)
        .get(session.userId);
      return jsonSend(res, 200, {
        ok: true,
        unreadCount: Number(row?.unread_count || 0),
        openCount: Number(row?.open_count || 0),
      });
    }

    if (req.method === "GET" && (sub === "/tickets" || sub === "/tickets/")) {
      const rows = db
        .prepare("SELECT * FROM tickets WHERE user_id = ? ORDER BY last_message_at DESC LIMIT 100")
        .all(session.userId);
      return jsonSend(res, 200, { ok: true, items: rows.map(serializeCustomerTicket) });
    }

    if (req.method === "POST" && (sub === "/tickets" || sub === "/tickets/")) {
      const rl = limiter.hit(`cust_create:${session.userId}`, 5, 3600_000);
      if (!rl.ok) {
        return jsonSend(res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec });
      }
      const maxOpen = Math.max(1, Number(store.getSetting("max_open_tickets_per_user", "10")) || 10);
      const openCount = Number(
        db
          .prepare("SELECT COUNT(*) AS n FROM tickets WHERE user_id = ? AND status NOT IN ('resolved','closed')")
          .get(session.userId)?.n || 0
      );
      if (openCount >= maxOpen) {
        return jsonSend(res, 429, { ok: false, error: "too_many_open_tickets", maxOpen });
      }
      const body = await readJson(req);
      const clientMsgId = body.client_msg_id ? stripControlChars(body.client_msg_id, 80) : null;
      if (clientMsgId) {
        const dupMsg = db.prepare("SELECT ticket_id FROM ticket_messages WHERE client_msg_id = ?").get(clientMsgId);
        if (dupMsg) {
          const dupT = db.prepare("SELECT * FROM tickets WHERE id = ? AND user_id = ?").get(dupMsg.ticket_id, session.userId);
          if (dupT) {
            return jsonSend(res, 200, { ok: true, deduplicated: true, ticket: serializeCustomerTicket(dupT) });
          }
        }
      }
      const subjectRaw = stripControlChars(body.subject, 140).trim();
      const bodyRaw = stripControlChars(body.body_text, 4000).trim();
      const category = TICKET_CATEGORIES.includes(body.category) ? body.category : "other";
      if (subjectRaw.length < 2 || bodyRaw.length < 2) {
        return jsonSend(res, 400, { ok: false, error: "subject_and_body_required" });
      }
      const scrubbedSub = scrubSecrets(subjectRaw);
      const scrubbedBody = scrubSecrets(bodyRaw);
      const risks = detectRisks(bodyRaw, { subject: subjectRaw, category });
      const tags = [];
      if (risks.includes("prompt_injection")) tags.push("injection_flag");
      if (scrubbedBody.secretRedacted || scrubbedSub.secretRedacted) tags.push("secret_redacted");
      const now = Date.now();
      const publicId = store.uniquePublicId(now);
      const emailSnap = session.email || (await lookupCustomerEmail(session.newApiUserId));
      const context = scrubContextSnapshot(body.context);
      const slaHours = category === "billing" ? 4 : 12;

      const tInfo = db
        .prepare(`
          INSERT INTO tickets(
            public_id, user_id, newapi_user_id, user_email_snapshot, subject, category,
            priority, status, tags_json, channel, ai_mode, unread_by_customer, unread_by_admin,
            risk_flags_json, context_json, last_message_at, last_customer_msg_at, sla_due_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, 'console', 'auto_draft', 0, 1, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          publicId,
          session.userId,
          session.newApiUserId,
          emailSnap,
          scrubbedSub.text,
          category,
          category === "billing" ? "high" : "normal",
          JSON.stringify(tags),
          JSON.stringify(risks),
          JSON.stringify(context),
          now,
          now,
          now + slaHours * 3600_000,
          now,
          now
        );
      const ticketId = Number(tInfo.lastInsertRowid);
      const mInfo = db
        .prepare(`
          INSERT INTO ticket_messages(
            ticket_id, sender_type, sender_id, sender_display, visibility,
            approval_status, body_text, body_sha256, client_msg_id, risk_flags_json, created_at
          ) VALUES (?, 'customer', ?, '您', 'public', 'sent', ?, ?, ?, ?, ?)
        `)
        .run(
          ticketId,
          session.userId,
          scrubbedBody.text,
          sha256Hex(scrubbedBody.text),
          clientMsgId,
          JSON.stringify(risks),
          now
        );
      store.indexSearchDoc(ticketId, publicId, scrubbedSub.text, scrubbedBody.text);
      store.logAudit({
        ticketId,
        actorType: "customer",
        actorId: session.userId,
        action: "ticket.create",
        diff: { category, secret_redacted: scrubbedBody.secretRedacted || scrubbedSub.secretRedacted },
        riskFlags: risks,
        ip,
        requestId: reqId,
      });
      const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticketId);
      const msg = db.prepare("SELECT * FROM ticket_messages WHERE id = ?").get(Number(mInfo.lastInsertRowid));
      await notifyOwnerDebounced(ticket, scrubbedBody.text);
      return jsonSend(res, 201, {
        ok: true,
        ticket: serializeCustomerTicket(ticket),
        message: serializeCustomerMessage(msg, []),
        secretRedacted: scrubbedBody.secretRedacted || scrubbedSub.secretRedacted,
      });
    }

    const attDownload = /^\/attachments\/(\d+)$/.exec(sub);
    if (req.method === "GET" && attDownload) {
      const att = db
        .prepare(`
          SELECT a.*, t.user_id
          FROM ticket_attachments a
          JOIN tickets t ON t.id = a.ticket_id
          WHERE a.id = ?
        `)
        .get(Number(attDownload[1]));
      if (!att || att.user_id !== session.userId) {
        return jsonSend(res, 404, { ok: false, error: "not_found" });
      }
      return serveAttachmentFile(res, att);
    }

    const ticketMatch = /^\/tickets\/([A-Za-z0-9-]+)(?:\/(messages|read|close|attachments))?$/.exec(sub);
    if (ticketMatch) {
      const [, publicId, action] = ticketMatch;
      const ticket = getTicketByPublicId(publicId);
      // Always 404 on cross-user access so IDs cannot be enumerated (IDOR protection).
      if (!ticket || ticket.user_id !== session.userId) {
        return jsonSend(res, 404, { ok: false, error: "not_found" });
      }

      if (req.method === "GET" && !action) {
        const msgs = db
          .prepare(`
            SELECT * FROM ticket_messages
            WHERE ticket_id = ? AND visibility = 'public' AND approval_status = 'sent' AND deleted_at IS NULL
            ORDER BY created_at ASC, id ASC
          `)
          .all(ticket.id);
        const attMap = attachmentsByMessage(ticket.id);
        return jsonSend(res, 200, {
          ok: true,
          ticket: serializeCustomerTicket(ticket),
          messages: msgs.map((m) => serializeCustomerMessage(m, attMap.get(m.id) || [])),
        });
      }

      if (req.method === "POST" && action === "read") {
        db.prepare("UPDATE tickets SET unread_by_customer = 0 WHERE id = ?").run(ticket.id);
        return jsonSend(res, 200, { ok: true });
      }

      if (req.method === "POST" && action === "close") {
        const now = Date.now();
        db.prepare("UPDATE tickets SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?").run(now, now, ticket.id);
        store.logAudit({
          ticketId: ticket.id,
          actorType: "customer",
          actorId: session.userId,
          action: "ticket.customer_close",
          ip,
          requestId: reqId,
        });
        return jsonSend(res, 200, { ok: true, status: "closed" });
      }

      if (req.method === "POST" && action === "messages") {
        const rl = limiter.hit(`cust_msg:${session.userId}`, 20, 600_000);
        if (!rl.ok) {
          return jsonSend(res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec });
        }
        const body = await readJson(req);
        const clientMsgId = body.client_msg_id ? stripControlChars(body.client_msg_id, 80) : null;
        if (clientMsgId) {
          const dup = db
            .prepare("SELECT * FROM ticket_messages WHERE client_msg_id = ? AND ticket_id = ?")
            .get(clientMsgId, ticket.id);
          if (dup) {
            return jsonSend(res, 200, { ok: true, deduplicated: true, message: serializeCustomerMessage(dup, []) });
          }
        }
        const rawText = stripControlChars(body.body_text, 4000).trim();
        if (!rawText) {
          return jsonSend(res, 400, { ok: false, error: "body_required" });
        }
        const scrubbed = scrubSecrets(rawText);
        const msgRisks = detectRisks(rawText, { subject: ticket.subject, category: ticket.category });
        const mergedRisks = mergeRiskFlags(ticket.risk_flags_json, msgRisks);
        const tags = new Set(store.safeJsonArray(ticket.tags_json));
        if (msgRisks.includes("prompt_injection")) tags.add("injection_flag");
        if (scrubbed.secretRedacted) tags.add("secret_redacted");
        const now = Date.now();
        const mInfo = db
          .prepare(`
            INSERT INTO ticket_messages(
              ticket_id, sender_type, sender_id, sender_display, visibility,
              approval_status, body_text, body_sha256, client_msg_id, risk_flags_json, created_at
            ) VALUES (?, 'customer', ?, '您', 'public', 'sent', ?, ?, ?, ?, ?)
          `)
          .run(
            ticket.id,
            session.userId,
            scrubbed.text,
            sha256Hex(scrubbed.text),
            clientMsgId,
            JSON.stringify(msgRisks),
            now
          );
        db.prepare(`
          UPDATE tickets SET
            status = 'waiting_admin',
            unread_by_admin = unread_by_admin + 1,
            risk_flags_json = ?,
            tags_json = ?,
            last_message_at = ?,
            last_customer_msg_at = ?,
            updated_at = ?,
            closed_at = NULL
          WHERE id = ?
        `).run(JSON.stringify(mergedRisks), JSON.stringify([...tags]), now, now, now, ticket.id);
        store.indexSearchDoc(ticket.id, ticket.public_id, "", scrubbed.text);
        store.logAudit({
          ticketId: ticket.id,
          actorType: "customer",
          actorId: session.userId,
          action: "ticket.customer_reply",
          diff: { secret_redacted: scrubbed.secretRedacted },
          riskFlags: msgRisks,
          ip,
          requestId: reqId,
        });
        const msg = db.prepare("SELECT * FROM ticket_messages WHERE id = ?").get(Number(mInfo.lastInsertRowid));
        const updated = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticket.id);
        await notifyOwnerDebounced(updated, scrubbed.text);
        return jsonSend(res, 201, {
          ok: true,
          message: serializeCustomerMessage(msg, []),
          secretRedacted: scrubbed.secretRedacted,
        });
      }

      if (req.method === "POST" && action === "attachments") {
        const rl = limiter.hit(`cust_upload:${session.userId}`, 10, 600_000);
        if (!rl.ok) {
          return jsonSend(res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec });
        }
        const body = await readJson(req, ATTACHMENT_JSON_BODY_MAX);
        const messageId = Number(body.message_id);
        const msg = db
          .prepare("SELECT id, sender_type FROM ticket_messages WHERE id = ? AND ticket_id = ?")
          .get(messageId, ticket.id);
        if (!msg || msg.sender_type !== "customer") {
          return jsonSend(res, 404, { ok: false, error: "message_not_found" });
        }
        const existingCount = Number(
          db.prepare("SELECT COUNT(*) AS n FROM ticket_attachments WHERE message_id = ?").get(messageId)?.n || 0
        );
        if (existingCount >= MAX_ATTACHMENTS_PER_MESSAGE) {
          return jsonSend(res, 400, { ok: false, error: "max_attachments_reached" });
        }
        const b64 = String(body.content_base64 || "").replace(/^data:[^;]+;base64,/, "");
        if (!b64) return jsonSend(res, 400, { ok: false, error: "content_required" });
        const buf = Buffer.from(b64, "base64");
        const check = validateAttachmentBytes(buf, body.mime_type, body.filename);
        if (!check.ok) {
          return jsonSend(res, 400, { ok: false, error: check.error });
        }
        const capBytes = Math.max(10, Number(store.getSetting("upload_cap_mb", "200")) || 200) * 1024 * 1024;
        if (store.totalUploadBytes() + buf.length > capBytes) {
          return jsonSend(res, 507, { ok: false, error: "storage_quota_exceeded" });
        }
        const ext =
          check.mime === "image/png" ? ".png"
            : check.mime === "image/jpeg" ? ".jpg"
            : check.mime === "image/webp" ? ".webp"
            : ".txt";
        const storageKey = `${randomUUID()}${ext}`;
        const dest = path.join(store.uploadsDir, storageKey);
        fs.writeFileSync(dest, buf, { mode: 0o600 });
        const info = db
          .prepare(`
            INSERT INTO ticket_attachments(
              ticket_id, message_id, storage_key, original_name, mime_type,
              size_bytes, sha256, scan_status, uploaded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'clean', ?, ?)
          `)
          .run(ticket.id, messageId, storageKey, check.safeName, check.mime, buf.length, sha256Hex(buf), session.userId, Date.now());
        store.logAudit({
          ticketId: ticket.id,
          actorType: "customer",
          actorId: session.userId,
          action: "ticket.attachment_upload",
          diff: { mime: check.mime, size: buf.length },
          ip,
          requestId: reqId,
        });
        return jsonSend(res, 201, {
          ok: true,
          attachment: {
            id: Number(info.lastInsertRowid),
            original_name: check.safeName,
            mime_type: check.mime,
            size_bytes: buf.length,
          },
        });
      }
    }

    return jsonSend(res, 404, { ok: false, error: "not_found" });
  }

  // ==================== 2. ADMIN API ====================
  async function handleAdmin(req, res, sub, url) {
    const admin = await resolveAdmin(req);
    if (!admin) {
      return jsonSend(res, 401, { ok: false, error: "admin_unauthorized" });
    }
    const ip = clientIpFrom(req);
    const reqId = randomUUID().slice(0, 12);

    if (req.method === "GET" && sub === "/badge") {
      const row = db
        .prepare(`
          SELECT
            SUM(CASE WHEN unread_by_admin > 0 THEN 1 ELSE 0 END) AS unread,
            SUM(CASE WHEN status IN ('open','waiting_admin') THEN 1 ELSE 0 END) AS open_cnt,
            SUM(CASE WHEN json_array_length(risk_flags_json) > 0 AND status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS flagged
          FROM tickets
        `)
        .get();
      const drafts = Number(
        db
          .prepare("SELECT COUNT(*) AS n FROM ticket_messages WHERE approval_status = 'draft' AND deleted_at IS NULL")
          .get()?.n || 0
      );
      return jsonSend(res, 200, {
        ok: true,
        unread: Number(row?.unread || 0),
        open: Number(row?.open_cnt || 0),
        flagged: Number(row?.flagged || 0),
        pendingDrafts: drafts,
      });
    }

    if (req.method === "GET" && sub === "/settings") {
      const { values, meta } = store.getAllSettings();
      return jsonSend(res, 200, { ok: true, settings: values, meta, allowlistTags: ALLOWLIST_TAGS, allowedScopes: ALLOWED_SCOPES });
    }

    if (req.method === "PUT" && sub === "/settings") {
      if (!hasRole(admin, "owner")) {
        return jsonSend(res, 403, { ok: false, error: "owner_only" });
      }
      const body = await readJson(req);
      const changed = {};
      if ("ai_send_enabled" in body) {
        const v = body.ai_send_enabled === true || body.ai_send_enabled === "1" || body.ai_send_enabled === 1 ? "1" : "0";
        store.setSetting("ai_send_enabled", v, admin.username);
        changed.ai_send_enabled = v;
      }
      for (const k of ["sla_text_zh", "sla_text_zh_hans", "sla_text_en"]) {
        if (k in body) {
          const v = stripControlChars(body[k], 240).trim();
          store.setSetting(k, v, admin.username);
          changed[k] = v;
        }
      }
      for (const [k, min, max] of [
        ["upload_cap_mb", 10, 5000],
        ["email_debounce_min", 1, 1440],
        ["max_open_tickets_per_user", 1, 100],
      ]) {
        if (k in body) {
          const n = Math.min(max, Math.max(min, Math.round(Number(body[k]) || min)));
          store.setSetting(k, String(n), admin.username);
          changed[k] = String(n);
        }
      }
      store.logAudit({
        actorType: "admin",
        actorId: admin.username,
        action: "settings.update",
        diff: changed,
        ip,
        requestId: reqId,
      });
      return jsonSend(res, 200, { ok: true, changed, settings: store.getAllSettings().values });
    }

    if (req.method === "GET" && sub === "/audit") {
      if (!hasRole(admin, "operator")) {
        return jsonSend(res, 403, { ok: false, error: "operator_only" });
      }
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 100));
      const conds = [];
      const params = [];
      const tid = url.searchParams.get("ticket_id");
      const tokId = url.searchParams.get("token_id");
      const act = url.searchParams.get("action");
      if (tid) { conds.push("ticket_id = ?"); params.push(Number(tid)); }
      if (tokId) { conds.push("token_id = ?"); params.push(Number(tokId)); }
      if (act) { conds.push("action = ?"); params.push(String(act)); }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const items = db
        .prepare(`SELECT * FROM ticket_audit ${where} ORDER BY id DESC LIMIT ?`)
        .all(...params, limit)
        .map((r) => ({
          ...r,
          diff: store.safeJsonObject(r.diff_json),
          risk_flags: store.safeJsonArray(r.risk_flags),
        }));
      return jsonSend(res, 200, { ok: true, items });
    }

    // --- Owner-only MCP token CRUD ---
    if (sub === "/mcp/tokens" || sub.startsWith("/mcp/tokens/")) {
      if (!hasRole(admin, "owner")) {
        return jsonSend(res, 403, { ok: false, error: "owner_only" });
      }
      if (req.method === "GET" && sub === "/mcp/tokens") {
        const items = db
          .prepare(`
            SELECT id, label, scopes_json, safe_mode, rate_limit_rpm, daily_send_cap,
                   allowed_ips_json, expires_at, revoked_at, last_used_at, created_by, created_at
            FROM mcp_tokens ORDER BY id DESC
          `)
          .all()
          .map((t) => ({
            id: t.id,
            label: t.label,
            scopes: store.safeJsonArray(t.scopes_json),
            safe_mode: Boolean(t.safe_mode),
            rate_limit_rpm: t.rate_limit_rpm,
            daily_send_cap: t.daily_send_cap,
            allowed_ips: store.safeJsonArray(t.allowed_ips_json),
            expires_at: t.expires_at,
            revoked_at: t.revoked_at,
            last_used_at: t.last_used_at,
            created_by: t.created_by,
            created_at: t.created_at,
          }));
        return jsonSend(res, 200, { ok: true, items });
      }
      if (req.method === "POST" && sub === "/mcp/tokens") {
        const body = await readJson(req);
        const label = stripControlChars(body.label || "local-agent", 80).trim();
        if (!label) return jsonSend(res, 400, { ok: false, error: "label_required" });
        const rawScopes = Array.isArray(body.scopes) && body.scopes.length ? body.scopes : DEFAULT_MCP_SCOPES;
        const scopes = rawScopes.filter((s) => ALLOWED_SCOPES.includes(s));
        if (!scopes.length) return jsonSend(res, 400, { ok: false, error: "invalid_scopes" });
        // Default safe_mode = 1 unless explicitly disabled by owner.
        const safeMode = body.safe_mode === false || body.safe_mode === 0 ? 0 : 1;
        const days = Math.min(MAX_TOKEN_TTL_DAYS, Math.max(1, Math.round(Number(body.expires_in_days) || 30)));
        const rpm = Math.min(120, Math.max(5, Math.round(Number(body.rate_limit_rpm) || 30)));
        const dailyCap = Math.min(200, Math.max(0, Math.round(Number(body.daily_send_cap) || 20)));
        const allowedIps = Array.isArray(body.allowed_ips)
          ? body.allowed_ips.map((x) => String(x).trim()).filter(Boolean).slice(0, 20)
          : [];
        const rawToken = `cdmcp_${randomBytes(32).toString("base64url")}`;
        const now = Date.now();
        const expiresAt = now + days * 86_400_000;
        const info = db
          .prepare(`
            INSERT INTO mcp_tokens(
              label, token_hash, scopes_json, safe_mode, rate_limit_rpm, daily_send_cap,
              allowed_ips_json, expires_at, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(label, sha256Hex(rawToken), JSON.stringify(scopes), safeMode, rpm, dailyCap, JSON.stringify(allowedIps), expiresAt, admin.username, now);
        const tokenId = Number(info.lastInsertRowid);
        store.logAudit({
          actorType: "admin",
          actorId: admin.username,
          tokenId,
          action: "mcp.token_create",
          diff: { label, scopes, safe_mode: Boolean(safeMode), expires_in_days: days },
          ip,
          requestId: reqId,
        });
        return jsonSend(res, 201, {
          ok: true,
          token: rawToken, // Shown ONCE — never stored in plaintext!
          item: {
            id: tokenId,
            label,
            scopes,
            safe_mode: Boolean(safeMode),
            rate_limit_rpm: rpm,
            daily_send_cap: dailyCap,
            allowed_ips: allowedIps,
            expires_at: expiresAt,
            revoked_at: null,
            created_by: admin.username,
            created_at: now,
          },
        });
      }
      const tokMatch = /^\/mcp\/tokens\/(\d+)(?:\/(revoke))?$/.exec(sub);
      if (tokMatch) {
        const tokId = Number(tokMatch[1]);
        const tok = db.prepare("SELECT * FROM mcp_tokens WHERE id = ?").get(tokId);
        if (!tok) return jsonSend(res, 404, { ok: false, error: "not_found" });
        if (req.method === "POST" && tokMatch[2] === "revoke") {
          db.prepare("UPDATE mcp_tokens SET revoked_at = ? WHERE id = ?").run(Date.now(), tokId);
          store.logAudit({
            actorType: "admin",
            actorId: admin.username,
            tokenId: tokId,
            action: "mcp.token_revoke",
            ip,
            requestId: reqId,
          });
          return jsonSend(res, 200, { ok: true });
        }
        if (req.method === "PUT" && !tokMatch[2]) {
          const body = await readJson(req);
          const nextLabel = "label" in body ? stripControlChars(body.label, 80).trim() || tok.label : tok.label;
          const nextScopes = Array.isArray(body.scopes)
            ? body.scopes.filter((s) => ALLOWED_SCOPES.includes(s))
            : store.safeJsonArray(tok.scopes_json);
          const nextSafe = "safe_mode" in body ? (body.safe_mode ? 1 : 0) : tok.safe_mode;
          const nextRpm = "rate_limit_rpm" in body ? Math.min(120, Math.max(5, Math.round(Number(body.rate_limit_rpm) || 30))) : tok.rate_limit_rpm;
          const nextCap = "daily_send_cap" in body ? Math.min(200, Math.max(0, Math.round(Number(body.daily_send_cap) || 20))) : tok.daily_send_cap;
          db.prepare(
            "UPDATE mcp_tokens SET label = ?, scopes_json = ?, safe_mode = ?, rate_limit_rpm = ?, daily_send_cap = ? WHERE id = ?"
          ).run(nextLabel, JSON.stringify(nextScopes), nextSafe, nextRpm, nextCap, tokId);
          store.logAudit({
            actorType: "admin",
            actorId: admin.username,
            tokenId: tokId,
            action: "mcp.token_update",
            diff: { label: nextLabel, scopes: nextScopes, safe_mode: Boolean(nextSafe), rate_limit_rpm: nextRpm, daily_send_cap: nextCap },
            ip,
            requestId: reqId,
          });
          return jsonSend(res, 200, { ok: true });
        }
      }
      return jsonSend(res, 404, { ok: false, error: "not_found" });
    }

    const delAtt = /^\/attachments\/(\d+)$/.exec(sub);
    if (req.method === "DELETE" && delAtt) {
      if (!hasRole(admin, "owner")) {
        return jsonSend(res, 403, { ok: false, error: "owner_only" });
      }
      const att = db.prepare("SELECT * FROM ticket_attachments WHERE id = ?").get(Number(delAtt[1]));
      if (!att) return jsonSend(res, 404, { ok: false, error: "not_found" });
      const resolvedDir = path.resolve(store.uploadsDir);
      const fullPath = path.resolve(store.uploadsDir, att.storage_key);
      if (fullPath.startsWith(resolvedDir + path.sep) && fs.existsSync(fullPath)) {
        try { fs.unlinkSync(fullPath); } catch { /* ignore */ }
      }
      db.prepare("DELETE FROM ticket_attachments WHERE id = ?").run(att.id);
      store.logAudit({
        ticketId: att.ticket_id,
        actorType: "admin",
        actorId: admin.username,
        action: "ticket.attachment_delete",
        diff: { attachment_id: att.id, original_name: att.original_name },
        ip,
        requestId: reqId,
      });
      return jsonSend(res, 200, { ok: true });
    }

    if (req.method === "GET" && (sub === "" || sub === "/")) {
      const q = String(url.searchParams.get("q") || "").trim();
      const status = url.searchParams.get("status") || "";
      const category = url.searchParams.get("category") || "";
      const priority = url.searchParams.get("priority") || "";
      const tag = url.searchParams.get("tag") || "";
      const unreadOnly = url.searchParams.get("unread_only") === "1";
      const pendingDrafts = url.searchParams.get("pending_drafts") === "1";
      const riskFlagged = url.searchParams.get("risk_flagged") === "1";
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      const offset = (page - 1) * limit;

      const conds = [];
      const params = [];
      if (TICKET_STATUSES.includes(status)) { conds.push("t.status = ?"); params.push(status); }
      if (TICKET_CATEGORIES.includes(category)) { conds.push("t.category = ?"); params.push(category); }
      if (TICKET_PRIORITIES.includes(priority)) { conds.push("t.priority = ?"); params.push(priority); }
      if (unreadOnly) conds.push("t.unread_by_admin > 0");
      if (riskFlagged) conds.push("json_array_length(t.risk_flags_json) > 0");
      if (pendingDrafts) {
        conds.push("EXISTS (SELECT 1 FROM ticket_messages m WHERE m.ticket_id = t.id AND m.approval_status = 'draft' AND m.deleted_at IS NULL)");
      }
      if (tag && ALLOWLIST_TAGS.includes(tag)) {
        conds.push("t.tags_json LIKE ?");
        params.push(`%"${tag}"%`);
      }
      if (q) {
        const ids = store.searchTicketIds({ query: q, limit: 25 });
        if (!ids.length) {
          return jsonSend(res, 200, { ok: true, total: 0, page, limit, items: [] });
        }
        conds.push(`t.id IN (${ids.map(() => "?").join(",")})`);
        params.push(...ids);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM tickets t ${where}`).get(...params)?.n || 0);
      const rows = db
        .prepare(`SELECT t.* FROM tickets t ${where} ORDER BY t.unread_by_admin DESC, t.last_message_at DESC LIMIT ? OFFSET ?`)
        .all(...params, limit, offset);
      const draftCounts = listDraftCountsByTicket(rows.map((r) => r.id));
      return jsonSend(res, 200, {
        ok: true,
        total,
        page,
        limit,
        items: rows.map((r) => ({
          ...serializeAdminTicket(r),
          pending_drafts: draftCounts.get(r.id) || 0,
        })),
      });
    }

    const adminTicketMatch = /^\/([A-Za-z0-9-]+)(?:\/(reply|note|drafts|attachments)(?:\/(\d+)(?:\/(approve|reject))?)?)?$/.exec(sub);
    if (adminTicketMatch) {
      const [, publicId, action, subId, draftOp] = adminTicketMatch;
      const ticket = getTicketByPublicId(publicId);
      if (!ticket) return jsonSend(res, 404, { ok: false, error: "not_found" });

      if (req.method === "GET" && !action) {
        const msgs = db
          .prepare("SELECT * FROM ticket_messages WHERE ticket_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC")
          .all(ticket.id);
        const attMap = attachmentsByMessage(ticket.id);
        const audit = db
          .prepare("SELECT * FROM ticket_audit WHERE ticket_id = ? ORDER BY id DESC LIMIT 50")
          .all(ticket.id)
          .map((r) => ({ ...r, diff: store.safeJsonObject(r.diff_json), risk_flags: store.safeJsonArray(r.risk_flags) }));
        return jsonSend(res, 200, {
          ok: true,
          ticket: serializeAdminTicket(ticket),
          messages: msgs.map((m) => ({
            ...m,
            risk_flags: store.safeJsonArray(m.risk_flags_json),
            attachments: (attMap.get(m.id) || []).map((a) => ({
              id: a.id,
              original_name: a.original_name,
              mime_type: a.mime_type,
              size_bytes: a.size_bytes,
              scan_status: a.scan_status,
            })),
          })),
          audit,
        });
      }

      if (req.method === "GET" && action === "attachments" && subId) {
        const att = db
          .prepare("SELECT * FROM ticket_attachments WHERE id = ? AND ticket_id = ?")
          .get(Number(subId), ticket.id);
        if (!att) return jsonSend(res, 404, { ok: false, error: "not_found" });
        return serveAttachmentFile(res, att);
      }

      if (!hasRole(admin, "operator")) {
        return jsonSend(res, 403, { ok: false, error: "operator_only" });
      }

      if (req.method === "PUT" && !action) {
        const body = await readJson(req);
        const diff = {};
        const nextStatus = TICKET_STATUSES.includes(body.status) ? body.status : ticket.status;
        if (nextStatus !== ticket.status) diff.status = [ticket.status, nextStatus];
        const nextPriority = TICKET_PRIORITIES.includes(body.priority) ? body.priority : ticket.priority;
        if (nextPriority !== ticket.priority) diff.priority = [ticket.priority, nextPriority];
        const nextAssignee = "assignee" in body ? stripControlChars(body.assignee, 64).trim() : ticket.assignee;
        if (nextAssignee !== ticket.assignee) diff.assignee = [ticket.assignee, nextAssignee];
        const nextTags = Array.isArray(body.tags) ? normalizeTags(body.tags) : store.safeJsonArray(ticket.tags_json);
        if (JSON.stringify(nextTags) !== ticket.tags_json) diff.tags = nextTags;
        const nextAiMode = AI_MODES.includes(body.ai_mode) ? body.ai_mode : ticket.ai_mode;
        if (nextAiMode !== ticket.ai_mode) diff.ai_mode = [ticket.ai_mode, nextAiMode];
        const unreadAdmin = body.mark_read ? 0 : ticket.unread_by_admin;
        const now = Date.now();
        const closedAt = nextStatus === "closed" || nextStatus === "resolved" ? ticket.closed_at || now : null;
        db.prepare(`
          UPDATE tickets SET
            status = ?, priority = ?, assignee = ?, tags_json = ?, ai_mode = ?,
            unread_by_admin = ?, closed_at = ?, updated_at = ?
          WHERE id = ?
        `).run(nextStatus, nextPriority, nextAssignee, JSON.stringify(nextTags), nextAiMode, unreadAdmin, closedAt, now, ticket.id);
        store.logAudit({
          ticketId: ticket.id,
          actorType: "admin",
          actorId: admin.username,
          action: "ticket.triage",
          diff,
          ip,
          requestId: reqId,
        });
        const updated = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticket.id);
        return jsonSend(res, 200, { ok: true, ticket: serializeAdminTicket(updated) });
      }

      if (req.method === "POST" && action === "reply") {
        const body = await readJson(req);
        const out = insertPublicReplyAndUpdateTicket({
          ticket,
          senderType: "admin",
          senderId: admin.username,
          senderDisplay: "CacheDeep Support",
          bodyText: body.body_text,
          clientMsgId: body.client_msg_id || null,
        });
        if (out.error) return jsonSend(res, out.status || 400, { ok: false, error: out.error });
        if (!out.deduplicated) {
          store.logAudit({
            ticketId: ticket.id,
            actorType: "admin",
            actorId: admin.username,
            action: "ticket.admin_reply",
            diff: { message_id: out.message.id, internal_redacted: out.internalRedacted },
            ip,
            requestId: reqId,
          });
          await notifyCustomerReply(out.ticket, out.message);
        }
        return jsonSend(res, 201, { ok: true, deduplicated: Boolean(out.deduplicated), message: out.message, ticket: serializeAdminTicket(out.ticket) });
      }

      if (req.method === "POST" && action === "note") {
        const body = await readJson(req);
        const noteText = scrubSecrets(stripControlChars(body.body_text, 4000)).text.trim();
        if (!noteText) return jsonSend(res, 400, { ok: false, error: "body_required" });
        const now = Date.now();
        const info = db
          .prepare(`
            INSERT INTO ticket_messages(
              ticket_id, sender_type, sender_id, sender_display, visibility,
              approval_status, body_text, body_sha256, risk_flags_json, created_at
            ) VALUES (?, 'admin', ?, ?, 'internal_note', 'sent', ?, ?, '[]', ?)
          `)
          .run(ticket.id, admin.username, admin.username, noteText, sha256Hex(noteText), now);
        db.prepare("UPDATE tickets SET updated_at = ? WHERE id = ?").run(now, ticket.id);
        store.logAudit({
          ticketId: ticket.id,
          actorType: "admin",
          actorId: admin.username,
          action: "ticket.internal_note",
          diff: { message_id: Number(info.lastInsertRowid) },
          ip,
          requestId: reqId,
        });
        const msg = db.prepare("SELECT * FROM ticket_messages WHERE id = ?").get(Number(info.lastInsertRowid));
        return jsonSend(res, 201, { ok: true, message: msg });
      }

      if (req.method === "POST" && action === "drafts" && subId && (draftOp === "approve" || draftOp === "reject")) {
        const draft = db
          .prepare("SELECT * FROM ticket_messages WHERE id = ? AND ticket_id = ? AND approval_status = 'draft' AND deleted_at IS NULL")
          .get(Number(subId), ticket.id);
        if (!draft) return jsonSend(res, 404, { ok: false, error: "draft_not_found" });
        const now = Date.now();
        if (draftOp === "reject") {
          db.prepare("UPDATE ticket_messages SET approval_status = 'rejected', approved_by = ?, approved_at = ?, edited_at = ? WHERE id = ?").run(
            admin.username, now, now, draft.id
          );
          store.logAudit({
            ticketId: ticket.id,
            actorType: "admin",
            actorId: admin.username,
            action: "ticket.draft_reject",
            diff: { draft_id: draft.id },
            ip,
            requestId: reqId,
          });
          return jsonSend(res, 200, { ok: true, status: "rejected" });
        }
        const body = await readJson(req);
        const finalRaw = body.body_text != null ? stripControlChars(body.body_text, 4000).trim() : draft.body_text;
        if (!finalRaw) return jsonSend(res, 400, { ok: false, error: "empty_body" });
        const scrubbed = scrubSecrets(finalRaw);
        db.prepare(`
          UPDATE ticket_messages SET
            visibility = 'public',
            approval_status = 'sent',
            approved_by = ?,
            approved_at = ?,
            body_text = ?,
            body_sha256 = ?,
            edited_at = ?
          WHERE id = ?
        `).run(admin.username, now, scrubbed.text, sha256Hex(scrubbed.text), body.body_text != null ? now : draft.edited_at, draft.id);
        const firstResp = ticket.first_response_at || now;
        db.prepare(`
          UPDATE tickets SET
            status = CASE WHEN status IN ('closed','resolved') THEN status ELSE 'waiting_customer' END,
            unread_by_customer = unread_by_customer + 1,
            unread_by_admin = 0,
            last_message_at = ?,
            last_admin_msg_at = ?,
            first_response_at = ?,
            updated_at = ?
          WHERE id = ?
        `).run(now, now, firstResp, now, ticket.id);
        store.indexSearchDoc(ticket.id, ticket.public_id, ticket.subject, scrubbed.text);
        const sentMsg = db.prepare("SELECT * FROM ticket_messages WHERE id = ?").get(draft.id);
        const nextTicket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticket.id);
        store.logAudit({
          ticketId: ticket.id,
          actorType: "admin",
          actorId: admin.username,
          action: "ticket.draft_approve",
          diff: { draft_id: draft.id, edited: body.body_text != null },
          ip,
          requestId: reqId,
        });
        await notifyCustomerReply(nextTicket, sentMsg);
        return jsonSend(res, 200, { ok: true, message: sentMsg, ticket: serializeAdminTicket(nextTicket) });
      }
    }

    return jsonSend(res, 404, { ok: false, error: "not_found" });
  }

  // ==================== 3. LOCAL AI AGENT MCP API ====================
  function authAgentToken(req, url) {
    // Reject query-string tokens strictly (matching pay-admin-auth.js).
    if (url.searchParams.has("token") || url.searchParams.has("access_token") || url.searchParams.has("key")) {
      return { ok: false, status: 401, error: "query_token_forbidden" };
    }
    // Never accept proxied / browser-origin calls on the private agent surface.
    if (req.headers.origin) {
      return { ok: false, status: 403, error: "browser_origin_forbidden" };
    }
    if (hasProxyHeaders(req.headers)) {
      return { ok: false, status: 403, error: "proxy_not_allowed" };
    }
    const remoteIp = String(req.socket?.remoteAddress || "").trim();
    if (!allowNonLoopbackAgentForTest && remoteIp && !isLoopbackIp(remoteIp)) {
      return { ok: false, status: 403, error: "loopback_only" };
    }
    const auth = String(req.headers.authorization || "");
    if (!auth.startsWith("Bearer ")) {
      return { ok: false, status: 401, error: "bearer_required" };
    }
    const raw = auth.slice(7).trim();
    if (!raw.startsWith("cdmcp_") || raw.length < 32) {
      return { ok: false, status: 401, error: "invalid_token" };
    }
    const presentedHash = sha256Hex(raw);
    const circuitKey = presentedHash.slice(0, 12);
    const cb = tokenRejects.get(circuitKey);
    if (cb && cb.cooldownUntil > Date.now()) {
      return { ok: false, status: 429, error: "circuit_breaker_open", circuitKey };
    }
    const row = db.prepare("SELECT * FROM mcp_tokens WHERE token_hash = ?").get(presentedHash);
    if (!row || !safeEqualHex(row.token_hash, presentedHash)) {
      return { ok: false, status: 401, error: "invalid_token", circuitKey };
    }
    if (row.revoked_at) return { ok: false, status: 401, error: "token_revoked", tokenId: row.id, circuitKey };
    if (row.expires_at <= Date.now()) return { ok: false, status: 401, error: "token_expired", tokenId: row.id, circuitKey };
    const allowedIps = store.safeJsonArray(row.allowed_ips_json);
    if (allowedIps.length > 0 && !allowedIps.includes(remoteIp)) {
      return { ok: false, status: 403, error: "ip_not_allowed", tokenId: row.id, circuitKey };
    }
    db.prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?").run(Date.now(), row.id);
    tokenRejects.delete(circuitKey);
    return {
      ok: true,
      token: {
        ...row,
        scopes: store.safeJsonArray(row.scopes_json),
        safeMode: Boolean(row.safe_mode),
      },
      circuitKey,
    };
  }

  function recordTokenDenial(circuitKey, tokenId, action, reason, ip, reqId) {
    if (circuitKey) {
      const cur = tokenRejects.get(circuitKey) || { count: 0, cooldownUntil: 0 };
      cur.count += 1;
      if (cur.count >= 5) cur.cooldownUntil = Date.now() + 5 * 60_000;
      tokenRejects.set(circuitKey, cur);
    }
    store.logAudit({
      actorType: "mcp_agent",
      actorId: tokenId ? `mcp:${tokenId}` : "mcp:unknown",
      tokenId,
      action,
      outcome: "denied",
      diff: { reason },
      ip,
      requestId: reqId,
    });
  }

  function countTodayMcpSends(tokenId) {
    const startOfUtc8Day = Math.floor((Date.now() + 8 * 3600_000) / 86_400_000) * 86_400_000 - 8 * 3600_000;
    const row = db
      .prepare(
        "SELECT COUNT(*) AS n FROM ticket_audit WHERE token_id = ? AND action = 'mcp.send_reply' AND outcome = 'ok' AND created_at >= ?"
      )
      .get(tokenId, startOfUtc8Day);
    return Number(row?.n || 0);
  }

  function insertAgentDraft({ ticket, token, bodyText, internalNote, suggestedStatus, suggestedTags, confidence, citations, reason }) {
    const now = Date.now();
    const scrubbedBody = scrubSecrets(stripControlChars(bodyText, 4000));
    if (!scrubbedBody.text.trim()) {
      return { error: "empty_body", status: 400 };
    }
    const info = db
      .prepare(`
        INSERT INTO ticket_messages(
          ticket_id, sender_type, sender_id, sender_display, visibility,
          approval_status, body_text, body_sha256, risk_flags_json, created_at
        ) VALUES (?, 'ai_agent', ?, 'CacheDeep AI Draft', 'public', 'draft', ?, ?, ?, ?)
      `)
      .run(
        ticket.id,
        `mcp:${token.id}`,
        scrubbedBody.text,
        sha256Hex(scrubbedBody.text),
        JSON.stringify(store.safeJsonArray(ticket.risk_flags_json)),
        now
      );
    const draftId = Number(info.lastInsertRowid);
    if (internalNote && String(internalNote).trim()) {
      const cleanNote = scrubSecrets(stripControlChars(internalNote, 2000)).text;
      db.prepare(`
        INSERT INTO ticket_messages(
          ticket_id, sender_type, sender_id, sender_display, visibility,
          approval_status, body_text, body_sha256, risk_flags_json, created_at
        ) VALUES (?, 'ai_agent', ?, 'AI Draft Note', 'internal_note', 'sent', ?, ?, '[]', ?)
      `).run(ticket.id, `mcp:${token.id}`, cleanNote, sha256Hex(cleanNote), now);
    }
    const tags = new Set(store.safeJsonArray(ticket.tags_json));
    tags.add("ai_drafted");
    for (const t of normalizeTags(suggestedTags)) tags.add(t);
    db.prepare("UPDATE tickets SET tags_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify([...tags]),
      now,
      ticket.id
    );
    return {
      draftId,
      secretRedacted: scrubbedBody.secretRedacted,
      internalRedacted: scrubbedBody.internalRedacted,
      meta: scrubObjectDeep({
        suggested_status: TICKET_STATUSES.includes(suggestedStatus) ? suggestedStatus : undefined,
        confidence: typeof confidence === "number" ? Math.max(0, Math.min(1, confidence)) : undefined,
        citations: Array.isArray(citations) ? citations.slice(0, 10) : undefined,
        reason,
      }),
    };
  }

  async function executeAgentTool(tool, params, token, ip, reqId) {
    const start = Date.now();
    const hasScope = (s) => token.scopes.includes(s);
    const audit = (outcome, ticketId, diff, riskFlags = []) => {
      store.logAudit({
        ticketId,
        actorType: "mcp_agent",
        actorId: `mcp:${token.id}`,
        tokenId: token.id,
        action: `mcp.${tool}`,
        outcome,
        diff: scrubObjectDeep(diff),
        riskFlags,
        ip,
        requestId: reqId,
        latencyMs: Date.now() - start,
      });
    };

    const kind =
      tool === "send_reply" ? "send"
      : ["list_tickets", "get_ticket_thread", "search_tickets"].includes(tool) ? "read"
      : "write";
    const limitMax =
      kind === "send" ? 3
      : kind === "read" ? Math.min(60, Math.max(5, token.rate_limit_rpm || 30))
      : 10;
    const rl = limiter.hit(`mcp:${token.id}:${kind}`, limitMax, 60_000);
    if (!rl.ok) {
      audit("rate_limited", null, { kind, retryAfterSec: rl.retryAfterSec });
      return { status: 429, body: { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec } };
    }

    if (tool === "list_tickets") {
      if (!hasScope("tickets:read")) {
        audit("denied", null, { missing: "tickets:read" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:read" } };
      }
      const limit = Math.min(50, Math.max(1, Number(params.limit) || 20));
      const conds = [];
      const args = [];
      if (TICKET_STATUSES.includes(params.status)) { conds.push("t.status = ?"); args.push(params.status); }
      if (TICKET_CATEGORIES.includes(params.category)) { conds.push("t.category = ?"); args.push(params.category); }
      if (TICKET_PRIORITIES.includes(params.priority)) { conds.push("t.priority = ?"); args.push(params.priority); }
      if (params.unread_only) conds.push("t.unread_by_admin > 0");
      if (params.has_pending_draft) {
        conds.push("EXISTS (SELECT 1 FROM ticket_messages m WHERE m.ticket_id = t.id AND m.approval_status = 'draft' AND m.deleted_at IS NULL)");
      }
      if (params.tag && ALLOWLIST_TAGS.includes(params.tag)) {
        conds.push("t.tags_json LIKE ?");
        args.push(`%"${params.tag}"%`);
      }
      if (Number.isFinite(Number(params.cursor)) && Number(params.cursor) > 0) {
        conds.push("t.last_message_at < ?");
        args.push(Number(params.cursor));
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const rows = db
        .prepare(`SELECT t.* FROM tickets t ${where} ORDER BY t.last_message_at DESC LIMIT ?`)
        .all(...args, limit);
      const nextCursor = rows.length === limit ? rows[rows.length - 1].last_message_at : null;
      audit("ok", null, { count: rows.length });
      return {
        status: 200,
        body: { ok: true, security_notice: SECURITY_NOTICE, items: rows.map(serializeMcpTicket), next_cursor: nextCursor },
      };
    }

    if (tool === "search_tickets") {
      if (!hasScope("tickets:read")) {
        audit("denied", null, { missing: "tickets:read" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:read" } };
      }
      const ids = store.searchTicketIds({
        query: params.query,
        status: params.status,
        dateFromMs: params.date_from ? Date.parse(params.date_from) : undefined,
        dateToMs: params.date_to ? Date.parse(params.date_to) : undefined,
        limit: Math.min(25, Math.max(1, Number(params.limit) || 15)),
      });
      const rows = ids.length
        ? db
            .prepare(`SELECT * FROM tickets WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY last_message_at DESC`)
            .all(...ids)
        : [];
      audit("ok", null, { query_len: String(params.query || "").length, count: rows.length });
      return {
        status: 200,
        body: { ok: true, security_notice: SECURITY_NOTICE, items: rows.map(serializeMcpTicket) },
      };
    }

    if (tool === "get_ticket_thread") {
      if (!hasScope("tickets:read")) {
        audit("denied", null, { missing: "tickets:read" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:read" } };
      }
      const ticket = getTicketByPublicId(params.ticket_id);
      if (!ticket) return { status: 404, body: { ok: false, error: "not_found" } };
      const includeNotes = Boolean(params.include_internal_notes) && hasScope("tickets:internal_read");
      const sql = includeNotes
        ? "SELECT * FROM ticket_messages WHERE ticket_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC"
        : "SELECT * FROM ticket_messages WHERE ticket_id = ? AND visibility = 'public' AND deleted_at IS NULL ORDER BY created_at ASC, id ASC";
      const msgs = db.prepare(sql).all(ticket.id);
      const riskFlags = store.safeJsonArray(ticket.risk_flags_json);
      audit("ok", ticket.id, { include_notes: includeNotes, msg_count: msgs.length }, riskFlags);
      return {
        status: 200,
        body: {
          ok: true,
          security_notice: SECURITY_NOTICE,
          ticket: serializeMcpTicket(ticket),
          context: params.include_customer_context === false ? undefined : scrubObjectDeep(store.safeJsonObject(ticket.context_json)),
          messages: msgs.map((m) => wrapUntrustedMessageForMcp(m, store.safeJsonArray)),
        },
      };
    }

    if (tool === "draft_reply") {
      if (!hasScope("tickets:draft")) {
        audit("denied", null, { missing: "tickets:draft" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:draft" } };
      }
      const ticket = getTicketByPublicId(params.ticket_id);
      if (!ticket) return { status: 404, body: { ok: false, error: "not_found" } };
      const d = insertAgentDraft({
        ticket,
        token,
        bodyText: params.body_text,
        internalNote: params.internal_note,
        suggestedStatus: params.suggested_status,
        suggestedTags: params.suggested_tags,
        confidence: params.confidence,
        citations: params.citations,
        reason: "agent_draft",
      });
      if (d.error) return { status: d.status, body: { ok: false, error: d.error } };
      audit("ok", ticket.id, { draft_id: d.draftId, secret_redacted: d.secretRedacted }, store.safeJsonArray(ticket.risk_flags_json));
      return {
        status: 201,
        body: { ok: true, outcome: "drafted", draft_id: d.draftId, requires_admin_approval: true, meta: d.meta },
      };
    }

    if (tool === "add_internal_note") {
      if (!hasScope("tickets:draft")) {
        audit("denied", null, { missing: "tickets:draft" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:draft" } };
      }
      const ticket = getTicketByPublicId(params.ticket_id);
      if (!ticket) return { status: 404, body: { ok: false, error: "not_found" } };
      const clean = scrubSecrets(stripControlChars(params.note_text, 2000)).text.trim();
      if (!clean) return { status: 400, body: { ok: false, error: "empty_note" } };
      const now = Date.now();
      const info = db
        .prepare(`
          INSERT INTO ticket_messages(
            ticket_id, sender_type, sender_id, sender_display, visibility,
            approval_status, body_text, body_sha256, risk_flags_json, created_at
          ) VALUES (?, 'ai_agent', ?, 'AI Note', 'internal_note', 'sent', ?, ?, '[]', ?)
        `)
        .run(ticket.id, `mcp:${token.id}`, clean, sha256Hex(clean), now);
      audit("ok", ticket.id, { note_id: Number(info.lastInsertRowid) });
      return { status: 201, body: { ok: true, note_id: Number(info.lastInsertRowid) } };
    }

    if (tool === "send_reply") {
      if (!hasScope("tickets:reply") && !hasScope("tickets:draft")) {
        audit("denied", null, { missing: "tickets:reply" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:reply" } };
      }
      const ticket = getTicketByPublicId(params.ticket_id);
      if (!ticket) return { status: 404, body: { ok: false, error: "not_found" } };

      const rawBody = stripControlChars(params.body_text, 4000).trim();
      if (!rawBody) return { status: 400, body: { ok: false, error: "empty_body" } };

      const globalEnabled = store.getSetting("ai_send_enabled", "0") === "1";
      const riskFlags = store.safeJsonArray(ticket.risk_flags_json);
      const bodyHasSecret = hasSecretPattern(rawBody);
      let demoteReason = null;
      if (!hasScope("tickets:reply")) demoteReason = "missing_reply_scope";
      else if (!globalEnabled) demoteReason = "global_ai_send_disabled";
      else if (token.safeMode) demoteReason = "token_safe_mode";
      else if (ticket.ai_mode !== "human_approved") demoteReason = `ticket_ai_mode_${ticket.ai_mode}`;
      else if (ticket.category === "billing" || ticket.category === "account") demoteReason = `blocked_category_${ticket.category}`;
      else if (ticket.priority === "urgent") demoteReason = "blocked_priority_urgent";
      else if (riskFlags.length > 0) demoteReason = "ticket_has_risk_flags";
      else if (bodyHasSecret) demoteReason = "secret_detected_in_reply";
      else if (countTodayMcpSends(token.id) >= Number(token.daily_send_cap || 0)) demoteReason = "daily_send_cap_reached";

      if (demoteReason) {
        const d = insertAgentDraft({
          ticket,
          token,
          bodyText: rawBody,
          internalNote: `Auto-demoted to draft: ${demoteReason}`,
          reason: demoteReason,
        });
        if (d.error) return { status: d.status, body: { ok: false, error: d.error } };
        audit("demoted_to_draft", ticket.id, { draft_id: d.draftId, reason: demoteReason }, riskFlags);
        return {
          status: 200,
          body: {
            ok: true,
            outcome: "demoted_to_draft",
            reason: demoteReason,
            draft_id: d.draftId,
            requires_admin_approval: true,
          },
        };
      }

      const out = insertPublicReplyAndUpdateTicket({
        ticket,
        senderType: "ai_agent",
        senderId: `mcp:${token.id}`,
        senderDisplay: "CacheDeep Support",
        bodyText: rawBody,
        clientMsgId: params.client_msg_id || null,
      });
      if (out.error) return { status: out.status || 400, body: { ok: false, error: out.error } };
      audit("ok", ticket.id, { message_id: out.message.id, deduplicated: Boolean(out.deduplicated) });
      if (!out.deduplicated) {
        await notifyCustomerReply(out.ticket, out.message);
      }
      return {
        status: 200,
        body: { ok: true, outcome: "sent", deduplicated: Boolean(out.deduplicated), message_id: out.message.id },
      };
    }

    if (tool === "tag_ticket") {
      if (!hasScope("tickets:triage")) {
        audit("denied", null, { missing: "tickets:triage" });
        return { status: 403, body: { ok: false, error: "missing_scope", required: "tickets:triage" } };
      }
      const ticket = getTicketByPublicId(params.ticket_id);
      if (!ticket) return { status: 404, body: { ok: false, error: "not_found" } };
      const tags = new Set(store.safeJsonArray(ticket.tags_json));
      for (const t of normalizeTags(params.add_tags)) tags.add(t);
      for (const t of normalizeTags(params.remove_tags)) tags.delete(t);
      const nextPriority = TICKET_PRIORITIES.includes(params.priority) ? params.priority : ticket.priority;
      // Only allow triage states — never silently close/resolve via tag_ticket.
      const nextStatus =
        params.status === "waiting_admin" || params.status === "waiting_customer"
          ? params.status
          : ticket.status;
      db.prepare("UPDATE tickets SET tags_json = ?, priority = ?, status = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify([...tags]),
        nextPriority,
        nextStatus,
        Date.now(),
        ticket.id
      );
      audit("ok", ticket.id, { tags: [...tags], priority: nextPriority, status: nextStatus });
      return { status: 200, body: { ok: true, tags: [...tags], priority: nextPriority, status: nextStatus } };
    }

    if (tool === "close_ticket") {
      const ticket = getTicketByPublicId(params.ticket_id);
      if (!ticket) return { status: 404, body: { ok: false, error: "not_found" } };
      const summary = scrubSecrets(stripControlChars(params.internal_summary || "", 1500)).text;
      const globalEnabled = store.getSetting("ai_send_enabled", "0") === "1";
      const canCloseDirectly =
        hasScope("tickets:close") &&
        globalEnabled &&
        !token.safeMode &&
        ticket.ai_mode === "human_approved" &&
        store.safeJsonArray(ticket.risk_flags_json).length === 0;
      if (!canCloseDirectly) {
        const now = Date.now();
        const tags = new Set(store.safeJsonArray(ticket.tags_json));
        tags.add("ai_suggest_close");
        db.prepare("UPDATE tickets SET tags_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify([...tags]), now, ticket.id);
        db.prepare(`
          INSERT INTO ticket_messages(
            ticket_id, sender_type, sender_id, sender_display, visibility,
            approval_status, body_text, body_sha256, risk_flags_json, created_at
          ) VALUES (?, 'ai_agent', ?, 'AI Close Suggestion', 'internal_note', 'sent', ?, ?, '[]', ?)
        `).run(
          ticket.id,
          `mcp:${token.id}`,
          `Suggested close (${stripControlChars(params.resolution_code || "resolved", 60)}): ${summary || "No summary"}`,
          sha256Hex(summary || "suggest_close"),
          now
        );
        audit("demoted_to_suggestion", ticket.id, { resolution_code: params.resolution_code });
        return { status: 200, body: { ok: true, outcome: "demoted_to_suggestion", requires_admin_approval: true } };
      }
      const now = Date.now();
      db.prepare("UPDATE tickets SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?").run(now, now, ticket.id);
      if (summary) {
        db.prepare(`
          INSERT INTO ticket_messages(
            ticket_id, sender_type, sender_id, sender_display, visibility,
            approval_status, body_text, body_sha256, risk_flags_json, created_at
          ) VALUES (?, 'ai_agent', ?, 'AI Close Summary', 'internal_note', 'sent', ?, ?, '[]', ?)
        `).run(ticket.id, `mcp:${token.id}`, summary, sha256Hex(summary), now);
      }
      audit("ok", ticket.id, { resolution_code: params.resolution_code });
      return { status: 200, body: { ok: true, outcome: "closed" } };
    }

    audit("denied", null, { unknown_tool: tool });
    return { status: 404, body: { ok: false, error: "unknown_tool" } };
  }

  async function handleAgent(req, res, sub, url) {
    const ip = clientIpFrom(req);
    const reqId = randomUUID().slice(0, 12);
    const auth = authAgentToken(req, url);
    if (!auth.ok) {
      recordTokenDenial(auth.circuitKey || null, auth.tokenId || null, "mcp.auth", auth.error, ip, reqId);
      return jsonSend(res, auth.status, { ok: false, error: auth.error });
    }
    const toolMatch = /^\/tools\/([a-z_]+)$/.exec(sub);
    if (req.method === "POST" && toolMatch) {
      const body = await readJson(req);
      const out = await executeAgentTool(toolMatch[1], body || {}, auth.token, ip, reqId);
      return jsonSend(res, out.status, out.body);
    }
    // Convenience GET alias for health check / MCP self-test.
    if (req.method === "GET" && (sub === "/me" || sub === "/health")) {
      return jsonSend(res, 200, {
        ok: true,
        token_id: auth.token.id,
        label: auth.token.label,
        scopes: auth.token.scopes,
        safe_mode: auth.token.safeMode,
        global_ai_send_enabled: store.getSetting("ai_send_enabled", "0") === "1",
      });
    }
    return jsonSend(res, 404, { ok: false, error: "not_found" });
  }

  /**
   * Unified entry point to call from opcpay-sidecar/server.js.
   * Returns true if the request matched a support route and was handled.
   */
  async function handle(req, res, url) {
    const match = matchSupportPath(url.pathname);
    if (!match) return false;
    try {
      if (match.surface === "customer") await handleCustomer(req, res, match.sub, url);
      else if (match.surface === "admin") await handleAdmin(req, res, match.sub, url);
      else await handleAgent(req, res, match.sub, url);
    } catch (e) {
      const status = e?.status || 500;
      const code = e?.message && status < 500 ? e.message : "internal_error";
      jsonSend(res, status, { ok: false, error: code });
    }
    return true;
  }

  return {
    handle,
    store,
    executeAgentTool,
    close: () => store.close(),
  };
}
