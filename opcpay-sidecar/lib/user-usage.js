/**
 * Admin per-user usage history + flash vs eco split.
 * Source of truth: New API consume logs (model_name is the rewritten upstream id).
 */
import {
  getUserById,
  publicUser,
  listUserConsumeLogs,
  QUOTA_PER_DEEP,
  hasNewApiAdmin,
} from "./newapi.js";
import {
  FLASH_MODEL,
  ECO_MODEL,
  KIMI_MODEL,
  requestedModelFromLog, isKimiLog,
  parseRange,
  rangeWindow,
  burnUsdFromLog,
  aggregateConsumeLogs,
} from "./route-mix.js";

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

function modelBucket(log) {
  if (isKimiLog(log)) return "kimi";
  const m = requestedModelFromLog(log);
  if (m === ECO_MODEL || m.endsWith("-eco")) return "eco";
  if (m === FLASH_MODEL || m.includes("flash")) return "flash";
  return "other";
}

/**
 * Paginate all consume logs for a username in [start,end].
 */
export async function listAllUserConsumeLogs({
  username,
  startTimestamp,
  endTimestamp,
  pageSize = 100,
  maxPages = 40,
} = {}) {
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token", items: [], pages: 0 };
  }
  const items = [];
  let pages = 0;
  let total = null;
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = await listUserConsumeLogs({
      username,
      startTimestamp,
      endTimestamp,
      pageSize,
      page,
    });
    pages += 1;
    if (!batch.ok) {
      return {
        ok: false,
        error: batch.error || "log_fetch_failed",
        items,
        pages,
        total: total ?? items.length,
      };
    }
    const list = Array.isArray(batch.items) ? batch.items : [];
    if (batch.total != null) total = Number(batch.total);
    items.push(...list);
    if (list.length < pageSize) break;
    if (total != null && items.length >= total) break;
  }
  return { ok: true, items, pages, total: total ?? items.length };
}

/** Map one consume row → Admin-safe usage line (no secrets). */
export function mapUsageRow(log) {
  if (!log || typeof log !== "object") return null;
  const other = parseOther(log);
  const prompt = Number(log.prompt_tokens || 0);
  const completion = Number(log.completion_tokens || 0);
  const cacheTokens = Math.max(0, Number(other.cache_tokens || 0));
  const missTokens = Math.max(0, prompt - cacheTokens);
  const quota = Number(log.quota || 0);
  const deep = quota / QUOTA_PER_DEEP;
  const burn = burnUsdFromLog(log);
  const whenSec = Number(log.created_at || log.use_time || 0);
  // created_at is unix seconds; use_time is duration seconds — prefer created_at
  const whenMs = Number(log.created_at)
    ? Number(log.created_at) * 1000
    : Number.isFinite(whenSec) && whenSec > 1e9
      ? whenSec * 1000
      : null;
  const bucket = modelBucket(log);
  return {
    id: log.id,
    when: whenMs ? new Date(whenMs).toISOString() : null,
    model: log.model_name || FLASH_MODEL,
    route: bucket,
    tokens: prompt + completion,
    prompt_tokens: prompt,
    completion_tokens: completion,
    cache_tokens: cacheTokens,
    miss_tokens: missTokens,
    cache: cacheTokens > 0 ? "hit" : "miss",
    deep: Math.round(deep * 1e6) / 1e6,
    est_burn_usd: burn.usd,
    latency_s: Number(log.use_time) || null,
    token_name: log.token_name || "",
    stream: Boolean(log.is_stream),
  };
}

/**
 * Build Admin payload for GET /api/pay/admin/users/:id/usage
 * @param {string|number} userId
 * @param {string} [rangeRaw]
 */
export async function buildUserUsageReport(userId, rangeRaw = "7d") {
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token" };
  }
  const user = await getUserById(userId);
  if (!user) return { ok: false, error: "not_found", status: 404 };

  const window = rangeWindow(rangeRaw);
  const logsResult = await listAllUserConsumeLogs({
    username: user.username,
    startTimestamp: window.start,
    endTimestamp: window.end,
    pageSize: 100,
    maxPages: 40,
  });

  const items = logsResult.items || [];
  const agg = aggregateConsumeLogs(items, { siteCacheHitFree: false });

  let hitRows = 0;
  let missRows = 0;
  let hitTokens = 0;
  let missTokens = 0;
  let spentDeep = 0;
  for (const log of items) {
    if (Number(log.type) !== 2 && log.type != null) continue;
    const other = parseOther(log);
    const prompt = Number(log.prompt_tokens || 0);
    const cacheTok = Math.max(0, Number(other.cache_tokens || 0));
    hitTokens += cacheTok;
    missTokens += Math.max(0, prompt - cacheTok);
    if (cacheTok > 0) hitRows += 1;
    else missRows += 1;
    spentDeep += Number(log.quota || 0) / QUOTA_PER_DEEP;
  }

  const flash = agg.models.find((m) => m.id === FLASH_MODEL) || null;
  const eco = agg.models.find((m) => m.id === ECO_MODEL) || null;
  const flashReq = flash?.requests || 0;
  const ecoReq = eco?.requests || 0;
  const kimi = agg.models.find((m) => m.id === KIMI_MODEL) || null;
  const kimiReq = kimi?.requests || 0;
  const reqSum = flashReq + ecoReq + kimiReq;

  const rows = items
    .map(mapUsageRow)
    .filter(Boolean)
    .sort((a, b) => String(b.when || "").localeCompare(String(a.when || "")))
    .slice(0, 100);

  return {
    ok: true,
    range: window.range,
    start: window.start,
    end: window.end,
    public_model: FLASH_MODEL,
    label: "內部路由",
    customer_visible: false,
    user: publicUser(user),
    summary: {
      requests: agg.totals.requests,
      tokens: agg.totals.tokens,
      spent_deep: Math.round(spentDeep * 1e6) / 1e6,
      est_burn_usd: agg.totals.est_burn_usd,
      cache_hit_rows: hitRows,
      cache_miss_rows: missRows,
      cache_hit_tokens: hitTokens,
      cache_miss_tokens: missTokens,
      cache_hit_rate:
        hitTokens + missTokens > 0
          ? Math.round((hitTokens / (hitTokens + missTokens)) * 1000) / 10
          : null,
    },
    route_split: {
      note: "eco 僅內部；New API model_name 為 routing-proxy 改寫後 id",
      flash: {
        model: FLASH_MODEL,
        requests: flashReq,
        tokens: flash?.tokens || 0,
        spent_deep:
          Math.round(
            items
              .filter((l) => modelBucket(l) === "flash")
              .reduce((s, l) => s + Number(l.quota || 0) / QUOTA_PER_DEEP, 0) *
              1e6
          ) / 1e6,
        request_pct: reqSum > 0 ? Math.round((flashReq / reqSum) * 1000) / 10 : 0,
        token_pct: flash?.token_pct || 0,
        est_burn_usd: flash?.est_burn_usd || 0,
      },
      eco: {
        model: ECO_MODEL,
        requests: ecoReq,
        tokens: eco?.tokens || 0,
        spent_deep:
          Math.round(
            items
              .filter((l) => modelBucket(l) === "eco")
              .reduce((s, l) => s + Number(l.quota || 0) / QUOTA_PER_DEEP, 0) *
              1e6
          ) / 1e6,
        request_pct: reqSum > 0 ? Math.round((ecoReq / reqSum) * 1000) / 10 : 0,
        token_pct: eco?.token_pct || 0,
        est_burn_usd: eco?.est_burn_usd || 0,
      },
      kimi: {
        model: KIMI_MODEL,
        requests: kimiReq,
        tokens: kimi?.tokens || 0,
        spent_deep:
          Math.round(
            items
              .filter((l) => modelBucket(l) === "kimi")
              .reduce((s, l) => s + Number(l.quota || 0) / QUOTA_PER_DEEP, 0) *
              1e6
          ) / 1e6,
        request_pct: reqSum > 0 ? Math.round((kimiReq / reqSum) * 1000) / 10 : 0,
        token_pct: kimi?.token_pct || 0,
        est_burn_usd: kimi?.est_burn_usd || 0,
      },
    },
    rows,
    sources: {
      consume_logs: {
        ok: logsResult.ok,
        rows: items.length,
        pages: logsResult.pages,
        total: logsResult.total,
        error: logsResult.error || null,
      },
    },
  };
}
