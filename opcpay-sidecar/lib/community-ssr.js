/**
 * Public Read-Only Community Forum SSR + Dynamic Sitemap + RSS 2.0.
 *
 * Serves crawlable, strictly read-only HTML pages for:
 *   - GET /community                 -> 301 /community/
 *   - GET /community/                -> indexable discussion list (noindex on filter/search/sort)
 *   - GET /community/t/:id           -> indexable DiscussionForumPosting detail page
 *   - GET /sitemap-community.xml     -> dynamic XML sitemap of published/locked threads
 *   - GET /community/rss.xml         -> RSS 2.0 feed of latest published/locked threads
 *
 * Security & privacy invariants:
 *   - GET/HEAD only (405 otherwise). Never reads cookies, never emits Set-Cookie.
 *   - Safe for Cloudflare edge caching (Cache-Control: public, max-age=60, s-maxage=300).
 *   - Strict HTML escaping before inserting allowlisted tags; zero raw HTML or images.
 *   - Outbound links validated via safeLink() and marked rel="ugc nofollow noopener noreferrer".
 *   - Strict public allowlist: NEVER exposes email, user_id, internal numeric IDs, or IPs.
 *   - Non-published (pending_review/hidden/removed) or missing threads return 404 + noindex.
 */
import { cleanText, escapeXml, safeLink, stripInvisible } from "./safe-content.js";
import { plainExcerpt } from "./community-routes.js";

const DEFAULT_ORIGIN = "https://cachedeep.com";
const DEFAULT_ASSET_V = "cm-pub-04";
const MIN_INDEXABLE_BODY_LEN = 40;
const PAGE_SIZE = 20;

const UTC8_FMT = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const WINDOW_LABELS = Object.freeze({
  off_peak: "離峰",
  peak: "高峰",
  flat: "全日固定價",
  mixed: "混合時段",
});

const SORT_OPTIONS = [
  { id: "active", label: "最新動態" },
  { id: "top", label: "最多讚" },
  { id: "recent", label: "新發布" },
];

export function escapeHtml(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function fmtUtc8(ms) {
  if (!ms || !Number.isFinite(Number(ms))) return "—";
  return `${UTC8_FMT.format(new Date(Number(ms))).slice(0, 16)} UTC+8`;
}

function fmtIsoDate(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

function fmtIsoFull(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : new Date().toISOString();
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

function isTableSeparator(line) {
  const t = String(line || "").trim();
  if (!t.includes("|") || !t.includes("-")) return false;
  const cells = splitTableCells(t);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
}

function splitTableCells(line) {
  let s = String(line || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function tableAlign(sepCell) {
  const t = String(sepCell || "").trim();
  if (t.startsWith(":") && t.endsWith(":")) return "center";
  if (t.endsWith(":")) return "right";
  return "left";
}

function renderAnchor(href, label) {
  const safe = safeLink(href);
  if (!safe) return escapeHtml(label);
  if (safe.startsWith("/")) {
    return `<a class="cd-md-link" href="${escapeHtml(safe)}">${escapeHtml(label)}</a>`;
  }
  return `<a class="cd-md-link" href="${escapeHtml(safe)}" target="_blank" rel="ugc nofollow noopener noreferrer">${escapeHtml(label)}</a>`;
}

/** Escape-first inline Markdown renderer: `code`, **bold**, *italic*, [label](https://...), bare https URLs. */
function renderInlineHtml(text, depth = 0) {
  if (depth > 2) return escapeHtml(text);
  const src = String(text ?? "");
  const re =
    /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\(((?:https:\/\/[^\s)]+)|(?:\/(?![/\\])[^\s)]*))\))|(https:\/\/[^\s<>()[\]"']+)/g;
  let out = "";
  let last = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m.index > last) out += escapeHtml(src.slice(last, m.index));
    if (m[1]) {
      out += `<code class="cd-md-code">${escapeHtml(m[1].slice(1, -1))}</code>`;
    } else if (m[2]) {
      out += `<strong>${renderInlineHtml(m[2].slice(2, -2), depth + 1)}</strong>`;
    } else if (m[3]) {
      out += `<em>${renderInlineHtml(m[3].slice(1, -1), depth + 1)}</em>`;
    } else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf("]("));
      out += renderAnchor(m[5], label);
    } else if (m[6]) {
      const cleanUrl = m[6].replace(/[.,;:!?)'"]+$/, "");
      const trail = m[6].slice(cleanUrl.length);
      out += `${renderAnchor(cleanUrl, cleanUrl)}${escapeHtml(trail)}`;
    }
    last = re.lastIndex;
  }
  if (last < src.length) out += escapeHtml(src.slice(last));
  return out;
}

/**
 * Constrained Markdown-to-HTML renderer (zero raw HTML, zero external images).
 * Supports headings, fenced code blocks, blockquotes, ul/ol lists, GFM tables, and paragraphs.
 */
export function renderMarkdownHtml(md) {
  const lines = stripInvisible(md || "").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim().replace(/[^a-z0-9_-]/gi, "").slice(0, 20);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      const langBadge = lang ? `<span class="cd-md-lang">${escapeHtml(lang)}</span>` : "";
      blocks.push(
        `<div class="cd-md-pre-wrap">${langBadge}<pre class="cd-md-pre"><code>${escapeHtml(codeLines.join("\n"))}</code></pre></div>`
      );
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headCells = splitTableCells(line);
      const sepCells = splitTableCells(lines[i + 1]);
      const aligns = headCells.map((_, idx) => tableAlign(sepCells[idx]));
      const thead = `<thead><tr>${headCells
        .map((c, idx) => `<th scope="col"${aligns[idx] !== "left" ? ` style="text-align:${aligns[idx]}"` : ""}>${renderInlineHtml(c)}</th>`)
        .join("")}</tr></thead>`;
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitTableCells(lines[i]);
        bodyRows.push(
          `<tr>${headCells
            .map((_, idx) => `<td${aligns[idx] !== "left" ? ` style="text-align:${aligns[idx]}"` : ""}>${renderInlineHtml(cells[idx] || "")}</td>`)
            .join("")}</tr>`
        );
        i += 1;
      }
      blocks.push(`<div class="cd-md-table-wrap"><table class="cd-md-table">${thead}<tbody>${bodyRows.join("")}</tbody></table></div>`);
      continue;
    }
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (hMatch) {
      const lvl = Math.min(4, Math.max(2, hMatch[1].length + 1));
      blocks.push(`<h${lvl} class="cd-md-h">${renderInlineHtml(hMatch[2])}</h${lvl}>`);
      i += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push(`<blockquote class="cd-md-quote">${renderInlineHtml(qLines.join(" "))}</blockquote>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineHtml(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ul class="cd-md-list">${items.join("")}</ul>`);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineHtml(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ol class="cd-md-list cd-md-list--ol">${items.join("")}</ol>`);
      continue;
    }
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    blocks.push(`<p class="cd-md-p">${renderInlineHtml(pLines.join("\n")).replace(/\n/g, "<br />")}</p>`);
  }
  return `<div class="cd-md">${blocks.join("\n")}</div>`;
}

function roleLabel(badge) {
  if (badge === "staff") return "官方團隊";
  if (badge === "verified_bench") return "實測認證";
  return "";
}

function renderBenchHtml(bench) {
  if (!bench || typeof bench !== "object") return "";
  const cells = [];
  if (bench.model) cells.push(["模型", String(bench.model)]);
  if (bench.tool) cells.push(["工具", String(bench.tool)]);
  if (bench.ttft_ms != null) cells.push(["TTFT", `${bench.ttft_ms} ms`]);
  if (bench.tps != null) cells.push(["速度", `${bench.tps} tok/s`]);
  if (bench.cache_hit_pct != null) cells.push(["快取命中", `${bench.cache_hit_pct}%`]);
  if (bench.window) cells.push(["時段", WINDOW_LABELS[bench.window] || String(bench.window)]);
  if (!cells.length) return "";
  const grid = cells
    .map(
      ([k, v]) =>
        `<div class="cd-bench-cell"><span class="cd-bench-k">${escapeHtml(k)}</span><strong class="cd-bench-v">${escapeHtml(v)}</strong></div>`
    )
    .join("");
  const note = bench.notes ? `<p class="cd-bench-note">${escapeHtml(bench.notes)}</p>` : "";
  return `<div class="cd-bench-card"><div class="cd-bench-grid">${grid}</div>${note}</div>`;
}

function renderBenchMini(bench) {
  if (!bench || typeof bench !== "object") return "";
  const parts = [];
  if (bench.ttft_ms != null) parts.push(`TTFT ${bench.ttft_ms}ms`);
  if (bench.tps != null) parts.push(`${bench.tps} tok/s`);
  if (bench.cache_hit_pct != null) parts.push(`快取 ${bench.cache_hit_pct}%`);
  return parts.length ? `<span class="cd-dot" aria-hidden="true">·</span><span class="cd-role cd-role--ok">${escapeHtml(parts.join(" · "))}</span>` : "";
}

function renderBadge(badge) {
  const lbl = roleLabel(badge);
  if (!lbl) return "";
  const cls = badge === "verified_bench" ? " cd-role--ok" : "";
  return `<span class="cd-role${cls}">${escapeHtml(lbl)}</span>`;
}

function listHref({ category = "all", sort = "active", tag = "", q = "", page = 1 } = {}) {
  const qs = new URLSearchParams();
  if (category && category !== "all") qs.set("category", category);
  if (sort && sort !== "active") qs.set("sort", sort);
  if (tag) qs.set("tag", tag);
  if (q) qs.set("q", q);
  if (page > 1) qs.set("page", String(page));
  const str = qs.toString();
  return str ? `/community/?${str}` : "/community/";
}

function buildLayout({
  title,
  description,
  canonical,
  robots = "index, follow",
  ogType = "website",
  jsonLd = null,
  bodyHtml,
  origin = DEFAULT_ORIGIN,
  assetVersion = DEFAULT_ASSET_V,
}) {
  const ldScript = jsonLd
    ? `\n  <script type="application/ld+json">${safeJsonLd(jsonLd)}</script>`
    : "";
  return `<!DOCTYPE html>
<html lang="zh-Hant" data-brand="CacheDeep" data-stamp="${escapeHtml(assetVersion)}" data-cd-theme="dark" data-cd-page="community" data-cd-lang-owner="community">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="${escapeHtml(robots)}" />
  <meta name="theme-color" content="#0b0d0c" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <link rel="alternate" type="application/rss+xml" title="CacheDeep 開發者討論區 RSS" href="${escapeHtml(`${origin}/community/rss.xml`)}" />
  <meta property="og:type" content="${escapeHtml(ogType)}" />
  <meta property="og:site_name" content="CacheDeep" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:image" content="${escapeHtml(`${origin}/og.jpg?v=cd-b3`)}" />
  <meta property="og:locale" content="zh_Hant" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(`${origin}/og.jpg?v=cd-b3`)}" />${ldScript}
  <link rel="icon" href="/favicon.svg?v=cd-b3" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=cd-b3" />
  <link rel="stylesheet" href="/volt/fonts/fonts.css?v=v7-02" />
  <link rel="stylesheet" href="/volt/cd-next.css?v=cd-b3" />
  <link rel="stylesheet" href="/volt/community-public.css?v=${escapeHtml(assetVersion)}" />
  <script>
    try {
      var t = localStorage.getItem("cachedeep-next-theme");
      if (t === "light" || t === "dark") document.documentElement.setAttribute("data-cd-theme", t);
    } catch (e) {}
  </script>
</head>
<body class="cd-next cd-cm-public-body">
  <a class="cd-skip" href="#main">跳至主要內容</a>

  <header class="cd-nav">
    <div class="cd-nav__inner">
      <a class="cd-brand" href="/" aria-label="CacheDeep">
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true"><path d="M39.0 0H32.5L8.8 36H15.3Z" fill="var(--accent)" /><path d="M6.8 3.6L0 15.2L6.5 26.8H21.1L24.6 21.6H9.8L6.1 15.1L9.8 8.9H17.9V15.2L25.5 3.6Z" fill="currentColor" /><path d="M26.9 9.2L23.3 14.4H38.2L41.9 20.8L38.2 27.1H30.1V21.0L22.5 32.4H41.2L47.8 20.8L41.5 9.2Z" fill="currentColor" /></svg>
        <span>CacheDeep</span>
      </a>
      <div class="cd-nav__right">
        <ul class="cd-nav__links">
          <li><a class="cd-nav__link" href="/">總覽</a></li>
          <li><a class="cd-nav__link" href="/docs/#models">模型</a></li>
          <li><a class="cd-nav__link" href="/pricing/">定價</a></li>
          <li><a class="cd-nav__link" href="/status/">狀態</a></li>
          <li><a class="cd-nav__link" href="/docs/">文件</a></li>
          <li><a class="cd-nav__link" href="/community/" aria-current="page">討論區</a></li>
        </ul>
        <span class="cd-nav__divider" aria-hidden="true"></span>
        <button class="cd-rocker" type="button" role="switch" aria-checked="false" data-cd-theme-toggle aria-label="切換深淺色主題">
          <span class="cd-rocker__thumb"></span>
        </button>
        <a class="cd-btn cd-btn--primary cd-nav__cta" href="/console/?auth=signup">
          <span>免費試用</span>
          <span class="cd-btn__arrow" aria-hidden="true">→</span>
        </a>
        <button class="cd-menu-btn" type="button" data-cd-menu-open aria-expanded="false" aria-controls="cdMenuOverlay">
          <span>選單</span>
          <span class="cd-menu-btn__bars" aria-hidden="true"><i></i><i></i></span>
        </button>
      </div>
    </div>
  </header>

  <div class="cd-menu-overlay" id="cdMenuOverlay" aria-hidden="true">
    <div class="cd-menu-overlay__top">
      <a class="cd-brand" href="/">CacheDeep</a>
      <button class="cd-menu-overlay__close" type="button" data-cd-menu-close>關閉</button>
    </div>
    <ul class="cd-menu-overlay__links">
      <li><a href="/">總覽</a></li>
      <li><a href="/docs/#models">模型</a></li>
      <li><a href="/pricing/">定價</a></li>
      <li><a href="/status/">狀態</a></li>
      <li><a href="/docs/">文件</a></li>
      <li><a href="/deepselect/">DeepSelect</a></li>
      <li><a href="/changelog/">更新日誌</a></li>
      <li><a href="/community/" aria-current="page">開發者社群</a></li>
      <li><a href="/console/?auth=signup">控制台</a></li>
    </ul>
    <div class="cd-menu-overlay__foot">
      <div class="cd-menu-overlay__controls">
        <button class="cd-rocker" type="button" role="switch" aria-checked="false" data-cd-theme-toggle aria-label="切換深淺色主題">
          <span class="cd-rocker__thumb"></span>
        </button>
      </div>
      <a class="cd-mono" href="mailto:CacheDeep@outlook.com" style="font-size:12px;color:var(--ink-3)">CacheDeep@outlook.com</a>
    </div>
  </div>

  <main id="main" class="cd-pub-wrap">
    ${bodyHtml}
  </main>

  <footer class="cd-pub-foot">
    <div class="cd-pub-foot__inner">
      <div>© 2026 CacheDeep · <a href="mailto:CacheDeep@outlook.com">CacheDeep@outlook.com</a></div>
      <div class="cd-foot-links">
        <a href="/">總覽</a>
        <a href="/pricing/">定價表</a>
        <a href="/status/">即時狀態</a>
        <a href="/docs/">快速開始</a>
        <a href="/changelog/">更新日誌</a>
        <a href="/community/">開發者社群</a>
        <a href="/community/rss.xml">RSS</a>
        <a href="/deepselect/">DeepSelect</a>
        <a href="/privacy/">隱私權</a>
        <a href="/terms/">條款</a>
      </div>
    </div>
  </footer>

  <script type="module" src="/volt/cd-next-shell.js?v=mobile-tap-01"></script>
</body>
</html>`;
}

/** Build dynamic sitemap XML for /community/ and indexable published/locked threads. */
export function buildCommunitySitemapXml(threads, { origin = DEFAULT_ORIGIN } = {}) {
  const latestMs = threads.reduce((m, t) => Math.max(m, Number(t.updated_at || t.last_activity_at || t.created_at || 0)), Date.now());
  const urls = [
    [
      "  <url>",
      `    <loc>${escapeXml(`${origin}/community/`)}</loc>`,
      `    <lastmod>${escapeXml(fmtIsoDate(latestMs))}</lastmod>`,
      "    <changefreq>daily</changefreq>",
      "    <priority>0.8</priority>",
      "  </url>",
    ].join("\n"),
    ...threads.map((t) =>
      [
        "  <url>",
        `    <loc>${escapeXml(`${origin}/community/t/${t.id}`)}</loc>`,
        `    <lastmod>${escapeXml(fmtIsoDate(Math.max(Number(t.updated_at || 0), Number(t.last_activity_at || 0), Number(t.created_at || 0))))}</lastmod>`,
        "    <changefreq>weekly</changefreq>",
        "    <priority>0.7</priority>",
        "  </url>",
      ].join("\n")
    ),
  ];

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
  ].join("\n");
}

/** Build RSS 2.0 XML for latest published/locked threads. */
export function buildCommunityRssXml(threads, { origin = DEFAULT_ORIGIN } = {}) {
  const latestMs = threads.reduce((m, t) => Math.max(m, Number(t.last_activity_at || t.updated_at || t.created_at || 0)), Date.now());
  const itemsXml = threads
    .map((t) => {
      const link = `${origin}/community/t/${t.id}`;
      const pubDate = new Date(Number(t.created_at || Date.now())).toUTCString();
      const desc = plainExcerpt(t.body_md, 400);
      return [
        "    <item>",
        `      <title>${escapeXml(t.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <category>${escapeXml(t.category_slug || "general")}</category>`,
        `      <author>${escapeXml(`@${t.author_handle}`)}</author>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <description>${escapeXml(desc)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>CacheDeep 開發者討論區</title>",
    `    <link>${escapeXml(`${origin}/community/`)}</link>`,
    `    <atom:link href="${escapeXml(`${origin}/community/rss.xml`)}" rel="self" type="application/rss+xml" />`,
    "    <description>分享 DeepSeek / Kimi API 實測數據、快取命中技巧、工具接入教學與功能許願。</description>",
    "    <language>zh-Hant</language>",
    `    <lastBuildDate>${escapeXml(new Date(latestMs).toUTCString())}</lastBuildDate>`,
    itemsXml,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

function sendHtml(req, res, status, html, cacheControl) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : html);
}

function sendXml(req, res, status, contentType, xml, cacheControl) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : xml);
}

const PIN_SVG =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.8 2.2l4 4-1.8 1.8-2.3-.7-2.6 2.6.5 2.4-1.4 1.4L4 11.5 1.8 13.7 2.3 14.2 4.5 12l-2.2-2.2 1.4-1.4 2.4.5 2.6-2.6-.7-2.3 1.8-1.8z"/></svg>';

const REPLY_SVG =
  '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v7.5H6.8L3.5 13.5V11h-1V3.5z"/></svg>';

const SEARCH_SVG =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>';

/**
 * Create public SSR handler for /community/, /community/t/:id, /sitemap-community.xml, /community/rss.xml.
 */
export function createCommunitySsr({ db: store, publicOrigin = DEFAULT_ORIGIN, assetVersion = DEFAULT_ASSET_V }) {
  const db = store.db;
  const origin = String(publicOrigin).replace(/\/$/, "");

  const getCategories = () =>
    db
      .prepare("SELECT slug, label_zh, label_hans, label_en, sort_order FROM forum_categories ORDER BY sort_order ASC")
      .all();

  const indexableThreads = (limit = 1000) =>
    db
      .prepare(
        `SELECT t.id, t.slug, t.category_slug, t.title, t.body_md, t.created_at, t.updated_at, t.last_activity_at,
                p.handle AS author_handle
         FROM forum_threads t
         JOIN forum_profiles p ON p.user_id = t.author_id
         WHERE t.status IN ('published', 'locked') AND LENGTH(TRIM(t.body_md)) >= ?
         ORDER BY t.pinned DESC, t.last_activity_at DESC, t.id DESC
         LIMIT ?`
      )
      .all(MIN_INDEXABLE_BODY_LEN, limit);

  function handleSsr(req, res, pathname, url) {
    const isListNoSlash = pathname === "/community";
    const isList = pathname === "/community/";
    const isSitemap = pathname === "/sitemap-community.xml";
    const isRss = pathname === "/community/rss.xml";
    const threadMatch = /^\/community\/t\/(\d+)(\/)?$/.exec(pathname);
    const isBadCommunityPath =
      !isListNoSlash && !isList && !isSitemap && !isRss && !threadMatch && pathname.startsWith("/community/");

    if (!isListNoSlash && !isList && !isSitemap && !isRss && !threadMatch && !isBadCommunityPath) {
      return false;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, {
        Allow: "GET, HEAD",
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end("Method Not Allowed");
      return true;
    }

    // Redirect /community -> /community/
    if (isListNoSlash) {
      const qs = url.search || "";
      res.writeHead(301, { Location: `/community/${qs}`, "Cache-Control": "public, max-age=3600" });
      res.end();
      return true;
    }

    // Dynamic XML sitemap
    if (isSitemap) {
      const xml = buildCommunitySitemapXml(indexableThreads(5000), { origin });
      sendXml(req, res, 200, "application/xml; charset=utf-8", xml, "public, max-age=300, s-maxage=300");
      return true;
    }

    // RSS 2.0 feed
    if (isRss) {
      const xml = buildCommunityRssXml(indexableThreads(30), { origin });
      sendXml(req, res, 200, "application/rss+xml; charset=utf-8", xml, "public, max-age=300, s-maxage=300");
      return true;
    }

    // Unknown /community/* subpath -> clean 404 HTML
    if (isBadCommunityPath) {
      const html = buildLayout({
        title: "找不到此頁面｜CacheDeep 開發者討論區",
        description: "找不到您要查看的討論區頁面。",
        canonical: `${origin}/community/`,
        robots: "noindex, nofollow",
        origin,
        assetVersion,
        bodyHtml: `<div class="cd-pub-empty"><h1>找不到此討論頁面</h1><p>網址可能已變更，或該內容已被隱藏或移除。</p><a class="cd-btn cd-btn--primary" href="/community/">返回討論區列表 →</a></div>`,
      });
      sendHtml(req, res, 404, html, "no-store");
      return true;
    }

    // Thread detail: /community/t/:id
    if (threadMatch) {
      const tid = Number(threadMatch[1]);
      if (threadMatch[2]) {
        res.writeHead(301, { Location: `/community/t/${tid}`, "Cache-Control": "public, max-age=3600" });
        res.end();
        return true;
      }
      const row = db
        .prepare(
          `SELECT t.*, p.public_id AS author_public_id, p.handle AS author_handle, p.badge AS author_badge
           FROM forum_threads t
           JOIN forum_profiles p ON p.user_id = t.author_id
           WHERE t.id = ? AND t.status IN ('published', 'locked')`
        )
        .get(tid);

      if (!row) {
        const html = buildLayout({
          title: "找不到此討論｜CacheDeep 開發者討論區",
          description: "此討論不存在或目前無法公開瀏覽。",
          canonical: `${origin}/community/`,
          robots: "noindex, nofollow",
          origin,
          assetVersion,
          bodyHtml: `<div class="cd-pub-empty"><h1>找不到此討論</h1><p>該討論不存在，或已進入審核與隱藏狀態。</p><a class="cd-btn cd-btn--primary" href="/community/">返回討論區列表 →</a></div>`,
        });
        sendHtml(req, res, 404, html, "no-store");
        return true;
      }

      const cats = getCategories();
      const catMap = new Map(cats.map((c) => [c.slug, c.label_zh]));
      const catLabel = catMap.get(row.category_slug) || row.category_slug;
      const tags = safeJson(row.tags_json, []);
      const bench = safeJson(row.bench_json, null);
      const posts = db
        .prepare(
          `SELECT fp.id, fp.parent_id, fp.body_md, fp.upvote_count, fp.is_helpful, fp.created_at, fp.updated_at,
                  p.handle AS author_handle, p.badge AS author_badge
           FROM forum_posts fp
           JOIN forum_profiles p ON p.user_id = fp.author_id
           WHERE fp.thread_id = ? AND fp.status = 'published'
           ORDER BY fp.created_at ASC
           LIMIT 300`
        )
        .all(tid);

      const canonical = `${origin}/community/t/${row.id}`;
      const excerpt = plainExcerpt(row.body_md, 155);
      const indexable = String(row.body_md || "").trim().length >= MIN_INDEXABLE_BODY_LEN;
      const robots = indexable ? "index, follow" : "noindex, follow";

      const jsonLd = {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "CacheDeep", item: `${origin}/` },
              { "@type": "ListItem", position: 2, name: "開發者討論區", item: `${origin}/community/` },
              { "@type": "ListItem", position: 3, name: row.title, item: canonical },
            ],
          },
          {
            "@type": "DiscussionForumPosting",
            "@id": canonical,
            url: canonical,
            mainEntityOfPage: canonical,
            headline: row.title,
            text: plainExcerpt(row.body_md, 2000),
            articleSection: catLabel,
            keywords: tags.length ? tags.join(", ") : undefined,
            datePublished: fmtIsoFull(row.created_at),
            dateModified: fmtIsoFull(Math.max(Number(row.updated_at || 0), Number(row.last_activity_at || 0), Number(row.created_at || 0))),
            author: {
              "@type": "Person",
              name: `@${row.author_handle}`,
            },
            interactionStatistic: [
              {
                "@type": "InteractionCounter",
                interactionType: "https://schema.org/LikeAction",
                userInteractionCount: Number(row.upvote_count || 0),
              },
              {
                "@type": "InteractionCounter",
                interactionType: "https://schema.org/CommentAction",
                userInteractionCount: posts.length,
              },
            ],
            ...(posts.length
              ? {
                  comment: posts.slice(0, 20).map((p) => ({
                    "@type": "Comment",
                    text: plainExcerpt(p.body_md, 600),
                    datePublished: fmtIsoFull(p.created_at),
                    author: { "@type": "Person", name: `@${p.author_handle}` },
                    upvoteCount: Number(p.upvote_count || 0),
                  })),
                }
              : {}),
          },
        ],
      };

      const postsHtml = posts.length
        ? posts
            .map((p) => {
              const accepted = row.accepted_post_id === p.id;
              const cls = [
                "cd-pub-post",
                accepted ? "is-accepted" : "",
                p.is_helpful ? "is-helpful" : "",
                p.parent_id ? "is-nested" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return `<article class="${cls}" id="reply-${p.id}">
                <div class="cd-pub-meta">
                  <span class="cd-author">@${escapeHtml(p.author_handle)}</span>
                  ${renderBadge(p.author_badge)}
                  ${accepted ? '<span class="cd-role cd-role--ok">✓ 已採納解答</span>' : ""}
                  ${p.is_helpful ? '<span class="cd-role cd-role--ok">★ 官方精選</span>' : ""}
                  <span class="cd-dot" aria-hidden="true">·</span>
                  <time datetime="${escapeHtml(fmtIsoFull(p.created_at))}">${escapeHtml(fmtUtc8(p.created_at))}</time>
                  <span class="cd-dot" aria-hidden="true">·</span>
                  <span class="cd-num">▲ ${Number(p.upvote_count || 0)}</span>
                </div>
                ${renderMarkdownHtml(p.body_md)}
              </article>`;
            })
            .join("\n")
        : `<p class="cd-pub-noreply">目前尚無回覆，登入控制台即可發表第一則補充或實測數據。</p>`;

      const tagsHtml = tags.length
        ? `<div class="cd-pub-tags">${tags
            .map((tg) => `<a class="cd-pub-tag" href="${escapeHtml(listHref({ tag: tg }))}">#${escapeHtml(tg)}</a>`)
            .join("")}</div>`
        : "";

      const bodyHtml = `
        <nav class="cd-pub-crumb" aria-label="麵包屑導覽">
          <a href="/">總覽</a>
          <span aria-hidden="true">/</span>
          <a href="/community/">討論區</a>
          <span aria-hidden="true">/</span>
          <a href="${escapeHtml(listHref({ category: row.category_slug }))}">${escapeHtml(catLabel)}</a>
        </nav>

        <article class="cd-pub-detail">
          <header class="cd-pub-detail__head">
            <div class="cd-pub-meta">
              ${row.pinned ? `<span class="cd-pin">${PIN_SVG}置頂</span>` : ""}
              ${row.status === "locked" ? '<span class="cd-role cd-role--muted">已鎖定</span>' : ""}
              <a class="cd-cat" href="${escapeHtml(listHref({ category: row.category_slug }))}">${escapeHtml(catLabel)}</a>
              <span class="cd-dot" aria-hidden="true">·</span>
              <span class="cd-author">@${escapeHtml(row.author_handle)}</span>
              ${renderBadge(row.author_badge)}
              <span class="cd-dot" aria-hidden="true">·</span>
              <time datetime="${escapeHtml(fmtIsoFull(row.created_at))}">${escapeHtml(fmtUtc8(row.created_at))}</time>
            </div>
            <h1 class="cd-pub-detail__title">${escapeHtml(row.title)}</h1>
            ${tagsHtml}
          </header>

          ${bench ? renderBenchHtml(bench) : ""}
          ${renderMarkdownHtml(row.body_md)}

          <div class="cd-pub-stats" aria-label="討論互動數據（唯讀）">
            <span class="cd-num">▲ ${Number(row.upvote_count || 0)} 讚</span>
            <span class="cd-dot" aria-hidden="true">·</span>
            <span class="cd-num">${posts.length} 則回覆</span>
          </div>

          <section class="cd-pub-cta" aria-label="參與討論">
            <div>
              <strong>唯讀瀏覽模式</strong>
              <p>未登入僅供瀏覽與搜尋；登入控制台帳號後即可按讚、收藏、發表回覆或分享你的實測數據。</p>
            </div>
            <a class="cd-btn cd-btn--primary" href="/console/#community/t/${row.id}">
              <span>${row.status === "locked" ? "前往控制台瀏覽" : "登入並參與討論"}</span>
              <span class="cd-btn__arrow" aria-hidden="true">→</span>
            </a>
          </section>

          <section class="cd-pub-replies" aria-labelledby="repliesHeading">
            <h2 id="repliesHeading" class="cd-pub-replies__title">${posts.length} 則回覆</h2>
            ${postsHtml}
          </section>
        </article>`;

      const html = buildLayout({
        title: `${row.title}｜CacheDeep 開發者討論區`,
        description: excerpt || row.title,
        canonical,
        robots,
        ogType: "article",
        jsonLd,
        bodyHtml,
        origin,
        assetVersion,
      });
      sendHtml(req, res, 200, html, "public, max-age=60, s-maxage=300");
      return true;
    }

    // List page: /community/
    const cats = getCategories();
    const catMap = new Map(cats.map((c) => [c.slug, c.label_zh]));
    const rawCategory = String(url.searchParams.get("category") || "all").trim().toLowerCase();
    const category = catMap.has(rawCategory) ? rawCategory : "all";
    const rawSort = String(url.searchParams.get("sort") || "active").trim();
    const sort = SORT_OPTIONS.some((o) => o.id === rawSort) ? rawSort : "active";
    const tag = cleanText(url.searchParams.get("tag") || "", 24).toLowerCase();
    const q = cleanText(url.searchParams.get("q") || "", 80);
    const page = Math.max(1, parseIntParam(url.searchParams.get("page"), 1));
    const offset = (page - 1) * PAGE_SIZE;

    const where = ["t.status IN ('published', 'locked')"];
    const args = [];
    if (category !== "all") {
      where.push("t.category_slug = ?");
      args.push(category);
    }
    if (tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(t.tags_json) WHERE LOWER(value) = ?)");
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
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const rows = db
      .prepare(
        `SELECT t.*, p.handle AS author_handle, p.badge AS author_badge
         FROM forum_threads t
         JOIN forum_profiles p ON p.user_id = t.author_id
         WHERE ${wSql}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...args, PAGE_SIZE, offset);

    const hasFilter = category !== "all" || sort !== "active" || Boolean(tag) || Boolean(q);
    const canonical = hasFilter
      ? `${origin}/community/`
      : page > 1
        ? `${origin}/community/?page=${page}`
        : `${origin}/community/`;
    const robots = hasFilter ? "noindex, follow" : "index, follow";
    const listTitle =
      category !== "all"
        ? `${catMap.get(category)}｜CacheDeep 開發者討論區`
        : q
          ? `搜尋「${q}」｜CacheDeep 開發者討論區`
          : "開發者討論區｜CacheDeep — DeepSeek 與 Kimi API 實測、接入技巧與快取命中交流";
    const listDesc =
      "CacheDeep 開發者討論區（公開唯讀瀏覽）：交流 deepseek-v4.1-flash 與 kimi-k3.2-flash 接入教學、真實延遲與快取命中 $0 實測及功能許願。";

    const jsonLd = hasFilter
      ? null
      : {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "CacheDeep", item: `${origin}/` },
                { "@type": "ListItem", position: 2, name: "開發者討論區", item: `${origin}/community/` },
              ],
            },
            {
              "@type": "CollectionPage",
              name: "CacheDeep 開發者討論區",
              url: canonical,
              description: listDesc,
              mainEntity: {
                "@type": "ItemList",
                itemListElement: rows.map((r, idx) => ({
                  "@type": "ListItem",
                  position: offset + idx + 1,
                  name: r.title,
                  url: `${origin}/community/t/${r.id}`,
                })),
              },
            },
          ],
        };

    const catNavHtml = [{ slug: "all", label_zh: "全部討論" }, ...cats]
      .map((c) => {
        const active = category === c.slug;
        return `<a class="cd-pub-navitem${active ? " is-on" : ""}" href="${escapeHtml(listHref({ category: c.slug, sort }))}"${active ? ' aria-current="page"' : ""}>${escapeHtml(c.label_zh)}</a>`;
      })
      .join("");

    const sortLinksHtml = SORT_OPTIONS.map((opt) => {
      const active = sort === opt.id;
      return `<a class="cd-pub-sortlink${active ? " is-on" : ""}" href="${escapeHtml(listHref({ category, sort: opt.id, tag, q }))}"${active ? ' aria-current="page"' : ""}>${escapeHtml(opt.label)}</a>`;
    }).join("");

    const rowsHtml = rows.length
      ? rows
          .map((t) => {
            const tags = safeJson(t.tags_json, []);
            const bench = safeJson(t.bench_json, null);
            const tTags = tags
              .slice(0, 3)
              .map((tg) => `<a class="cd-pub-tag" href="${escapeHtml(listHref({ tag: tg }))}">#${escapeHtml(tg)}</a>`)
              .join("");
            const catLbl = catMap.get(t.category_slug) || t.category_slug;
            return `<article class="cd-pub-row">
              <div class="cd-pub-vote" aria-label="${Number(t.upvote_count || 0)} 讚">
                <span aria-hidden="true">▲</span>
                <span>${Number(t.upvote_count || 0)}</span>
              </div>
              <div class="cd-pub-row__body">
                <div class="cd-pub-titleline">
                  ${t.pinned ? `<span class="cd-pin">${PIN_SVG}置頂</span>` : ""}
                  <a class="cd-pub-row__title" href="/community/t/${t.id}">${escapeHtml(t.title)}</a>
                </div>
                <p class="cd-pub-row__excerpt">${escapeHtml(plainExcerpt(t.body_md, 160))}</p>
                <div class="cd-pub-meta">
                  <span class="cd-author">@${escapeHtml(t.author_handle)}</span>
                  ${renderBadge(t.author_badge)}
                  <span class="cd-dot" aria-hidden="true">·</span>
                  <a class="cd-cat" href="${escapeHtml(listHref({ category: t.category_slug }))}">${escapeHtml(catLbl)}</a>
                  <span class="cd-dot" aria-hidden="true">·</span>
                  <time datetime="${escapeHtml(fmtIsoFull(t.last_activity_at || t.created_at))}">${escapeHtml(fmtIsoDate(t.last_activity_at || t.created_at))}</time>
                  ${renderBenchMini(bench)}
                  ${t.accepted_post_id ? '<span class="cd-dot" aria-hidden="true">·</span><span class="cd-role cd-role--ok">✓ 已採納解答</span>' : ""}
                  ${t.status === "locked" ? '<span class="cd-dot" aria-hidden="true">·</span><span class="cd-role cd-role--muted">已鎖定</span>' : ""}
                  ${tTags ? `<span class="cd-pub-tags">${tTags}</span>` : ""}
                </div>
              </div>
              <a class="cd-pub-replies__count${Number(t.reply_count || 0) > 0 ? " has-replies" : ""}" href="/community/t/${t.id}#repliesHeading" aria-label="${Number(t.reply_count || 0)} 則回覆">
                ${REPLY_SVG}
                <span>${Number(t.reply_count || 0)}</span>
              </a>
            </article>`;
          })
          .join("\n")
      : `<div class="cd-pub-empty"><h2>${q || tag ? "找不到符合的討論" : "目前尚無討論"}</h2><p>${q || tag ? "請嘗試其他關鍵字或清除篩選條件。" : "歡迎登入控制台，成為第一位分享實測數據或接入技巧的開發者。"}</p><a class="cd-btn cd-btn--ghost" href="/community/">顯示全部討論</a></div>`;

    const pagerHtml =
      totalPages > 1
        ? `<nav class="cd-pub-pager" aria-label="分頁">
            ${page > 1 ? `<a class="cd-btn cd-btn--ghost cd-btn--sm" href="${escapeHtml(listHref({ category, sort, tag, q, page: page - 1 }))}">← 上一頁</a>` : '<span aria-hidden="true"></span>'}
            <span class="cd-num cd-pub-pager__meta">第 ${page} / ${totalPages} 頁</span>
            ${page < totalPages ? `<a class="cd-btn cd-btn--ghost cd-btn--sm" href="${escapeHtml(listHref({ category, sort, tag, q, page: page + 1 }))}">下一頁 →</a>` : '<span aria-hidden="true"></span>'}
          </nav>`
        : "";

    const bodyHtml = `
      <header class="cd-pub-head">
        <div class="cd-pub-head__left">
          <h1>開發者討論區</h1>
          <p class="cd-pub-lead">分享實測數據、接入技巧與功能許願；禁止廣告、詐騙與外洩金鑰。</p>
        </div>
        <div class="cd-pub-head__actions">
          <a class="cd-btn cd-btn--ghost" href="/community/rss.xml">RSS</a>
          <a class="cd-btn cd-btn--primary" href="/console/#community">
            <span>登入發表討論</span>
            <span class="cd-btn__arrow" aria-hidden="true">→</span>
          </a>
        </div>
      </header>

      <p class="cd-pub-guestline">目前為公開唯讀瀏覽模式（無須登入即可閱讀與搜尋）；發文、回覆、按讚與收藏請前往控制台。</p>

      <div class="cd-pub-layout">
        <aside class="cd-pub-rail" aria-label="討論分類">
          <nav class="cd-pub-navgroup" aria-label="分類篩選">
            <div class="cd-pub-navlabel">分類</div>
            ${catNavHtml}
          </nav>
        </aside>

        <section class="cd-pub-feed" aria-label="討論列表">
          <div class="cd-pub-bar">
            <form class="cd-pub-search" method="get" action="/community/" role="search">
              ${category !== "all" ? `<input type="hidden" name="category" value="${escapeHtml(category)}" />` : ""}
              ${sort !== "active" ? `<input type="hidden" name="sort" value="${escapeHtml(sort)}" />` : ""}
              <span class="cd-pub-search__icon" aria-hidden="true">${SEARCH_SVG}</span>
              <input type="search" name="q" value="${escapeHtml(q)}" placeholder="搜尋討論…" aria-label="搜尋討論" />
              <button type="submit" class="cd-pub-search__btn">搜尋</button>
            </form>
            <div class="cd-pub-bar__right">
              <span class="cd-pub-total cd-num">${total} 則討論</span>
              <nav class="cd-pub-sorts" aria-label="排序方式">${sortLinksHtml}</nav>
            </div>
          </div>

          ${
            tag
              ? `<div class="cd-pub-activefilter"><span>標籤：#${escapeHtml(tag)}</span><a href="${escapeHtml(listHref({ category, sort, q }))}">清除標籤</a></div>`
              : ""
          }

          <div class="cd-pub-list">
            ${rowsHtml}
          </div>
          ${pagerHtml}
        </section>
      </div>`;

    const html = buildLayout({
      title: listTitle,
      description: listDesc,
      canonical,
      robots,
      ogType: "website",
      jsonLd,
      bodyHtml,
      origin,
      assetVersion,
    });
    sendHtml(req, res, 200, html, hasFilter ? "public, max-age=30, s-maxage=60" : "public, max-age=60, s-maxage=300");
    return true;
  }

  return { handleSsr };
}
