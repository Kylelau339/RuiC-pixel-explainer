/**
 * Community Discussion Forum HTTP routes + Phase 2 Points/Credits service.
 *
 * Mount public/customer routes under /api/community/* (Caddy cd_body 64KiB -> :8790).
 * Mount admin routes under /api/pay/admin/community/* (consoleAuthorized + requireAdminOrSend).
 *
 * Privacy invariant: public DTOs use strict allowlist serialization — NEVER expose
 * email addresses, internal user_id (cd_uid_*), New API numeric IDs, IPs, or keys.
 */
import { randomBytes } from "node:crypto";
import { dayKeyHkt, monthKeyHkt, DEFAULT_FORUM_SETTINGS } from "./community-db.js";
import {
  analyzeSpamAndLinks,
  cleanText,
  detectSecretLeak,
  hashContent,
  makeSlug,
  sameOriginOk,
  stripInvisible,
  validateBenchJson,
  validateHandle,
  validateTags,
} from "./safe-content.js";
import { checkAuthRateLimit } from "./auth-rate-limit.js";

const REPORT_REASONS = new Set(["ad_spam", "scam_phishing", "secret_leak", "abuse", "other"]);
const REACTION_KINDS = new Set(["upvote", "bookmark"]);
const THREAD_MOD_ACTIONS = new Set(["approve", "hide", "restore", "remove", "pin", "unpin", "lock", "unlock"]);
const POST_MOD_ACTIONS = new Set(["approve", "hide", "restore", "remove", "mark_helpful", "unmark_helpful"]);
const RESOLVE_ACTIONS = new Set(["dismiss", "hide_target", "remove_target"]);

const NUMERIC_SETTING_BOUNDS = {
  new_account_cooldown_h: [0, 720],
  link_trust_age_days: [0, 365],
  link_trust_spend_deep: [0, 10000],
  auto_hide_reports: [1, 20],
  edit_window_min: [1, 1440],
  threads_per_hour: [1, 60],
  threads_per_day: [1, 200],
  replies_per_15m: [1, 60],
  replies_per_day: [1, 500],
  reactions_per_hour: [1, 500],
  reports_per_hour: [1, 100],
  captcha_untrusted_posts: [0, 20],
  points_per_accepted: [0, 500],
  points_per_helpful: [0, 500],
  points_per_bench: [0, 500],
  points_per_deep: [10, 10000],
  points_daily_cap: [0, 2000],
  points_monthly_cap: [0, 20000],
  redeem_min_age_days: [0, 365],
  redeem_min_spend_deep: [0, 10000],
};

function randomPublicId() {
  return `u_${randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12)}`;
}

function normalizePath(pathname, prefixes) {
  for (const p of prefixes) {
    if (pathname === p) return "/";
    if (pathname.startsWith(`${p}/`)) return pathname.slice(p.length) || "/";
  }
  return pathname;
}

function parseIntParam(v, fallback = 0) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function safeJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Explicit public author DTO — NEVER spread raw DB rows. */
function publicAuthor(row) {
  if (!row) return { public_id: "u_deleted", handle: "已註銷用戶", bio: "", badge: "" };
  return {
    public_id: String(row.public_id),
    handle: String(row.handle),
    bio: String(row.bio || ""),
    badge: String(row.badge || ""),
  };
}

/** Convert markdown body to clean plain-text preview for list cards (no raw **, `, ###, tables). */
export function plainExcerpt(md, max = 160) {
  let s = stripInvisible(md || "");
  s = s.replace(/```[\s\S]*?```/g, " ");
  const noTable = s.replace(/^\s*\|.*\|\s*$/gm, " ");
  // Prefer prose over table cell dumps when meaningful text remains outside the table
  if (noTable.replace(/^\s*#{1,6}\s+.*$/gm, "").trim().length >= 20) s = noTable;
  else s = s.replace(/^\s*\|[\s|:-]+\|\s*$/gm, " ");
  s = s.replace(/^\s*#{1,6}\s+/gm, "");
  s = s.replace(/^\s*>\s?/gm, "");
  s = s.replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "");
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  s = s.replace(/`([^`]+)`/g, "$1");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/__([^_]+)__/g, "$1");
  s = s.replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?;:，。！？；：])/g, "$1$2");
  s = s.replace(/\|/g, " · ");
  s = s.replace(/(?:\s*·\s*){2,}/g, " · ");
  s = s.replace(/^\s*·\s*|\s*·\s*$/g, "");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).replace(/[\s·,，、;；:：]+$/g, "")}…`;
}

/** Explicit public thread DTO — zero internal IDs/emails/hashes. */
function publicThread(row, { includeBody = false, reacted = {} } = {}) {
  const dto = {
    id: row.id,
    slug: row.slug,
    category: row.category_slug,
    tags: safeJson(row.tags_json, []),
    title: row.title,
    bench: safeJson(row.bench_json, null),
    status: row.status,
    pinned: row.pinned,
    accepted_post_id: row.accepted_post_id || null,
    reply_count: row.reply_count,
    upvote_count: row.upvote_count,
    last_activity_at: row.last_activity_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    author: {
      public_id: String(row.author_public_id),
      handle: String(row.author_handle),
      bio: String(row.author_bio || ""),
      badge: String(row.author_badge || ""),
    },
    ...(reacted.upvoted != null ? { upvoted: Boolean(reacted.upvoted) } : {}),
    ...(reacted.bookmarked != null ? { bookmarked: Boolean(reacted.bookmarked) } : {}),
    ...(reacted.isAuthor != null ? { is_author: Boolean(reacted.isAuthor) } : {}),
  };
  if (includeBody) dto.body_md = row.body_md;
  else dto.excerpt = plainExcerpt(row.body_md, 160);
  return dto;
}

function publicPost(row, { reacted = {} } = {}) {
  return {
    id: row.id,
    thread_id: row.thread_id,
    parent_id: row.parent_id || null,
    body_md: row.body_md,
    status: row.status,
    upvote_count: row.upvote_count,
    is_helpful: Boolean(row.is_helpful),
    created_at: row.created_at,
    updated_at: row.updated_at,
    author: {
      public_id: String(row.author_public_id),
      handle: String(row.author_handle),
      bio: String(row.author_bio || ""),
      badge: String(row.author_badge || ""),
    },
    ...(reacted.upvoted != null ? { upvoted: Boolean(reacted.upvoted) } : {}),
    ...(reacted.isAuthor != null ? { is_author: Boolean(reacted.isAuthor) } : {}),
  };
}

function numericUserIdFromPayId(userId) {
  const m = /^cd_uid_(\d+)$/.exec(String(userId || ""));
  return m ? m[1] : "";
}

function defaultSend(req, res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(payload);
}

async function defaultReadJson(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw Object.assign(new Error("payload_too_large"), { status: 413, code: "payload_too_large" });
    }
    chunks.push(chunk);
  }
  if (!size) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Create community forum service & HTTP handlers.
 *
 * @param {{
 *   db: ReturnType<import('./community-db.js').openCommunityDb>,
 *   getUserInfo?: (userId: string) => Promise<{ createdAtMs?: number, paidDeep?: number, emailVerified?: boolean }> | { createdAtMs?: number, paidDeep?: number, emailVerified?: boolean },
 *   grantBonusDeep?: (args: { newApiUserId: string, source: string, refKey: string, deep: number, note: string }) => Promise<{ ok: boolean, preflight?: boolean, ambiguous?: boolean, error?: string }>,
 *   debitBonusDeep?: (args: { newApiUserId: string, deep: number, note: string }) => Promise<{ ok: boolean, error?: string }>,
 *   verifyCaptcha?: (proof: string, ip: string) => Promise<boolean> | boolean,
 *   areColludingUsers?: (userIdA: string, userIdB: string) => Promise<boolean> | boolean,
 *   rateLimiter?: (bucket: string, key: string, opts: { max: number, windowSec: number }) => { ok: boolean, retryAfterSec?: number },
 * }} deps
 */
export function createCommunityService(deps) {
  const store = deps.db;
  const db = store.db;
  const limiter = deps.rateLimiter || checkAuthRateLimit;
  const getUserInfo = deps.getUserInfo || (async () => ({ createdAtMs: 0, paidDeep: 0, emailVerified: true }));

  const settings = () => store.getAllSettings();
  const getProfile = (userId) => db.prepare("SELECT * FROM forum_profiles WHERE user_id = ?").get(String(userId));
  const getProfileByPublicId = (pubId) => db.prepare("SELECT * FROM forum_profiles WHERE public_id = ?").get(String(pubId));

  function isMuted(profile, now = Date.now()) {
    if (!profile || !profile.is_muted) return false;
    if (profile.muted_until && profile.muted_until <= now) {
      db.prepare("UPDATE forum_profiles SET is_muted = 0, muted_until = NULL, mute_reason = '' WHERE user_id = ?").run(profile.user_id);
      return false;
    }
    return true;
  }

  function ageHours(info, now = Date.now()) {
    if (!info?.createdAtMs) return 9999; // unknown legacy account treated conservatively elsewhere
    return Math.max(0, (now - info.createdAtMs) / 3600e3);
  }

  function isTrustedForLinks(info, cfg, now = Date.now()) {
    const paid = Number(info?.paidDeep) || 0;
    const days = ageHours(info, now) / 24;
    return paid >= Number(cfg.link_trust_spend_deep || 10) || (days >= Number(cfg.link_trust_age_days || 7) && paid > 0);
  }

  function userPostCount(userId) {
    const t = db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE author_id = ?").get(userId).n;
    const p = db.prepare("SELECT COUNT(*) AS n FROM forum_posts WHERE author_id = ?").get(userId).n;
    return t + p;
  }

  function checkRate(bucket, userId, ip, max, windowSec) {
    const rUser = limiter(`community:${bucket}:u`, userId, { max, windowSec });
    if (!rUser.ok) return rUser;
    const rIp = limiter(`community:${bucket}:ip`, ip || "unknown", { max: max * 3, windowSec });
    if (!rIp.ok) return rIp;
    return { ok: true };
  }

  function pointsEarnedInPeriod(userId, dayPrefix) {
    return db
      .prepare(
        `SELECT COALESCE(SUM(delta), 0) AS s FROM forum_points_ledger
         WHERE user_id = ? AND delta > 0 AND status = 'posted' AND day_key_hkt LIKE ?`
      )
      .get(userId, `${dayPrefix}%`).s;
  }

  function awardPoints({ userId, delta, reason, refType, refId, idemKey, actor = "system", ignoreCaps = false }) {
    const cfg = settings();
    const amount = Math.trunc(Number(delta));
    if (!amount) return { ok: false, error: "zero_delta" };
    const now = Date.now();
    const dayKey = dayKeyHkt(now);
    const monthKey = monthKeyHkt(now);

    return store.tx(() => {
      const existing = db.prepare("SELECT * FROM forum_points_ledger WHERE idem_key = ?").get(idemKey);
      if (existing) return { ok: true, already: true, entry: existing };

      if (amount > 0 && !ignoreCaps) {
        const daily = pointsEarnedInPeriod(userId, dayKey);
        const monthly = pointsEarnedInPeriod(userId, monthKey);
        if (daily + amount > cfg.points_daily_cap) {
          return { ok: false, error: "daily_points_cap", cap: cfg.points_daily_cap, used: daily };
        }
        if (monthly + amount > cfg.points_monthly_cap) {
          return { ok: false, error: "monthly_points_cap", cap: cfg.points_monthly_cap, used: monthly };
        }
      }

      const prof = getProfile(userId);
      if (!prof) return { ok: false, error: "profile_not_found" };
      const nextBal = Math.max(0, prof.points_balance + amount);
      const effectiveDelta = nextBal - prof.points_balance;

      const r = db
        .prepare(
          `INSERT INTO forum_points_ledger(user_id, delta, reason, ref_type, ref_id, idem_key, day_key_hkt, status, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?)`
        )
        .run(userId, effectiveDelta, reason, String(refType || ""), String(refId ?? ""), idemKey, dayKey, actor, now);
      db.prepare("UPDATE forum_profiles SET points_balance = ?, updated_at = ? WHERE user_id = ?").run(nextBal, now, userId);

      return {
        ok: true,
        already: false,
        id: Number(r.lastInsertRowid),
        delta: effectiveDelta,
        points_balance: nextBal,
      };
    });
  }

  function getOverview() {
    const pendingThreads = db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE status = 'pending_review'").get().n;
    const pendingPosts = db.prepare("SELECT COUNT(*) AS n FROM forum_posts WHERE status = 'pending_review'").get().n;
    const openReports = db.prepare("SELECT COUNT(*) AS n FROM forum_reports WHERE status = 'open'").get().n;
    const hiddenThreads = db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE status = 'hidden'").get().n;
    const publishedThreads = db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE status = 'published'").get().n;
    const mutedUsers = db.prepare("SELECT COUNT(*) AS n FROM forum_profiles WHERE is_muted = 1").get().n;
    const since24h = Date.now() - 86400e3;
    const posts24h =
      db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE created_at >= ?").get(since24h).n +
      db.prepare("SELECT COUNT(*) AS n FROM forum_posts WHERE created_at >= ?").get(since24h).n;
    return {
      pending_review: pendingThreads + pendingPosts,
      pending_threads: pendingThreads,
      pending_posts: pendingPosts,
      open_reports: openReports,
      hidden_threads: hiddenThreads,
      published_threads: publishedThreads,
      muted_users: mutedUsers,
      posts_24h: posts24h,
      badge: pendingThreads + pendingPosts + openReports,
      settings: settings(),
    };
  }

  /**
   * Public & customer HTTP handler for /api/community/*.
   * Returns true if matched and responded, false otherwise.
   */
  async function handlePublic(req, res, pathname, url, helpers = {}) {
    if (!pathname.startsWith("/api/community") && !pathname.startsWith("/community")) return false;
    const send = helpers.send || defaultSend;
    const readJson = helpers.readJson || defaultReadJson;
    const readSession = helpers.readSession || (() => null);
    const clientIp = helpers.clientIp || (() => String(req.headers["x-cd-client-ip"] || req.socket?.remoteAddress || "unknown"));
    const rel = normalizePath(pathname, ["/api/community", "/community"]);
    const method = req.method;

    if (method !== "GET" && method !== "HEAD" && !sameOriginOk(req)) {
      send(req, res, 403, { ok: false, error: "bad_origin", message: "來源不符" });
      return true;
    }

    // GET /meta (public)
    if (method === "GET" && rel === "/meta") {
      const cfg = settings();
      const categories = db
        .prepare("SELECT slug, label_zh, label_hans, label_en, sort_order, staff_only FROM forum_categories ORDER BY sort_order ASC")
        .all()
        .map((c) => ({ ...c, staff_only: Boolean(c.staff_only) }));
      const threadCount = db.prepare("SELECT COUNT(*) AS n FROM forum_threads WHERE status = 'published'").get().n;
      const postCount = db.prepare("SELECT COUNT(*) AS n FROM forum_posts WHERE status = 'published'").get().n;
      send(
        req,
        res,
        200,
        {
          ok: true,
          categories,
          read_only: Boolean(cfg.read_only),
          rewards_enabled: Boolean(cfg.rewards_enabled),
          points_per_deep: Number(cfg.points_per_deep),
          new_account_cooldown_h: Number(cfg.new_account_cooldown_h),
          auto_hide_reports: Number(cfg.auto_hide_reports),
          counts: { threads: threadCount, replies: postCount },
        },
        { "Cache-Control": "public, max-age=60" }
      );
      return true;
    }

    // GET /threads (public)
    if (method === "GET" && rel === "/threads") {
      const session = readSession(req);
      const category = String(url.searchParams.get("category") || "").trim().toLowerCase();
      const tag = String(url.searchParams.get("tag") || "").trim().toLowerCase();
      const sort = String(url.searchParams.get("sort") || "active").trim();
      const q = cleanText(url.searchParams.get("q") || "", 80);
      const limit = Math.min(50, Math.max(1, parseIntParam(url.searchParams.get("limit"), 20)));
      const pg = Math.max(1, parseIntParam(url.searchParams.get("page"), 1));
      const offset = (pg - 1) * limit;

      const mine = url.searchParams.get("mine") === "1";
      const bookmarked = url.searchParams.get("bookmarked") === "1";
      if ((mine || bookmarked) && !session?.userId) {
        send(req, res, 401, { ok: false, error: "login_required", message: "請先登入控制台帳號" });
        return true;
      }
      const where = mine
        ? ["t.author_id = ?", "t.status IN ('published', 'locked', 'pending_review')"]
        : ["t.status IN ('published', 'locked')"];
      const args = mine ? [session.userId] : [];
      if (bookmarked) {
        where.push(
          "EXISTS (SELECT 1 FROM forum_reactions r WHERE r.target_type = 'thread' AND r.target_id = t.id AND r.user_id = ? AND r.kind = 'bookmark')"
        );
        args.push(session.userId);
      }
      if (category && category !== "all") {
        where.push("t.category_slug = ?");
        args.push(category);
      }
      if (tag) {
        where.push("EXISTS (SELECT 1 FROM json_each(t.tags_json) WHERE value = ?)");
        args.push(tag);
      }
      if (q) {
        const like = `%${q}%`;
        where.push("(t.title LIKE ? OR t.body_md LIKE ?)");
        args.push(like, like);
      }
      const orderBy =
        sort === "top"
          ? "t.pinned DESC, t.upvote_count DESC, t.last_activity_at DESC"
          : sort === "recent"
            ? "t.pinned DESC, t.created_at DESC"
            : "t.pinned DESC, t.last_activity_at DESC";
      const wSql = where.join(" AND ");
      const total = db.prepare(`SELECT COUNT(*) AS n FROM forum_threads t WHERE ${wSql}`).get(...args).n;
      const rows = db
        .prepare(
          `SELECT t.*, p.public_id AS author_public_id, p.handle AS author_handle, p.bio AS author_bio, p.badge AS author_badge
           FROM forum_threads t
           JOIN forum_profiles p ON p.user_id = t.author_id
           WHERE ${wSql}
           ORDER BY ${orderBy}
           LIMIT ? OFFSET ?`
        )
        .all(...args, limit, offset);

      let upvotedSet = new Set();
      let bookmarkedSet = new Set();
      if (session?.userId && rows.length) {
        const ids = rows.map((r) => r.id);
        const ph = ids.map(() => "?").join(",");
        for (const r of db
          .prepare(`SELECT target_id, kind FROM forum_reactions WHERE target_type = 'thread' AND user_id = ? AND target_id IN (${ph})`)
          .all(session.userId, ...ids)) {
          if (r.kind === "upvote") upvotedSet.add(r.target_id);
          if (r.kind === "bookmark") bookmarkedSet.add(r.target_id);
        }
      }

      send(
        req,
        res,
        200,
        {
          ok: true,
          total,
          page: pg,
          limit,
          items: rows.map((r) =>
            publicThread(r, {
              reacted: session?.userId
                ? { upvoted: upvotedSet.has(r.id), bookmarked: bookmarkedSet.has(r.id), isAuthor: r.author_id === session.userId }
                : {},
            })
          ),
        },
        session?.userId ? { "Cache-Control": "no-store" } : { "Cache-Control": "public, max-age=30" }
      );
      return true;
    }

    // GET /threads/:id (public)
    const threadMatch = rel.match(/^\/threads\/(\d+)$/);
    if (method === "GET" && threadMatch) {
      const tid = Number(threadMatch[1]);
      const session = readSession(req);
      const row = db
        .prepare(
          `SELECT t.*, p.public_id AS author_public_id, p.handle AS author_handle, p.bio AS author_bio, p.badge AS author_badge
           FROM forum_threads t
           JOIN forum_profiles p ON p.user_id = t.author_id
           WHERE t.id = ?`
        )
        .get(tid);
      if (!row || (row.status !== "published" && row.status !== "locked" && (!session?.userId || row.author_id !== session.userId))) {
        send(req, res, 404, { ok: false, error: "not_found", message: "找不到此討論" });
        return true;
      }
      const posts = db
        .prepare(
          `SELECT fp.*, p.public_id AS author_public_id, p.handle AS author_handle, p.bio AS author_bio, p.badge AS author_badge
           FROM forum_posts fp
           JOIN forum_profiles p ON p.user_id = fp.author_id
           WHERE fp.thread_id = ? AND (fp.status = 'published' OR (fp.author_id = ? AND fp.status = 'pending_review'))
           ORDER BY fp.created_at ASC
           LIMIT 300`
        )
        .all(tid, session?.userId || "__none__");

      let threadReacted = {};
      let upvotedPosts = new Set();
      if (session?.userId) {
        const tr = db
          .prepare("SELECT kind FROM forum_reactions WHERE target_type = 'thread' AND target_id = ? AND user_id = ?")
          .all(tid, session.userId);
        threadReacted = {
          upvoted: tr.some((x) => x.kind === "upvote"),
          bookmarked: tr.some((x) => x.kind === "bookmark"),
          isAuthor: row.author_id === session.userId,
        };
        if (posts.length) {
          const ids = posts.map((p) => p.id);
          const ph = ids.map(() => "?").join(",");
          for (const r of db
            .prepare(`SELECT target_id FROM forum_reactions WHERE target_type = 'post' AND kind = 'upvote' AND user_id = ? AND target_id IN (${ph})`)
            .all(session.userId, ...ids)) {
            upvotedPosts.add(r.target_id);
          }
        }
      }

      send(req, res, 200, {
        ok: true,
        thread: publicThread(row, { includeBody: true, reacted: threadReacted }),
        posts: posts.map((p) =>
          publicPost(p, {
            reacted: session?.userId ? { upvoted: upvotedPosts.has(p.id), isAuthor: p.author_id === session.userId } : {},
          })
        ),
      });
      return true;
    }

    // All remaining routes require authenticated customer session (cd_pay_session).
    const session = readSession(req);
    if (!session?.userId) {
      send(req, res, 401, { ok: false, error: "login_required", message: "請先登入控制台帳號" });
      return true;
    }
    const uid = String(session.userId);
    const ip = clientIp(req);

    // GET /me
    if (method === "GET" && rel === "/me") {
      const cfg = settings();
      const prof = getProfile(uid);
      const info = await getUserInfo(uid);
      const muted = isMuted(prof);
      const ageH = ageHours(info);
      const trusted = isTrustedForLinks(info, cfg);
      const recentLedger =
        prof && cfg.rewards_enabled
          ? db
              .prepare(
                "SELECT id, delta, reason, ref_type, ref_id, status, created_at FROM forum_points_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 20"
              )
              .all(uid)
          : [];
      send(req, res, 200, {
        ok: true,
        profile: prof ? publicAuthor(prof) : null,
        muted,
        muted_until: muted ? prof?.muted_until || null : null,
        points_balance: prof ? prof.points_balance : 0,
        rewards_enabled: Boolean(cfg.rewards_enabled),
        points_per_deep: Number(cfg.points_per_deep),
        eligibility: {
          read_only: Boolean(cfg.read_only),
          email_verified: !cfg.require_verified_email || info?.emailVerified !== false,
          in_cooldown: ageH < Number(cfg.new_account_cooldown_h || 0),
          cooldown_remaining_h: Math.max(0, Math.ceil(Number(cfg.new_account_cooldown_h || 0) - ageH)),
          trusted_links: trusted,
          needs_captcha: !trusted && userPostCount(uid) < Number(cfg.captcha_untrusted_posts || 0),
        },
        points_ledger: recentLedger,
      });
      return true;
    }

    // PUT /me/profile
    if (method === "PUT" && rel === "/me/profile") {
      const body = await readJson(req, 16 * 1024);
      const hv = validateHandle(body.handle);
      if (!hv.ok) {
        send(req, res, 400, { ok: false, error: hv.error, message: hv.message });
        return true;
      }
      const bio = cleanText(body.bio || "", 160);
      const secretBio = detectSecretLeak(bio);
      if (secretBio.blocked) {
        send(req, res, 400, { ok: false, error: "secret_detected", kinds: secretBio.kinds, message: "簡介疑似包含金鑰或電郵，請移除後再儲存" });
        return true;
      }
      const now = Date.now();
      const existing = getProfile(uid);
      const taken = db.prepare("SELECT user_id FROM forum_profiles WHERE handle = ? COLLATE NOCASE").get(hv.handle);
      if (taken && taken.user_id !== uid) {
        send(req, res, 409, { ok: false, error: "handle_taken", message: "此暱稱已被使用" });
        return true;
      }
      if (!existing) {
        const pubId = randomPublicId();
        db.prepare(
          `INSERT INTO forum_profiles(user_id, public_id, handle, bio, badge, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', ?, ?)`
        ).run(uid, pubId, hv.handle, bio, now, now);
      } else {
        const changingHandle = existing.handle.toLowerCase() !== hv.handle.toLowerCase();
        if (changingHandle && existing.handle_changed_at && now - existing.handle_changed_at < 30 * 86400e3) {
          send(req, res, 429, { ok: false, error: "handle_cooldown", message: "暱稱每 30 天只能修改一次" });
          return true;
        }
        db.prepare("UPDATE forum_profiles SET handle = ?, bio = ?, handle_changed_at = ?, updated_at = ? WHERE user_id = ?").run(
          hv.handle,
          bio,
          changingHandle ? now : existing.handle_changed_at,
          now,
          uid
        );
      }
      send(req, res, 200, { ok: true, profile: publicAuthor(getProfile(uid)) });
      return true;
    }

    // POST /threads (create)
    if (method === "POST" && rel === "/threads") {
      const cfg = settings();
      if (cfg.read_only) {
        send(req, res, 423, { ok: false, error: "forum_read_only", message: "討論區目前為唯讀維護模式" });
        return true;
      }
      const prof = getProfile(uid);
      if (!prof) {
        send(req, res, 400, { ok: false, error: "profile_required", message: "請先設定公開暱稱" });
        return true;
      }
      if (isMuted(prof)) {
        send(req, res, 403, { ok: false, error: "user_muted", message: "您的帳號目前已被禁言，請聯繫客服" });
        return true;
      }
      const info = await getUserInfo(uid);
      if (cfg.require_verified_email && info?.emailVerified === false) {
        send(req, res, 403, { ok: false, error: "email_unverified", message: "請先完成電郵驗證後再發文" });
        return true;
      }
      const rlH = checkRate("thread_h", uid, ip, Number(cfg.threads_per_hour || 3), 3600);
      if (!rlH.ok) {
        send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rlH.retryAfterSec, message: "發文過於頻繁，請稍後再試" });
        return true;
      }
      const rlD = checkRate("thread_d", uid, ip, Number(cfg.threads_per_day || 6), 86400);
      if (!rlD.ok) {
        send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rlD.retryAfterSec, message: "已達今日發文上限" });
        return true;
      }

      const body = await readJson(req, 64 * 1024);
      const trusted = isTrustedForLinks(info, cfg);
      if (deps.verifyCaptcha && !trusted && userPostCount(uid) < Number(cfg.captcha_untrusted_posts || 0)) {
        const capOk = await deps.verifyCaptcha(String(body.captcha_proof || ""), ip);
        if (!capOk) {
          send(req, res, 403, { ok: false, error: "captcha_required", message: "新帳號發文需先完成驗證" });
          return true;
        }
      }

      const categorySlug = String(body.category || "").trim().toLowerCase();
      const cat = db.prepare("SELECT * FROM forum_categories WHERE slug = ?").get(categorySlug);
      if (!cat || cat.staff_only) {
        send(req, res, 400, { ok: false, error: "invalid_category", message: "分類無效" });
        return true;
      }
      const title = cleanText(body.title, 120);
      const bodyMd = cleanText(body.body_md, 12000);
      if (title.length < 4 || bodyMd.length < 10) {
        send(req, res, 400, { ok: false, error: "content_too_short", message: "標題需至少 4 字，內文需至少 10 字" });
        return true;
      }
      const secret = detectSecretLeak(`${title}\n${bodyMd}`);
      if (secret.blocked) {
        send(req, res, 400, { ok: false, error: "secret_detected", kinds: secret.kinds, message: "偵測到疑似金鑰、權杖或電郵，請移除後再發布" });
        return true;
      }
      const bench = validateBenchJson(body.bench);
      if (!bench.ok) {
        send(req, res, 400, { ok: false, error: bench.error, message: bench.message });
        return true;
      }

      const bHash = hashContent(`${title}\n${bodyMd}`);
      const dup = db
        .prepare("SELECT id FROM forum_threads WHERE author_id = ? AND body_hash = ? AND created_at >= ? LIMIT 1")
        .get(uid, bHash, Date.now() - 86400e3);
      if (dup) {
        send(req, res, 409, { ok: false, error: "duplicate_post", message: "24 小時內已發布過相同內容" });
        return true;
      }

      const spam = analyzeSpamAndLinks(`${title}\n${bodyMd}`, cfg, { trusted });
      const inCooldown = ageHours(info) < Number(cfg.new_account_cooldown_h || 0);
      const holdReasons = [...spam.reasons];
      if (inCooldown) holdReasons.push("new_account_cooldown");
      const status = holdReasons.length > 0 ? "pending_review" : "published";

      const now = Date.now();
      const tags = validateTags(body.tags);
      const slug = makeSlug(title, "discussion");
      const r = db
        .prepare(
          `INSERT INTO forum_threads(slug, author_id, category_slug, tags_json, title, body_md, body_hash, bench_json, status, last_activity_at, created_at, updated_at, hidden_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          slug,
          uid,
          categorySlug,
          JSON.stringify(tags),
          title,
          bodyMd,
          bHash,
          bench.value ? JSON.stringify(bench.value) : null,
          status,
          now,
          now,
          now,
          holdReasons.join(",").slice(0, 200)
        );
      const row = db
        .prepare(
          `SELECT t.*, p.public_id AS author_public_id, p.handle AS author_handle, p.bio AS author_bio, p.badge AS author_badge
           FROM forum_threads t JOIN forum_profiles p ON p.user_id = t.author_id WHERE t.id = ?`
        )
        .get(Number(r.lastInsertRowid));

      send(req, res, 201, {
        ok: true,
        status,
        hold_reasons: holdReasons,
        thread: publicThread(row, { includeBody: true, reacted: { isAuthor: true } }),
      });
      return true;
    }

    // PATCH /threads/:id (author edit within edit_window_min)
    if (method === "PATCH" && threadMatch) {
      const cfg = settings();
      const tid = Number(threadMatch[1]);
      const row = db.prepare("SELECT * FROM forum_threads WHERE id = ?").get(tid);
      if (!row) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      if (row.author_id !== uid) {
        send(req, res, 403, { ok: false, error: "forbidden", message: "只能編輯自己的貼文" });
        return true;
      }
      const winMs = Number(cfg.edit_window_min || 30) * 60e3;
      if (Date.now() - row.created_at > winMs || row.status === "hidden" || row.status === "removed" || row.status === "locked") {
        send(req, res, 403, { ok: false, error: "edit_window_closed", message: "已超過可編輯時限或貼文已被鎖定" });
        return true;
      }
      const body = await readJson(req, 64 * 1024);
      const nextTitle = body.title != null ? cleanText(body.title, 120) : row.title;
      const nextBody = body.body_md != null ? cleanText(body.body_md, 12000) : row.body_md;
      if (nextTitle.length < 4 || nextBody.length < 10) {
        send(req, res, 400, { ok: false, error: "content_too_short" });
        return true;
      }
      const secret = detectSecretLeak(`${nextTitle}\n${nextBody}`);
      if (secret.blocked) {
        send(req, res, 400, { ok: false, error: "secret_detected", kinds: secret.kinds, message: "偵測到疑似金鑰或電郵，請移除後再儲存" });
        return true;
      }
      const info = await getUserInfo(uid);
      const spam = analyzeSpamAndLinks(`${nextTitle}\n${nextBody}`, cfg, { trusted: isTrustedForLinks(info, cfg) });
      const nextStatus = spam.action === "pending_review" ? "pending_review" : row.status;
      db.prepare("UPDATE forum_threads SET title = ?, body_md = ?, body_hash = ?, status = ?, hidden_reason = ?, updated_at = ? WHERE id = ?").run(
        nextTitle,
        nextBody,
        hashContent(`${nextTitle}\n${nextBody}`),
        nextStatus,
        spam.reasons.join(",").slice(0, 200),
        Date.now(),
        tid
      );
      send(req, res, 200, { ok: true, id: tid, status: nextStatus });
      return true;
    }

    // POST /threads/:id/posts (reply)
    const replyMatch = rel.match(/^\/threads\/(\d+)\/posts$/);
    if (method === "POST" && replyMatch) {
      const cfg = settings();
      if (cfg.read_only) {
        send(req, res, 423, { ok: false, error: "forum_read_only", message: "討論區目前為唯讀維護模式" });
        return true;
      }
      const tid = Number(replyMatch[1]);
      const thread = db.prepare("SELECT * FROM forum_threads WHERE id = ?").get(tid);
      if (!thread || thread.status !== "published") {
        send(req, res, thread?.status === "locked" ? 423 : 404, {
          ok: false,
          error: thread?.status === "locked" ? "thread_locked" : "not_found",
          message: thread?.status === "locked" ? "此討論串已鎖定" : "找不到此討論",
        });
        return true;
      }
      const prof = getProfile(uid);
      if (!prof) {
        send(req, res, 400, { ok: false, error: "profile_required", message: "請先設定公開暱稱" });
        return true;
      }
      if (isMuted(prof)) {
        send(req, res, 403, { ok: false, error: "user_muted", message: "您的帳號目前已被禁言" });
        return true;
      }
      const info = await getUserInfo(uid);
      if (cfg.require_verified_email && info?.emailVerified === false) {
        send(req, res, 403, { ok: false, error: "email_unverified", message: "請先完成電郵驗證後再回覆" });
        return true;
      }
      const inCooldown = ageHours(info) < Number(cfg.new_account_cooldown_h || 0);
      const rl15 = checkRate("reply_15m", uid, ip, inCooldown ? 1 : Number(cfg.replies_per_15m || 10), 900);
      if (!rl15.ok) {
        send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl15.retryAfterSec, message: "回覆過於頻繁，請稍後再試" });
        return true;
      }
      const rlD = checkRate("reply_d", uid, ip, Number(cfg.replies_per_day || 40), 86400);
      if (!rlD.ok) {
        send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rlD.retryAfterSec, message: "已達今日回覆上限" });
        return true;
      }

      const body = await readJson(req, 32 * 1024);
      const bodyMd = cleanText(body.body_md, 6000);
      if (bodyMd.length < 2) {
        send(req, res, 400, { ok: false, error: "content_too_short", message: "回覆內容過短" });
        return true;
      }
      const secret = detectSecretLeak(bodyMd);
      if (secret.blocked) {
        send(req, res, 400, { ok: false, error: "secret_detected", kinds: secret.kinds, message: "偵測到疑似金鑰、權杖或電郵，請移除後再發布" });
        return true;
      }
      let parentId = null;
      if (body.parent_id != null && body.parent_id !== "") {
        const parent = db.prepare("SELECT id, thread_id, parent_id FROM forum_posts WHERE id = ?").get(Number(body.parent_id));
        if (!parent || parent.thread_id !== tid) {
          send(req, res, 400, { ok: false, error: "invalid_parent" });
          return true;
        }
        // Keep nesting max 1 level deep.
        parentId = parent.parent_id || parent.id;
      }
      const bHash = hashContent(bodyMd);
      const dup = db
        .prepare("SELECT id FROM forum_posts WHERE author_id = ? AND thread_id = ? AND body_hash = ? AND created_at >= ? LIMIT 1")
        .get(uid, tid, bHash, Date.now() - 86400e3);
      if (dup) {
        send(req, res, 409, { ok: false, error: "duplicate_post", message: "請勿重複發布相同回覆" });
        return true;
      }

      const spam = analyzeSpamAndLinks(bodyMd, cfg, { trusted: isTrustedForLinks(info, cfg) });
      const status = spam.action === "pending_review" ? "pending_review" : "published";
      const now = Date.now();
      const postId = store.tx(() => {
        const r = db
          .prepare(
            `INSERT INTO forum_posts(thread_id, author_id, parent_id, body_md, body_hash, status, created_at, updated_at, hidden_reason)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(tid, uid, parentId, bodyMd, bHash, status, now, now, spam.reasons.join(",").slice(0, 200));
        if (status === "published") {
          db.prepare("UPDATE forum_threads SET reply_count = reply_count + 1, last_activity_at = ?, updated_at = ? WHERE id = ?").run(now, now, tid);
        }
        return Number(r.lastInsertRowid);
      });
      const created = db
        .prepare(
          `SELECT fp.*, p.public_id AS author_public_id, p.handle AS author_handle, p.bio AS author_bio, p.badge AS author_badge
           FROM forum_posts fp JOIN forum_profiles p ON p.user_id = fp.author_id WHERE fp.id = ?`
        )
        .get(postId);

      send(req, res, 201, {
        ok: true,
        status,
        hold_reasons: spam.reasons,
        post: publicPost(created, { reacted: { isAuthor: true } }),
      });
      return true;
    }

    // PATCH /posts/:id (author edit within window)
    const postPatchMatch = rel.match(/^\/posts\/(\d+)$/);
    if (method === "PATCH" && postPatchMatch) {
      const cfg = settings();
      const pid = Number(postPatchMatch[1]);
      const row = db.prepare("SELECT * FROM forum_posts WHERE id = ?").get(pid);
      if (!row) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      if (row.author_id !== uid) {
        send(req, res, 403, { ok: false, error: "forbidden" });
        return true;
      }
      if (Date.now() - row.created_at > Number(cfg.edit_window_min || 30) * 60e3 || row.status === "hidden" || row.status === "removed") {
        send(req, res, 403, { ok: false, error: "edit_window_closed", message: "已超過可編輯時限" });
        return true;
      }
      const body = await readJson(req, 32 * 1024);
      const bodyMd = cleanText(body.body_md, 6000);
      if (bodyMd.length < 2) {
        send(req, res, 400, { ok: false, error: "content_too_short" });
        return true;
      }
      const secret = detectSecretLeak(bodyMd);
      if (secret.blocked) {
        send(req, res, 400, { ok: false, error: "secret_detected", kinds: secret.kinds, message: "偵測到疑似金鑰或電郵，請移除後再儲存" });
        return true;
      }
      const info = await getUserInfo(uid);
      const spam = analyzeSpamAndLinks(bodyMd, cfg, { trusted: isTrustedForLinks(info, cfg) });
      const nextStatus = spam.action === "pending_review" ? "pending_review" : row.status;
      store.tx(() => {
        db.prepare("UPDATE forum_posts SET body_md = ?, body_hash = ?, status = ?, hidden_reason = ?, updated_at = ? WHERE id = ?").run(
          bodyMd,
          hashContent(bodyMd),
          nextStatus,
          spam.reasons.join(",").slice(0, 200),
          Date.now(),
          pid
        );
        if (row.status === "published" && nextStatus !== "published") {
          db.prepare("UPDATE forum_threads SET reply_count = MAX(0, reply_count - 1) WHERE id = ?").run(row.thread_id);
        }
      });
      send(req, res, 200, { ok: true, id: pid, status: nextStatus });
      return true;
    }

    // POST /threads/:id/accept (thread author accepts helpful answer)
    const acceptMatch = rel.match(/^\/threads\/(\d+)\/accept$/);
    if (method === "POST" && acceptMatch) {
      const cfg = settings();
      const tid = Number(acceptMatch[1]);
      const thread = db.prepare("SELECT * FROM forum_threads WHERE id = ?").get(tid);
      if (!thread) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      if (thread.author_id !== uid) {
        send(req, res, 403, { ok: false, error: "forbidden", message: "只有發起者可以採納解答" });
        return true;
      }
      const body = await readJson(req, 4096);
      const pid = Number(body.post_id);
      const post = db.prepare("SELECT * FROM forum_posts WHERE id = ? AND thread_id = ? AND status = 'published'").get(pid, tid);
      if (!post) {
        send(req, res, 404, { ok: false, error: "post_not_found" });
        return true;
      }
      if (post.author_id === uid) {
        send(req, res, 400, { ok: false, error: "cannot_accept_self", message: "不能採納自己的回覆" });
        return true;
      }
      db.prepare("UPDATE forum_threads SET accepted_post_id = ?, updated_at = ? WHERE id = ?").run(pid, Date.now(), tid);

      let pointsResult = null;
      if (cfg.rewards_enabled && Number(cfg.points_per_accepted) > 0) {
        const colluding = deps.areColludingUsers ? await deps.areColludingUsers(uid, post.author_id) : false;
        if (!colluding) {
          pointsResult = awardPoints({
            userId: post.author_id,
            delta: Number(cfg.points_per_accepted),
            reason: "accepted_answer",
            refType: "thread",
            refId: String(tid),
            idemKey: `accept:${tid}`, // one accepted-answer award per thread!
            actor: "system",
          });
        }
      }
      send(req, res, 200, { ok: true, accepted_post_id: pid, points_awarded: Boolean(pointsResult?.ok && !pointsResult?.already) });
      return true;
    }

    // POST /reactions (toggle upvote/bookmark)
    if (method === "POST" && rel === "/reactions") {
      const cfg = settings();
      const prof = getProfile(uid);
      if (!prof) {
        send(req, res, 400, { ok: false, error: "profile_required", message: "請先設定公開暱稱" });
        return true;
      }
      const rl = checkRate("react", uid, ip, Number(cfg.reactions_per_hour || 60), 3600);
      if (!rl.ok) {
        send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec });
        return true;
      }
      const body = await readJson(req, 4096);
      const targetType = String(body.target_type || "");
      const targetId = Number(body.target_id);
      const kind = String(body.kind || "upvote");
      if (!["thread", "post"].includes(targetType) || !Number.isInteger(targetId) || targetId <= 0 || !REACTION_KINDS.has(kind)) {
        send(req, res, 400, { ok: false, error: "invalid_reaction" });
        return true;
      }
      if (kind === "bookmark" && targetType !== "thread") {
        send(req, res, 400, { ok: false, error: "invalid_reaction" });
        return true;
      }
      const tbl = targetType === "thread" ? "forum_threads" : "forum_posts";
      const target = db.prepare(`SELECT id, upvote_count FROM ${tbl} WHERE id = ? AND status = 'published'`).get(targetId);
      if (!target) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const out = store.tx(() => {
        const exists = db
          .prepare("SELECT 1 FROM forum_reactions WHERE target_type = ? AND target_id = ? AND user_id = ? AND kind = ?")
          .get(targetType, targetId, uid, kind);
        if (exists) {
          db.prepare("DELETE FROM forum_reactions WHERE target_type = ? AND target_id = ? AND user_id = ? AND kind = ?").run(targetType, targetId, uid, kind);
          if (kind === "upvote") db.prepare(`UPDATE ${tbl} SET upvote_count = MAX(0, upvote_count - 1) WHERE id = ?`).run(targetId);
          return { active: false };
        }
        db.prepare("INSERT INTO forum_reactions(target_type, target_id, user_id, kind, created_at) VALUES (?, ?, ?, ?, ?)").run(
          targetType,
          targetId,
          uid,
          kind,
          Date.now()
        );
        if (kind === "upvote") db.prepare(`UPDATE ${tbl} SET upvote_count = upvote_count + 1 WHERE id = ?`).run(targetId);
        return { active: true };
      });
      const updated = db.prepare(`SELECT upvote_count FROM ${tbl} WHERE id = ?`).get(targetId);
      send(req, res, 200, { ok: true, ...out, upvote_count: updated.upvote_count });
      return true;
    }

    // POST /reports (crowd moderation + auto-hide at threshold)
    if (method === "POST" && rel === "/reports") {
      const cfg = settings();
      const prof = getProfile(uid);
      if (!prof) {
        send(req, res, 400, { ok: false, error: "profile_required", message: "請先設定公開暱稱" });
        return true;
      }
      if (isMuted(prof)) {
        send(req, res, 403, { ok: false, error: "user_muted" });
        return true;
      }
      const rl = checkRate("report", uid, ip, Number(cfg.reports_per_hour || 10), 3600);
      if (!rl.ok) {
        send(req, res, 429, { ok: false, error: "rate_limited", retryAfterSec: rl.retryAfterSec });
        return true;
      }
      const body = await readJson(req, 4096);
      const targetType = String(body.target_type || "");
      const targetId = Number(body.target_id);
      const reason = String(body.reason || "");
      const note = cleanText(body.note || "", 300);
      if (!["thread", "post"].includes(targetType) || !Number.isInteger(targetId) || targetId <= 0 || !REPORT_REASONS.has(reason)) {
        send(req, res, 400, { ok: false, error: "invalid_report" });
        return true;
      }
      const tbl = targetType === "thread" ? "forum_threads" : "forum_posts";
      const target = db.prepare(`SELECT id, author_id, status FROM ${tbl} WHERE id = ?`).get(targetId);
      if (!target || target.status === "removed") {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      if (target.author_id === uid) {
        send(req, res, 400, { ok: false, error: "cannot_report_self" });
        return true;
      }
      const autoHideAt = Math.max(1, Number(cfg.auto_hide_reports || 3));
      const resTx = store.tx(() => {
        const dup = db
          .prepare("SELECT id FROM forum_reports WHERE target_type = ? AND target_id = ? AND reporter_id = ?")
          .get(targetType, targetId, uid);
        if (dup) return { already: true, autoHidden: false };
        db.prepare(
          "INSERT INTO forum_reports(target_type, target_id, reporter_id, reason, note, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)"
        ).run(targetType, targetId, uid, reason, note, Date.now());
        const openCount = db
          .prepare("SELECT COUNT(*) AS n FROM forum_reports WHERE target_type = ? AND target_id = ? AND status = 'open'")
          .get(targetType, targetId).n;
        let autoHidden = false;
        if (openCount >= autoHideAt && target.status === "published") {
          db.prepare(`UPDATE ${tbl} SET status = 'hidden', report_count = ?, hidden_reason = 'auto_reports', moderated_by = 'auto_guard', moderated_at = ? WHERE id = ?`).run(
            openCount,
            Date.now(),
            targetId
          );
          if (targetType === "post") {
            const pRow = db.prepare("SELECT thread_id FROM forum_posts WHERE id = ?").get(targetId);
            db.prepare("UPDATE forum_threads SET reply_count = MAX(0, reply_count - 1) WHERE id = ?").run(pRow.thread_id);
          }
          store.modLog({ actor: "auto_guard", action: "hide", targetType, targetId, detail: { reason: "auto_reports", openCount } });
          autoHidden = true;
        } else {
          db.prepare(`UPDATE ${tbl} SET report_count = ? WHERE id = ?`).run(openCount, targetId);
        }
        return { already: false, autoHidden, openCount };
      });
      send(req, res, resTx.already ? 200 : 201, { ok: true, ...resTx });
      return true;
    }

    // POST /points/redeem (Phase 2 — gated by rewards_enabled)
    if (method === "POST" && rel === "/points/redeem") {
      const cfg = settings();
      if (!cfg.rewards_enabled) {
        send(req, res, 403, { ok: false, error: "rewards_disabled", message: "積分兌換尚未開放" });
        return true;
      }
      if (!deps.grantBonusDeep) {
        send(req, res, 503, { ok: false, error: "bonus_grant_unavailable", message: "兌換服務暫時無法使用" });
        return true;
      }
      const info = await getUserInfo(uid);
      if (ageHours(info) / 24 < Number(cfg.redeem_min_age_days || 7)) {
        send(req, res, 403, { ok: false, error: "account_too_new", message: `帳號須滿 ${cfg.redeem_min_age_days} 天才可兌換` });
        return true;
      }
      if ((Number(info?.paidDeep) || 0) < Number(cfg.redeem_min_spend_deep || 10)) {
        send(req, res, 403, { ok: false, error: "min_spend_required", message: `累積儲值須滿 ${cfg.redeem_min_spend_deep} Deep 才可兌換` });
        return true;
      }
      const body = await readJson(req, 4096);
      const deepReq = Math.trunc(Number(body.deep));
      if (!Number.isInteger(deepReq) || deepReq < 1 || deepReq > 50) {
        send(req, res, 400, { ok: false, error: "invalid_amount", message: "單次兌換需為 1–50 Deep 整數" });
        return true;
      }
      const idemHeader = String(req.headers["idempotency-key"] || body.idempotency_key || "").trim();
      if (!/^[A-Za-z0-9:_-]{8,80}$/.test(idemHeader)) {
        send(req, res, 400, { ok: false, error: "idempotency_key_required" });
        return true;
      }
      const ptsCost = deepReq * Number(cfg.points_per_deep || 100);
      const idemKey = `redeem:${uid}:${idemHeader}`;
      const now = Date.now();
      const reserved = store.tx(() => {
        const prev = db.prepare("SELECT * FROM forum_points_ledger WHERE idem_key = ?").get(idemKey);
        if (prev) return { already: true, entry: prev };
        const prof = getProfile(uid);
        if (!prof || prof.points_balance < ptsCost) return { insufficient: true, balance: prof?.points_balance || 0 };
        const r = db
          .prepare(
            `INSERT INTO forum_points_ledger(user_id, delta, reason, ref_type, ref_id, idem_key, day_key_hkt, status, created_by, created_at)
             VALUES (?, ?, 'redeem_deep', 'redeem', ?, ?, ?, 'posted', ?, ?)`
          )
          .run(uid, -ptsCost, `${deepReq}Deep`, idemKey, dayKeyHkt(now), uid, now);
        db.prepare("UPDATE forum_profiles SET points_balance = points_balance - ?, updated_at = ? WHERE user_id = ?").run(ptsCost, now, uid);
        return { already: false, ledgerId: Number(r.lastInsertRowid) };
      });
      if (reserved.already) {
        send(req, res, 200, { ok: true, already: true, points_balance: getProfile(uid)?.points_balance || 0 });
        return true;
      }
      if (reserved.insufficient) {
        send(req, res, 409, { ok: false, error: "insufficient_points", balance: reserved.balance, required: ptsCost });
        return true;
      }
      const apiUid = numericUserIdFromPayId(uid);
      const grant = await deps.grantBonusDeep({
        newApiUserId: apiUid,
        source: "community_reward",
        refKey: `community_pts:${uid}:${reserved.ledgerId}`,
        deep: deepReq,
        note: `Community points redeem (${ptsCost} pts)`,
      });
      if (!grant?.ok) {
        if (!grant?.ambiguous) {
          store.tx(() => {
            db.prepare("UPDATE forum_points_ledger SET status = 'reversed' WHERE id = ?").run(reserved.ledgerId);
            db.prepare("UPDATE forum_profiles SET points_balance = points_balance + ?, updated_at = ? WHERE user_id = ?").run(ptsCost, Date.now(), uid);
          });
        }
        send(req, res, grant?.ambiguous ? 202 : 502, {
          ok: false,
          error: grant?.ambiguous ? "redeem_pending" : grant?.error || "credit_failed",
          ambiguous: Boolean(grant?.ambiguous),
        });
        return true;
      }
      send(req, res, 200, { ok: true, deep: deepReq, points_spent: ptsCost, points_balance: getProfile(uid)?.points_balance || 0 });
      return true;
    }

    send(req, res, 404, { ok: false, error: "not_found" });
    return true;
  }

  /**
   * Admin HTTP handler for /api/pay/admin/community/* (and /admin/community/*).
   * Caller MUST enforce consoleAuthorized + requireAdminOrSend beforehand.
   */
  async function handleAdmin(req, res, pathname, url, helpers = {}) {
    if (!pathname.startsWith("/api/pay/admin/community") && !pathname.startsWith("/admin/community")) return false;
    const send = helpers.send || defaultSend;
    const readJson = helpers.readJson || defaultReadJson;
    const actor = cleanText(helpers.actor || req.headers["x-cd-operator"] || "admin", 60) || "admin";
    const rel = normalizePath(pathname, ["/api/pay/admin/community", "/admin/community"]);
    const method = req.method;

    // GET /overview
    if (method === "GET" && rel === "/overview") {
      send(req, res, 200, { ok: true, ...getOverview() });
      return true;
    }

    // GET /threads
    if (method === "GET" && rel === "/threads") {
      const status = String(url.searchParams.get("status") || "").trim();
      const q = cleanText(url.searchParams.get("q") || "", 80);
      const limit = Math.min(100, Math.max(1, parseIntParam(url.searchParams.get("limit"), 40)));
      const pg = Math.max(1, parseIntParam(url.searchParams.get("page"), 1));
      const where = ["1=1"];
      const args = [];
      if (status && status !== "all") {
        where.push("t.status = ?");
        args.push(status);
      }
      if (q) {
        where.push("(t.title LIKE ? OR t.body_md LIKE ? OR p.handle LIKE ?)");
        args.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      const wSql = where.join(" AND ");
      const total = db
        .prepare(`SELECT COUNT(*) AS n FROM forum_threads t JOIN forum_profiles p ON p.user_id = t.author_id WHERE ${wSql}`)
        .get(...args).n;
      const items = db
        .prepare(
          `SELECT t.*, p.public_id AS author_public_id, p.handle AS author_handle, p.bio AS author_bio, p.badge AS author_badge, p.is_muted, p.points_balance
           FROM forum_threads t JOIN forum_profiles p ON p.user_id = t.author_id
           WHERE ${wSql}
           ORDER BY CASE t.status WHEN 'pending_review' THEN 0 WHEN 'hidden' THEN 1 ELSE 2 END, t.created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...args, limit, (pg - 1) * limit)
        .map((r) => ({
          ...publicThread(r, { includeBody: true }),
          internal_ref: numericUserIdFromPayId(r.author_id) ? `#${numericUserIdFromPayId(r.author_id)}` : r.author_public_id,
          hidden_reason: r.hidden_reason,
          report_count: r.report_count,
          moderated_by: r.moderated_by,
          moderated_at: r.moderated_at,
          author_muted: Boolean(r.is_muted),
          author_points: r.points_balance,
        }));
      send(req, res, 200, { ok: true, total, page: pg, items });
      return true;
    }

    // GET /reports
    if (method === "GET" && rel === "/reports") {
      const status = String(url.searchParams.get("status") || "open").trim();
      const where = status === "all" ? "1=1" : "r.status = ?";
      const args = status === "all" ? [] : [status];
      const rows = db
        .prepare(
          `SELECT r.*, rp.handle AS reporter_handle, rp.public_id AS reporter_public_id
           FROM forum_reports r
           JOIN forum_profiles rp ON rp.user_id = r.reporter_id
           WHERE ${where}
           ORDER BY r.created_at DESC
           LIMIT 200`
        )
        .all(...args)
        .map((r) => {
          const target =
            r.target_type === "thread"
              ? db
                  .prepare(
                    `SELECT t.id, t.title, t.body_md, t.status, t.hidden_reason, p.handle AS author_handle, p.public_id AS author_public_id
                     FROM forum_threads t JOIN forum_profiles p ON p.user_id = t.author_id WHERE t.id = ?`
                  )
                  .get(r.target_id)
              : db
                  .prepare(
                    `SELECT fp.id, fp.thread_id, fp.body_md, fp.status, fp.hidden_reason, p.handle AS author_handle, p.public_id AS author_public_id
                     FROM forum_posts fp JOIN forum_profiles p ON p.user_id = fp.author_id WHERE fp.id = ?`
                  )
                  .get(r.target_id);
          return {
            id: r.id,
            target_type: r.target_type,
            target_id: r.target_id,
            reason: r.reason,
            note: r.note,
            status: r.status,
            reporter_handle: r.reporter_handle,
            resolved_by: r.resolved_by,
            resolved_at: r.resolved_at,
            created_at: r.created_at,
            target: target
              ? {
                  id: target.id,
                  thread_id: target.thread_id || target.id,
                  title: target.title || "",
                  excerpt: cleanText(target.body_md, 240),
                  status: target.status,
                  hidden_reason: target.hidden_reason,
                  author_handle: target.author_handle,
                  author_public_id: target.author_public_id,
                }
              : null,
          };
        });
      send(req, res, 200, { ok: true, items: rows });
      return true;
    }

    // GET /mod-log
    if (method === "GET" && rel === "/mod-log") {
      const items = db
        .prepare("SELECT * FROM forum_mod_log ORDER BY id DESC LIMIT 100")
        .all()
        .map((r) => ({ ...r, detail: safeJson(r.detail_json, {}) }));
      send(req, res, 200, { ok: true, items });
      return true;
    }

    // GET /points/ledger
    if (method === "GET" && rel === "/points/ledger") {
      const items = db
        .prepare(
          `SELECT l.id, l.delta, l.reason, l.ref_type, l.ref_id, l.status, l.created_by, l.created_at, p.public_id, p.handle, p.points_balance
           FROM forum_points_ledger l JOIN forum_profiles p ON p.user_id = l.user_id
           ORDER BY l.id DESC LIMIT 100`
        )
        .all();
      send(req, res, 200, { ok: true, items });
      return true;
    }

    // POST /threads/:id/moderate
    const tModMatch = rel.match(/^\/threads\/(\d+)\/moderate$/);
    if (method === "POST" && tModMatch) {
      const tid = Number(tModMatch[1]);
      const body = await readJson(req, 8192);
      const action = String(body.action || "");
      const reason = cleanText(body.reason || "", 200);
      if (!THREAD_MOD_ACTIONS.has(action)) {
        send(req, res, 400, { ok: false, error: "invalid_action" });
        return true;
      }
      const row = db.prepare("SELECT * FROM forum_threads WHERE id = ?").get(tid);
      if (!row) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const now = Date.now();
      if (action === "pin" || action === "unpin") {
        const pinVal = action === "pin" ? (Number(body.level) === 2 ? 2 : 1) : 0;
        db.prepare("UPDATE forum_threads SET pinned = ?, moderated_by = ?, moderated_at = ? WHERE id = ?").run(pinVal, actor, now, tid);
      } else {
        const nextStatus = {
          approve: "published",
          restore: "published",
          hide: "hidden",
          remove: "removed",
          lock: "locked",
          unlock: "published",
        }[action];
        db.prepare("UPDATE forum_threads SET status = ?, hidden_reason = ?, moderated_by = ?, moderated_at = ? WHERE id = ?").run(
          nextStatus,
          action === "approve" || action === "restore" || action === "unlock" ? "" : reason,
          actor,
          now,
          tid
        );
      }
      store.modLog({ actor, action, targetType: "thread", targetId: tid, detail: { reason, prev: row.status } });
      send(req, res, 200, { ok: true, id: tid, action });
      return true;
    }

    // POST /posts/:id/moderate
    const pModMatch = rel.match(/^\/posts\/(\d+)\/moderate$/);
    if (method === "POST" && pModMatch) {
      const pid = Number(pModMatch[1]);
      const body = await readJson(req, 8192);
      const action = String(body.action || "");
      const reason = cleanText(body.reason || "", 200);
      if (!POST_MOD_ACTIONS.has(action)) {
        send(req, res, 400, { ok: false, error: "invalid_action" });
        return true;
      }
      const row = db.prepare("SELECT * FROM forum_posts WHERE id = ?").get(pid);
      if (!row) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const now = Date.now();
      let pointsResult = null;
      if (action === "mark_helpful" || action === "unmark_helpful") {
        const val = action === "mark_helpful" ? 1 : 0;
        db.prepare("UPDATE forum_posts SET is_helpful = ?, moderated_by = ?, moderated_at = ? WHERE id = ?").run(val, actor, now, pid);
        const cfg = settings();
        if (val === 1 && cfg.rewards_enabled && Number(cfg.points_per_helpful) > 0) {
          pointsResult = awardPoints({
            userId: row.author_id,
            delta: Number(cfg.points_per_helpful),
            reason: "staff_helpful",
            refType: "post",
            refId: String(pid),
            idemKey: `helpful:${pid}`,
            actor,
          });
        }
      } else {
        const nextStatus = { approve: "published", restore: "published", hide: "hidden", remove: "removed" }[action];
        store.tx(() => {
          db.prepare("UPDATE forum_posts SET status = ?, hidden_reason = ?, moderated_by = ?, moderated_at = ? WHERE id = ?").run(
            nextStatus,
            nextStatus === "published" ? "" : reason,
            actor,
            now,
            pid
          );
          if (row.status !== "published" && nextStatus === "published") {
            db.prepare("UPDATE forum_threads SET reply_count = reply_count + 1, last_activity_at = ? WHERE id = ?").run(now, row.thread_id);
          } else if (row.status === "published" && nextStatus !== "published") {
            db.prepare("UPDATE forum_threads SET reply_count = MAX(0, reply_count - 1) WHERE id = ?").run(row.thread_id);
          }
        });
      }
      store.modLog({ actor, action, targetType: "post", targetId: pid, detail: { reason, prev: row.status } });
      send(req, res, 200, { ok: true, id: pid, action, points: pointsResult });
      return true;
    }

    // POST /reports/:id/resolve
    const rResMatch = rel.match(/^\/reports\/(\d+)\/resolve$/);
    if (method === "POST" && rResMatch) {
      const rid = Number(rResMatch[1]);
      const body = await readJson(req, 8192);
      const resolution = String(body.resolution || "");
      const reason = cleanText(body.reason || "", 200);
      if (!RESOLVE_ACTIONS.has(resolution)) {
        send(req, res, 400, { ok: false, error: "invalid_resolution" });
        return true;
      }
      const rep = db.prepare("SELECT * FROM forum_reports WHERE id = ?").get(rid);
      if (!rep) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const now = Date.now();
      store.tx(() => {
        db.prepare("UPDATE forum_reports SET status = ?, resolved_by = ?, resolved_at = ? WHERE target_type = ? AND target_id = ? AND status = 'open'").run(
          resolution === "dismiss" ? "dismissed" : "actioned",
          actor,
          now,
          rep.target_type,
          rep.target_id
        );
        if (resolution !== "dismiss") {
          const tbl = rep.target_type === "thread" ? "forum_threads" : "forum_posts";
          const nextStatus = resolution === "remove_target" ? "removed" : "hidden";
          const target = db.prepare(`SELECT status FROM ${tbl} WHERE id = ?`).get(rep.target_id);
          db.prepare(`UPDATE ${tbl} SET status = ?, hidden_reason = ?, moderated_by = ?, moderated_at = ? WHERE id = ?`).run(
            nextStatus,
            reason || `report:${rep.reason}`,
            actor,
            now,
            rep.target_id
          );
          if (rep.target_type === "post" && target?.status === "published") {
            const pRow = db.prepare("SELECT thread_id FROM forum_posts WHERE id = ?").get(rep.target_id);
            db.prepare("UPDATE forum_threads SET reply_count = MAX(0, reply_count - 1) WHERE id = ?").run(pRow.thread_id);
          }
        }
      });
      store.modLog({ actor, action: `report_${resolution}`, targetType: rep.target_type, targetId: rep.target_id, detail: { reportId: rid, reason } });
      send(req, res, 200, { ok: true, id: rid, resolution });
      return true;
    }

    // POST /users/:publicId/mute
    const muteMatch = rel.match(/^\/users\/([^/]+)\/mute$/);
    if (method === "POST" && muteMatch) {
      const pubId = decodeURIComponent(muteMatch[1]);
      const prof = getProfileByPublicId(pubId);
      if (!prof) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const body = await readJson(req, 4096);
      const muted = Boolean(body.muted);
      const durationHours = Number(body.durationHours || 0);
      const reason = cleanText(body.reason || "", 200);
      const mutedUntil = muted && durationHours > 0 ? Date.now() + Math.min(8760, durationHours) * 3600e3 : null;
      db.prepare("UPDATE forum_profiles SET is_muted = ?, muted_until = ?, mute_reason = ?, updated_at = ? WHERE user_id = ?").run(
        muted ? 1 : 0,
        mutedUntil,
        muted ? reason : "",
        Date.now(),
        prof.user_id
      );
      store.modLog({ actor, action: muted ? "mute" : "unmute", targetType: "user", targetId: pubId, detail: { durationHours, reason } });
      send(req, res, 200, { ok: true, public_id: pubId, muted, muted_until: mutedUntil });
      return true;
    }

    // POST /points/adjust (award verified bench/helpful or admin clawback)
    if (method === "POST" && rel === "/points/adjust") {
      const body = await readJson(req, 8192);
      const pubId = cleanText(body.publicId || body.public_id || "", 40);
      const prof = getProfileByPublicId(pubId);
      if (!prof) {
        send(req, res, 404, { ok: false, error: "not_found", message: "找不到此社群暱稱" });
        return true;
      }
      const delta = Math.trunc(Number(body.delta));
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 5000) {
        send(req, res, 400, { ok: false, error: "invalid_delta", message: "積分調整須為 -5000 至 +5000（非 0）整數" });
        return true;
      }
      const reason = cleanText(body.reason || (delta < 0 ? "admin_clawback" : "staff_award"), 80);
      const idemKey = `admin:${actor}:${pubId}:${cleanText(body.idempotencyKey || `${Date.now()}`, 64)}`;
      const resAward = awardPoints({
        userId: prof.user_id,
        delta,
        reason,
        refType: delta < 0 ? "clawback" : "award",
        refId: cleanText(body.refId || "", 40),
        idemKey,
        actor,
        ignoreCaps: Boolean(body.ignoreCaps),
      });
      let debitRes = null;
      if (delta < 0 && Number(body.debitDeepIfSpent) > 0 && deps.debitBonusDeep) {
        debitRes = await deps.debitBonusDeep({
          newApiUserId: numericUserIdFromPayId(prof.user_id),
          deep: Number(body.debitDeepIfSpent),
          note: `Community clawback: ${reason}`,
        });
      }
      store.modLog({ actor, action: delta < 0 ? "points_clawback" : "points_award", targetType: "user", targetId: pubId, detail: { delta, reason, debitRes } });
      send(req, res, resAward.ok ? 200 : 409, { ...resAward, debit: debitRes });
      return true;
    }

    // PUT /settings (update configurable forum_settings)
    if (method === "PUT" && rel === "/settings") {
      const body = await readJson(req, 16 * 1024);
      const updated = {};
      for (const [k, v] of Object.entries(body || {})) {
        if (!Object.hasOwn(DEFAULT_FORUM_SETTINGS, k)) continue;
        if (["read_only", "rewards_enabled", "require_verified_email"].includes(k)) {
          updated[k] = store.setSetting(k, Boolean(v), actor);
        } else if (Object.hasOwn(NUMERIC_SETTING_BOUNDS, k)) {
          const [lo, hi] = NUMERIC_SETTING_BOUNDS[k];
          const n = Number(v);
          if (!Number.isFinite(n) || n < lo || n > hi) {
            send(req, res, 400, { ok: false, error: "invalid_setting", message: `${k} 需介於 ${lo}–${hi}` });
            return true;
          }
          updated[k] = store.setSetting(k, Math.round(n * 100) / 100, actor);
        } else if (["link_allowlist", "domain_blocklist", "spam_terms"].includes(k)) {
          if (!Array.isArray(v) || v.length > 200) {
            send(req, res, 400, { ok: false, error: "invalid_setting", message: `${k} 須為最多 200 項的陣列` });
            return true;
          }
          const cleaned = [...new Set(v.map((x) => cleanText(x, 80).toLowerCase()).filter(Boolean))];
          updated[k] = store.setSetting(k, cleaned, actor);
        }
      }
      store.modLog({ actor, action: "settings", targetType: "settings", targetId: "global", detail: updated });
      send(req, res, 200, { ok: true, settings: settings(), updated });
      return true;
    }

    send(req, res, 404, { ok: false, error: "not_found" });
    return true;
  }

  return { handlePublic, handleAdmin, getOverview, awardPoints };
}
