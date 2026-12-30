/**
 * Pure content validation, privacy/secret-leak blocking, anti-spam link filtering,
 * declarative chart_json allowlist validation, and XML/JSON escaping.
 * Zero external dependencies.
 */
import { createHash } from "node:crypto";

const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const RESERVED_HANDLES = new Set([
  "admin",
  "administrator",
  "official",
  "cachedeep",
  "support",
  "system",
  "root",
  "moderator",
  "mod",
  "staff",
  "security",
  "billing",
  "helpdesk",
  "noreply",
  "opendesign",
]);

const HANDLE_ALLOWED_RE = /^[A-Za-z0-9_\-\u4e00-\u9fff]{3,24}$/;
const HANDLE_FORBIDDEN_SUBSTR = /@|sk-|nap_|cdmcp_|cd_uid|bearer|opendesign|amr-link/i;

const SECRET_PATTERNS = [
  { kind: "api_key_sk", re: /\bsk-[A-Za-z0-9_-]{16,}\b/i },
  { kind: "bearer_token", re: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i },
  { kind: "newapi_token", re: /\bnap_[A-Za-z0-9_-]{16,}\b/i },
  { kind: "mcp_token", re: /\bcdmcp_[A-Za-z0-9_-]{16,}\b/i },
  { kind: "stripe_key", re: /\b(?:rk|pk|sk)_(?:live|test)_[A-Za-z0-9]{16,}\b/i },
  { kind: "webhook_secret", re: /\bwhsec_[A-Za-z0-9_-]{16,}\b/i },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { kind: "email_address", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ },
];

const URL_RE = /https?:\/\/[^\s<>()[\]"'`]+/gi;
const REFERRAL_QUERY_RE = /(?:[?&](?:ref|aff|aff_code|invite|invite_code|referral|promo)=)/i;
const PUBLIC_MODEL_ENUM = new Set(["deepseek-v4.1-flash", "kimi-k3.2-flash", "other"]);
const WINDOW_ENUM = new Set(["peak", "off_peak", "flat", "mixed", ""]);
const CHART_TYPES = new Set(["bar_compare", "horizontal_metric", "range_table"]);
const CHART_DIRS = new Set(["lower_better", "higher_better", "neutral"]);
const CHART_TONES = new Set(["accent", "muted", "ok", "warn", "ink"]);
const CHANGELOG_CATEGORIES = new Set(["models", "pricing", "features", "reliability", "fixes"]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,79}$/;
const TAG_RE = /^[a-z0-9\u4e00-\u9fff_-]{1,20}$/;

/** Strip zero-width, bidi overrides, and non-newline ASCII control chars. */
export function stripInvisible(raw) {
  return String(raw ?? "")
    .replace(INVISIBLE_RE, "")
    .replace(CTRL_RE, "")
    .replace(/\r\n/g, "\n");
}

/** Trim and cap plain text after stripping invisible chars. */
export function cleanText(raw, maxLen = 500) {
  return stripInvisible(raw).trim().slice(0, maxLen);
}

/** Safe URL matching lib/site-config.js: https:// or single-slash same-site path. */
export function safeLink(raw) {
  const link = stripInvisible(raw).trim();
  if (!link || link.length > 500) return "";
  if (/[\s\\]/.test(link)) return "";
  if (/^https:\/\/[^/\\]/i.test(link)) {
    try {
      const u = new URL(link);
      return u.protocol === "https:" ? u.toString() : "";
    } catch {
      return "";
    }
  }
  if (/^\/(?![/\\])/.test(link)) return link;
  return "";
}

/** Validate pseudonymous public handle. */
export function validateHandle(raw) {
  const handle = stripInvisible(raw).trim();
  if (!HANDLE_ALLOWED_RE.test(handle)) {
    return { ok: false, error: "handle_format", message: "暱稱需為 3–24 個中文字、英數字、_ 或 -" };
  }
  if (HANDLE_FORBIDDEN_SUBSTR.test(handle)) {
    return { ok: false, error: "handle_forbidden", message: "暱稱不可包含電郵符號、金鑰前綴或保留字眼" };
  }
  if (RESERVED_HANDLES.has(handle.toLowerCase())) {
    return { ok: false, error: "handle_reserved", message: "此暱稱為系統保留名稱，請換一個" };
  }
  return { ok: true, handle };
}

/** Build URL-friendly slug from text (falls back cleanly for CJK-only titles). */
export function makeSlug(raw, fallback = "post") {
  const s = stripInvisible(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s.length >= 2 ? s : fallback;
}

export function validateSlug(raw) {
  const slug = stripInvisible(raw).trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return { ok: false, error: "invalid_slug", message: "slug 需為 3–80 個小寫英數字與連字號" };
  }
  return { ok: true, slug };
}

export function validateCategory(raw) {
  const c = String(raw || "").trim().toLowerCase();
  return CHANGELOG_CATEGORIES.has(c) ? c : "";
}

export function validateTags(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const tag = stripInvisible(item).trim().toLowerCase();
    if (!tag || !TAG_RE.test(tag) || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 3) break;
  }
  return out;
}

/** Detect leaked API keys, bearer tokens, secrets, or raw emails. */
export function detectSecretLeak(text) {
  const s = stripInvisible(text);
  const kinds = [];
  for (const p of SECRET_PATTERNS) {
    if (p.re.test(s)) kinds.push(p.kind);
  }
  return { blocked: kinds.length > 0, kinds };
}

export function extractUrls(text) {
  const matches = stripInvisible(text).match(URL_RE) || [];
  return matches.map((u) => u.replace(/[.,;:!?)'"]+$/, ""));
}

function hostMatchesList(host, list) {
  const h = host.toLowerCase();
  return (list || []).some((entry) => {
    const d = String(entry || "").trim().toLowerCase();
    if (!d) return false;
    return h === d || h.endsWith(`.${d}`);
  });
}

/**
 * Evaluate spam terms, blocked/shortener domains, referral queries, and link counts.
 * Returns { action: 'allow'|'pending_review', reasons: string[] }.
 */
export function analyzeSpamAndLinks(text, settings = {}, { trusted = false } = {}) {
  const clean = stripInvisible(text);
  const lower = clean.toLowerCase();
  const reasons = [];

  for (const term of settings.spam_terms || []) {
    const t = String(term || "").trim().toLowerCase();
    if (t && lower.includes(t)) {
      reasons.push(`spam_term:${t}`);
      break;
    }
  }

  const urls = extractUrls(clean);
  let nonAllowlistedCount = 0;

  for (const raw of urls) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      reasons.push("malformed_url");
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      reasons.push("non_http_url");
      continue;
    }
    const host = u.hostname.toLowerCase();
    if (hostMatchesList(host, settings.domain_blocklist)) {
      reasons.push(`blocked_domain:${host}`);
      continue;
    }
    if (REFERRAL_QUERY_RE.test(u.search)) {
      reasons.push("referral_link");
    }
    if (!hostMatchesList(host, settings.link_allowlist)) {
      nonAllowlistedCount += 1;
    }
  }

  if (!trusted && nonAllowlistedCount >= 2) {
    reasons.push("too_many_untrusted_links");
  } else if (trusted && nonAllowlistedCount >= 6) {
    reasons.push("excessive_links");
  }

  return {
    action: reasons.length > 0 ? "pending_review" : "allow",
    reasons,
    urlCount: urls.length,
    nonAllowlistedCount,
  };
}

/** Hash normalized text for duplicate-post flood detection. */
export function hashContent(text) {
  const normalized = stripInvisible(text).toLowerCase().replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

/** Validate optional structured benchmark card for forum threads. */
export function validateBenchJson(raw) {
  if (raw == null || raw === "") return { ok: true, value: null };
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: "invalid_bench_json", message: "基準測試資料 JSON 格式錯誤" };
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: "invalid_bench_json", message: "基準測試資料須為物件" };
  }
  const model = String(obj.model || "").trim();
  if (!PUBLIC_MODEL_ENUM.has(model)) {
    return { ok: false, error: "invalid_bench_model", message: "模型須為公開名稱 deepseek-v4.1-flash、kimi-k3.2-flash 或 other" };
  }
  const numInRange = (v, min, max, required = false) => {
    if (v == null || v === "") return required ? NaN : null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) return NaN;
    return Math.round(n * 100) / 100;
  };
  const ttft_ms = numInRange(obj.ttft_ms, 1, 300000);
  const tps = numInRange(obj.tps, 0.1, 2000);
  const cache_hit_pct = numInRange(obj.cache_hit_pct, 0, 100);
  const input_tokens = numInRange(obj.input_tokens, 0, 10000000);
  const output_tokens = numInRange(obj.output_tokens, 0, 1000000);
  if ([ttft_ms, tps, cache_hit_pct, input_tokens, output_tokens].some((n) => Number.isNaN(n))) {
    return { ok: false, error: "invalid_bench_metric", message: "基準測試數值超出合理範圍" };
  }
  const windowVal = String(obj.window || "").trim();
  if (!WINDOW_ENUM.has(windowVal)) {
    return { ok: false, error: "invalid_bench_window", message: "時段欄位無效" };
  }
  const out = {
    model,
    tool: cleanText(obj.tool, 40),
    window: windowVal,
    ...(ttft_ms != null ? { ttft_ms } : {}),
    ...(tps != null ? { tps } : {}),
    ...(cache_hit_pct != null ? { cache_hit_pct } : {}),
    ...(input_tokens != null ? { input_tokens: Math.round(input_tokens) } : {}),
    ...(output_tokens != null ? { output_tokens: Math.round(output_tokens) } : {}),
    notes: cleanText(obj.notes, 120),
  };
  return { ok: true, value: out };
}

/** Validate changelog highlights chips (max 6). */
export function validateHighlights(raw) {
  if (raw == null || raw === "") return { ok: true, value: [] };
  let arr = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      return { ok: false, error: "invalid_highlights", message: "重點標籤 JSON 格式錯誤" };
    }
  }
  if (!Array.isArray(arr) || arr.length > 6) {
    return { ok: false, error: "invalid_highlights", message: "重點標籤最多 6 項" };
  }
  const out = [];
  for (const item of arr) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "invalid_highlights", message: "重點標籤項目須為物件" };
    }
    const label = cleanText(item.label, 32);
    const value = cleanText(item.value, 32);
    const tone = CHART_TONES.has(String(item.tone || "ink")) ? String(item.tone || "ink") : "ink";
    if (!label || !value) {
      return { ok: false, error: "invalid_highlights", message: "每個重點標籤都需要 label 與 value" };
    }
    out.push({ label, value, tone });
  }
  return { ok: true, value: out };
}

function assertOnlyKeys(obj, allowed, errCode) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      return { ok: false, error: errCode, message: `不允許的欄位：${k}` };
    }
  }
  return null;
}

const CHART_TOP_KEYS = new Set([
  "schema",
  "type",
  "title_zh",
  "title_hans",
  "title_en",
  "unit",
  "direction",
  "series",
  "items",
  "footnote_zh",
  "footnote_hans",
  "footnote_en",
]);
const SERIES_KEYS = new Set(["key", "label_zh", "label_hans", "label_en", "tone"]);
const ITEM_KEYS = new Set(["label_zh", "label_hans", "label_en", "values", "note"]);
const SERIES_KEY_RE = /^[a-z0-9_]{1,24}$/;

/**
 * Strict allowlist validator for declarative changelog chart_json.
 * Zero HTML / JS / SVG strings allowed. Max 8 KB serialized.
 */
export function validateChartJson(raw) {
  if (raw == null || raw === "") return { ok: true, value: null };
  let obj = raw;
  if (typeof raw === "string") {
    if (Buffer.byteLength(raw, "utf8") > 8192) {
      return { ok: false, error: "chart_too_large", message: "圖表 JSON 不可超過 8 KB" };
    }
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: "invalid_chart_json", message: "圖表 JSON 格式錯誤" };
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: "invalid_chart_json", message: "圖表資料須為物件" };
  }
  if (Buffer.byteLength(JSON.stringify(obj), "utf8") > 8192) {
    return { ok: false, error: "chart_too_large", message: "圖表 JSON 不可超過 8 KB" };
  }
  const badTop = assertOnlyKeys(obj, CHART_TOP_KEYS, "chart_unknown_key");
  if (badTop) return badTop;

  if (obj.schema !== 1) {
    return { ok: false, error: "chart_schema", message: "圖表 schema 必須為 1" };
  }
  if (!CHART_TYPES.has(obj.type)) {
    return { ok: false, error: "chart_type", message: "圖表類型僅支援 bar_compare、horizontal_metric 或 range_table" };
  }
  const direction = obj.direction ?? "neutral";
  if (!CHART_DIRS.has(direction)) {
    return { ok: false, error: "chart_direction", message: "direction 無效" };
  }
  const unit = cleanText(obj.unit, 16);
  const title_zh = cleanText(obj.title_zh, 80);
  if (!title_zh) {
    return { ok: false, error: "chart_title", message: "請填寫圖表中文標題 title_zh" };
  }

  if (!Array.isArray(obj.series) || obj.series.length < 1 || obj.series.length > 4) {
    return { ok: false, error: "chart_series", message: "series 需為 1–4 組" };
  }
  const seriesKeys = new Set();
  const series = [];
  for (const s of obj.series) {
    if (!s || typeof s !== "object" || Array.isArray(s)) {
      return { ok: false, error: "chart_series", message: "series 項目須為物件" };
    }
    const badS = assertOnlyKeys(s, SERIES_KEYS, "chart_unknown_key");
    if (badS) return badS;
    const key = String(s.key || "").trim();
    if (!SERIES_KEY_RE.test(key) || seriesKeys.has(key)) {
      return { ok: false, error: "chart_series_key", message: `無效或重複的 series.key：${key}` };
    }
    const tone = s.tone ?? "accent";
    if (!CHART_TONES.has(tone)) {
      return { ok: false, error: "chart_tone", message: `無效的 tone：${tone}` };
    }
    const label_zh = cleanText(s.label_zh, 40);
    if (!label_zh) {
      return { ok: false, error: "chart_series_label", message: `series ${key} 缺少 label_zh` };
    }
    seriesKeys.add(key);
    series.push({
      key,
      label_zh,
      label_hans: cleanText(s.label_hans, 40),
      label_en: cleanText(s.label_en, 40),
      tone,
    });
  }

  if (!Array.isArray(obj.items) || obj.items.length < 1 || obj.items.length > 12) {
    return { ok: false, error: "chart_items", message: "items 需為 1–12 列" };
  }
  const items = [];
  for (const item of obj.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "chart_items", message: "items 項目須為物件" };
    }
    const badI = assertOnlyKeys(item, ITEM_KEYS, "chart_unknown_key");
    if (badI) return badI;
    const label_zh = cleanText(item.label_zh, 48);
    if (!label_zh) {
      return { ok: false, error: "chart_item_label", message: "每個 item 都需要 label_zh" };
    }
    if (!item.values || typeof item.values !== "object" || Array.isArray(item.values)) {
      return { ok: false, error: "chart_values", message: `item ${label_zh} 缺少 values 物件` };
    }
    const values = {};
    for (const [k, v] of Object.entries(item.values)) {
      if (!seriesKeys.has(k)) {
        return { ok: false, error: "chart_value_key", message: `values 包含未定義的 key：${k}` };
      }
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) {
        return { ok: false, error: "chart_value_num", message: `values.${k} 須為 0–1e9 的有限數值` };
      }
      values[k] = v;
    }
    if (Object.keys(values).length === 0) {
      return { ok: false, error: "chart_values_empty", message: `item ${label_zh} 至少需有一個數值` };
    }
    items.push({
      label_zh,
      label_hans: cleanText(item.label_hans, 48),
      label_en: cleanText(item.label_en, 48),
      values,
      ...(item.note ? { note: cleanText(item.note, 64) } : {}),
    });
  }

  return {
    ok: true,
    value: {
      schema: 1,
      type: obj.type,
      title_zh,
      title_hans: cleanText(obj.title_hans, 80),
      title_en: cleanText(obj.title_en, 80),
      unit,
      direction,
      series,
      items,
      footnote_zh: cleanText(obj.footnote_zh, 160),
      footnote_hans: cleanText(obj.footnote_hans, 160),
      footnote_en: cleanText(obj.footnote_en, 160),
    },
  };
}

/** Strict XML 1.0 entity escaper for RSS 2.0 generation. */
export function escapeXml(raw) {
  return stripInvisible(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Strip Markdown syntax into safe plain text for RSS/JSON Feed summaries. */
export function stripMarkdownToText(md, maxLen = 4000) {
  return stripInvisible(md)
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z0-9_-]*/gi, "").trim())
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .trim()
    .slice(0, maxLen);
}

/** Verify same-origin on browser state-changing requests (allows non-browser requests without Origin). */
export function sameOriginOk(req) {
  const origin = req?.headers?.origin;
  if (!origin) return true;
  const host = req?.headers?.host;
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
}

export { CHANGELOG_CATEGORIES };
