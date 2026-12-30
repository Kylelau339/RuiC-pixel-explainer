/**
 * Persistent Resend Lifecycle & Broadcast Email Engine.
 * - Cursor-based restart-safe drain (email_campaigns.cursor_user_id + UNIQUE dedupe_key).
 * - Resend Batch API (up to 100 emails = 1 API call) with 429/5xx retry-after backoff.
 * - Daily UTC budget cap protecting OTP headroom (dailyCap - otpReserve).
 * - RFC 8058 One-Click Unsubscribe on ALL non-transactional mail (fails closed if secret unset).
 * - Automated triggers incl. 30-day inactive prior-paid 2 Deep comeback credit.
 * - Clean hooks for @support-mcp (ticket reply) and @community-changelog (changelog broadcast).
 */
import { randomUUID } from "node:crypto";
import {
  addSuppression,
  countSentNonTransactionalToday,
  countSentToday,
  getActiveTemplate,
  getEmailSettings,
  getUserPrefs,
  isSuppressed,
  listSuppressions,
  listTemplates,
  removeSuppression,
  saveEmailSettings,
  saveTemplate,
  upsertUserPrefs,
} from "./email-db.js";
import {
  assertNoForbiddenContent,
  renderEmailContent,
} from "./email-templates.js";
import {
  buildRfc8058Headers,
  buildUnsubscribeUrl,
  handleUnsubscribeRequest,
  signUnsubscribeToken,
} from "./email-unsub.js";
import { processResendWebhook } from "./email-webhooks.js";
import { normalizeEmailCanonical } from "./gmail-normalize.js";

const RESEND_BATCH_URL = "https://api.resend.com/emails/batch";
const RESEND_SINGLE_URL = "https://api.resend.com/emails";
const UNSETTLED_INTENT_STATUSES = new Set([
  "INTENT",
  "READY",
  "STRIPE_INTENT",
  "STRIPE_CHECKOUT",
]);

function maskEmail(email) {
  const [local = "", domain = ""] = String(email || "").split("@");
  if (!domain) return "—";
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

function quarterKey(nowMs) {
  const d = new Date(nowMs);
  return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

function weekKey(nowMs) {
  const d = new Date(nowMs);
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}W${String(wk).padStart(2, "0")}`;
}

function parseTimestampMs(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v > 1e12 ? v : v * 1000;
  const parsed = Date.parse(String(v));
  return Number.isFinite(parsed) ? parsed : 0;
}

function userPaidStats(orders, userId) {
  const uid = String(userId);
  let paidOrders = 0;
  let paidDeep = 0;
  let lastPaidMs = 0;
  for (const o of orders || []) {
    const oUid = String(o.uid ?? o.userId ?? "").replace(/^cd_uid_/, "");
    if (oUid !== uid) continue;
    const status = String(o.status || "").toLowerCase();
    const rail = String(o.rail || "").toLowerCase();
    if (status !== "paid" || (rail !== "opcpay" && rail !== "stripe")) continue;
    paidOrders += 1;
    paidDeep += Number(o.deep || 0);
    const ms = parseTimestampMs(o.createdAt || o.created_at);
    if (ms > lastPaidMs) lastPaidMs = ms;
  }
  return { paidOrders, paidDeep, lastPaidMs };
}

function normalizeUserRow(u) {
  const id = Number(u?.id || 0);
  const rawEmail = String(u?.email || "").trim();
  const canonical = rawEmail.includes("@") ? normalizeEmailCanonical(rawEmail) : "";
  const status = String(u?.status || "").toLowerCase();
  const active = u?.status === 1 || status === "active" || status === "enabled";
  const balanceDeep =
    u?.balanceDeep != null
      ? Number(u.balanceDeep)
      : u?.deep != null
        ? Number(u.deep)
        : (Number(u?.quota || 0) - Number(u?.used_quota || 0)) / 50_000;
  const usedDeep =
    u?.usedDeep != null
      ? Number(u.usedDeep)
      : u?.used_deep != null
        ? Number(u.used_deep)
        : Number(u?.used_quota || 0) / 50_000;
  const requests = Number(u?.requests ?? u?.request_count ?? 0);
  const createdMs = parseTimestampMs(u?.createdAt ?? u?.created_at ?? u?.created_time);
  const lastActiveMs = parseTimestampMs(u?.lastActiveAt ?? u?.last_active_at ?? u?.lastLoginAt ?? u?.last_login_at);
  return {
    id,
    username: String(u?.username || `user_${id}`).slice(0, 64),
    email: rawEmail,
    emailCanonical: canonical,
    active,
    role: Number(u?.role || 0),
    group: String(u?.group || "default"),
    internal: Boolean(u?.internal),
    balanceDeep: Number.isFinite(balanceDeep) ? Math.max(0, Math.round(balanceDeep * 100) / 100) : 0,
    usedDeep: Number.isFinite(usedDeep) ? Math.max(0, usedDeep) : 0,
    requests: Number.isFinite(requests) ? Math.max(0, requests) : 0,
    createdMs,
    lastActiveMs,
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

function parseCampaignRow(row) {
  if (!row) return null;
  let segment = {};
  try {
    segment = JSON.parse(row.segment_json || "{}");
  } catch {
    segment = {};
  }
  return { ...row, segment };
}

/**
 * Create a self-contained email engine bound to an open email SQLite DB.
 */
export function createEmailEngine(deps) {
  const db = deps.db;
  const env = deps.env || process.env;
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const listUsers = deps.listUsers || (async () => []);
  const getOrders = deps.getOrders || (async () => []);
  const getIntents = deps.getIntents || (async () => []);
  const getUserLastCallMs = deps.getUserLastCallMs || (async () => null);
  const grantBonusDeep = deps.grantBonusDeep || null;
  const isDisposable = deps.isDisposable || (() => false);
  const nowFn = deps.clock || (() => Date.now());
  const getUnsubSecret = () => deps.unsubSecret ?? env.CD_EMAIL_UNSUB_SECRET ?? "";
  const getWebhookSecret = () => deps.webhookSecret ?? env.RESEND_WEBHOOK_SECRET ?? "";
  const getResendKey = () => deps.resendKey ?? env.RESEND_API_KEY ?? "";

  let timer = null;
  let draining = false;
  let retryAfterMs = 0;
  let consecutiveFailures = 0;

  function budgetSnapshot(nowMs = nowFn()) {
    const settings = getEmailSettings(db);
    const totalSentToday = countSentToday(db, nowMs);
    const nonTxSentToday = countSentNonTransactionalToday(db, nowMs);
    const marketingBudgetCap = Math.max(0, settings.dailyCap - settings.otpReserve);
    const marketingRemaining = Math.max(0, marketingBudgetCap - nonTxSentToday);
    const totalRemaining = Math.max(0, settings.dailyCap - totalSentToday);
    return {
      dailyCap: settings.dailyCap,
      otpReserve: settings.otpReserve,
      totalSentToday,
      nonTxSentToday,
      marketingBudgetCap,
      marketingRemaining: Math.min(marketingRemaining, totalRemaining),
      totalRemaining,
    };
  }

  function categoryForSlug(slug, segment = {}) {
    if (segment.category === "transactional" || segment.category === "lifecycle" || segment.category === "marketing") {
      return segment.category;
    }
    const row = db
      .prepare("SELECT category FROM email_templates WHERE slug = ? AND active = 1 LIMIT 1")
      .get(slug);
    return row?.category || "marketing";
  }

  function unsubCategoryFor(category, slug) {
    if (category === "marketing") return slug === "changelog_update" ? "product_news" : "marketing";
    if (slug === "low_balance") return "low_balance";
    return "lifecycle";
  }

  function buildHeadersAndUnsubUrl({ userId, emailCanonical, category, slug, settings, nowMs }) {
    if (category === "transactional") return { headers: {}, unsubUrl: "" };
    const secret = getUnsubSecret();
    if (!secret || String(secret).length < 16) {
      const err = new Error("missing_unsub_secret");
      err.code = "missing_unsub_secret";
      throw err;
    }
    const unsubCat = unsubCategoryFor(category, slug);
    const token = signUnsubscribeToken(
      { userId, email: emailCanonical, category: unsubCat, nowSec: Math.floor(nowMs / 1000) },
      secret
    );
    const unsubUrl = buildUnsubscribeUrl(settings.publicOrigin, token);
    const headers = buildRfc8058Headers({
      origin: settings.publicOrigin,
      token,
      mailto: settings.replyTo,
    });
    return { headers, unsubUrl };
  }

  async function dispatchResendBatch(payloads, idempotencyKey) {
    const key = getResendKey();
    if (!key) {
      return {
        ok: true,
        mock: true,
        status: 200,
        ids: payloads.map((_, i) => `mock_${Date.now().toString(36)}_${i}`),
      };
    }
    const res = await fetchImpl(RESEND_BATCH_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(payloads),
      signal: AbortSignal.timeout(15_000),
    });

    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers?.get?.("retry-after") || res.headers?.get?.("ratelimit-reset") || 0);
      return {
        ok: false,
        retryable: true,
        status: res.status,
        retryAfterSec: Number.isFinite(ra) && ra > 0 ? ra : 0,
        error: `resend_http_${res.status}`,
      };
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        retryable: false,
        status: res.status,
        error: body?.name || body?.message || `resend_http_${res.status}`,
      };
    }
    const ids = Array.isArray(body?.data)
      ? body.data.map((d) => String(d?.id || ""))
      : payloads.map(() => String(body?.id || ""));
    return { ok: true, mock: false, status: res.status, ids };
  }

  async function dispatchResendSingle(payload, idempotencyKey) {
    const key = getResendKey();
    if (!key) {
      return { ok: true, mock: true, status: 200, id: `mock_${Date.now().toString(36)}` };
    }
    const res = await fetchImpl(RESEND_SINGLE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers?.get?.("retry-after") || res.headers?.get?.("ratelimit-reset") || 0);
      return { ok: false, retryable: true, status: res.status, retryAfterSec: ra || 0, error: `resend_http_${res.status}` };
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, retryable: false, status: res.status, error: body?.name || body?.message || `resend_http_${res.status}` };
    }
    return { ok: true, mock: false, status: res.status, id: String(body?.id || "") };
  }

  function matchesSegment(user, segment, orders, nowMs) {
    const mode = String(segment.audience || "opted_in");
    if (mode === "user") return user.id === Number(segment.userId);
    if (mode === "group") return user.group === String(segment.group || "");
    if (mode === "unused_welcome") {
      const ageMs = nowMs - (user.createdMs || nowMs);
      const { paidOrders } = userPaidStats(orders, user.id);
      return ageMs >= 48 * 3_600_000 && ageMs < 14 * 86_400_000 && user.usedDeep === 0 && paidOrders === 0;
    }
    if (mode === "paid") {
      return userPaidStats(orders, user.id).paidOrders > 0;
    }
    if (mode === "idle_14d") {
      const { paidOrders } = userPaidStats(orders, user.id);
      const last = user.lastActiveMs || 0;
      const idleMs = nowMs - last;
      return last > 0 && (paidOrders > 0 || user.requests >= 10) && idleMs >= 14 * 86_400_000 && idleMs < 30 * 86_400_000;
    }
    if (mode === "idle_30d_paid") {
      const { paidOrders } = userPaidStats(orders, user.id);
      const last = user.lastActiveMs || 0;
      return last > 0 && paidOrders > 0 && nowMs - last >= 30 * 86_400_000;
    }
    // Default: "all" / "opted_in" / "changelog_optin"
    return true;
  }

  function evaluateEligibility({ user, category, slug, segment, seenEmails, dedupeKey, nowMs }) {
    if (!user.id || !user.active || user.internal || user.role >= 10) {
      return { ok: false, reason: "internal_or_inactive" };
    }
    if (!user.emailCanonical || !user.emailCanonical.includes("@")) {
      return { ok: false, reason: "no_email" };
    }
    if (isDisposable(user.email)) {
      return { ok: false, reason: "disposable" };
    }
    const supReason = isSuppressed(db, user.emailCanonical, nowMs);
    if (supReason) {
      return { ok: false, reason: `suppressed:${supReason}` };
    }
    if (seenEmails && seenEmails.has(user.emailCanonical)) {
      return { ok: false, reason: "duplicate_email" };
    }
    if (dedupeKey) {
      const existing = db.prepare("SELECT id FROM email_send_log WHERE dedupe_key = ?").get(dedupeKey);
      if (existing) return { ok: false, reason: "cooldown_or_dedupe" };
    }
    const prefs = getUserPrefs(db, user.id, user.emailCanonical);
    if (category === "marketing") {
      if (slug === "changelog_update" || segment.audience === "changelog_optin") {
        if (!prefs.product_news) return { ok: false, reason: "unsub_or_not_opted_in" };
      } else if (!prefs.product_news && !prefs.promos) {
        return { ok: false, reason: "unsub_or_not_opted_in" };
      }
    } else if (category === "lifecycle") {
      if (slug === "low_balance") {
        if (!prefs.low_balance_enabled) return { ok: false, reason: "unsub_low_balance" };
      } else if (!prefs.lifecycle_nudges) {
        return { ok: false, reason: "unsub_lifecycle" };
      }
    }
    if (seenEmails) seenEmails.add(user.emailCanonical);
    return { ok: true, prefs };
  }

  /**
   * Dry-run preview returning exact cohort breakdown and rendered sample without sending.
   */
  async function previewCampaign(input = {}, nowMs = nowFn()) {
    const slug = String(input.templateSlug || input.template_slug || "changelog_update").trim();
    const segment = input.segment && typeof input.segment === "object" ? input.segment : { audience: input.audience || "opted_in", group: input.group, userId: input.userId };
    const category = categoryForSlug(slug, segment);
    const settings = getEmailSettings(db);
    const [rawUsers, orders] = await Promise.all([listUsers(), getOrders()]);
    const users = rawUsers.map(normalizeUserRow).sort((a, b) => a.id - b.id);
    const seen = new Set();

    const stats = {
      total_users: users.length,
      matched: 0,
      will_send: 0,
      skipped_unsub: 0,
      skipped_suppressed: 0,
      skipped_disposable: 0,
      skipped_cooldown: 0,
      skipped_no_email: 0,
      skipped_internal: 0,
      skipped_dedupe: 0,
      sample: [],
    };
    let sampleUser = null;

    for (const u of users) {
      if (!matchesSegment(u, segment, orders, nowMs)) continue;
      stats.matched += 1;
      const ev = evaluateEligibility({ user: u, category, slug, segment, seenEmails: seen, nowMs });
      if (!ev.ok) {
        if (ev.reason === "internal_or_inactive") stats.skipped_internal += 1;
        else if (ev.reason === "no_email") stats.skipped_no_email += 1;
        else if (ev.reason === "disposable") stats.skipped_disposable += 1;
        else if (ev.reason.startsWith("suppressed:")) stats.skipped_suppressed += 1;
        else if (ev.reason === "duplicate_email") stats.skipped_dedupe += 1;
        else if (ev.reason === "cooldown_or_dedupe") stats.skipped_cooldown += 1;
        else stats.skipped_unsub += 1;
        continue;
      }
      stats.will_send += 1;
      if (!sampleUser) sampleUser = u;
      if (stats.sample.length < 5) stats.sample.push(maskEmail(u.email));
    }

    const budget = budgetSnapshot(nowMs);
    const perDay = Math.max(1, budget.marketingBudgetCap);
    const estimatedDays = stats.will_send === 0 ? 0 : Math.ceil(stats.will_send / perDay);

    const locale = input.locale || "zh-Hant";
    const tpl = getActiveTemplate(db, slug, locale);
    let rendered = null;
    try {
      rendered = renderEmailContent({
        template: tpl,
        subjectOverride: input.subject || input.subject_override || "",
        textOverride: input.text || input.text_override || "",
        vars: {
          username: sampleUser?.username || "developer",
          balance_deep: String(sampleUser?.balanceDeep ?? 1),
          threshold_deep: String(settings.triggers.lowBalanceDeep),
          comeback_deep: String(settings.triggers.comebackDeep),
          changelog_title: String(segment.changelog_title || "CacheDeep 平台更新"),
          changelog_summary: String(segment.changelog_summary || "查看最新模型與效能改進。"),
          changelog_url: String(segment.changelog_url || `${settings.publicOrigin}/changelog/`),
        },
        locale,
        isTransactional: category === "transactional",
        unsubUrl: category === "transactional" ? "" : `${settings.publicOrigin}/api/email/unsubscribe?t=PREVIEW`,
        supportEmail: settings.replyTo,
      });
    } catch (e) {
      return { ...stats, error: e.message, violations: e.violations || [] };
    }

    return {
      ...stats,
      category,
      daily_budget_left: budget.marketingRemaining,
      daily_cap: budget.dailyCap,
      otp_reserve: budget.otpReserve,
      estimated_days_at_daily_cap: estimatedDays,
      rendered_preview: rendered,
    };
  }

  function createCampaign(input = {}, by = "admin", nowMs = nowFn()) {
    const slug = String(input.templateSlug || input.template_slug || "changelog_update").trim();
    const subjectOverride = input.subject ? String(input.subject).slice(0, 200) : null;
    const textOverride = input.text ? String(input.text).slice(0, 12_000) : null;
    if (subjectOverride || textOverride) {
      const check = assertNoForbiddenContent(`${subjectOverride || ""}\n${textOverride || ""}`);
      if (!check.ok) {
        const err = new Error(`forbidden_email_content:${check.violations.join(",")}`);
        err.status = 400;
        err.code = "forbidden_email_content";
        throw err;
      }
    }
    const segment = input.segment && typeof input.segment === "object"
      ? input.segment
      : {
          audience: input.audience || "opted_in",
          group: input.group || undefined,
          userId: input.userId || undefined,
          locale: input.locale || undefined,
          category: input.category || undefined,
        };
    const kind = ["broadcast", "automation", "changelog"].includes(input.kind) ? input.kind : "broadcast";
    const settings = getEmailSettings(db);
    const id = `cmp_${randomUUID().slice(0, 12)}`;
    const status = input.queueNow ? "queued" : "draft";
    const dailyCap = Number.isFinite(Number(input.dailyCap))
      ? Math.max(1, Math.trunc(Number(input.dailyCap)))
      : settings.dailyCap;

    db.prepare(`
      INSERT INTO email_campaigns
        (id, kind, template_slug, subject_override, text_override, segment_json, status, total_count, sent_count, failed_count, skipped_count, cursor_user_id, dry_run, daily_cap, created_by, approved_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)
    `).run(
      id,
      kind,
      slug,
      subjectOverride,
      textOverride,
      JSON.stringify(segment),
      status,
      Number(input.totalCount) || 0,
      input.dryRun ? 1 : 0,
      dailyCap,
      String(by || "admin").slice(0, 64),
      status === "queued" ? nowMs : null,
      nowMs
    );
    return parseCampaignRow(db.prepare("SELECT * FROM email_campaigns WHERE id = ?").get(id));
  }

  function setCampaignStatus(id, nextStatus, { by = "admin", nowMs = nowFn() } = {}) {
    const cur = db.prepare("SELECT * FROM email_campaigns WHERE id = ?").get(id);
    if (!cur) return null;
    if (nextStatus === "queued") {
      db.prepare("UPDATE email_campaigns SET status = 'queued', approved_at = COALESCE(approved_at, ?), last_error = NULL WHERE id = ?").run(nowMs, id);
    } else if (nextStatus === "sending") {
      db.prepare("UPDATE email_campaigns SET status = 'sending', last_error = NULL WHERE id = ?").run(id);
    } else if (nextStatus === "paused" || nextStatus === "cancelled") {
      db.prepare("UPDATE email_campaigns SET status = ?, finished_at = CASE WHEN ? = 'cancelled' THEN ? ELSE finished_at END WHERE id = ?").run(
        nextStatus,
        nextStatus,
        nowMs,
        id
      );
    }
    return parseCampaignRow(db.prepare("SELECT * FROM email_campaigns WHERE id = ?").get(id));
  }

  /**
   * Persistent cursor-based campaign drain. Safe to interrupt/restart at any point.
   */
  async function drainCampaigns({ nowMs = nowFn() } = {}) {
    if (draining) return { ok: true, busy: true };
    if (nowMs < retryAfterMs) return { ok: true, backingOffUntil: retryAfterMs };
    const settings = getEmailSettings(db);
    if (!settings.enabled) return { ok: true, disabled: true };

    draining = true;
    const summary = { campaignsTouched: 0, sent: 0, failed: 0, skipped: 0, haltedByCap: false };
    try {
      const campaigns = db
        .prepare("SELECT * FROM email_campaigns WHERE status IN ('queued','sending') ORDER BY created_at ASC")
        .all()
        .map(parseCampaignRow);
      if (!campaigns.length) return { ok: true, ...summary };

      const [rawUsers, orders] = await Promise.all([listUsers(), getOrders()]);
      const users = rawUsers.map(normalizeUserRow).sort((a, b) => a.id - b.id);

      for (const camp of campaigns) {
        const category = categoryForSlug(camp.template_slug, camp.segment);
        const budget = budgetSnapshot(nowMs);
        let remaining =
          category === "transactional"
            ? budget.totalRemaining
            : Math.min(budget.marketingRemaining, Math.max(0, camp.daily_cap - settings.otpReserve - budget.nonTxSentToday));

        if (remaining <= 0) {
          summary.haltedByCap = true;
          break;
        }

        if (category !== "transactional" && (!getUnsubSecret() || getUnsubSecret().length < 16)) {
          db.prepare("UPDATE email_campaigns SET status = 'paused', last_error = 'missing_unsub_secret' WHERE id = ?").run(camp.id);
          continue;
        }

        db.prepare("UPDATE email_campaigns SET status = 'sending' WHERE id = ?").run(camp.id);
        summary.campaignsTouched += 1;

        const afterCursor = users.filter((u) => u.id > (camp.cursor_user_id || 0));
        const seenInCamp = new Set(
          db
            .prepare("SELECT email_canonical FROM email_send_log WHERE campaign_id = ? AND status IN ('sent','queued','bounced','complained')")
            .all(camp.id)
            .map((r) => r.email_canonical)
        );

        let batch = [];
        let cursor = camp.cursor_user_id || 0;
        let hitBudget = false;
        let localSkipped = 0;

        for (const u of afterCursor) {
          if (!matchesSegment(u, camp.segment, orders, nowMs)) {
            cursor = u.id;
            continue;
          }
          if (batch.length >= Math.min(settings.batchSize, remaining)) {
            hitBudget = batch.length >= remaining;
            break;
          }
          const dedupeKey = `camp:${camp.id}:u:${u.id}`;
          const ev = evaluateEligibility({
            user: u,
            category,
            slug: camp.template_slug,
            segment: camp.segment,
            seenEmails: seenInCamp,
            dedupeKey,
            nowMs,
          });
          if (!ev.ok) {
            cursor = u.id;
            localSkipped += 1;
            db.prepare(`
              INSERT OR IGNORE INTO email_send_log
                (campaign_id, user_id, email_canonical, category, dedupe_key, status, skip_reason, created_at)
              VALUES (?, ?, ?, ?, ?, 'skipped', ?, ?)
            `).run(camp.id, u.id, u.emailCanonical || "missing", category, dedupeKey, ev.reason, nowMs);
            continue;
          }
          const locale = camp.segment.locale || ev.prefs.locale || "zh-Hant";
          const tpl = getActiveTemplate(db, camp.template_slug, locale);
          const { headers, unsubUrl } = buildHeadersAndUnsubUrl({
            userId: u.id,
            emailCanonical: u.emailCanonical,
            category,
            slug: camp.template_slug,
            settings,
            nowMs,
          });
          const rendered = renderEmailContent({
            template: tpl,
            subjectOverride: camp.subject_override,
            textOverride: camp.text_override,
            vars: {
              username: u.username,
              balance_deep: String(u.balanceDeep),
              threshold_deep: String(ev.prefs.low_balance_deep ?? settings.triggers.lowBalanceDeep),
              comeback_deep: String(settings.triggers.comebackDeep),
              changelog_title: String(camp.segment.changelog_title || ""),
              changelog_summary: String(camp.segment.changelog_summary || ""),
              changelog_url: String(camp.segment.changelog_url || `${settings.publicOrigin}/changelog/`),
            },
            locale,
            isTransactional: category === "transactional",
            unsubUrl,
            supportEmail: settings.replyTo,
          });

          batch.push({
            user: u,
            dedupeKey,
            payload: {
              from: category === "transactional" ? settings.fromAuth : settings.fromNews,
              to: [u.email],
              reply_to: settings.replyTo,
              subject: rendered.subject,
              text: rendered.text,
              html: rendered.html,
              headers: {
                "X-Entity-Ref-ID": dedupeKey,
                ...headers,
              },
            },
          });
          cursor = u.id;
        }

        if (localSkipped > 0) {
          summary.skipped += localSkipped;
          db.prepare("UPDATE email_campaigns SET skipped_count = skipped_count + ? WHERE id = ?").run(localSkipped, camp.id);
        }

        if (batch.length > 0) {
          if (camp.dry_run) {
            for (const item of batch) {
              db.prepare(`
                INSERT OR IGNORE INTO email_send_log
                  (campaign_id, user_id, email_canonical, category, dedupe_key, provider, provider_msg_id, status, skip_reason, created_at, sent_at)
                VALUES (?, ?, ?, ?, ?, 'dry_run', 'dry_run', 'skipped', 'dry_run', ?, ?)
              `).run(camp.id, item.user.id, item.user.emailCanonical, category, item.dedupeKey, nowMs, nowMs);
            }
            db.prepare("UPDATE email_campaigns SET cursor_user_id = ?, skipped_count = skipped_count + ? WHERE id = ?").run(
              cursor,
              batch.length,
              camp.id
            );
            summary.skipped += batch.length;
          } else {
            const idem = `${camp.id}:${batch[0].user.id}-${batch[batch.length - 1].user.id}`;
            const sendRes = await dispatchResendBatch(
              batch.map((b) => b.payload),
              idem
            );
            if (!sendRes.ok && sendRes.retryable) {
              consecutiveFailures += 1;
              const backoffSec = sendRes.retryAfterSec || Math.min(3600, 30 * 2 ** (consecutiveFailures - 1));
              retryAfterMs = nowMs + backoffSec * 1000;
              db.prepare("UPDATE email_campaigns SET last_error = ? WHERE id = ?").run(sendRes.error, camp.id);
              break;
            }
            consecutiveFailures = 0;
            if (!sendRes.ok) {
              for (const item of batch) {
                db.prepare(`
                  INSERT OR IGNORE INTO email_send_log
                    (campaign_id, user_id, email_canonical, category, dedupe_key, provider, status, error_code, attempts, created_at)
                  VALUES (?, ?, ?, ?, ?, 'resend', 'failed', ?, 1, ?)
                `).run(camp.id, item.user.id, item.user.emailCanonical, category, item.dedupeKey, sendRes.error, nowMs);
              }
              db.prepare("UPDATE email_campaigns SET cursor_user_id = ?, failed_count = failed_count + ?, last_error = ? WHERE id = ?").run(
                cursor,
                batch.length,
                sendRes.error,
                camp.id
              );
              summary.failed += batch.length;
            } else {
              for (let i = 0; i < batch.length; i++) {
                const item = batch[i];
                const msgId = sendRes.ids[i] || "";
                db.prepare(`
                  INSERT OR IGNORE INTO email_send_log
                    (campaign_id, user_id, email_canonical, category, dedupe_key, provider, provider_msg_id, status, attempts, created_at, sent_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', 1, ?, ?)
                `).run(
                  camp.id,
                  item.user.id,
                  item.user.emailCanonical,
                  category,
                  item.dedupeKey,
                  sendRes.mock ? "mock" : "resend",
                  msgId,
                  nowMs,
                  nowMs
                );
              }
              db.prepare("UPDATE email_campaigns SET cursor_user_id = ?, sent_count = sent_count + ?, last_error = NULL WHERE id = ?").run(
                cursor,
                batch.length,
                camp.id
              );
              summary.sent += batch.length;
            }
          }
        } else {
          db.prepare("UPDATE email_campaigns SET cursor_user_id = ? WHERE id = ?").run(cursor, camp.id);
        }

        const remainingAfter = users.filter((u) => u.id > cursor && matchesSegment(u, camp.segment, orders, nowMs));
        if (remainingAfter.length === 0) {
          db.prepare("UPDATE email_campaigns SET status = 'completed', finished_at = ? WHERE id = ?").run(nowMs, camp.id);
        } else if (hitBudget) {
          summary.haltedByCap = true;
          break;
        }
      }

      return { ok: true, ...summary };
    } finally {
      draining = false;
    }
  }

  /**
   * Queue a changelog broadcast (marketing: strictly product_news=1 opted-in users).
   */
  function queueChangelogBroadcast({ entryId, title, summary, url, locale = "zh-Hant", by = "admin", dryRun = false }) {
    return createCampaign(
      {
        kind: "changelog",
        templateSlug: "changelog_update",
        dryRun,
        queueNow: true,
        segment: {
          audience: "changelog_optin",
          category: "marketing",
          locale,
          changelog_id: String(entryId || ""),
          changelog_title: String(title || "").slice(0, 140),
          changelog_summary: String(summary || "").slice(0, 500),
          changelog_url: String(url || `${getEmailSettings(db).publicOrigin}/changelog/`),
        },
      },
      by
    );
  }

  /**
   * Transactional ticket-reply email (bypasses marketing opt-out; still respects hard bounce/invalid suppression).
   */
  async function sendTicketReplyEmail({ userId, email, username, locale = "zh-Hant", ticketPublicId, subject, replyPreview, messageId }, nowMs = nowFn()) {
    const settings = getEmailSettings(db);
    if (!settings.enabled || !settings.triggers.ticketReply) {
      return { ok: false, skipped: true, reason: "trigger_disabled" };
    }
    const canonical = normalizeEmailCanonical(String(email || ""));
    if (!canonical || !canonical.includes("@")) return { ok: false, skipped: true, reason: "no_email" };
    const sup = isSuppressed(db, canonical, nowMs);
    if (sup === "hard_bounce" || sup === "invalid" || sup === "disposable") {
      return { ok: false, skipped: true, reason: `suppressed:${sup}` };
    }
    const dedupeKey = `ticket_reply:${ticketPublicId}:${messageId}`;
    if (db.prepare("SELECT id FROM email_send_log WHERE dedupe_key = ?").get(dedupeKey)) {
      return { ok: true, duplicate: true };
    }
    const budget = budgetSnapshot(nowMs);
    if (budget.totalRemaining <= 0) {
      return { ok: false, retryable: true, error: "daily_cap_reached" };
    }
    const tpl = getActiveTemplate(db, "ticket_reply", locale);
    const ticketUrl = `${settings.publicOrigin}/console/#support?ticket=${encodeURIComponent(ticketPublicId)}`;
    const rendered = renderEmailContent({
      template: tpl,
      vars: {
        username: String(username || "customer").slice(0, 64),
        ticket_subject: String(subject || ticketPublicId).slice(0, 120),
        reply_preview: String(replyPreview || "").slice(0, 500),
        ticket_url: ticketUrl,
      },
      locale,
      isTransactional: true,
      supportEmail: settings.replyTo,
    });
    const res = await dispatchResendSingle(
      {
        from: settings.fromAuth,
        to: [email],
        reply_to: settings.replyTo,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        headers: { "X-Entity-Ref-ID": dedupeKey },
      },
      dedupeKey
    );
    if (!res.ok) {
      db.prepare(`
        INSERT OR IGNORE INTO email_send_log
          (user_id, email_canonical, category, trigger_key, dedupe_key, provider, status, error_code, attempts, created_at)
        VALUES (?, ?, 'transactional', 'ticket_reply', ?, 'resend', 'failed', ?, 1, ?)
      `).run(Number(userId) || null, canonical, dedupeKey, res.error, nowMs);
      return res;
    }
    db.prepare(`
      INSERT OR IGNORE INTO email_send_log
        (user_id, email_canonical, category, trigger_key, dedupe_key, provider, provider_msg_id, status, attempts, created_at, sent_at)
      VALUES (?, ?, 'transactional', 'ticket_reply', ?, ?, ?, 'sent', 1, ?, ?)
    `).run(Number(userId) || null, canonical, dedupeKey, res.mock ? "mock" : "resend", res.id, nowMs, nowMs);
    return { ok: true, id: res.id, mock: res.mock };
  }

  /**
   * Evaluate lifecycle automation triggers (welcome 48h, low balance, abandon 2h, winback 14d, winback 30d + 2 Deep comeback credit).
   */
  async function evaluateAutomatedTriggers({ dryRun = false, nowMs = nowFn() } = {}) {
    const settings = getEmailSettings(db);
    if (!settings.enabled) return { ok: true, disabled: true, triggered: 0, details: [] };
    if (!dryRun && (!getUnsubSecret() || getUnsubSecret().length < 16)) {
      return { ok: false, error: "missing_unsub_secret", triggered: 0, details: [] };
    }

    const [rawUsers, orders, intents] = await Promise.all([listUsers(), getOrders(), getIntents()]);
    const users = rawUsers.map(normalizeUserRow).sort((a, b) => a.id - b.id);
    const t = settings.triggers;
    const qKey = quarterKey(nowMs);
    const wKey = weekKey(nowMs);
    const details = [];
    let triggered = 0;

    async function sendOneLifecycle({ user, slug, dedupeKey, vars, bonusGrant }) {
      const budget = budgetSnapshot(nowMs);
      if (!dryRun && budget.marketingRemaining <= 0) {
        details.push({ slug, userId: user.id, status: "halted_daily_cap" });
        return "halt";
      }
      const ev = evaluateEligibility({
        user,
        category: "lifecycle",
        slug,
        segment: {},
        seenEmails: null,
        dedupeKey,
        nowMs,
      });
      if (!ev.ok) return "skip";

      if (dryRun) {
        details.push({ slug, userId: user.id, email: maskEmail(user.email), dedupeKey, status: "would_send" });
        triggered += 1;
        return "ok";
      }

      let balanceAfter = user.balanceDeep;
      if (bonusGrant && typeof grantBonusDeep === "function") {
        const g = await grantBonusDeep({
          newApiUserId: user.id,
          source: bonusGrant.source,
          refKey: dedupeKey,
          deep: bonusGrant.deep,
          note: bonusGrant.note,
        });
        if (!g?.ok && !g?.already) {
          db.prepare(`
            INSERT OR IGNORE INTO email_send_log
              (user_id, email_canonical, category, trigger_key, dedupe_key, provider, status, error_code, meta_json, created_at)
            VALUES (?, ?, 'lifecycle', ?, ?, 'resend', 'failed', ?, ?, ?)
          `).run(user.id, user.emailCanonical, slug, dedupeKey, String(g?.error || "bonus_grant_failed"), JSON.stringify({ bonusAttempt: true }), nowMs);
          details.push({ slug, userId: user.id, status: "bonus_failed", error: g?.error || "bonus_grant_failed" });
          return "fail";
        }
        if (Number.isFinite(Number(g?.balanceDeep ?? g?.balance_deep))) {
          balanceAfter = Number(g.balanceDeep ?? g.balance_deep);
        } else if (!g?.already) {
          balanceAfter = Math.round((user.balanceDeep + bonusGrant.deep) * 100) / 100;
        }
      }

      const locale = ev.prefs.locale || "zh-Hant";
      const tpl = getActiveTemplate(db, slug, locale);
      const { headers, unsubUrl } = buildHeadersAndUnsubUrl({
        userId: user.id,
        emailCanonical: user.emailCanonical,
        category: "lifecycle",
        slug,
        settings,
        nowMs,
      });
      const rendered = renderEmailContent({
        template: tpl,
        vars: {
          username: user.username,
          balance_deep: String(balanceAfter),
          threshold_deep: String(ev.prefs.low_balance_deep ?? t.lowBalanceDeep),
          comeback_deep: String(t.comebackDeep),
          ...vars,
        },
        locale,
        isTransactional: false,
        unsubUrl,
        supportEmail: settings.replyTo,
      });

      const res = await dispatchResendSingle(
        {
          from: settings.fromNews,
          to: [user.email],
          reply_to: settings.replyTo,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          headers: { "X-Entity-Ref-ID": dedupeKey, ...headers },
        },
        dedupeKey
      );

      if (!res.ok) {
        db.prepare(`
          INSERT OR IGNORE INTO email_send_log
            (user_id, email_canonical, category, trigger_key, dedupe_key, provider, status, error_code, attempts, created_at)
          VALUES (?, ?, 'lifecycle', ?, ?, 'resend', 'failed', ?, 1, ?)
        `).run(user.id, user.emailCanonical, slug, dedupeKey, res.error, nowMs);
        details.push({ slug, userId: user.id, status: "failed", error: res.error });
        return res.retryable ? "halt" : "fail";
      }

      db.prepare(`
        INSERT OR IGNORE INTO email_send_log
          (user_id, email_canonical, category, trigger_key, dedupe_key, provider, provider_msg_id, status, attempts, meta_json, created_at, sent_at)
        VALUES (?, ?, 'lifecycle', ?, ?, ?, ?, 'sent', 1, ?, ?, ?)
      `).run(
        user.id,
        user.emailCanonical,
        slug,
        dedupeKey,
        res.mock ? "mock" : "resend",
        res.id,
        JSON.stringify(bonusGrant ? { bonusDeep: bonusGrant.deep, bonusSource: bonusGrant.source } : {}),
        nowMs,
        nowMs
      );
      triggered += 1;
      details.push({ slug, userId: user.id, status: "sent", bonusDeep: bonusGrant?.deep || 0 });
      return "ok";
    }

    // Index unsettled checkout intents per user.
    const latestIntentByUser = new Map();
    for (const it of intents || []) {
      const st = String(it?.status || "").toUpperCase();
      if (!UNSETTLED_INTENT_STATUSES.has(st)) continue;
      const uid = String(it?.userId ?? "").replace(/^cd_uid_/, "");
      if (!uid) continue;
      const ts = parseTimestampMs(it?.updatedAt || it?.createdAt);
      const prev = latestIntentByUser.get(uid);
      if (!prev || ts > prev.ts) latestIntentByUser.set(uid, { it, ts });
    }

    for (const u of users) {
      const paid = userPaidStats(orders, u.id);
      const lastCall = await getUserLastCallMs(u.id).catch(() => null);
      const lastActivity = Math.max(Number(lastCall) || 0, u.lastActiveMs || 0);

      // 1. Welcome unused 1 Deep after 48h
      if (t.welcome48h && u.createdMs > 0) {
        const ageMs = nowMs - u.createdMs;
        if (ageMs >= 48 * 3_600_000 && ageMs < 14 * 86_400_000 && u.usedDeep === 0 && paid.paidOrders === 0 && u.balanceDeep > 0) {
          const r = await sendOneLifecycle({ user: u, slug: "welcome_nudge_48h", dedupeKey: `welcome_nudge:${u.id}` });
          if (r === "halt") break;
        }
      }

      // 2. Low balance alert (active within 7d, 7d cooldown)
      if (t.lowBalance) {
        const prefs = getUserPrefs(db, u.id, u.emailCanonical);
        const threshold = Number(prefs.low_balance_deep ?? t.lowBalanceDeep) || t.lowBalanceDeep;
        if ((paid.paidOrders > 0 || u.requests >= 5) && u.balanceDeep <= threshold && lastActivity > 0 && nowMs - lastActivity < 7 * 86_400_000) {
          const r = await sendOneLifecycle({ user: u, slug: "low_balance", dedupeKey: `low_bal:${u.id}:${wKey}`, vars: { threshold_deep: String(threshold) } });
          if (r === "halt") break;
        }
      }

      // 3. Checkout abandonment (2h..24h old intent without later paid order)
      if (t.abandon2h) {
        const hit = latestIntentByUser.get(String(u.id));
        if (hit) {
          const ageMs = nowMs - hit.ts;
          if (ageMs >= 2 * 3_600_000 && ageMs <= 24 * 3_600_000 && paid.lastPaidMs < hit.ts) {
            const intentKey = String(hit.it.idempotencyKey || hit.it.checkoutSessionId || Math.floor(hit.ts / 1000)).slice(0, 40);
            const r = await sendOneLifecycle({ user: u, slug: "checkout_abandon", dedupeKey: `abandon:${u.id}:${wKey}:${intentKey}` });
            if (r === "halt") break;
          }
        }
      }

      // 4. Win-back 30d (prior-paid only + optional 2 Deep comeback credit)
      if (t.winback30d && paid.paidOrders > 0 && lastActivity > 0 && nowMs - lastActivity >= 30 * 86_400_000) {
        const withBonus = Boolean(t.comebackEnabled && t.comebackDeep > 0 && typeof grantBonusDeep === "function");
        const r = await sendOneLifecycle({
          user: u,
          slug: "winback_30d_2deep",
          dedupeKey: `winback30d:${u.id}:${qKey}`,
          bonusGrant: withBonus
            ? { source: "winback_30d", deep: t.comebackDeep, note: `30d inactive comeback +${t.comebackDeep} Deep` }
            : null,
        });
        if (r === "halt") break;
        continue;
      }

      // 5. Win-back 14d (prior-paid or >=10 requests, 14d..29d idle)
      if (t.winback14d && (paid.paidOrders > 0 || u.requests >= 10) && lastActivity > 0) {
        const idleMs = nowMs - lastActivity;
        if (idleMs >= 14 * 86_400_000 && idleMs < 30 * 86_400_000) {
          const r = await sendOneLifecycle({ user: u, slug: "winback_14d", dedupeKey: `winback14d:${u.id}:${qKey}` });
          if (r === "halt") break;
        }
      }
    }

    return { ok: true, dryRun, triggered, details };
  }

  /**
   * Public routes mounted on cachedeep.com via opcpay-sidecar (/api/email/*).
   */
  async function handlePublicEmailRoute({ req, res, pathname, url, readRawBody, readBody, getSession }) {
    const settings = getEmailSettings(db);
    if (pathname === "/api/email/unsubscribe" || pathname === "/email/unsubscribe") {
      return handleUnsubscribeRequest({
        req,
        res,
        url,
        db,
        secret: getUnsubSecret(),
        origin: settings.publicOrigin,
        readRawBody,
        nowSec: Math.floor(nowFn() / 1000),
      });
    }

    if ((pathname === "/api/email/webhook/resend" || pathname === "/email/webhook/resend") && req.method === "POST") {
      const rawBody = await readRawBody(req, 512 * 1024);
      const out = processResendWebhook({
        db,
        rawBody,
        headers: req.headers,
        secret: getWebhookSecret(),
        nowSec: Math.floor(nowFn() / 1000),
      });
      return sendJson(res, out.status || (out.ok ? 200 : 400), out);
    }

    if (pathname === "/api/email/preferences" || pathname === "/email/preferences") {
      const session = getSession ? await getSession(req) : null;
      if (!session || !session.userId) return sendJson(res, 401, { ok: false, error: "unauthorized" });
      const uid = Number(String(session.userId).replace(/^cd_uid_/, ""));
      const email = normalizeEmailCanonical(session.email || "");
      if (req.method === "GET") {
        return sendJson(res, 200, { ok: true, preferences: getUserPrefs(db, uid, email) });
      }
      if (req.method === "PUT") {
        const body = readBody ? await readBody(req, 16 * 1024) : {};
        const prefs = upsertUserPrefs(db, uid, email, body, "console");
        return sendJson(res, 200, { ok: true, preferences: prefs });
      }
      return sendJson(res, 405, { ok: false, error: "method_not_allowed" });
    }

    return false;
  }

  /**
   * Internal admin routes guarded by consoleAuthorized (X-CD-Console-Token).
   */
  async function handleAdminEmailRoute({ req, res, pathname, url, readBody }) {
    const p = pathname.replace(/^\/api\/pay/, "");
    if (!p.startsWith("/admin/email")) return false;
    const sub = p.slice("/admin/email".length) || "/";

    if (req.method === "GET" && (sub === "/overview" || sub === "/")) {
      const settings = getEmailSettings(db);
      const budget = budgetSnapshot();
      const campaigns = db.prepare("SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT 50").all().map(parseCampaignRow);
      const supCount = db.prepare("SELECT COUNT(*) AS n FROM email_suppressions").get().n;
      const bounceCount = db.prepare("SELECT COUNT(*) AS n FROM email_suppressions WHERE reason = 'hard_bounce'").get().n;
      const complaintCount = db.prepare("SELECT COUNT(*) AS n FROM email_suppressions WHERE reason = 'complaint'").get().n;
      return sendJson(res, 200, {
        ok: true,
        settings,
        budget,
        resendLive: Boolean(getResendKey()),
        unsubSecretSet: Boolean(getUnsubSecret() && getUnsubSecret().length >= 16),
        webhookSecretSet: Boolean(getWebhookSecret()),
        comebackHookWired: typeof grantBonusDeep === "function",
        suppressions: { total: supCount, hardBounce: bounceCount, complaint: complaintCount },
        campaigns,
      });
    }

    if (sub === "/settings") {
      if (req.method === "GET") return sendJson(res, 200, { ok: true, settings: getEmailSettings(db) });
      if (req.method === "PUT") {
        const body = await readBody(req, 32 * 1024);
        const next = saveEmailSettings(db, body, body.by || "admin");
        return sendJson(res, 200, { ok: true, settings: next });
      }
    }

    if (sub === "/templates") {
      if (req.method === "GET") return sendJson(res, 200, { ok: true, items: listTemplates(db) });
      if (req.method === "PUT") {
        const body = await readBody(req, 64 * 1024);
        const check = assertNoForbiddenContent(`${body.subject_tpl || ""}\n${body.text_tpl || ""}\n${body.html_tpl || ""}`);
        if (!check.ok) return sendJson(res, 400, { ok: false, error: "forbidden_email_content", violations: check.violations });
        const saved = saveTemplate(db, body, body.by || "admin");
        return sendJson(res, 200, { ok: true, template: saved });
      }
    }

    if (req.method === "POST" && sub === "/campaigns/preview") {
      const body = await readBody(req, 32 * 1024);
      const preview = await previewCampaign(body);
      return sendJson(res, preview.error ? 400 : 200, { ok: !preview.error, ...preview });
    }

    if (sub === "/campaigns") {
      if (req.method === "GET") {
        const items = db.prepare("SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT 100").all().map(parseCampaignRow);
        return sendJson(res, 200, { ok: true, items });
      }
      if (req.method === "POST") {
        const body = await readBody(req, 64 * 1024);
        try {
          const camp = createCampaign(body, body.by || "admin");
          return sendJson(res, 200, { ok: true, campaign: camp });
        } catch (e) {
          return sendJson(res, e.status || 400, { ok: false, error: e.code || e.message });
        }
      }
    }

    const campAction = /^\/campaigns\/([^/]+)\/(queue|pause|resume|cancel)$/.exec(sub);
    if (req.method === "POST" && campAction) {
      const [, id, act] = campAction;
      const next = act === "queue" || act === "resume" ? "queued" : act === "pause" ? "paused" : "cancelled";
      const updated = setCampaignStatus(decodeURIComponent(id), next);
      if (!updated) return sendJson(res, 404, { ok: false, error: "campaign_not_found" });
      return sendJson(res, 200, { ok: true, campaign: updated });
    }

    if (sub === "/suppressions") {
      if (req.method === "GET") {
        return sendJson(res, 200, {
          ok: true,
          ...listSuppressions(db, {
            limit: Number(url.searchParams.get("limit")) || 100,
            offset: Number(url.searchParams.get("offset")) || 0,
            q: url.searchParams.get("q") || "",
          }),
        });
      }
      if (req.method === "POST") {
        const body = await readBody(req, 8 * 1024);
        const canonical = normalizeEmailCanonical(body.email || "");
        if (!addSuppression(db, { emailCanonical: canonical, reason: body.reason || "manual", note: body.note || "admin" })) {
          return sendJson(res, 400, { ok: false, error: "invalid_email" });
        }
        return sendJson(res, 200, { ok: true, email_canonical: canonical });
      }
      if (req.method === "DELETE") {
        const body = await readBody(req, 8 * 1024);
        const target = body.email || url.searchParams.get("email") || "";
        const removed = removeSuppression(db, normalizeEmailCanonical(target));
        return sendJson(res, removed ? 200 : 404, { ok: removed });
      }
    }

    if (req.method === "GET" && sub === "/logs") {
      const lim = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      const status = url.searchParams.get("status") || "";
      const items = status
        ? db.prepare("SELECT * FROM email_send_log WHERE status = ? ORDER BY id DESC LIMIT ?").all(status, lim)
        : db.prepare("SELECT * FROM email_send_log ORDER BY id DESC LIMIT ?").all(lim);
      return sendJson(res, 200, {
        ok: true,
        items: items.map((r) => ({ ...r, email_masked: maskEmail(r.email_canonical) })),
      });
    }

    if (req.method === "POST" && sub === "/triggers/run") {
      const body = await readBody(req, 8 * 1024);
      const out = await evaluateAutomatedTriggers({ dryRun: Boolean(body.dryRun) });
      return sendJson(res, out.ok ? 200 : 400, out);
    }

    return sendJson(res, 404, { ok: false, error: "not_found" });
  }

  function start(intervalMs = 15_000) {
    if (timer) return;
    timer = setInterval(() => {
      drainCampaigns().catch(() => {});
    }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    budgetSnapshot,
    previewCampaign,
    createCampaign,
    setCampaignStatus,
    drainCampaigns,
    queueChangelogBroadcast,
    sendTicketReplyEmail,
    evaluateAutomatedTriggers,
    handlePublicEmailRoute,
    handleAdminEmailRoute,
    start,
    stop,
  };
}
