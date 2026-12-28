import path from "node:path";
import { fileURLToPath } from "node:url";

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const PUBLIC_MODEL = "deepseek-v4.1-flash";
export const ECO_MODEL = "deepseek-v4.1-flash-eco";

export const LOCKED = Object.freeze({
  quotaPerUsd: 500000,
  usdPerDeep: 0.1,
  cnyPerDeep: 0.67,
  hkdPerUsd: 7.8,
  opcpayFee: 0.01,
  stripeFee: 0.034,
  stripeMarkup: 1.03,
  financeCnyPerUsd: 6.7,
  newAccountMonthlyUsd: 14,
  lowRemainingPct: 20,
  modelRatio: 0.15,
  completionRatio: 4,
  cacheRatio: 0.02,
  peakGroupRatio: 0.5,
  offPeakGroupRatio: 0.25,
  face: Object.freeze({ input: 0.3, cache: 0.006, output: 1.2 }),
  alertTo: "CacheDeep@outlook.com",
  odConcurrency: 20,
});

export const UPSTREAM_1214 = "deepseek-v4.1-flash-1214";
export const KIMI_PUBLIC = "kimi-k3.2-flash";
export const KIMI_ECO = "kimi-k3.2-flash-eco";
/** Internal abilities that sit behind the DeepSeek public model. */
export const INTERNAL_MODELS = Object.freeze([PUBLIC_MODEL, ECO_MODEL]);
export const isInternalModel = (id) => INTERNAL_MODELS.includes(id) || String(id || "").startsWith(`${PUBLIC_MODEL}-`);
export const isKimi = (id) => String(id || "").startsWith("kimi-");
/** Reporting route for a DeepSeek ability or upstream model. */
export function routeOf(id) {
  const s = String(id || "");
  if (!isInternalModel(s)) return "model";
  return s === ECO_MODEL || s.startsWith(`${ECO_MODEL}-`) ? "eco" : "flash";
}
/** Built-in second public model. The Kimi rollout owns its channels and the pay sidecar owns its ratios. */
export const PLANNED_MODELS = Object.freeze([
  {
    key: "kimi",
    name: KIMI_PUBLIC,
    label: "Kimi K3.2 Flash",
    upstreamModel: KIMI_ECO,
    face: LOCKED.face,
    maxTokens: 32000,
    costMultiplier: 0.42,
  },
]);
/** Kimi-only clone channels carry this tag followed by their source channel id. */
export const KIMI_TAG = "cd-kimi-";
export const cloneSource = (tag) => {
  const m = /^cd-kimi-(\d+)$/.exec(String(tag || ""));
  return m ? Number(m[1]) : 0;
};
export const isReservedModel = (id) => {
  const s = String(id || "");
  return s === PUBLIC_MODEL || s === KIMI_PUBLIC || s.startsWith(`${PUBLIC_MODEL}-`) || s.includes("-eco") || s.endsWith("-1214");
};

/** OpenDesign credit multipliers per upstream model: plan credits and wallet fallback. */
export const DEFAULT_MULTIPLIERS = Object.freeze({
  "deepseek-v4.1-flash-1214": { plan: 0.42, wallet: 0.2 },
  "deepseek-v4.1-flash": { plan: 0.5, wallet: 0.2 },
  "deepseek-v4.1-flash-eco": { plan: 0.27, wallet: 0.35 },
  "deepseek-v4.1-flash-eco-1214": { plan: 1, wallet: 1 },
  "kimi-k3.2-flash-eco": { plan: 0.42, wallet: 1 },
  "kimi-k3.2-flash": { plan: 0.6, wallet: 1 },
});

export const DEFAULT_TIERS = Object.freeze({
  go: { label: "Go", weekly: 15, fiveHour: 5, monthly: 60, feeUsd: 7 },
  plus: { label: "Plus", weekly: 20, fiveHour: null, monthly: 80, feeUsd: 14 },
  pro: { label: "Pro", weekly: 45, fiveHour: null, monthly: 180, feeUsd: 70 },
  max: { label: "Max", weekly: 75, fiveHour: null, monthly: 300, feeUsd: 140 },
});

export const DEFAULT_INTERNAL_USERS = Object.freeze([3, 10, 43, 72, 77]);

export const QUOTA_PER_DEEP = LOCKED.quotaPerUsd * LOCKED.usdPerDeep;

export const PACKS = Object.freeze([
  { id: "pack_10", deep: 10, cny: 7.8 },
  { id: "pack_30", deep: 30, cny: 20 },
  { id: "pack_50", deep: 50, cny: 33.5 },
  { id: "pack_100", deep: 100, cny: 66 },
  { id: "pack_500", deep: 500, cny: 330 },
]);

function flag(v, fallback = false) {
  if (v == null || v === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(v).toLowerCase());
}

function trimUrl(v) {
  return String(v || "").replace(/\/+$/, "");
}

export function loadConfig(env = process.env) {
  const root = env.CD_ROOT || "/opt/cachedeep";
  const dataDir = env.CD_ADMIN_DATA_DIR || path.join(APP_ROOT, "data");
  return {
    host: env.CD_ADMIN_BIND || "127.0.0.1",
    port: Number(env.CD_ADMIN_PORT || 8795),
    basePath: "/admin",
    dataDir,
    ledgerDb: env.CD_NEWAPI_DB_PATH || path.join(root, "new-api/data/one-api.db"),
    payDataDir: env.CD_PAY_DATA_DIR || path.join(root, "opcpay-sidecar/data"),
    configDir: env.CD_CONFIG_DIR || path.join(root, "config"),
    routeMixDir: env.CD_ROUTE_MIX_DIR || path.join(root, "data/route-mix"),
    routingRuntimePath: env.CD_ROUTING_RUNTIME_PATH || path.join(env.CD_ROUTE_MIX_DIR || path.join(root, "data/route-mix"), "runtime/config.json"),
    statusDir: env.CD_STATUS_HISTORY_DIR || path.join(root, "data/status-history"),
    selfHealLog: env.CD_SELF_HEAL_LOG || "/var/log/cachedeep-self-heal.log",
    reaperLog: env.CD_REAPER_LOG || "/var/log/od-channel-reaper.log",
    newApiBase: trimUrl(env.CD_NEWAPI_BASE || "http://127.0.0.1:3001"),
    sidecarBase: trimUrl(env.CD_SIDECAR_BASE || "http://127.0.0.1:8790"),
    routingBase: trimUrl(env.CD_ROUTING_PROXY_URL || "http://127.0.0.1:8788"),
    edgeProbeUrl: env.CD_EDGE_PROBE_URL || "https://api.cachedeep.com/v1/models",
    siteProbeUrl: env.CD_SITE_PROBE_URL || "https://cachedeep.com/console/",
    newApiToken: env.CD_ADMIN_NEWAPI_TOKEN || "",
    newApiUserId: String(env.CD_ADMIN_NEWAPI_USER_ID || "1"),
    visionKey: env.CD_ADMIN_VISION_KEY || "",
    resendKey: env.RESEND_API_KEY || "",
    resendFrom: env.RESEND_FROM || "CacheDeep <noreply@cachedeep.com>",
    resendUrl: env.CD_RESEND_URL || "https://api.resend.com/emails",
    alertTo: env.CD_ADMIN_ALERT_TO || env.CD_STATUS_ALERT_TO || LOCKED.alertTo,
    writes: flag(env.CD_ADMIN_WRITES, false),
    jobs: flag(env.CD_ADMIN_JOBS, true),
    cookieSecure: flag(env.CD_ADMIN_COOKIE_SECURE, true),
    trustProxy: flag(env.CD_ADMIN_TRUST_PROXY, true),
    sessionHours: Number(env.CD_ADMIN_SESSION_HOURS || 12),
    idleMinutes: Number(env.CD_ADMIN_IDLE_MINUTES || 120),
    timezoneOffsetMinutes: 8 * 60,
    secretKey: env.CD_ADMIN_SECRET_KEY || "",
    requireTotp: flag(env.CD_ADMIN_REQUIRE_TOTP, true),
    operatorMaxDeep: Number(env.CD_ADMIN_OPERATOR_MAX_DEEP || 100),
    operatorDailyDeep: Number(env.CD_ADMIN_OPERATOR_DAILY_DEEP || 500),
    protectedTokens: String(env.CD_ADMIN_PROTECTED_TOKENS || "status-probe,ext-trial-pool,CacheDeep-Extension").split(",").map((x) => x.trim()).filter(Boolean),
    upstreamHosts: String(env.CD_ADMIN_UPSTREAM_HOSTS || "amr-link.open-design.ai").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean),
    publicUrl: trimUrl(env.CD_ADMIN_PUBLIC_URL || "https://cachedeep.com/admin"),
    allowedHost: String(env.CD_ADMIN_HOST || "").toLowerCase(),
    edgeExpected: String(env.CD_EDGE_EXPECTED_STATUS || "401").split(",").map(Number),
    intentTtlHours: Number(env.CD_ADMIN_INTENT_TTL_HOURS || 24),
    odQuota: flag(env.CD_OD_QUOTA, false),
    odQuotaDir: env.CD_OD_QUOTA_DIR || path.join(root, "secrets/od-quota"),
    odQuotaBin: env.CD_OD_QUOTA_BIN || "/opt/vela/vela",
    // Test stand-in for the workspace directory. Only a loopback address is accepted.
    odQuotaTestApi: /^http:\/\/127\.0\.0\.1:\d+$/.test(env.CD_OD_QUOTA_TEST_API || "") ? env.CD_OD_QUOTA_TEST_API : "",
  };
}
