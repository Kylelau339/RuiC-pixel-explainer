/**
 * Admin global usage board — consume logs enriched with username/email.
 * Admin-only (role ≥ 10 via pay admin gate). Never expose on customer console.
 * Pure mappers stay free of newapi imports so offline smoke can load this file.
 */

const QUOTA_PER_USD = 500000;
/** 1 Deep = 0.1 USD ledger → 50_000 quota points. */
const QUOTA_PER_DEEP = QUOTA_PER_USD * 0.1;
const RANGE_HOURS = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };
const FLASH_MODEL = "deepseek-v4.1-flash";
const ECO_MODEL = "deepseek-v4.1-flash-eco";
const KIMI_MODEL = "kimi-k3.2-flash";
const KIMI_UPSTREAM_MODEL = "kimi-k3.2-flash-eco";
const KIMI_LIST_HIT_USD_PER_1M = 0.003;
/** Sell cache-hit list rate USD / 1M (standard half off-peak). */
const LIST_HIT_USD_PER_1M = 0.0015;

async function newapi() {
  return import("./newapi.js");
}

function parseRange(raw) {
  const key = String(raw || "24h").toLowerCase();
  if (RANGE_HOURS[key]) return key;
  if (key === "day" || key === "1d") return "24h";
  if (key === "week") return "7d";
  return "24h";
}

function rangeWindow(rangeRaw) {
  const range = parseRange(rangeRaw);
  const end = Math.floor(Date.now() / 1000);
  const start = end - RANGE_HOURS[range] * 3600;
  return { range, start, end };
}

function parseOther(log) {
  let other = log?.other;
  if (typeof other === "string") {
    try {
      other = JSON.parse(other || "{}");
    } catch {
      other = {};
    }
  }
  return other && typeof other === "object" ? other : {};
}

function modelBucket(modelName, other = {}) {
  const m = String(other.admin_info?.cd_requested_model || other.response_model?.requested_model || modelName || "");
  if (
    m === KIMI_MODEL ||
    m === KIMI_UPSTREAM_MODEL ||
    other.admin_info?.cd_upstream_model === KIMI_UPSTREAM_MODEL ||
    other.upstream_model_name === KIMI_UPSTREAM_MODEL
  ) {
    return "kimi";
  }
  if (m === ECO_MODEL || m.endsWith("-eco")) return "eco";
  if (m === FLASH_MODEL || m.includes("flash")) return "flash";
  return "other";
}

function hitQuotaFromOther(other, cacheTokens) {
  const t = Math.max(0, Number(cacheTokens) || 0);
  if (!(t > 0) || !other || typeof other !== "object") return 0;
  const cacheRatio = Number(other.cache_ratio);
  const modelRatio = Number(other.model_ratio);
  const groupRatio = Number(
    other.user_group_ratio > 0 ? other.user_group_ratio : other.group_ratio
  );
  if (
    !Number.isFinite(cacheRatio) ||
    !Number.isFinite(modelRatio) ||
    !Number.isFinite(groupRatio) ||
    cacheRatio === 0
  ) {
    return 0;
  }
  return Math.max(0, Math.round(t * cacheRatio * modelRatio * groupRatio));
}

/**
 * One New API consume page (type=2). Optional username filter.
 */
export async function fetchConsumeLogPage({
  startTimestamp,
  endTimestamp,
  username,
  page = 1,
  pageSize = 100,
} = {}) {
  const { hasNewApiAdmin, newApiAdminFetch } = await newapi();
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token", items: [], total: 0 };
  }
  try {
    const data = await newApiAdminFetch("/api/log/", {
      query: {
        type: 2,
        username: username || undefined,
        start_timestamp: startTimestamp || undefined,
        end_timestamp: endTimestamp || undefined,
        p: page,
        page_size: pageSize,
      },
    });
    const raw = data?.data;
    const items = Array.isArray(raw?.items)
      ? raw.items
      : Array.isArray(raw)
        ? raw
        : [];
    return {
      ok: true,
      items,
      total: Number(raw?.total ?? items.length),
      page: Number(raw?.page ?? page),
      page_size: Number(raw?.page_size ?? pageSize),
    };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "log_fetch_failed",
      items: [],
      total: 0,
      page,
      page_size: pageSize,
    };
  }
}

/** Map consume row → Admin board line (no secrets). */
export function mapAdminUsageRow(log, userMap = new Map()) {
  if (!log || typeof log !== "object") return null;
  const other = parseOther(log);
  const prompt = Number(log.prompt_tokens || 0);
  const completion = Number(log.completion_tokens || 0);
  const cacheTokens = Math.max(0, Number(other.cache_tokens || 0));
  const isHit = cacheTokens > 0;
  const cacheRatio = Number(other.cache_ratio);
  const modelRatio = Number(other.model_ratio);
  const groupRatio = Number(
    other.user_group_ratio > 0 ? other.user_group_ratio : other.group_ratio
  );
  // Only treat billed hit as known when New API ratios are present.
  // Missing ratios must not fall back to list rate as if it were billed.
  const ratiosKnown =
    Number.isFinite(cacheRatio) &&
    Number.isFinite(modelRatio) &&
    Number.isFinite(groupRatio);
  const route = modelBucket(log.model_name, other);
  const listHitRate = route === "kimi" ? KIMI_LIST_HIT_USD_PER_1M : LIST_HIT_USD_PER_1M;
  const listHitUsd = isHit ? (cacheTokens / 1e6) * listHitRate : 0;
  const listHitDeep = listHitUsd / 0.1;
  const billedHitQuota = isHit ? hitQuotaFromOther(other, cacheTokens) : 0;
  const cacheHitDeep = !isHit
    ? 0
    : ratiosKnown
      ? billedHitQuota / QUOTA_PER_DEEP
      : null;
  const quota = Number(log.quota || 0);
  const deep = quota / QUOTA_PER_DEEP;
  const whenSec = Number(log.created_at || 0);
  const whenMs = whenSec > 1e12 ? whenSec : whenSec * 1000;
  const useTime = Number(log.use_time || 0);
  const latencyMs =
    useTime > 0 && useTime < 1000 ? Math.round(useTime * 1000) : Math.round(useTime);
  const userId = log.user_id != null ? Number(log.user_id) : null;
  const fromMap = userId != null ? userMap.get(userId) : null;
  const username =
    String(fromMap?.username || log.username || "").trim() || null;
  const email = String(fromMap?.email || "").trim() || null;

  return {
    id: log.id,
    when: whenMs ? new Date(whenMs).toISOString() : null,
    model: log.model_name || FLASH_MODEL,
    route,
    tokens: prompt + completion,
    prompt_tokens: prompt,
    completion_tokens: completion,
    cache_tokens: cacheTokens,
    cache: isHit ? "hit" : "miss",
    deep: Math.round(deep * 1e6) / 1e6,
    cache_hit_deep:
      cacheHitDeep == null ? null : Math.round(cacheHitDeep * 1e6) / 1e6,
    list_hit_deep: Math.round(listHitDeep * 1e6) / 1e6,
    free_card: isHit && ratiosKnown && (cacheRatio === 0 || billedHitQuota === 0),
    latency_s: useTime > 0 && useTime < 1000 ? useTime : useTime / 1000,
    latency_ms: latencyMs,
    token_name: log.token_name || "",
    user: {
      id: userId,
      username,
      email,
    },
  };
}

/**
 * Resolve emails for unique user ids (best-effort; never fails the board).
 * @param {Iterable<number|string>} userIds
 */
export async function enrichUsersById(userIds) {
  const map = new Map();
  const ids = [...new Set([...userIds].map((x) => Number(x)).filter((n) => n > 0))];
  if (!ids.length) return map;
  let getUserById;
  try {
    ({ getUserById } = await newapi());
  } catch {
    return map;
  }
  const concurrency = 6;
  for (let i = 0; i < ids.length; i += concurrency) {
    const chunk = ids.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (id) => {
        try {
          const user = await getUserById(id);
          if (user) {
            map.set(id, {
              id: Number(user.id) || id,
              username: String(user.username || "").trim() || null,
              email: String(user.email || "").trim() || null,
            });
          }
        } catch {
          /* skip */
        }
      })
    );
  }
  return map;
}

/**
 * Build Admin payload for GET /api/pay/admin/usage
 */
export async function buildAdminUsageBoard({
  rangeRaw = "24h",
  username = "",
  page = 1,
  pageSize = 100,
} = {}) {
  const { hasNewApiAdmin } = await newapi();
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token", status: 503 };
  }

  const window = rangeWindow(rangeRaw);
  const q = String(username || "").trim();
  const p = Math.max(1, Number(page) || 1);
  const size = Math.min(100, Math.max(1, Number(pageSize) || 100));

  const logs = await fetchConsumeLogPage({
    startTimestamp: window.start,
    endTimestamp: window.end,
    username: q || undefined,
    page: p,
    pageSize: size,
  });

  if (!logs.ok) {
    return {
      ok: false,
      error: logs.error || "log_fetch_failed",
      status: 502,
      range: window.range,
      rows: [],
      total: 0,
      page: p,
      page_size: size,
    };
  }

  const userMap = await enrichUsersById(
    (logs.items || []).map((row) => row.user_id)
  );

  const rows = (logs.items || [])
    .map((row) => mapAdminUsageRow(row, userMap))
    .filter(Boolean);

  return {
    ok: true,
    range: window.range,
    start: window.start,
    end: window.end,
    customer_visible: false,
    label: "全站用量 · 含用戶",
    filter: { username: q || null },
    page: logs.page || p,
    page_size: logs.page_size || size,
    total: logs.total,
    rows,
    sources: {
      consume_logs: {
        ok: true,
        rows: rows.length,
        total: logs.total,
      },
    },
  };
}
