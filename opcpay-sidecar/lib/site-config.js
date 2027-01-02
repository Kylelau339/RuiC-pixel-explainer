/**
 * Live site config: announcement bar + cache-hit free promo.
 * File: /opt/cachedeep/config/site.json (mounted; no container reboot needed for reads).
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { consoleCacheRatios } from "./console-models.js";

const MODEL = "deepseek-v4.1-flash";
const ECO_MODEL = "deepseek-v4.1-flash-eco";
const KIMI_MODEL = "kimi-k3.2-flash";
const DEFAULT_CACHE_RATIO = 0.02;
const FREE_CACHE_RATIO = 0;

/** Announcement links are https URLs or same-site paths. */
function safeLink(raw) {
  const link = String(raw ?? "").trim();
  return /^(https:\/\/[^/\\]|\/(?![/\\]))/.test(link) && !/[\s\\]/.test(link) ? link : "";
}

export function defaultSiteConfig() {
  return {
    announcement: {
      enabled: false,
      text_en: "",
      text_zh: "",
      link: "",
      severity: "info",
    },
    promo: {
      cacheHitFree: false,
      label: "命中完全不計費",
      label_en: "Cache hits free",
    },
    /** New-account welcome trial Deep (locked product default 1.0; live site keeps 3 for pre-login copy). */
    welcome_deep: 1,
    /**
     * Split welcome payout for newly registered accounts ONLY (never alters pre-login copy).
     * When enabled: grant immediate_deep at signup, then first_call_deep upon first type=2 API call.
     */
    welcome_split: {
      enabled: false,
      immediate_deep: 1,
      first_call_deep: 2,
    },
    updated_at: null,
    billing_hook: {
      target: "new-api",
      option_key: "CacheRatio",
      model: MODEL,
      normal_cache_ratio: DEFAULT_CACHE_RATIO,
      promo_cache_ratio: FREE_CACHE_RATIO,
      last_sync: null,
      last_error: null,
    },
  };
}

export function configPath() {
  return (
    process.env.CD_SITE_CONFIG_PATH ||
    "/opt/cachedeep/config/site.json"
  );
}

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
}

export function readSiteConfig() {
  const file = configPath();
  const base = defaultSiteConfig();
  try {
    if (!fs.existsSync(file)) {
      writeSiteConfig(base);
      return { ...base };
    }
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return normalizeSiteConfig(raw);
  } catch (e) {
    return {
      ...base,
      billing_hook: {
        ...base.billing_hook,
        last_error: `read_failed: ${e.message}`,
      },
    };
  }
}

export function normalizeSiteConfig(raw) {
  const base = defaultSiteConfig();
  const ann = raw?.announcement || {};
  const promo = raw?.promo || {};
  const hook = raw?.billing_hook || {};
  const welcomeRaw = Number(raw?.welcome_deep);
  const welcome_deep =
    Number.isFinite(welcomeRaw) && welcomeRaw > 0
      ? welcomeRaw
      : base.welcome_deep;
  const splitRaw = raw?.welcome_split || {};
  const immRaw = Number(splitRaw.immediate_deep);
  const fcRaw = Number(splitRaw.first_call_deep);
  const immediate_deep =
    Number.isFinite(immRaw) && immRaw > 0 && immRaw <= 100
      ? Math.round(immRaw * 100) / 100
      : base.welcome_split.immediate_deep;
  const first_call_deep =
    Number.isFinite(fcRaw) && fcRaw > 0 && fcRaw <= 100
      ? Math.round(fcRaw * 100) / 100
      : base.welcome_split.first_call_deep;
  const welcome_split = {
    enabled: Boolean(splitRaw.enabled),
    immediate_deep,
    first_call_deep,
  };
  return {
    announcement: {
      enabled: Boolean(ann.enabled),
      text_en: String(ann.text_en ?? ""),
      text_zh: String(ann.text_zh ?? ""),
      link: safeLink(ann.link),
      severity: String(ann.severity || "info"),
    },
    promo: {
      cacheHitFree: Boolean(promo.cacheHitFree),
      label: String(promo.label || base.promo.label),
      label_en: String(promo.label_en || base.promo.label_en),
    },
    welcome_deep,
    welcome_split,
    updated_at: raw?.updated_at || null,
    billing_hook: {
      ...base.billing_hook,
      ...hook,
      model: MODEL,
      option_key: "CacheRatio",
      normal_cache_ratio: DEFAULT_CACHE_RATIO,
      promo_cache_ratio: FREE_CACHE_RATIO,
    },
  };
}

export function writeSiteConfig(cfg) {
  const file = configPath();
  ensureDir(file);
  const next = normalizeSiteConfig(cfg);
  next.updated_at = new Date().toISOString();
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  return next;
}

/**
 * Merge a partial PUT body onto current config.
 */
export function mergeSiteConfig(partial) {
  const cur = readSiteConfig();
  const next = {
    ...cur,
    announcement: {
      ...cur.announcement,
      ...(partial.announcement || {}),
    },
    promo: {
      ...cur.promo,
      ...(partial.promo || {}),
    },
  };
  if (partial.announcement && "enabled" in partial.announcement) {
    next.announcement.enabled = Boolean(partial.announcement.enabled);
  }
  if (partial.promo && "cacheHitFree" in partial.promo) {
    next.promo.cacheHitFree = Boolean(partial.promo.cacheHitFree);
  }
  if (partial.welcome_deep != null && partial.welcome_deep !== "") {
    const n = Number(partial.welcome_deep);
    if (Number.isFinite(n) && n > 0) next.welcome_deep = n;
  }
  if (partial.welcome_split && typeof partial.welcome_split === "object") {
    const s = partial.welcome_split;
    const prev = cur.welcome_split || base.welcome_split || { enabled: false, immediate_deep: 1, first_call_deep: 2 };
    const nextSplit = { ...prev };
    if ("enabled" in s) nextSplit.enabled = Boolean(s.enabled);
    if (s.immediate_deep != null && s.immediate_deep !== "") {
      const n = Number(s.immediate_deep);
      if (Number.isFinite(n) && n > 0 && n <= 100) nextSplit.immediate_deep = Math.round(n * 100) / 100;
    }
    if (s.first_call_deep != null && s.first_call_deep !== "") {
      const n = Number(s.first_call_deep);
      if (Number.isFinite(n) && n > 0 && n <= 100) nextSplit.first_call_deep = Math.round(n * 100) / 100;
    }
    if (nextSplit.immediate_deep + nextSplit.first_call_deep <= 100) {
      next.welcome_split = nextSplit;
    }
  }
  return writeSiteConfig(next);
}

/**
 * Exact New API billing hook for cache-hit free promo:
 * PUT /api/option/ with key=CacheRatio, value=JSON map model→ratio.
 * Formula (New API): cache_hit_cost ∝ model_ratio * cache_ratio * group_ratio.
 * Promo on → cache_ratio=0 for deepseek-v4.1-flash (+ eco); miss/output unchanged.
 */
let _cacheQueue = Promise.resolve();
function queueCache(fn) {
  const run = _cacheQueue.then(fn, fn);
  _cacheQueue = run.catch(() => {});
  return run;
}
export function syncNewApiCacheRatio(cacheHitFree) {
  return queueCache(() => syncCacheRatioNow(cacheHitFree));
}

async function syncCacheRatioNow(cacheHitFree) {
  const ratio = cacheHitFree ? FREE_CACHE_RATIO : DEFAULT_CACHE_RATIO;
  const desired = { ...consoleCacheRatios(cacheHitFree), [MODEL]: ratio, [ECO_MODEL]: ratio, [KIMI_MODEL]: ratio };
  const base =
    process.env.CD_NEWAPI_BASE || "http://127.0.0.1:3001";
  const token =
    process.env.CD_NEWAPI_ADMIN_TOKEN ||
    process.env.NEW_API_TOKEN ||
    "";
  const result = {
    ok: false,
    ratio,
    model: MODEL,
    option_key: "CacheRatio",
    attempted: Boolean(token),
    detail: null,
  };

  // Always persist intended override beside site.json (ops / future adapter).
  try {
    const overridePath =
      process.env.CD_BILLING_OVERRIDE_PATH ||
      path.join(path.dirname(configPath()), "billing-override.json");
    ensureDir(overridePath);
    let prior = {};
    try {
      if (fs.existsSync(overridePath)) {
        prior = JSON.parse(fs.readFileSync(overridePath, "utf8")) || {};
      }
    } catch {
      prior = {};
    }
    fs.writeFileSync(
      overridePath,
      JSON.stringify(
        {
          ...prior,
          CacheRatio: {
            ...(prior.CacheRatio && typeof prior.CacheRatio === "object"
              ? prior.CacheRatio
              : {}),
            ...desired,
          },
          cacheHitFree: Boolean(cacheHitFree),
          note: "New API cache-hit input billed as model_ratio×cache_ratio×group_ratio. Promo sets cache_ratio=0.",
          updated_at: new Date().toISOString(),
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    result.override_path = overridePath;
  } catch (e) {
    result.detail = `override_write_failed: ${e.message}`;
  }

  if (!token) {
    result.detail =
      (result.detail ? result.detail + "; " : "") +
      "CD_NEWAPI_ADMIN_TOKEN unset — wrote billing-override.json only; set token for live /api/option sync";
    return result;
  }

  try {
    // Read existing map so we don't wipe other models
    let merged = { ...desired };
    const getRes = await fetch(`${base}/api/option/`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "New-Api-User": process.env.CD_NEWAPI_ADMIN_USER_ID || "1",
      },
    });
    if (getRes.ok) {
      const body = await getRes.json();
      const rows = Array.isArray(body?.data) ? body.data : body?.data || body;
      const list = Array.isArray(rows) ? rows : [];
      const row = list.find((r) => r.key === "CacheRatio" || r.Key === "CacheRatio");
      if (row?.value) {
        try {
          const parsed = JSON.parse(row.value);
          if (parsed && typeof parsed === "object") {
            merged = { ...parsed, ...desired };
          }
        } catch {
          /* keep desired */
        }
      }
    }

    const putRes = await fetch(`${base}/api/option/`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "New-Api-User": process.env.CD_NEWAPI_ADMIN_USER_ID || "1",
      },
      body: JSON.stringify({
        key: "CacheRatio",
        value: JSON.stringify(merged),
      }),
    });
    const putText = await putRes.text();
    result.ok = putRes.ok;
    result.detail = putRes.ok
      ? `CacheRatio synced → ${MODEL}=${ratio}, ${ECO_MODEL}=${ratio}, ${KIMI_MODEL}=${ratio}`
      : `option_put_${putRes.status}: ${putText.slice(0, 200)}`;
  } catch (e) {
    result.detail = `option_sync_error: ${e.message}`;
  }
  return result;
}

/** Retries a CacheRatio sync that failed earlier. */
export function retryCacheRatioSync() {
  return queueCache(retryCacheNow);
}

async function retryCacheNow() {
  const cfg = readSiteConfig();
  const err = String(cfg.billing_hook.last_error || "");
  if (!err || err.startsWith("read_failed") || !(process.env.CD_NEWAPI_ADMIN_TOKEN || process.env.NEW_API_TOKEN)) return null;
  const sync = await syncCacheRatioNow(cfg.promo.cacheHitFree);
  const cur = readSiteConfig();
  if (cur.billing_hook.last_sync !== cfg.billing_hook.last_sync) return sync;
  writeSiteConfig({ ...cur, billing_hook: { ...cur.billing_hook, last_sync: new Date().toISOString(), last_error: sync.ok ? null : sync.detail } });
  return sync;
}

let _cacheRetryTimer = null;
export function startCacheRatioRetry(ms = 30_000) {
  if (_cacheRetryTimer) return;
  let busy = false;
  _cacheRetryTimer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await retryCacheRatioSync(); } catch (e) { console.error(JSON.stringify({ level: "error", msg: "cache_ratio_retry_failed", error: e.message })); }
    busy = false;
  }, ms);
  _cacheRetryTimer.unref?.();
}
