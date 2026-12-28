/**
 * Extension trial (1 Deep) — server ledger, no scrapable shared key in the client.
 *
 * API-219 / checklist P0 #6:
 * - device_id is display / idempotent peek only — not the abuse identity.
 * - New grants require real IP + server soft-fp day caps (always enforced).
 * - Logged-in / bind-token requests prefer account Deep (no anonymous mint).
 *
 * Ledger key (compat): ext_device:<sha256(salt:device_id)>
 * Quota: 1 Deep = QUOTA_PER_DEEP (50_000 New API units = $0.10).
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { dataDir } from "./env.js";
import {
  UPSTREAM_BUSY_CODE,
  UPSTREAM_BUSY_STATUS,
  UPSTREAM_BUSY_MESSAGE,
  summarizeUpstream,
  upstreamBusyBody,
  primeUpstreamStream,
} from "./ext-trial-stream.js";
import { QUOTA_PER_DEEP, newApiBase } from "./newapi.js";
import {
  trialAbuseIp,
  trialServerSoftFp,
  mintTrialClaimToken,
} from "./ext-trial-abuse.js";

export const TRIAL_DEEP = 1;
export const TRIAL_QUOTA = QUOTA_PER_DEEP; // 50_000
/** Public display model id (never expose eco to clients). */
export const TRIAL_MODEL = "deepseek-v4.1-flash";
export const FLASH_MODEL = "deepseek-v4.1-flash";
/** Internal text-only route — not a second public model. */
export const ECO_MODEL = "deepseek-v4.1-flash-eco";

/** True if messages include image_url / image parts (vision → Flash). */
export function messagesHaveVision(messages) {
  if (!Array.isArray(messages)) return false;
  for (const m of messages) {
    const c = m?.content;
    if (Array.isArray(c)) {
      for (const part of c) {
        const t = String(part?.type || "").toLowerCase();
        if (t === "image_url" || t === "image" || part?.image_url) return true;
      }
    }
  }
  return false;
}

/**
 * Upstream client model for routing-proxy / New API.
 * Always the public flash id — routing-proxy rejects `-eco` as a client model
 * and rewrites to eco internally. Prefer eco for text-only via X-CD-Force-Pool.
 */
export function resolveExtUpstreamModel({ hasVision, forceFlash } = {}) {
  void hasVision;
  void forceFlash;
  return FLASH_MODEL;
}

/** Routing-proxy force pool for extension text-only → eco (ignored if vision). */
export function extForcePoolHeader({ hasVision, forceFlash } = {}) {
  if (forceFlash || hasVision) return null;
  return "text_simple";
}

/** Soft IP claim cap (new devices per IP per UTC day). */
export const CLAIMS_PER_IP_DAY = Number(
  process.env.CD_EXT_CLAIMS_PER_IP_DAY || 5
);

/**
 * Soft fingerprint claim cap (same soft_fp across devices / day).
 * Raises the bar on scripted multi-profile farming from one browser fingerprint.
 */
/** New trial grants per UTC day across all devices. */
export const CLAIMS_PER_DAY = Number(process.env.CD_EXT_CLAIMS_PER_DAY || 50);

export const CLAIMS_PER_SOFT_FP_DAY = Number(
  process.env.CD_EXT_CLAIMS_PER_SOFT_FP_DAY || 2
);

/** Soft chat requests per device per UTC day. */
export const CHATS_PER_DEVICE_DAY = Number(
  process.env.CD_EXT_CHATS_PER_DEVICE_DAY || 40
);

/** Soft chat requests per IP per UTC day (across devices). */
export const CHATS_PER_IP_DAY = Number(
  process.env.CD_EXT_CHATS_PER_IP_DAY || 60
);

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{32,128}$/;

function storePath() {
  return (
    process.env.CD_EXT_TRIAL_PATH ||
    path.join(dataDir(), "ext-devices.json")
  );
}

function emptyStore() {
  return {
    version: 3,
    devices: {},
    ip_claims: {},
    ip_chats: {},
    fp_claims: {},
    /** server_fp → deviceHash (anonymous grant identity; device_id display-only). */
    fp_owners: {},
    /** display deviceHash → grant deviceHash */
    device_aliases: {},
  };
}

function readStore() {
  try {
    const file = storePath();
    if (!fs.existsSync(file)) return emptyStore();
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      version: 3,
      devices: raw?.devices && typeof raw.devices === "object" ? raw.devices : {},
      ip_claims:
        raw?.ip_claims && typeof raw.ip_claims === "object" ? raw.ip_claims : {},
      ip_chats:
        raw?.ip_chats && typeof raw.ip_chats === "object" ? raw.ip_chats : {},
      fp_claims:
        raw?.fp_claims && typeof raw.fp_claims === "object" ? raw.fp_claims : {},
      fp_owners:
        raw?.fp_owners && typeof raw.fp_owners === "object" ? raw.fp_owners : {},
      device_aliases:
        raw?.device_aliases && typeof raw.device_aliases === "object"
          ? raw.device_aliases
          : {},
    };
  } catch {
    return emptyStore();
  }
}

/** Resolve display device hash → grant ledger hash. */
function resolveGrantHash(store, deviceHash) {
  const alias = store.device_aliases?.[deviceHash];
  if (alias && store.devices[alias]) return alias;
  return deviceHash;
}

function writeStore(data) {
  const file = storePath();
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

export function deviceSalt() {
  return (
    process.env.CD_EXT_DEVICE_SALT ||
    process.env.CD_PAY_SESSION_SECRET ||
    "cachedeep-ext-dev-salt"
  );
}

export function trialUpstreamKey() {
  return String(process.env.CD_EXT_TRIAL_KEY || "").trim();
}

export function hasTrialUpstream() {
  return Boolean(trialUpstreamKey());
}

export function hashDeviceId(deviceId) {
  const id = String(deviceId || "").trim();
  return createHash("sha256")
    .update(`${deviceSalt()}:${id}`, "utf8")
    .digest("hex");
}

export function ledgerKey(deviceHash) {
  return `ext_device:${deviceHash}`;
}

export function validateDeviceId(raw) {
  const id = String(raw || "").trim();
  if (!DEVICE_ID_RE.test(id)) {
    return { ok: false, error: "invalid_device_id" };
  }
  return { ok: true, device_id: id };
}

function utcDay(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function publicDevice(row, deviceHash) {
  const remaining = Math.max(0, Number(row?.remaining_quota) || 0);
  const total = Math.max(TRIAL_QUOTA, Number(row?.total_quota) || TRIAL_QUOTA);
  return {
    ok: true,
    ledger_key: ledgerKey(deviceHash),
    remaining_quota: remaining,
    total_quota: total,
    remaining_deep: remaining / QUOTA_PER_DEEP,
    total_deep: TRIAL_DEEP,
    used_quota: Number(row?.used_quota) || 0,
    used_deep: (Number(row?.used_quota) || 0) / QUOTA_PER_DEEP,
    exhausted: remaining <= 0 || Boolean(row?.revoked),
    revoked: Boolean(row?.revoked),
    claimed_at: row?.claimed_at || null,
    request_count: Number(row?.request_count) || 0,
    need_login: remaining <= 0 || Boolean(row?.revoked),
  };
}

/**
 * Peak-window sell ratios (conservative for trial deduction).
 * model_ratio=0.15, completion_ratio=4, group_ratio=0.5, cache_ratio=0.02
 */
export function estimateQuotaFromUsage(usage = {}) {
  const modelRatio = Number(process.env.CD_EXT_MODEL_RATIO || 0.15);
  const completionRatio = Number(process.env.CD_EXT_COMPLETION_RATIO || 4);
  const groupRatio = Number(process.env.CD_EXT_GROUP_RATIO || 0.5);
  const cacheRatio = Number(process.env.CD_EXT_CACHE_RATIO || 0.02);

  const prompt = Math.max(0, Number(usage.prompt_tokens) || 0);
  const completion = Math.max(0, Number(usage.completion_tokens) || 0);
  const cacheHit = Math.max(
    0,
    Number(
      usage.prompt_cache_hit_tokens ??
        usage.cache_read_input_tokens ??
        usage.prompt_tokens_details?.cached_tokens ??
        0
    ) || 0
  );
  const promptMiss = Math.max(0, prompt - cacheHit);
  const raw =
    (promptMiss * modelRatio +
      cacheHit * modelRatio * cacheRatio +
      completion * modelRatio * completionRatio) *
    groupRatio;
  return Math.max(1, Math.ceil(raw));
}

function bumpCounter(map, key, limit) {
  const n = Number(map[key] || 0) + 1;
  map[key] = n;
  return { count: n, limited: n > limit };
}

/**
 * Claim / peek trial.
 * device_id is display + idempotent peek only; abuse identity is IP + server soft_fp.
 * @param {{
 *   device_id: string,
 *   ip?: string,
 *   soft_fp?: string,
 *   remote_host?: string,
 *   headers?: Record<string, string|string[]|undefined>,
 *   user_agent?: string,
 *   accept_language?: string,
 *   access_token?: string,
 *   bind_token?: string,
 * }} input
 */
export function claimDeviceTrial(input) {
  // Prefer account-bound Deep after login / bind — do not mint anonymous trial.
  const accessToken = String(input.access_token || "").trim();
  const bindToken = String(input.bind_token || "").trim();
  if (accessToken || /^cdx_[A-Za-z0-9_-]{24,128}$/.test(bindToken)) {
    return {
      ok: true,
      prefer_account: true,
      claimed: false,
      already: false,
      need_login: false,
      message:
        "已登录或已绑定账户，请使用账户 Deep（扩展绑定会话），试用额度不再按 device_id 发放。",
      console_url: "https://cachedeep.com/console/?ext=1",
    };
  }

  const v = validateDeviceId(input.device_id);
  if (!v.ok) return v;

  const deviceHash = hashDeviceId(v.device_id);
  const store = readStore();
  if (!store.fp_owners || typeof store.fp_owners !== "object") {
    store.fp_owners = {};
  }
  if (!store.device_aliases || typeof store.device_aliases !== "object") {
    store.device_aliases = {};
  }

  const day = utcDay();
  const abuseIp = trialAbuseIp(input);
  const serverFp = trialServerSoftFp(input);
  const clientSoftFp = String(input.soft_fp || "").slice(0, 128).trim();

  const grantHash = resolveGrantHash(store, deviceHash);
  const existing = store.devices[grantHash];
  if (existing) {
    return {
      ...publicDevice(existing, grantHash),
      already: true,
      claimed: false,
      device_id_display: v.device_id,
      claim_token: mintTrialClaimToken({
        abuseIp,
        serverFp,
        deviceHash: grantHash,
        day,
      }),
    };
  }

  // Same server fingerprint already owns a grant → reuse (device_id display-only).
  const ownedHash = store.fp_owners[serverFp];
  if (ownedHash && store.devices[ownedHash]) {
    const row = store.devices[ownedHash];
    row.display_device_ids = Array.isArray(row.display_device_ids)
      ? row.display_device_ids
      : [];
    if (!row.display_device_ids.includes(v.device_id)) {
      row.display_device_ids.push(v.device_id);
      if (row.display_device_ids.length > 8) {
        row.display_device_ids = row.display_device_ids.slice(-8);
      }
    }
    store.device_aliases[deviceHash] = ownedHash;
    store.devices[ownedHash] = row;
    writeStore(store);
    return {
      ...publicDevice(row, ownedHash),
      already: true,
      claimed: false,
      device_id_display: v.device_id,
      claim_token: mintTrialClaimToken({
        abuseIp,
        serverFp,
        deviceHash: ownedHash,
        day,
      }),
    };
  }

  let today = 0;
  for (const [k, n] of Object.entries(store.ip_claims)) if (k.endsWith(`:${day}`)) today += Number(n) || 0;
  if (today >= CLAIMS_PER_DAY) {
    return {
      ok: false,
      error: "global_claim_rate_limited",
      detail: "今日试用名额已发完，请登录后使用或明天再试",
      retry_after_hours: 24,
      need_login: true,
      console_url: "https://cachedeep.com/console/?ext=1",
    };
  }

  const ipKey = `${abuseIp}:${day}`;
  const ipBump = bumpCounter(store.ip_claims, ipKey, CLAIMS_PER_IP_DAY);
  if (ipBump.limited) {
    return {
      ok: false,
      error: "ip_claim_rate_limited",
      detail: `每日每 IP 最多领取 ${CLAIMS_PER_IP_DAY} 个试用`,
      retry_after_hours: 24,
      need_login: true,
      console_url: "https://cachedeep.com/console/?ext=1",
    };
  }

  // Soft-fp cap ALWAYS applies (server-derived; cannot omit to bypass).
  if (!store.fp_claims || typeof store.fp_claims !== "object") {
    store.fp_claims = {};
  }
  const fpKey = `${serverFp}:${day}`;
  const fpBump = bumpCounter(
    store.fp_claims,
    fpKey,
    CLAIMS_PER_SOFT_FP_DAY
  );
  if (fpBump.limited) {
    store.ip_claims[ipKey] = Math.max(
      0,
      Number(store.ip_claims[ipKey] || 1) - 1
    );
    return {
      ok: false,
      error: "fp_claim_rate_limited",
      detail: `同环境指纹每日最多领取 ${CLAIMS_PER_SOFT_FP_DAY} 个试用`,
      retry_after_hours: 24,
      need_login: true,
      console_url: "https://cachedeep.com/console/?ext=1",
    };
  }

  const now = new Date().toISOString();
  const row = {
    remaining_quota: TRIAL_QUOTA,
    total_quota: TRIAL_QUOTA,
    used_quota: 0,
    claimed_at: now,
    claim_ip: abuseIp,
    claim_day: day,
    revoked: false,
    request_count: 0,
    chats_by_day: {},
    soft_fp: clientSoftFp || null,
    server_fp: serverFp,
    display_device_ids: [v.device_id],
    last_seen_at: now,
  };
  store.devices[deviceHash] = row;
  store.fp_owners[serverFp] = deviceHash;
  writeStore(store);

  return {
    ...publicDevice(row, deviceHash),
    already: false,
    claimed: true,
    device_id_display: v.device_id,
    claim_token: mintTrialClaimToken({
      abuseIp,
      serverFp,
      deviceHash,
      day,
    }),
  };
}

/**
 * Status for a device (no claim side effects).
 */
export function deviceTrialStatus(deviceId) {
  const v = validateDeviceId(deviceId);
  if (!v.ok) return v;
  const deviceHash = hashDeviceId(v.device_id);
  const store = readStore();
  const grantHash = resolveGrantHash(store, deviceHash);
  const row = store.devices[grantHash];
  if (!row) {
    return {
      ok: true,
      claimed: false,
      remaining_quota: TRIAL_QUOTA,
      total_quota: TRIAL_QUOTA,
      remaining_deep: TRIAL_DEEP,
      total_deep: TRIAL_DEEP,
      exhausted: false,
      need_login: false,
      ledger_key: ledgerKey(deviceHash),
      device_id_display: v.device_id,
    };
  }
  return {
    ...publicDevice(row, grantHash),
    claimed: true,
    already: true,
    device_id_display: v.device_id,
  };
}

/**
 * Admin / ops revoke — blocks further trial chat for this device hash.
 */
export function revokeDeviceTrial(deviceIdOrHash) {
  const raw = String(deviceIdOrHash || "").trim();
  if (!raw) return { ok: false, error: "missing_id" };
  const store = readStore();
  let hash = raw;
  if (DEVICE_ID_RE.test(raw) && raw.length !== 64) {
    hash = hashDeviceId(raw);
  } else if (raw.startsWith("ext_device:")) {
    hash = raw.slice("ext_device:".length);
  }
  const row = store.devices[hash];
  if (!row) return { ok: false, error: "not_found" };
  row.revoked = true;
  row.remaining_quota = 0;
  row.revoked_at = new Date().toISOString();
  store.devices[hash] = row;
  writeStore(store);
  return { ...publicDevice(row, hash), revoked: true };
}

function upstreamChatUrl() {
  const routing = String(process.env.CD_ROUTING_PROXY_URL || "").replace(
    /\/$/,
    ""
  );
  if (routing) return `${routing}/v1/chat/completions`;
  return `${newApiBase()}/v1/chat/completions`;
}

const STREAM_SOFT_SPEND = 500;
function errorBodyTimeoutMs() {
  const n = Number(process.env.CD_EXT_TRIAL_ERROR_BODY_TIMEOUT_MS);
  return n > 0 ? n : 10_000;
}
const MAX_TRACKED_CHARGES = 64;

/** Max wait for upstream response headers. */
function upstreamTimeoutMs() {
  const n = Number(process.env.CD_EXT_TRIAL_UPSTREAM_TIMEOUT_MS);
  return n > 0 ? n : 60_000;
}

/** Max total time for a non-stream completion (headers + body). */
function nonStreamTotalTimeoutMs() {
  const n = Number(process.env.CD_EXT_TRIAL_NONSTREAM_TIMEOUT_MS);
  return n > 0 ? n : 180_000;
}

export function mintRequestId() {
  return `req_${randomBytes(9).toString("base64url")}`;
}

/**
 * Pre-deduct a stream charge and record it by request id so it can be refunded.
 * Re-reads the ledger so concurrent requests cannot lose updates.
 * @returns {boolean} false if the device has no quota left
 */
export function chargeTrialUpfront({
  deviceHash,
  requestId,
  amount,
  day = utcDay(),
  ipChatKey,
}) {
  const store = readStore();
  const row = store.devices[deviceHash];
  if (!row || row.revoked) return false;
  const rem = Number(row.remaining_quota) || 0;
  if (rem <= 0) return false;
  const spend = Math.min(amount, rem);
  row.remaining_quota = rem - spend;
  row.used_quota = (Number(row.used_quota) || 0) + spend;
  row.chats_by_day = row.chats_by_day || {};
  row.chats_by_day[day] = (Number(row.chats_by_day[day]) || 0) + 1;
  if (ipChatKey) {
    store.ip_chats[ipChatKey] = (Number(store.ip_chats[ipChatKey]) || 0) + 1;
  }
  row.charges = row.charges && typeof row.charges === "object" ? row.charges : {};
  row.charges[requestId] = {
    amount: spend,
    day,
    ip_chat_key: ipChatKey || null,
    at: new Date().toISOString(),
    refunded: false,
  };
  const ids = Object.keys(row.charges);
  if (ids.length > MAX_TRACKED_CHARGES) {
    for (const id of ids.slice(0, ids.length - MAX_TRACKED_CHARGES)) {
      delete row.charges[id];
    }
  }
  store.devices[deviceHash] = row;
  writeStore(store);
  return true;
}

/**
 * Refund a pre-deducted charge. Idempotent per request id: a second call (or an
 * unknown id) is a no-op. Only quota is returned: the daily device/IP request
 * counters stay consumed so failed or aborted requests still count toward the
 * caps that bound load on the shared trial key.
 * @returns {{ ok: boolean, refunded: boolean, amount: number }}
 */
export function refundTrialCharge(deviceHash, requestId) {
  const store = readStore();
  const row = store.devices[deviceHash];
  const charge = row?.charges?.[requestId];
  if (!row || !charge || charge.refunded) {
    return { ok: true, refunded: false, amount: 0 };
  }
  const amount = Math.max(0, Number(charge.amount) || 0);
  const total = Math.max(TRIAL_QUOTA, Number(row.total_quota) || TRIAL_QUOTA);
  if (!row.revoked) {
    row.remaining_quota = Math.min(
      total,
      (Number(row.remaining_quota) || 0) + amount
    );
  }
  row.used_quota = Math.max(0, (Number(row.used_quota) || 0) - amount);
  charge.refunded = true;
  charge.refunded_at = new Date().toISOString();
  store.devices[deviceHash] = row;
  writeStore(store);
  return { ok: true, refunded: true, amount };
}

/**
 * Proxy one chat completion, deducting estimated quota from the device ledger.
 * @param {{ device_id: string, messages: object[], ip?: string, soft_fp?: string, remote_host?: string, headers?: object, access_token?: string, bind_token?: string, temperature?: number, action?: string, stream?: boolean, has_vision?: boolean, thinking?: boolean|object }} input
 */
export async function trialChat(input) {
  if (!hasTrialUpstream()) {
    console.error("[ext-trial] CD_EXT_TRIAL_KEY is not set");
    return {
      ok: false,
      status: UPSTREAM_BUSY_STATUS,
      error: UPSTREAM_BUSY_CODE,
      message: UPSTREAM_BUSY_MESSAGE,
      need_login: false,
      retryable: true,
    };
  }

  const v = validateDeviceId(input.device_id);
  if (!v.ok) return { ...v, status: 400 };

  let deviceHash = hashDeviceId(v.device_id);
  let store = readStore();
  let grantHash = resolveGrantHash(store, deviceHash);
  let row = store.devices[grantHash];
  if (!row) {
    // Lazy claim on first chat (same anti-abuse as explicit claim).
    const claimed = claimDeviceTrial({
      device_id: v.device_id,
      ip: input.ip,
      soft_fp: input.soft_fp,
      remote_host: input.remote_host,
      headers: input.headers,
      user_agent: input.user_agent,
      accept_language: input.accept_language,
      access_token: input.access_token,
      bind_token: input.bind_token,
    });
    if (claimed.prefer_account) {
      return {
        ...claimed,
        ok: false,
        status: 401,
        error: "prefer_account",
        need_login: false,
      };
    }
    if (!claimed.ok) {
      const rateLimited =
        claimed.error === "ip_claim_rate_limited" ||
        claimed.error === "fp_claim_rate_limited" ||
        claimed.error === "global_claim_rate_limited";
      return { ...claimed, status: rateLimited ? 429 : 400 };
    }
    // re-read after claim
    store = readStore();
    deviceHash = hashDeviceId(v.device_id);
    grantHash = resolveGrantHash(store, deviceHash);
    row = store.devices[grantHash];
  }
  deviceHash = grantHash;

  if (!row || row.revoked || Number(row.remaining_quota) <= 0) {
    return {
      ...publicDevice(row || { remaining_quota: 0, revoked: true }, deviceHash),
      ok: false,
      status: 402,
      error: "trial_exhausted",
      need_login: true,
      message: "设备试用额度已用完，请前往 CacheDeep 控制台登录并绑定账户 Deep。",
      console_url: "https://cachedeep.com/console/?ext=1",
    };
  }

  const day = utcDay();
  const ip = trialAbuseIp(input);
  const deviceDayCount = Number(row.chats_by_day?.[day] || 0) + 1;
  if (deviceDayCount > CHATS_PER_DEVICE_DAY) {
    return {
      ok: false,
      status: 429,
      error: "device_chat_rate_limited",
      detail: `本设备今日试用请求已达上限（${CHATS_PER_DEVICE_DAY}）`,
    };
  }
  const ipChatKey = `${ip}:${day}`;
  const ipChatCount = Number(store.ip_chats[ipChatKey] || 0) + 1;
  if (ipChatCount > CHATS_PER_IP_DAY) {
    return {
      ok: false,
      status: 429,
      error: "ip_chat_rate_limited",
      detail: `本 IP 今日试用请求已达上限（${CHATS_PER_IP_DAY}）`,
    };
  }

  const messages = Array.isArray(input.messages) ? input.messages : null;
  if (!messages || messages.length === 0) {
    return { ok: false, status: 400, error: "messages_required" };
  }
  // Cap payload size (selection assistants).
  const blob = JSON.stringify(messages);
  if (blob.length > 48_000) {
    return { ok: false, status: 400, error: "messages_too_large" };
  }

  const hasVision =
    Boolean(input.has_vision) || messagesHaveVision(messages);
  const upstreamModel = resolveExtUpstreamModel({ hasVision });
  const wantStream = Boolean(input.stream);

  const body = {
    model: upstreamModel,
    temperature:
      input.temperature != null && Number.isFinite(Number(input.temperature))
        ? Number(input.temperature)
        : 0.3,
    messages,
    stream: wantStream,
  };
  // Translate: thinking off.
  if (input.thinking === false || input.action === "translate") {
    body.thinking = false;
  }

  const requestId = String(input.request_id || "").trim() || mintRequestId();
  const logUpstream = (kind, detail) => {
    console.error(
      `[ext-trial] upstream failure req=${requestId} kind=${kind} ${detail || ""}`.trim()
    );
  };
  const busy = (kind, detail, refunded) => {
    logUpstream(kind, detail);
    const cur = readStore().devices[deviceHash];
    return {
      ok: false,
      status: UPSTREAM_BUSY_STATUS,
      error: UPSTREAM_BUSY_CODE,
      message: UPSTREAM_BUSY_MESSAGE,
      need_login: false,
      retryable: true,
      request_id: requestId,
      refunded: Boolean(refunded),
      trial: cur ? publicDevice(cur, deviceHash) : undefined,
    };
  };

  // Streams are charged up front (per request id) and refunded on failure.
  let precharged = false;
  if (wantStream) {
    precharged = chargeTrialUpfront({
      deviceHash,
      requestId,
      amount: STREAM_SOFT_SPEND,
      day,
      ipChatKey,
    });
    if (!precharged) {
      return {
        ok: false,
        status: 402,
        error: "trial_exhausted",
        need_login: true,
        message: "设备试用额度已用完，请前往 CacheDeep 控制台登录并绑定账户 Deep。",
        console_url: "https://cachedeep.com/console/?ext=1",
      };
    }
  }

  let upstreamRes;
  let upstreamText;
  const ctrl = new AbortController();
  let abortTimer = setTimeout(() => ctrl.abort(), upstreamTimeoutMs());
  const sig = input.signal;
  const onClientAbort = () => ctrl.abort();
  if (sig) {
    if (sig.aborted) ctrl.abort();
    else sig.addEventListener("abort", onClientAbort, { once: true });
  }
  try {
    const upHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${trialUpstreamKey()}`,
    };
    const forcePool = extForcePoolHeader({ hasVision });
    if (forcePool) upHeaders["X-CD-Force-Pool"] = forcePool;
    upstreamRes = await fetch(upstreamChatUrl(), {
      method: "POST",
      headers: upHeaders,
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(abortTimer);
    abortTimer = null;
    if (!upstreamRes.ok) {
      abortTimer = setTimeout(() => ctrl.abort(), errorBodyTimeoutMs());
      upstreamText = await upstreamRes.text().catch(() => "");
      const refunded = precharged
        ? refundTrialCharge(deviceHash, requestId).refunded
        : false;
      return busy(
        "http",
        `status=${upstreamRes.status} body=${summarizeUpstream(upstreamText)}`,
        refunded
      );
    }
    if (wantStream) {
      const cur = readStore().devices[deviceHash] || row;
      return {
        ok: true,
        stream: true,
        upstreamRes,
        request_id: requestId,
        device_hash: deviceHash,
        trial: publicDevice(cur, deviceHash),
        public_model: TRIAL_MODEL,
        route: hasVision ? "flash" : "eco",
        spent_quota: STREAM_SOFT_SPEND,
        spent_deep: STREAM_SOFT_SPEND / QUOTA_PER_DEEP,
      };
    }
    abortTimer = setTimeout(() => ctrl.abort(), nonStreamTotalTimeoutMs());
    upstreamText = await upstreamRes.text();
  } catch (e) {
    const refunded = precharged
      ? refundTrialCharge(deviceHash, requestId).refunded
      : false;
    return busy("fetch", summarizeUpstream(e?.message || e), refunded);
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
    if (sig) sig.removeEventListener("abort", onClientAbort);
  }

  let json = null;
  try {
    json = upstreamText ? JSON.parse(upstreamText) : null;
  } catch {
    json = null;
  }

  if (json?.error || !Array.isArray(json?.choices) || !json.choices.length) {
    return busy("bad_body", summarizeUpstream(upstreamText), false);
  }

  const usage = json?.usage || {};
  const spent = estimateQuotaFromUsage(usage);
  const before = Number(row.remaining_quota) || 0;
  const after = Math.max(0, before - spent);

  // Re-load + write under fresh read to reduce lost updates.
  const fresh = readStore();
  const cur = fresh.devices[deviceHash];
  if (!cur || cur.revoked) {
    return {
      ok: false,
      status: 402,
      error: "trial_exhausted",
      need_login: true,
      message: "设备试用额度已用完，请前往 CacheDeep 控制台登录并绑定账户 Deep。",
      console_url: "https://cachedeep.com/console/?ext=1",
    };
  }
  const remBefore = Number(cur.remaining_quota) || 0;
  const remAfter = Math.max(0, remBefore - spent);
  cur.remaining_quota = remAfter;
  cur.used_quota = (Number(cur.used_quota) || 0) + spent;
  cur.request_count = (Number(cur.request_count) || 0) + 1;
  cur.chats_by_day = cur.chats_by_day || {};
  cur.chats_by_day[day] = (Number(cur.chats_by_day[day]) || 0) + 1;
  cur.last_seen_at = new Date().toISOString();
  cur.last_ip = ip;
  if (input.soft_fp) cur.soft_fp = String(input.soft_fp).slice(0, 128);
  fresh.devices[deviceHash] = cur;
  fresh.ip_chats[ipChatKey] = (Number(fresh.ip_chats[ipChatKey]) || 0) + 1;
  writeStore(fresh);

  return {
    ok: true,
    status: 200,
    completion: json,
    trial: {
      ...publicDevice(cur, deviceHash),
      spent_quota: spent,
      spent_deep: spent / QUOTA_PER_DEEP,
      remaining_before: remBefore,
      remaining_after: remAfter,
    },
    public_model: TRIAL_MODEL,
    route: hasVision ? "flash" : "eco",
    need_login: remAfter <= 0,
  };
}

/**
 * Wait for the first content chunk of a stream returned by trialChat.
 * On failure (no content / error event / timeout) the up-front charge is
 * refunded and a clean busy payload is returned instead of upstream bytes.
 */
export async function settleTrialStream(result, opts = {}) {
  const primed = await primeUpstreamStream(result.upstreamRes, {
    signal: opts.signal,
    timeoutMs:
      opts.timeoutMs ||
      Number(process.env.CD_EXT_TRIAL_FIRST_CHUNK_TIMEOUT_MS) ||
      45_000,
  });
  if (primed.ok) return primed;
  const refund = refundTrialCharge(result.device_hash, result.request_id);
  console.error(
    `[ext-trial] stream failed before content req=${result.request_id} reason=${summarizeUpstream(primed.reason)} refunded=${refund.refunded}`
  );
  const cur = readStore().devices[result.device_hash];
  return {
    ok: false,
    status: UPSTREAM_BUSY_STATUS,
    refunded: refund.refunded,
    body: upstreamBusyBody({
      request_id: result.request_id,
      trial: cur ? publicDevice(cur, result.device_hash) : undefined,
    }),
  };
}

/** Mint a device_id suitable for chrome.storage.local (opaque). */
export function mintDeviceIdBytes() {
  return randomBytes(32).toString("base64url");
}
