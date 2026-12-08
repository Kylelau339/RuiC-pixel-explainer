/**
 * Extension account bind — mint opaque bind tokens after CacheDeep login.
 * User never pastes sk- or Endpoint into the extension UI.
 *
 * Flow:
 * 1. Extension opens console/?ext=1
 * 2. Content script reads cachedeep-newapi-session-v1
 * 3. POST /api/ext/bind with Bearer access JWT + device_id
 * 4. Sidecar creates/reuses New API token "CacheDeep-Extension", stores sk server-side,
 *    returns opaque cdx_… bind_token to the extension.
 * 5. Extension calls /api/ext/chat|/api/ext/account with X-CD-Ext-Token.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { dataDir } from "./env.js";
import { QUOTA_PER_DEEP, newApiBase } from "./newapi.js";
import { fetchSelfAsUser } from "./admin-gate.js";
import {
  deviceSalt,
  estimateQuotaFromUsage,
  TRIAL_MODEL,
  messagesHaveVision,
  resolveExtUpstreamModel,
  extForcePoolHeader,
} from "./ext-trial.js";

export const BIND_TOKEN_NAME = "CacheDeep-Extension";
/** Public display model — eco is internal-only. */
export const BIND_MODEL = TRIAL_MODEL;

/** Max bind mints per user per UTC day (rotating tokens). */
export const BINDS_PER_USER_DAY = Number(
  process.env.CD_EXT_BINDS_PER_USER_DAY || 8
);

/** Max bind mints per IP per UTC day. */
export const BINDS_PER_IP_DAY = Number(
  process.env.CD_EXT_BINDS_PER_IP_DAY || 20
);

const BIND_TOKEN_RE = /^cdx_[A-Za-z0-9_-]{24,128}$/;

function storePath() {
  return (
    process.env.CD_EXT_BIND_PATH ||
    path.join(dataDir(), "ext-binds.json")
  );
}

function emptyStore() {
  return {
    version: 2,
    binds: {},
    by_user_device: {},
    user_binds_by_day: {},
    ip_binds_by_day: {},
  };
}

function readStore() {
  try {
    const file = storePath();
    if (!fs.existsSync(file)) return emptyStore();
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      version: 2,
      binds: raw?.binds && typeof raw.binds === "object" ? raw.binds : {},
      by_user_device:
        raw?.by_user_device && typeof raw.by_user_device === "object"
          ? raw.by_user_device
          : {},
      user_binds_by_day:
        raw?.user_binds_by_day && typeof raw.user_binds_by_day === "object"
          ? raw.user_binds_by_day
          : {},
      ip_binds_by_day:
        raw?.ip_binds_by_day && typeof raw.ip_binds_by_day === "object"
          ? raw.ip_binds_by_day
          : {},
    };
  } catch {
    return emptyStore();
  }
}

function utcDay(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function writeStore(data) {
  const file = storePath();
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

function bindSecret() {
  return (
    process.env.CD_EXT_BIND_SECRET ||
    process.env.CD_EXT_DEVICE_SALT ||
    process.env.CD_PAY_SESSION_SECRET ||
    "cachedeep-ext-bind-dev"
  );
}

function hashBindToken(token) {
  return createHash("sha256")
    .update(`${bindSecret()}:bind:${token}`, "utf8")
    .digest("hex");
}

function mintBindToken() {
  return `cdx_${randomBytes(24).toString("base64url")}`;
}

function userDeviceKey(userId, deviceId) {
  const dh = createHash("sha256")
    .update(`${deviceSalt()}:${String(deviceId || "").trim()}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${userId}:${dh}`;
}

function publicBind(row) {
  const quota = Number(row?.quota) || 0;
  return {
    ok: true,
    bound: true,
    username: row?.username || "",
    user_id: row?.user_id,
    display_name: row?.display_name || row?.username || "",
    remaining_deep: quota / QUOTA_PER_DEEP,
    quota,
    model: BIND_MODEL,
    endpoint: "https://api.cachedeep.com/v1",
    bound_at: row?.bound_at || null,
  };
}

async function newApiUserFetch(accessToken, userId, pathName, opts = {}) {
  const url = `${newApiBase()}${pathName}`;
  const res = await fetch(url, {
    method: opts.method || (opts.body != null ? "POST" : "GET"),
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessToken}`,
      "New-Api-User": String(userId),
      ...(opts.body != null ? { "Content-Type": "application/json" } : {}),
    },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { res, data, text };
}

function normalizeKey(raw) {
  if (!raw) return "";
  if (typeof raw === "string") {
    return raw.startsWith("sk-") ? raw : `sk-${raw}`;
  }
  if (typeof raw === "object") {
    const k = raw.key || raw.token || "";
    return k ? (String(k).startsWith("sk-") ? String(k) : `sk-${k}`) : "";
  }
  return "";
}

/**
 * Create or rotate the dedicated CacheDeep-Extension New API token for this user.
 * Returns the one-time-revealed sk- key (stored only server-side in bind ledger).
 */
export async function mintExtensionApiKey({ accessToken, userId }) {
  const token = String(accessToken || "").trim();
  const uid = String(userId || "").trim();
  if (!token || !uid) {
    return { ok: false, status: 401, error: "missing_session" };
  }

  // List existing tokens; delete prior CacheDeep-Extension rows so we can re-reveal.
  const listed = await newApiUserFetch(token, uid, "/api/token/?p=0&page_size=100");
  if (!listed.res.ok || listed.data?.success === false) {
    return {
      ok: false,
      status: listed.res.status === 401 ? 401 : 502,
      error: "token_list_failed",
      detail: listed.data?.message || listed.text?.slice(0, 200),
    };
  }
  const items =
    listed.data?.data?.items ||
    listed.data?.data ||
    listed.data?.items ||
    [];
  const arr = Array.isArray(items) ? items : [];
  for (const t of arr) {
    if (t?.name === BIND_TOKEN_NAME && t?.id != null) {
      await newApiUserFetch(token, uid, `/api/token/${t.id}`, {
        method: "DELETE",
      });
    }
  }

  const created = await newApiUserFetch(token, uid, "/api/token/", {
    method: "POST",
    body: {
      name: BIND_TOKEN_NAME,
      remain_quota: 0,
      unlimited_quota: true,
      expired_time: -1,
      model_limits_enabled: false,
    },
  });
  if (!created.res.ok || created.data?.success === false) {
    return {
      ok: false,
      status: created.res.status >= 400 ? created.res.status : 502,
      error: "token_create_failed",
      detail: created.data?.message || created.text?.slice(0, 200),
    };
  }

  const again = await newApiUserFetch(token, uid, "/api/token/?p=0&page_size=20");
  const againItems =
    again.data?.data?.items || again.data?.data || again.data?.items || [];
  const againArr = Array.isArray(againItems) ? againItems : [];
  const match =
    againArr.find((t) => t.name === BIND_TOKEN_NAME) || againArr[0];
  if (!match?.id) {
    return { ok: false, status: 502, error: "token_not_found_after_create" };
  }

  const revealed = await newApiUserFetch(
    token,
    uid,
    `/api/token/${match.id}/key`,
    { method: "POST", body: {} }
  );
  const key = normalizeKey(revealed.data?.data ?? revealed.data);
  if (!key) {
    return {
      ok: false,
      status: 502,
      error: "token_reveal_failed",
      detail: revealed.data?.message || "empty_key",
    };
  }

  return {
    ok: true,
    api_key: key,
    token_id: match.id,
    token_name: BIND_TOKEN_NAME,
  };
}

/**
 * Bind logged-in CacheDeep account to this extension device.
 * @param {{ accessToken: string, userId: string|number, device_id?: string, soft_fp?: string, ip?: string }} input
 */
export async function bindExtensionAccount(input) {
  let self;
  try {
    self = await fetchSelfAsUser({
      accessToken: input.accessToken,
      userId: input.userId,
    });
  } catch (e) {
    return {
      ok: false,
      status: e.status || 401,
      error: e.code || "unauthorized",
      message: "请先登录 CacheDeep 控制台，再返回扩展完成绑定。",
    };
  }

  const userId = String(self.id ?? input.userId);
  const quota = Number(self.quota) || 0;
  const day = utcDay();
  const store = readStore();
  const userDayKey = `${userId}:${day}`;
  const userBindCount = Number(store.user_binds_by_day[userDayKey] || 0);
  if (userBindCount >= BINDS_PER_USER_DAY) {
    return {
      ok: false,
      status: 429,
      error: "bind_user_rate_limited",
      message: `今日绑定次数已达上限（${BINDS_PER_USER_DAY}），请稍后再试。`,
    };
  }
  const ip = String(input.ip || "").trim() || "unknown";
  const ipDayKey = `${ip}:${day}`;
  const ipBindCount = Number(store.ip_binds_by_day[ipDayKey] || 0);
  if (ipBindCount >= BINDS_PER_IP_DAY) {
    return {
      ok: false,
      status: 429,
      error: "bind_ip_rate_limited",
      message: "今日绑定过于频繁，请稍后再试。",
    };
  }

  const minted = await mintExtensionApiKey({
    accessToken: input.accessToken,
    userId,
  });
  if (!minted.ok) return minted;

  const bindToken = mintBindToken();
  const tokenHash = hashBindToken(bindToken);
  const now = new Date().toISOString();

  // Revoke prior bind for same user+device (opaque token rotated).
  const udKey = userDeviceKey(userId, input.device_id || "nodevice");
  const prevHash = store.by_user_device[udKey];
  if (prevHash && store.binds[prevHash]) {
    store.binds[prevHash].revoked = true;
    store.binds[prevHash].revoked_at = now;
    // Scrub prior sk so a leaked ledger row cannot keep serving.
    store.binds[prevHash].api_key = "";
  }

  store.binds[tokenHash] = {
    user_id: userId,
    username: self.username || "",
    display_name: self.display_name || self.username || "",
    api_key: minted.api_key,
    token_id: minted.token_id,
    quota,
    device_id_present: Boolean(input.device_id),
    soft_fp: String(input.soft_fp || "").slice(0, 128) || null,
    bound_at: now,
    last_seen_at: now,
    bind_ip: ip,
    revoked: false,
  };
  store.by_user_device[udKey] = tokenHash;
  store.user_binds_by_day[userDayKey] = userBindCount + 1;
  store.ip_binds_by_day[ipDayKey] = ipBindCount + 1;
  writeStore(store);

  // Never include api_key / sk in the HTTP response.
  return {
    ...publicBind(store.binds[tokenHash]),
    bind_token: bindToken,
    message: "已连接 CacheDeep 账户。扩展将使用账户 Deep，无需填写 API Key。",
  };
}

export function validateBindToken(raw) {
  const token = String(raw || "").trim();
  if (!BIND_TOKEN_RE.test(token)) {
    return { ok: false, error: "invalid_bind_token" };
  }
  return { ok: true, bind_token: token };
}

export function lookupBind(rawToken) {
  const v = validateBindToken(rawToken);
  if (!v.ok) return v;
  const store = readStore();
  const hash = hashBindToken(v.bind_token);
  const row = store.binds[hash];
  if (!row || row.revoked || !row.api_key) {
    return { ok: false, error: "bind_not_found", need_login: true };
  }
  return { ok: true, hash, row, bind_token: v.bind_token };
}

export function bindAccountStatus(rawToken) {
  const found = lookupBind(rawToken);
  if (!found.ok) {
    return {
      ok: false,
      bound: false,
      need_login: true,
      error: found.error,
    };
  }
  return publicBind(found.row);
}

export function revokeBind(rawToken) {
  const found = lookupBind(rawToken);
  if (!found.ok) return { ok: false, error: found.error };
  const store = readStore();
  const row = store.binds[found.hash];
  if (!row) return { ok: false, error: "bind_not_found" };
  row.revoked = true;
  row.revoked_at = new Date().toISOString();
  row.api_key = "";
  store.binds[found.hash] = row;
  writeStore(store);
  return { ok: true, revoked: true };
}

function upstreamChatUrl() {
  const routing = String(process.env.CD_ROUTING_PROXY_URL || "").replace(
    /\/$/,
    ""
  );
  if (routing) return `${routing}/v1/chat/completions`;
  return `${newApiBase()}/v1/chat/completions`;
}

/**
 * Proxy chat with bound account API key.
 * Text-only → internal eco; any vision/image → Flash. Clients always see BIND_MODEL.
 * @param {{ bind_token: string, messages: object[], temperature?: number, stream?: boolean, thinking?: boolean|object, action?: string, has_vision?: boolean }} input
 */
export async function bindChat(input) {
  const found = lookupBind(input.bind_token);
  if (!found.ok) {
    return {
      ok: false,
      status: 401,
      error: found.error || "bind_not_found",
      need_login: true,
      message: "账户未绑定或已失效，请重新登录 CacheDeep。",
    };
  }

  const messages = Array.isArray(input.messages) ? input.messages : null;
  if (!messages || messages.length === 0) {
    return { ok: false, status: 400, error: "messages_required" };
  }
  const blob = JSON.stringify(messages);
  if (blob.length > 96_000) {
    return { ok: false, status: 400, error: "messages_too_large" };
  }

  const hasVision =
    Boolean(input.has_vision) || messagesHaveVision(messages);
  const upstreamModel = resolveExtUpstreamModel({ hasVision });

  const body = {
    model: upstreamModel,
    temperature:
      input.temperature != null && Number.isFinite(Number(input.temperature))
        ? Number(input.temperature)
        : 0.3,
    messages,
    stream: Boolean(input.stream),
  };

  // Translate / flash: disable thinking when requested.
  if (input.thinking === false) {
    body.thinking = false;
  } else if (input.thinking && typeof input.thinking === "object") {
    body.thinking = input.thinking;
  }

  let upstreamRes;
  try {
    const upHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${found.row.api_key}`,
    };
    const forcePool = extForcePoolHeader({ hasVision });
    if (forcePool) upHeaders["X-CD-Force-Pool"] = forcePool;
    upstreamRes = await fetch(upstreamChatUrl(), {
      method: "POST",
      headers: upHeaders,
      body: JSON.stringify(body),
    });
  } catch (e) {
    return {
      ok: false,
      status: 502,
      error: "upstream_fetch_failed",
      detail: e?.message || String(e),
    };
  }

  // Touch last_seen
  try {
    const store = readStore();
    if (store.binds[found.hash]) {
      store.binds[found.hash].last_seen_at = new Date().toISOString();
      writeStore(store);
    }
  } catch {
    /* ignore */
  }

  if (input.stream) {
    return {
      ok: true,
      stream: true,
      upstreamRes,
      account: publicBind(found.row),
      public_model: BIND_MODEL,
      route: hasVision ? "flash" : "eco",
    };
  }

  const upstreamText = await upstreamRes.text();
  let json = null;
  try {
    json = upstreamText ? JSON.parse(upstreamText) : null;
  } catch {
    json = null;
  }

  if (!upstreamRes.ok) {
    const apiMsg =
      json?.error?.message ||
      json?.message ||
      (upstreamText && upstreamText.slice(0, 240)) ||
      `HTTP ${upstreamRes.status}`;
    const needLogin =
      upstreamRes.status === 401 ||
      upstreamRes.status === 403 ||
      upstreamRes.status === 402 ||
      /balance|quota|credit|insufficient/i.test(apiMsg);
    return {
      ok: false,
      status: upstreamRes.status >= 400 && upstreamRes.status < 600
        ? upstreamRes.status
        : 502,
      error: needLogin ? "account_quota" : "upstream_error",
      need_login: needLogin,
      message: needLogin
        ? "账户余额不足或授权失效。请前往控制台充值 Deep 或重新绑定。"
        : apiMsg,
    };
  }

  // Soft usage note (account billed by New API; we only estimate for UI).
  const spent = estimateQuotaFromUsage(json?.usage || {});

  return {
    ok: true,
    status: 200,
    completion: json,
    account: publicBind(found.row),
    spent_quota: spent,
    spent_deep: spent / QUOTA_PER_DEEP,
    public_model: BIND_MODEL,
    route: hasVision ? "flash" : "eco",
  };
}

/** Extract bind token from headers / body. */
export function extractBindToken(req, body = {}) {
  const h =
    req.headers["x-cd-ext-token"] ||
    req.headers["x-cd-bind-token"] ||
    "";
  if (h) return String(h).trim();
  const auth = String(req.headers.authorization || "");
  if (auth.toLowerCase().startsWith("bearer cdx_")) {
    return auth.slice(7).trim();
  }
  return String(body.bind_token || body.bindToken || "").trim();
}

/** HMAC helper exported for tests. */
export function _hashBindTokenForTest(token) {
  return hashBindToken(token);
}
