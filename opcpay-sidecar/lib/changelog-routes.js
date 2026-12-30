/**
 * Public Changelog & Admin Publisher HTTP routes + RSS 2.0 / JSON Feed 1.1.
 *
 * Mount public routes under /api/changelog* (plus Caddy rewrites for /changelog/rss.xml & /changelog/feed.json).
 * Mount admin routes under /api/pay/admin/changelog/* (consoleAuthorized + requireAdminOrSend).
 *
 * Notify hook ALWAYS fails closed unless an opt-in callback explicitly reports available=true.
 */
import {
  CHANGELOG_CATEGORIES,
  cleanText,
  escapeXml,
  safeLink,
  stripMarkdownToText,
  validateCategory,
  validateChartJson,
  validateHighlights,
  validateSlug,
} from "./safe-content.js";

const PUBLIC_ORIGIN = "https://cachedeep.com";
const STATUS_SET = new Set(["draft", "published", "unpublished"]);

function normalizePath(pathname, prefixes) {
  for (const p of prefixes) {
    if (pathname === p) return "/";
    if (pathname.startsWith(`${p}/`)) return pathname.slice(p.length) || "/";
  }
  return pathname;
}

function safeJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function parseIntParam(v, fallback = 0) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function pickLocale(entry, lang, base) {
  const zh = entry[`${base}_zh`] || "";
  const hans = entry[`${base}_hans`] || "";
  const en = entry[`${base}_en`] || "";
  if (lang === "en") return en || zh;
  if (lang === "zh-Hans") return hans || zh || en;
  return zh || en;
}

function mapPublicEntry(row) {
  return {
    id: row.id,
    slug: row.slug,
    category: row.category,
    pinned: Boolean(row.pinned),
    version_tag: row.version_tag || "",
    title_zh: row.title_zh,
    title_hans: row.title_hans || "",
    title_en: row.title_en || "",
    summary_zh: row.summary_zh,
    summary_hans: row.summary_hans || "",
    summary_en: row.summary_en || "",
    body_md_zh: row.body_md_zh,
    body_md_hans: row.body_md_hans || "",
    body_md_en: row.body_md_en || "",
    highlights: safeJson(row.highlights_json, []),
    chart: safeJson(row.chart_json, null),
    cta_label: row.cta_label || "",
    cta_url: safeLink(row.cta_url || ""),
    published_at: row.published_at,
    updated_at: row.updated_at,
  };
}

function mapAdminEntry(row) {
  return {
    ...mapPublicEntry(row),
    status: row.status,
    notify_broadcast_id: row.notify_broadcast_id || null,
    notified_at: row.notified_at || null,
    created_by: row.created_by,
    updated_by: row.updated_by,
    created_at: row.created_at,
  };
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

async function defaultReadJson(req, limit = 128 * 1024) {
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

/** Build valid RSS 2.0 XML with strict XML entity escaping. */
export function buildRssXml(entries, { origin = PUBLIC_ORIGIN, lang = "zh-Hant" } = {}) {
  const latestMs = entries.reduce((m, e) => Math.max(m, Number(e.published_at || e.updated_at || 0)), Date.now());
  const itemsXml = entries
    .map((e) => {
      const title = pickLocale(e, lang, "title");
      const summary = pickLocale(e, lang, "summary");
      const bodyText = stripMarkdownToText(pickLocale(e, lang, "body_md"), 1500);
      const link = `${origin}/changelog/#${encodeURIComponent(e.slug)}`;
      const pubDate = new Date(Number(e.published_at || e.created_at || Date.now())).toUTCString();
      return [
        "    <item>",
        `      <title>${escapeXml(title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <category>${escapeXml(e.category)}</category>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <description>${escapeXml(summary ? `${summary}\n\n${bodyText}` : bodyText)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>CacheDeep 更新日誌 / Changelog</title>",
    `    <link>${escapeXml(`${origin}/changelog/`)}</link>`,
    `    <atom:link href="${escapeXml(`${origin}/changelog/rss.xml`)}" rel="self" type="application/rss+xml" />`,
    "    <description>CacheDeep 公開模型、定價、功能、穩定性與修復更新紀錄。</description>",
    `    <language>${escapeXml(lang)}</language>`,
    `    <lastBuildDate>${escapeXml(new Date(latestMs).toUTCString())}</lastBuildDate>`,
    itemsXml,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

/** Build valid JSON Feed 1.1 payload. */
export function buildJsonFeed(entries, { origin = PUBLIC_ORIGIN, lang = "zh-Hant" } = {}) {
  return {
    version: "https://jsonfeed.org/version/1.1",
    title: "CacheDeep 更新日誌 / Changelog",
    home_page_url: `${origin}/changelog/`,
    feed_url: `${origin}/changelog/feed.json`,
    description: "CacheDeep 公開模型、定價、功能、穩定性與修復更新紀錄。",
    language: lang,
    items: entries.map((e) => ({
      id: `${origin}/changelog/#${e.slug}`,
      url: `${origin}/changelog/#${encodeURIComponent(e.slug)}`,
      title: pickLocale(e, lang, "title"),
      summary: pickLocale(e, lang, "summary"),
      content_text: stripMarkdownToText(pickLocale(e, lang, "body_md"), 4000),
      date_published: new Date(Number(e.published_at || e.created_at || Date.now())).toISOString(),
      date_modified: new Date(Number(e.updated_at || e.published_at || Date.now())).toISOString(),
      tags: [e.category, ...(e.version_tag ? [e.version_tag] : [])],
      _cachedeep: {
        category: e.category,
        pinned: Boolean(e.pinned),
        version_tag: e.version_tag || "",
        highlights: e.highlights || [],
        chart: e.chart || null,
      },
    })),
  };
}

function validateEntryInput(body, existing = null) {
  const slugRes = validateSlug(body.slug ?? existing?.slug);
  if (!slugRes.ok) return slugRes;

  const category = validateCategory(body.category ?? existing?.category);
  if (!category) {
    return {
      ok: false,
      error: "invalid_category",
      message: `分類須為：${[...CHANGELOG_CATEGORIES].join(" / ")}`,
    };
  }

  const title_zh = cleanText(body.title_zh ?? existing?.title_zh, 140);
  const summary_zh = cleanText(body.summary_zh ?? existing?.summary_zh, 320);
  const body_md_zh = cleanText(body.body_md_zh ?? existing?.body_md_zh, 16000);
  if (!title_zh || !summary_zh || !body_md_zh) {
    return { ok: false, error: "content_required", message: "請填寫繁體中文標題、摘要與內文" };
  }

  const highlightsRes = validateHighlights(body.highlights !== undefined ? body.highlights : existing ? safeJson(existing.highlights_json, []) : []);
  if (!highlightsRes.ok) return highlightsRes;

  const chartRes = validateChartJson(body.chart !== undefined ? body.chart : existing ? safeJson(existing.chart_json, null) : null);
  if (!chartRes.ok) return chartRes;

  const rawCtaUrl = body.cta_url !== undefined ? body.cta_url : existing?.cta_url || "";
  const cta_url = rawCtaUrl ? safeLink(rawCtaUrl) : "";
  if (rawCtaUrl && !cta_url) {
    return { ok: false, error: "invalid_cta_url", message: "CTA 連結僅允許 https:// 或同站 /path" };
  }

  return {
    ok: true,
    value: {
      slug: slugRes.slug,
      category,
      version_tag: cleanText(body.version_tag ?? existing?.version_tag, 32),
      title_zh,
      title_hans: cleanText(body.title_hans ?? existing?.title_hans, 140),
      title_en: cleanText(body.title_en ?? existing?.title_en, 140),
      summary_zh,
      summary_hans: cleanText(body.summary_hans ?? existing?.summary_hans, 320),
      summary_en: cleanText(body.summary_en ?? existing?.summary_en, 320),
      body_md_zh,
      body_md_hans: cleanText(body.body_md_hans ?? existing?.body_md_hans, 16000),
      body_md_en: cleanText(body.body_md_en ?? existing?.body_md_en, 16000),
      highlights_json: JSON.stringify(highlightsRes.value),
      chart_json: chartRes.value ? JSON.stringify(chartRes.value) : null,
      cta_label: cleanText(body.cta_label ?? existing?.cta_label, 40),
      cta_url,
    },
  };
}

/**
 * Create changelog service & HTTP handlers.
 *
 * @param {{
 *   db: ReturnType<import('./community-db.js').openCommunityDb>,
 *   publicOrigin?: string,
 *   notifyOptIn?: (opts: { entry: object, actor: string, preview?: boolean, idempotencyKey?: string }) => Promise<{ available: boolean, broadcastId?: string, total?: number, sample?: string[], error?: string }>,
 * }} deps
 */
export function createChangelogService(deps) {
  const store = deps.db;
  const db = store.db;
  const origin = (deps.publicOrigin || PUBLIC_ORIGIN).replace(/\/$/, "");

  const publishedRows = (limit = 30) =>
    db
      .prepare("SELECT * FROM changelog_entries WHERE status = 'published' ORDER BY pinned DESC, published_at DESC, id DESC LIMIT ?")
      .all(limit)
      .map(mapPublicEntry);

  async function handlePublic(req, res, pathname, url, helpers = {}) {
    if (!pathname.startsWith("/api/changelog") && !pathname.startsWith("/changelog/rss.xml") && !pathname.startsWith("/changelog/feed.json")) {
      return false;
    }
    const send = helpers.send || defaultSend;
    const method = req.method;
    if (method !== "GET" && method !== "HEAD") {
      send(req, res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }

    const rel =
      pathname === "/changelog/rss.xml"
        ? "/rss.xml"
        : pathname === "/changelog/feed.json"
          ? "/feed.json"
          : normalizePath(pathname, ["/api/changelog"]);
    const lang = ["zh-Hant", "zh-Hans", "en"].includes(url.searchParams.get("lang")) ? url.searchParams.get("lang") : "zh-Hant";

    // GET /rss.xml
    if (rel === "/rss.xml") {
      const xml = buildRssXml(publishedRows(30), { origin, lang });
      res.writeHead(200, {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(method === "HEAD" ? undefined : xml);
      return true;
    }

    // GET /feed.json
    if (rel === "/feed.json") {
      const feed = buildJsonFeed(publishedRows(30), { origin, lang });
      send(req, res, 200, feed, {
        "Content-Type": "application/feed+json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      });
      return true;
    }

    // GET / (list)
    if (rel === "/") {
      const category = validateCategory(url.searchParams.get("category") || "");
      const q = cleanText(url.searchParams.get("q") || "", 80);
      const limit = Math.min(50, Math.max(1, parseIntParam(url.searchParams.get("limit"), 20)));
      const pg = Math.max(1, parseIntParam(url.searchParams.get("page"), 1));
      const where = ["status = 'published'"];
      const args = [];
      if (category) {
        where.push("category = ?");
        args.push(category);
      }
      if (q) {
        const like = `%${q}%`;
        where.push("(title_zh LIKE ? OR title_en LIKE ? OR summary_zh LIKE ? OR body_md_zh LIKE ? OR version_tag LIKE ?)");
        args.push(like, like, like, like, like);
      }
      const wSql = where.join(" AND ");
      const total = db.prepare(`SELECT COUNT(*) AS n FROM changelog_entries WHERE ${wSql}`).get(...args).n;
      const items = db
        .prepare(`SELECT * FROM changelog_entries WHERE ${wSql} ORDER BY pinned DESC, published_at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(...args, limit, (pg - 1) * limit)
        .map(mapPublicEntry);
      send(req, res, 200, { ok: true, total, page: pg, limit, categories: [...CHANGELOG_CATEGORIES], items }, { "Cache-Control": "public, max-age=60" });
      return true;
    }

    // GET /:slug
    const slugMatch = rel.match(/^\/([a-z0-9][a-z0-9-]{2,79})$/);
    if (slugMatch) {
      const row = db.prepare("SELECT * FROM changelog_entries WHERE slug = ? AND status = 'published'").get(slugMatch[1]);
      if (!row) {
        send(req, res, 404, { ok: false, error: "not_found", message: "找不到此更新項目" });
        return true;
      }
      send(req, res, 200, { ok: true, entry: mapPublicEntry(row) }, { "Cache-Control": "public, max-age=60" });
      return true;
    }

    send(req, res, 404, { ok: false, error: "not_found" });
    return true;
  }

  /**
   * Admin HTTP handler for /api/pay/admin/changelog/* (and /admin/changelog/*).
   * Caller MUST enforce consoleAuthorized + requireAdminOrSend beforehand.
   */
  async function handleAdmin(req, res, pathname, url, helpers = {}) {
    if (!pathname.startsWith("/api/pay/admin/changelog") && !pathname.startsWith("/admin/changelog")) return false;
    const send = helpers.send || defaultSend;
    const readJson = helpers.readJson || defaultReadJson;
    const actor = cleanText(helpers.actor || req.headers["x-cd-operator"] || "admin", 60) || "admin";
    const rel = normalizePath(pathname, ["/api/pay/admin/changelog", "/admin/changelog"]);
    const method = req.method;

    // GET / (all entries + audit summary)
    if (method === "GET" && rel === "/") {
      const items = db
        .prepare("SELECT * FROM changelog_entries ORDER BY pinned DESC, COALESCE(published_at, updated_at) DESC, id DESC LIMIT 200")
        .all()
        .map(mapAdminEntry);
      const notifyAvailable = Boolean(deps.notifyOptIn);
      send(req, res, 200, { ok: true, categories: [...CHANGELOG_CATEGORIES], notify_available: notifyAvailable, items });
      return true;
    }

    // GET /audit
    if (method === "GET" && rel === "/audit") {
      const items = db
        .prepare("SELECT * FROM changelog_audit ORDER BY id DESC LIMIT 150")
        .all()
        .map((r) => ({ ...r, diff: safeJson(r.diff_json, {}) }));
      send(req, res, 200, { ok: true, items });
      return true;
    }

    // GET /:id
    const idMatch = rel.match(/^\/(\d+)$/);
    if (method === "GET" && idMatch) {
      const id = Number(idMatch[1]);
      const row = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      if (!row) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const audit = db
        .prepare("SELECT * FROM changelog_audit WHERE entry_id = ? ORDER BY id DESC LIMIT 50")
        .all(id)
        .map((r) => ({ ...r, diff: safeJson(r.diff_json, {}) }));
      send(req, res, 200, { ok: true, entry: mapAdminEntry(row), audit });
      return true;
    }

    // POST / (create draft)
    if (method === "POST" && rel === "/") {
      const body = await readJson(req, 128 * 1024);
      const v = validateEntryInput(body, null);
      if (!v.ok) {
        send(req, res, 400, { ok: false, error: v.error, message: v.message });
        return true;
      }
      const dup = db.prepare("SELECT id FROM changelog_entries WHERE slug = ?").get(v.value.slug);
      if (dup) {
        send(req, res, 409, { ok: false, error: "slug_exists", message: "此 slug 已被使用" });
        return true;
      }
      const now = Date.now();
      const d = v.value;
      const r = db
        .prepare(
          `INSERT INTO changelog_entries(
             slug, category, status, pinned, version_tag,
             title_zh, title_hans, title_en,
             summary_zh, summary_hans, summary_en,
             body_md_zh, body_md_hans, body_md_en,
             highlights_json, chart_json, cta_label, cta_url,
             created_by, updated_by, created_at, updated_at
           ) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          d.slug,
          d.category,
          body.pinned ? 1 : 0,
          d.version_tag,
          d.title_zh,
          d.title_hans,
          d.title_en,
          d.summary_zh,
          d.summary_hans,
          d.summary_en,
          d.body_md_zh,
          d.body_md_hans,
          d.body_md_en,
          d.highlights_json,
          d.chart_json,
          d.cta_label,
          d.cta_url,
          actor,
          actor,
          now,
          now
        );
      const entryId = Number(r.lastInsertRowid);
      store.changelogAudit({ entryId, actor, action: "create", diff: { slug: d.slug, category: d.category, title_zh: d.title_zh } });
      const created = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(entryId);
      send(req, res, 201, { ok: true, entry: mapAdminEntry(created) });
      return true;
    }

    // PUT /:id (edit draft or published)
    if (method === "PUT" && idMatch) {
      const id = Number(idMatch[1]);
      const existing = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      if (!existing) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const body = await readJson(req, 128 * 1024);
      const v = validateEntryInput(body, existing);
      if (!v.ok) {
        send(req, res, 400, { ok: false, error: v.error, message: v.message });
        return true;
      }
      const clash = db.prepare("SELECT id FROM changelog_entries WHERE slug = ? AND id != ?").get(v.value.slug, id);
      if (clash) {
        send(req, res, 409, { ok: false, error: "slug_exists", message: "此 slug 已被其他項目使用" });
        return true;
      }
      const d = v.value;
      const now = Date.now();
      db.prepare(
        `UPDATE changelog_entries SET
           slug = ?, category = ?, version_tag = ?,
           title_zh = ?, title_hans = ?, title_en = ?,
           summary_zh = ?, summary_hans = ?, summary_en = ?,
           body_md_zh = ?, body_md_hans = ?, body_md_en = ?,
           highlights_json = ?, chart_json = ?, cta_label = ?, cta_url = ?,
           updated_by = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        d.slug,
        d.category,
        d.version_tag,
        d.title_zh,
        d.title_hans,
        d.title_en,
        d.summary_zh,
        d.summary_hans,
        d.summary_en,
        d.body_md_zh,
        d.body_md_hans,
        d.body_md_en,
        d.highlights_json,
        d.chart_json,
        d.cta_label,
        d.cta_url,
        actor,
        now,
        id
      );
      store.changelogAudit({ entryId: id, actor, action: "update", diff: { slug: d.slug, category: d.category, title_zh: d.title_zh } });
      const updated = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      send(req, res, 200, { ok: true, entry: mapAdminEntry(updated) });
      return true;
    }

    // POST /:id/status (publish / unpublish / draft / pin)
    const statusMatch = rel.match(/^\/(\d+)\/status$/);
    if (method === "POST" && statusMatch) {
      const id = Number(statusMatch[1]);
      const existing = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      if (!existing) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      const body = await readJson(req, 4096);
      const nextStatus = body.status != null ? String(body.status) : existing.status;
      if (!STATUS_SET.has(nextStatus)) {
        send(req, res, 400, { ok: false, error: "invalid_status" });
        return true;
      }
      const nextPinned = body.pinned != null ? (body.pinned ? 1 : 0) : existing.pinned;
      const now = Date.now();
      const nextPublishedAt = nextStatus === "published" ? existing.published_at || now : existing.published_at;
      db.prepare("UPDATE changelog_entries SET status = ?, pinned = ?, published_at = ?, updated_by = ?, updated_at = ? WHERE id = ?").run(
        nextStatus,
        nextPinned,
        nextPublishedAt,
        actor,
        now,
        id
      );
      const action =
        nextStatus !== existing.status
          ? nextStatus === "published"
            ? "publish"
            : nextStatus === "unpublished"
              ? "unpublish"
              : "draft"
          : nextPinned
            ? "pin"
            : "unpin";
      store.changelogAudit({ entryId: id, actor, action, diff: { status: [existing.status, nextStatus], pinned: [Boolean(existing.pinned), Boolean(nextPinned)] } });
      const updated = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      send(req, res, 200, { ok: true, entry: mapAdminEntry(updated) });
      return true;
    }

    // DELETE /:id (draft or unpublished only)
    if (method === "DELETE" && idMatch) {
      const id = Number(idMatch[1]);
      const existing = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      if (!existing) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      if (existing.status === "published") {
        send(req, res, 409, { ok: false, error: "cannot_delete_published", message: "請先下架已發布的更新項目再刪除" });
        return true;
      }
      db.prepare("DELETE FROM changelog_entries WHERE id = ?").run(id);
      store.changelogAudit({ entryId: id, actor, action: "delete", diff: { slug: existing.slug, title_zh: existing.title_zh } });
      send(req, res, 200, { ok: true, id });
      return true;
    }

    // POST /:id/notify (FAIL-CLOSED opt-in broadcast hook)
    const notifyMatch = rel.match(/^\/(\d+)\/notify$/);
    if (method === "POST" && notifyMatch) {
      const id = Number(notifyMatch[1]);
      const existing = db.prepare("SELECT * FROM changelog_entries WHERE id = ?").get(id);
      if (!existing) {
        send(req, res, 404, { ok: false, error: "not_found" });
        return true;
      }
      if (existing.status !== "published") {
        send(req, res, 409, { ok: false, error: "not_published", message: "必須先發布後才能通知訂閱用戶" });
        return true;
      }
      const body = await readJson(req, 4096);
      const preview = Boolean(body.preview);
      if (!preview && existing.notified_at) {
        send(req, res, 409, { ok: false, error: "already_notified", message: "此更新項目已寄送過通知，避免重複打擾" });
        return true;
      }
      if (!deps.notifyOptIn) {
        send(req, res, 409, {
          ok: false,
          error: "optin_table_missing",
          message: "須先啟用電郵訂閱偏好表（changelog_optin）才可寄送通知；為安全起見已拒絕群發。",
        });
        return true;
      }
      const result = await deps.notifyOptIn({
        entry: mapAdminEntry(existing),
        actor,
        preview,
        idempotencyKey: cleanText(body.idempotencyKey || `changelog:${id}`, 80),
      });
      if (!result?.available) {
        send(req, res, 409, {
          ok: false,
          error: result?.error || "optin_table_missing",
          message: "電郵訂閱引擎尚未啟用，已安全拒絕寄送。",
        });
        return true;
      }
      if (!preview && result.broadcastId) {
        db.prepare("UPDATE changelog_entries SET notify_broadcast_id = ?, notified_at = ?, updated_by = ?, updated_at = ? WHERE id = ?").run(
          String(result.broadcastId).slice(0, 80),
          Date.now(),
          actor,
          Date.now(),
          id
        );
        store.changelogAudit({ entryId: id, actor, action: "notify", diff: { broadcastId: result.broadcastId, total: result.total || 0 } });
      }
      send(req, res, 200, { ok: true, preview, ...result });
      return true;
    }

    send(req, res, 404, { ok: false, error: "not_found" });
    return true;
  }

  return { handlePublic, handleAdmin, buildRssXml, buildJsonFeed };
}
