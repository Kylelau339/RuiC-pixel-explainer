/**
 * Resend Webhook handler (Svix raw-body HMAC-SHA256 verification + replay protection).
 * Handles email.bounced, email.complained, suppression.added, email.delivery_delayed.
 * Idempotent via email_webhook_events(event_id).
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { addSuppression } from "./email-db.js";
import { normalizeEmailCanonical } from "./gmail-normalize.js";

export const SVIX_MAX_SKEW_SEC = 300;

function decodeSigningSecret(secret) {
  const s = String(secret || "").trim();
  const raw = s.startsWith("whsec_") ? s.slice(6) : s;
  return Buffer.from(raw, "base64");
}

function headerValue(headers, name) {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) return Array.isArray(v) ? String(v[0] || "") : String(v ?? "");
  }
  return "";
}

/**
 * Verify Svix signature headers against the exact raw request body.
 * @param {{ rawBody: Buffer|string, headers: object, secret: string, nowSec?: number, maxSkewSec?: number }} opts
 */
export function verifySvixSignature({ rawBody, headers, secret, nowSec, maxSkewSec = SVIX_MAX_SKEW_SEC }) {
  if (!secret || !String(secret).trim()) {
    return { ok: false, status: 503, error: "webhook_secret_missing" };
  }
  const id = headerValue(headers, "svix-id").trim();
  const tsStr = headerValue(headers, "svix-timestamp").trim();
  const sigHeader = headerValue(headers, "svix-signature").trim();
  if (!id || !tsStr || !sigHeader) {
    return { ok: false, status: 401, error: "missing_svix_headers" };
  }
  if (!/^\d+$/.test(tsStr)) {
    return { ok: false, status: 401, error: "invalid_timestamp" };
  }
  const ts = Number(tsStr);
  const now = Number.isFinite(nowSec) ? Math.floor(nowSec) : Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > maxSkewSec) {
    return { ok: false, status: 401, error: "timestamp_out_of_range" };
  }

  let key;
  try {
    key = decodeSigningSecret(secret);
  } catch {
    return { ok: false, status: 503, error: "invalid_webhook_secret" };
  }
  if (!key.length) return { ok: false, status: 503, error: "invalid_webhook_secret" };

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody ?? "");
  const expected = createHmac("sha256", key).update(`${id}.${tsStr}.${bodyStr}`).digest();

  const candidates = sigHeader
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1,"))
    .map((part) => part.slice(3));

  for (const cand of candidates) {
    let actual;
    try {
      actual = Buffer.from(cand, "base64");
    } catch {
      continue;
    }
    if (actual.length === expected.length && timingSafeEqual(expected, actual)) {
      return { ok: true, eventId: id, timestamp: ts };
    }
  }
  return { ok: false, status: 401, error: "invalid_signature" };
}

function extractRecipients(data) {
  const out = [];
  if (Array.isArray(data?.to)) {
    for (const addr of data.to) if (addr) out.push(normalizeEmailCanonical(String(addr)));
  } else if (typeof data?.to === "string" && data.to) {
    out.push(normalizeEmailCanonical(data.to));
  }
  if (typeof data?.email === "string" && data.email) {
    out.push(normalizeEmailCanonical(data.email));
  }
  return [...new Set(out.filter((e) => e.includes("@")))];
}

/**
 * Verify and process a Resend webhook event idempotently.
 */
export function processResendWebhook({ db, rawBody, headers, secret, nowSec }) {
  const sig = verifySvixSignature({ rawBody, headers, secret, nowSec });
  if (!sig.ok) return sig;

  const rawText = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody ?? "");
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }

  const eventType = String(payload?.type || "unknown").slice(0, 80);
  const data = payload?.data || {};
  const recipients = extractRecipients(data);
  const primaryEmail = recipients[0] || null;
  const payloadHash = createHash("sha256").update(rawText).digest("hex");
  const now = Date.now();

  const ins = db
    .prepare(
      "INSERT OR IGNORE INTO email_webhook_events(event_id, event_type, email_canonical, payload_hash, processed_at) VALUES (?, ?, ?, ?, ?)"
    )
    .run(sig.eventId, eventType, primaryEmail, payloadHash, now);

  if (ins.changes === 0) {
    return { ok: true, status: 200, duplicate: true, eventId: sig.eventId, eventType };
  }

  const msgId = String(data.email_id || data.id || "").trim();
  const suppressed = [];

  if (eventType === "email.bounced") {
    const bounceType = String(data.bounce?.type || data.bounce_type || "").toLowerCase();
    const isTransient = bounceType === "transient" || bounceType === "soft";
    if (!isTransient) {
      for (const email of recipients) {
        addSuppression(db, {
          emailCanonical: email,
          reason: "hard_bounce",
          sourceEventId: sig.eventId,
          note: String(data.bounce?.message || "hard bounce").slice(0, 180),
        });
        suppressed.push(email);
      }
      if (msgId) {
        db.prepare("UPDATE email_send_log SET status = 'bounced', error_code = ? WHERE provider_msg_id = ?").run(
          bounceType || "hard_bounce",
          msgId
        );
      }
    } else if (msgId) {
      db.prepare("UPDATE email_send_log SET error_code = 'soft_bounce' WHERE provider_msg_id = ? AND status = 'sent'").run(msgId);
    }
  } else if (eventType === "email.complained") {
    for (const email of recipients) {
      addSuppression(db, {
        emailCanonical: email,
        reason: "complaint",
        sourceEventId: sig.eventId,
        note: "spam complaint",
      });
      db.prepare(
        "UPDATE email_preferences SET product_news = 0, promos = 0, lifecycle_nudges = 0, updated_at = ?, updated_via = 'complaint' WHERE email_canonical = ?"
      ).run(now, email);
      suppressed.push(email);
    }
    if (msgId) {
      db.prepare("UPDATE email_send_log SET status = 'complained', error_code = 'complaint' WHERE provider_msg_id = ?").run(msgId);
    }
  } else if (eventType === "suppression.added") {
    const rawReason = String(data.reason || "").toLowerCase();
    const reason = rawReason.includes("complaint") ? "complaint" : "hard_bounce";
    for (const email of recipients) {
      addSuppression(db, {
        emailCanonical: email,
        reason,
        sourceEventId: sig.eventId,
        note: `resend:${rawReason || "suppression"}`.slice(0, 180),
      });
      suppressed.push(email);
    }
  }

  return {
    ok: true,
    status: 200,
    duplicate: false,
    eventId: sig.eventId,
    eventType,
    suppressed,
  };
}

/**
 * Convenience helper for creating Svix signatures in unit tests.
 */
export function signSvixForTests({ eventId, timestamp, rawBody, secret }) {
  const key = decodeSigningSecret(secret);
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody ?? "");
  const sig = createHmac("sha256", key).update(`${eventId}.${timestamp}.${bodyStr}`).digest("base64");
  return {
    "svix-id": eventId,
    "svix-timestamp": String(timestamp),
    "svix-signature": `v1,${sig}`,
  };
}
