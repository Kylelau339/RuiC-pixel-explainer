/**
 * New API admin client for wallet credit, user lookup, and usage logs.
 * Requires CD_NEWAPI_ADMIN_TOKEN (never logged).
 */
import { toNewApiUserId } from "./free-cards.js";

export const QUOTA_PER_USD = 500000;
/** 1 Deep = 0.1 USD ledger → 50_000 quota points. */
export const QUOTA_PER_DEEP = QUOTA_PER_USD * 0.1;

export function newApiBase() {
  return (
    process.env.CD_NEWAPI_BASE ||
    process.env.NEW_API_BASE ||
    "http://127.0.0.1:3001"
  ).replace(/\/$/, "");
}

export function newApiAdminToken() {
  return (
    process.env.CD_NEWAPI_ADMIN_TOKEN ||
    process.env.NEW_API_TOKEN ||
    ""
  );
}

export function newApiAdminUserId() {
  return process.env.CD_NEWAPI_ADMIN_USER_ID || "1";
}

export function hasNewApiAdmin() {
  return Boolean(newApiAdminToken());
}

function adminHeaders(extra = {}) {
  const token = newApiAdminToken();
  return {
    Authorization: `Bearer ${token}`,
    "New-Api-User": String(newApiAdminUserId()),
    Accept: "application/json",
    ...extra,
  };
}

const ADMIN_READ_TIMEOUT_MS = 20_000;
const ADMIN_WRITE_TIMEOUT_MS = 60_000;

function adminTimeoutMs(opts, method) {
  const override = Number(opts.timeoutMs ?? process.env.CD_NEWAPI_ADMIN_TIMEOUT_MS);
  if (Number.isFinite(override) && override > 0) return Math.floor(override);
  return method === "GET" || method === "HEAD" ? ADMIN_READ_TIMEOUT_MS : ADMIN_WRITE_TIMEOUT_MS;
}

function adminFetchSignal(opts, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!opts.signal) return { signal: timeout, timeout };
  if (typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([opts.signal, timeout]), timeout };
  }
  return { signal: opts.signal, timeout };
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: object, query?: Record<string,string|number|undefined>, signal?: AbortSignal, timeoutMs?: number }} [opts]
 */
export async function newApiAdminFetch(path, opts = {}) {
  const token = newApiAdminToken();
  if (!token) {
    const err = new Error("CD_NEWAPI_ADMIN_TOKEN unset");
    err.code = "no_admin_token";
    throw err;
  }
  const url = new URL(
    path.startsWith("http") ? path : `${newApiBase()}${path}`
  );
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v != null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  const method = opts.method || (opts.body != null ? "POST" : "GET");
  const { signal, timeout } = adminFetchSignal(opts, adminTimeoutMs(opts, method));
  let res;
  try {
    res = await fetch(url.toString(), {
      method,
      headers: adminHeaders(
        opts.body != null ? { "Content-Type": "application/json" } : {}
      ),
      body: opts.body != null ? JSON.stringify(opts.body) : undefined,
      signal,
    });
  } catch (e) {
    if (timeout.aborted || opts.signal?.aborted || e?.name === "AbortError" || e?.name === "TimeoutError") {
      const err = new Error("newapi_timeout");
      err.code = "newapi_timeout";
      err.name = "AbortError";
      throw err;
    }
    throw e;
  }
  let data = null;
  let text;
  try {
    text = await res.text();
  } catch (e) {
    if (timeout.aborted || opts.signal?.aborted || e?.name === "AbortError" || e?.name === "TimeoutError") {
      const err = new Error("newapi_timeout");
      err.code = "newapi_timeout";
      err.name = "AbortError";
      throw err;
    }
    throw e;
  }
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  if (!res.ok || data?.success === false) {
    const err = new Error(
      data?.message || data?.error || `newapi_${res.status}`
    );
    err.status = res.status;
    err.body = data;
    err.code = data?.message_key || "newapi_error";
    throw err;
  }
  return data;
}

/** New API status: 1 enabled, 2 disabled (common.UserStatus*). */
export const USER_STATUS_ENABLED = 1;
export const USER_STATUS_DISABLED = 2;

const SENSITIVE_USER_KEYS = new Set([
  "password",
  "original_password",
  "verification_code",
  "access_token",
  "DeletedAt",
]);

/**
 * Strip secrets / internal fields before returning to Admin UI.
 * Adds Deep display fields from quota points.
 * @param {object|null} user
 */
export function publicUser(user) {
  if (!user || typeof user !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(user)) {
    if (SENSITIVE_USER_KEYS.has(k)) continue;
    out[k] = v;
  }
  const quota = Number(user.quota || 0);
  const used = Number(user.used_quota || 0);
  out.deep = quota / QUOTA_PER_DEEP;
  out.used_deep = used / QUOTA_PER_DEEP;
  out.remaining_deep = (quota - used) / QUOTA_PER_DEEP;
  out.status_label =
    Number(user.status) === USER_STATUS_DISABLED ? "disabled" : "enabled";
  out.pay_user_id = `cd_uid_${user.id}`;
  return out;
}

function normalizeUserPage(data, page, pageSize) {
  const raw = data?.data;
  let items = [];
  let total = 0;
  let p = page;
  let size = pageSize;
  if (Array.isArray(raw)) {
    items = raw;
    total = raw.length;
  } else if (raw && typeof raw === "object") {
    items = Array.isArray(raw.items) ? raw.items : [];
    total = Number(raw.total ?? items.length);
    p = Number(raw.page ?? page);
    size = Number(raw.page_size ?? pageSize);
  }
  return {
    items: items.map(publicUser).filter(Boolean),
    total,
    page: p,
    page_size: size,
  };
}

/** Paginated admin user list. */
export async function listUsers({ page = 1, pageSize = 20, sortBy, sortOrder } = {}) {
  const data = await newApiAdminFetch("/api/user/", {
    query: {
      p: page,
      page_size: pageSize,
      sort_by: sortBy || undefined,
      sort_order: sortOrder || undefined,
    },
  });
  return normalizeUserPage(data, page, pageSize);
}

/** Search users by keyword / group / role / status. */
export async function searchUsers({
  keyword = "",
  group = "",
  role,
  status,
  page = 1,
  pageSize = 20,
  sortBy,
  sortOrder,
} = {}) {
  const data = await newApiAdminFetch("/api/user/search", {
    query: {
      keyword: keyword || undefined,
      group: group || undefined,
      role: role != null && role !== "" ? role : undefined,
      status: status != null && status !== "" ? status : undefined,
      p: page,
      page_size: pageSize,
      sort_by: sortBy || undefined,
      sort_order: sortOrder || undefined,
    },
  });
  return normalizeUserPage(data, page, pageSize);
}

/**
 * Exact username existence via admin search (case-insensitive).
 * Returns only a boolean — never other user fields to callers.
 * @param {string} username
 * @returns {Promise<boolean>}
 */
export async function usernameExists(username) {
  const name = String(username || "")
    .trim()
    .toLowerCase();
  if (!name) return false;
  const page = await searchUsers({ keyword: name, page: 1, pageSize: 50 });
  const items = Array.isArray(page?.items) ? page.items : [];
  return items.some(
    (u) => String(u?.username || "").trim().toLowerCase() === name
  );
}

/** Fetch New API user by numeric id (includes inviter_id). */
export async function getUserById(userId) {
  const id = toNewApiUserId(userId);
  if (!id) return null;
  const data = await newApiAdminFetch(`/api/user/${id}`);
  return data?.data || null;
}

/**
 * Update user profile fields (email / group / display_name / quota absolute).
 * Does not change role. Status changes should use manageUserStatus (needs proof).
 * @param {string|number} userId
 * @param {{ email?: string, group?: string, display_name?: string, username?: string, quota_deep?: number, note?: string }} patch
 */
export async function updateUserFields(userId, patch = {}) {
  const id = Number(toNewApiUserId(userId));
  if (!(id > 0)) {
    return { ok: false, error: "invalid_user_id" };
  }
  const user = await getUserById(id);
  if (!user) return { ok: false, error: "not_found" };

  const body = {
    id,
    username: patch.username != null ? String(patch.username).trim() : user.username,
    display_name:
      patch.display_name != null
        ? String(patch.display_name)
        : user.display_name || user.username,
    email: patch.email != null ? String(patch.email) : user.email || "",
    group: patch.group != null ? String(patch.group) : user.group || "default",
    quota: user.quota,
    status: user.status,
    role: user.role,
  };
  if (!body.username) return { ok: false, error: "username_required" };

  if (patch.quota_deep != null && patch.quota_deep !== "") {
    const deep = Number(patch.quota_deep);
    if (!Number.isFinite(deep) || deep < 0) {
      return { ok: false, error: "invalid_quota_deep" };
    }
    // Prefer atomic override via manage; fall back to PUT absolute.
    const quota = Math.round(deep * QUOTA_PER_DEEP);
    try {
      await newApiAdminFetch("/api/user/manage", {
        method: "POST",
        body: { id, action: "add_quota", mode: "override", value: quota },
      });
      body.quota = quota;
    } catch {
      body.quota = quota;
    }
  }

  try {
    await newApiAdminFetch("/api/user/", { method: "PUT", body });
    const next = await getUserById(id);
    return { ok: true, user: publicUser(next) };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "update_failed",
      code: e.code,
      status: e.status,
    };
  }
}

/**
 * Debit Deep (subtract quota). Amount must be > 0.
 */
export async function debitNewApiDeep(userId, deep, note = "") {
  const id = Number(toNewApiUserId(userId));
  const amount = Number(deep);
  if (!(id > 0) || !(amount > 0)) {
    return { ok: false, error: "invalid_args" };
  }
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token" };
  }
  const quota = Math.round(amount * QUOTA_PER_DEEP);
  try {
    await newApiAdminFetch("/api/user/manage", {
      method: "POST",
      body: { id, action: "add_quota", mode: "subtract", value: quota },
    });
    return { ok: true, quota, deep: amount, note: note || undefined };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "debit_failed",
      status: e.status,
      code: e.code,
    };
  }
}

/**
 * Issue New API step-up proof then enable/disable user.
 * Requires operator password (or 2FA code) — PAT alone is not enough.
 * @param {object} opts
 * @param {string} opts.accessToken - operator Bearer (session or PAT)
 * @param {string|number} opts.operatorUserId - New-Api-User for operator
 * @param {string|number} opts.targetUserId
 * @param {"enable"|"disable"} opts.action
 * @param {string} [opts.password]
 * @param {string} [opts.code] - 2FA code when method=2fa
 * @param {"password"|"2fa"} [opts.method]
 */
export async function manageUserStatus(opts) {
  const targetId = Number(toNewApiUserId(opts.targetUserId));
  const action = String(opts.action || "");
  if (!(targetId > 0) || !["enable", "disable"].includes(action)) {
    return { ok: false, error: "invalid_args" };
  }
  const token = String(opts.accessToken || "").trim();
  const operatorId = String(opts.operatorUserId || "").trim();
  if (!token || !operatorId) {
    return { ok: false, error: "missing_operator_session" };
  }

  const method = opts.method || (opts.code ? "2fa" : "password");
  const verifyBody = {
    method,
    scope: "admin.user.manage",
    context: { user_id: targetId, action },
  };
  if (method === "password") {
    if (!opts.password) return { ok: false, error: "password_required" };
    verifyBody.password = String(opts.password);
  } else {
    if (!opts.code) return { ok: false, error: "code_required" };
    verifyBody.code = String(opts.code);
  }

  const verifyRes = await fetch(`${newApiBase()}/api/verify`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "New-Api-User": operatorId,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(verifyBody),
  });
  const verifyData = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok || verifyData?.success === false) {
    return {
      ok: false,
      error: verifyData?.code || verifyData?.message || "verify_failed",
      status: verifyRes.status,
      detail: verifyData?.message,
    };
  }
  const proof =
    verifyData?.data?.proof_token ||
    verifyData?.data?.token ||
    verifyData?.data?.proof ||
    "";
  if (!proof) {
    return { ok: false, error: "proof_missing", detail: "verify returned no proof_token" };
  }

  const manageRes = await fetch(`${newApiBase()}/api/user/manage`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "New-Api-User": operatorId,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Security-Proof": proof,
    },
    body: JSON.stringify({ id: targetId, action }),
  });
  const manageData = await manageRes.json().catch(() => ({}));
  if (!manageRes.ok || manageData?.success === false) {
    return {
      ok: false,
      error: manageData?.code || manageData?.message || "manage_failed",
      status: manageRes.status,
      detail: manageData?.message,
    };
  }
  const next = await getUserById(targetId).catch(() => null);
  return { ok: true, action, user: publicUser(next), data: manageData?.data || null };
}

/** Resolve inviter New API id for an invitee (0/null if none). */
/**
 * Resolve New API inviter for invitee.
 * @returns {Promise<string|null|{error:string}>}
 *   - string: inviter id
 *   - null: confirmed organic (user known, no inviter)
 *   - {error}: transient lookup failure (retry)
 */
export async function resolveInviterId(inviteeUserId) {
  // Dry smoke hooks (no New API admin required)
  if (process.env.CD_INVITE_SMOKE_MOCK_CREDIT === "1") {
    if (process.env.CD_INVITE_SMOKE_INVITER_ID) {
      return String(process.env.CD_INVITE_SMOKE_INVITER_ID);
    }
    const id = String(inviteeUserId || "").replace(/^cd_uid_/, "");
    const idStr = String(inviteeUserId || "");
    const splitIds = (env) =>
      String(process.env[env] || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    const emptyIds = splitIds("CD_INVITE_SMOKE_EMPTY_USER_IDS");
    if (emptyIds.includes(idStr) || emptyIds.includes(id)) {
      // Unknown / empty user → soft-hold, never organic
      return { error: "user_not_found" };
    }
    const organicIds = splitIds("CD_INVITE_SMOKE_ORGANIC_IDS");
    if (
      process.env.CD_INVITE_SMOKE_ORGANIC === "1" ||
      organicIds.includes(idStr) ||
      organicIds.includes(id)
    ) {
      // Known user with inviter_id ≤ 0 (confirmed organic at New API)
      return null;
    }
    // Unconfigured mock resolve — treat as transient (do not fake organic)
    return { error: "smoke_resolve_unconfigured" };
  }
  try {
    const user = await getUserById(inviteeUserId);
    // Missing/empty/shape mismatch → transient, NOT organic
    if (!user || typeof user !== "object") {
      return { error: "user_not_found" };
    }
    // User object present: inviter_id ≤ 0 means confirmed organic
    const inv = Number(user.inviter_id || 0);
    return inv > 0 ? String(inv) : null;
  } catch (e) {
    return { error: e.message || "resolve_failed" };
  }
}

/**
 * Privacy-safe email for console「好友狀態」(mask local part).
 * @param {string|null|undefined} email
 * @param {string|null|undefined} [fallbackLabel]
 */
export function maskEmail(email, fallbackLabel = "") {
  const e = String(email || "").trim();
  if (e.includes("@")) {
    const [local, domain] = e.split("@");
    const keep = local.slice(0, Math.min(2, Math.max(local.length, 0)));
    return `${keep || "*"}***@${domain}`;
  }
  const label = String(fallbackLabel || "").trim();
  if (label) {
    const keep = label.slice(0, Math.min(2, label.length));
    return `${keep}***`;
  }
  return "（無電郵）";
}

/**
 * List New API users referred by inviter_id (admin token).
 * Stock New API has no user-scoped invitee list — page admin /api/user/.
 * @param {string|number} inviterId
 * @param {{ pageSize?: number, maxPages?: number }} [opts]
 * @returns {Promise<object[]>}
 */
export async function listUsersByInviterId(inviterId, opts = {}) {
  const inv = Number(toNewApiUserId(inviterId));
  if (!(inv > 0)) return [];
  if (!hasNewApiAdmin()) {
    const err = new Error("CD_NEWAPI_ADMIN_TOKEN unset");
    err.code = "no_admin_token";
    throw err;
  }
  const pageSize = Math.min(100, Math.max(1, Number(opts.pageSize) || 100));
  const maxPages = Math.min(50, Math.max(1, Number(opts.maxPages) || 20));
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const result = await listUsers({ page, pageSize });
    const items = Array.isArray(result.items) ? result.items : [];
    for (const u of items) {
      if (Number(u?.inviter_id) === inv) out.push(u);
    }
    const total = Number(result.total);
    if (items.length < pageSize) break;
    if (Number.isFinite(total) && page * pageSize >= total) break;
  }
  return out;
}

/**
 * Credit Deep to New API wallet (admin add_quota).
 * Idempotency is caller's responsibility (sidecar creditedKeys).
 * @param {string|number} userId
 * @param {number} deep
 * @param {string} [note]
 * @param {{ signal?: AbortSignal }} [opts]
 */
export async function creditNewApiDeep(userId, deep, note = "", opts = {}) {
  const id = Number(toNewApiUserId(userId));
  const amount = Number(deep);
  const signal = opts?.signal;
  // Prefetch-only definite failures (safe to retry — fetch never started)
  if (!(id > 0) || !(amount > 0)) {
    return { ok: false, error: "invalid_args", preflight: true };
  }
  // Dry smoke: no real add_quota (paid SKU fence + invite ledger share this helper)
  if (process.env.CD_INVITE_SMOKE_MOCK_CREDIT === "1") {
    if (signal?.aborted) {
      const err = new Error("INVITE_CREDIT_TIMEOUT");
      err.code = "INVITE_CREDIT_TIMEOUT";
      throw err;
    }
    return {
      ok: true,
      mocked: true,
      quota: Math.round(amount * QUOTA_PER_DEEP),
      deep: amount,
      note: note || undefined,
    };
  }
  if (!hasNewApiAdmin()) {
    return {
      ok: false,
      error: "no_admin_token",
      preflight: true,
      detail:
        "CD_NEWAPI_ADMIN_TOKEN unset — Deep credited to sidecar ledger only",
    };
  }
  const quota = Math.round(amount * QUOTA_PER_DEEP);
  try {
    const data = await newApiAdminFetch("/api/user/manage", {
      method: "POST",
      body: {
        id,
        action: "add_quota",
        mode: "add",
        value: quota,
      },
      signal,
    });
    return {
      ok: true,
      quota,
      deep: amount,
      note: note || undefined,
      data: data?.data || null,
    };
  } catch (e) {
    if (e?.name === "AbortError" || signal?.aborted) {
      const err = new Error("INVITE_CREDIT_TIMEOUT");
      err.code = "INVITE_CREDIT_TIMEOUT";
      throw err;
    }
    // POST may have applied — treat as ambiguous (never auto-retry)
    return {
      ok: false,
      error: e.message || "credit_failed",
      status: e.status,
      code: e.code,
      preflight: false,
      ambiguous: true,
    };
  }
}

/** True only for errors returned before fetch is dispatched. */
export function isPreflightCreditError(result) {
  return (
    result?.preflight === true ||
    result?.error === "invalid_args" ||
    result?.error === "no_admin_token"
  );
}

/**
 * Credit raw quota points (for cache-hit rebates).
 * @param {string|number} userId
 * @param {number} quota
 */
export async function creditNewApiQuota(userId, quota) {
  const id = Number(toNewApiUserId(userId));
  const value = Math.round(Number(quota));
  if (!(id > 0) || !(value > 0)) {
    return { ok: false, error: "invalid_args" };
  }
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token" };
  }
  try {
    await newApiAdminFetch("/api/user/manage", {
      method: "POST",
      body: { id, action: "add_quota", mode: "add", value },
    });
    return { ok: true, quota: value };
  } catch (e) {
    // A timeout may have applied after the client stopped waiting. A completed
    // New API rejection, or a failure before the request could apply, is retryable.
    const ambiguous = e?.code === "newapi_timeout" || e?.name === "AbortError" || e?.name === "TimeoutError";
    return {
      ok: false,
      error: e.message || "credit_failed",
      status: e.status,
      code: e.code,
      ambiguous,
    };
  }
}

/**
 * Admin consume logs for a username in [start,end] unix seconds.
 * type=2 → consumption.
 */
export async function listUserConsumeLogs({
  username,
  startTimestamp,
  endTimestamp,
  pageSize = 100,
  page = 1,
}) {
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token", items: [] };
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
    const items = data?.data?.items || data?.data || [];
    return {
      ok: true,
      items: Array.isArray(items) ? items : [],
      total: data?.data?.total,
    };
  } catch (e) {
    return { ok: false, error: e.message || "log_fetch_failed", items: [] };
  }
}

/**
 * Admin quota-add logs for a username. Older New API writes these as manage
 * logs (type 3); newer builds write them as topup logs (type 1).
 */
export async function listUserQuotaAdjustLogs({
  username,
  startTimestamp,
  endTimestamp,
  pageSize = 100,
} = {}) {
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token", items: [] };
  }
  const items = [];
  try {
    for (const type of [1, 3]) {
      for (let page = 1; page <= 5; page += 1) {
        const data = await newApiAdminFetch("/api/log/", {
          query: {
            type,
            username: username || undefined,
            start_timestamp: startTimestamp || undefined,
            end_timestamp: endTimestamp || undefined,
            p: page,
            page_size: pageSize,
          },
        });
        const batch = data?.data?.items || data?.data || [];
        const list = Array.isArray(batch) ? batch : [];
        items.push(...list);
        if (list.length < pageSize) break;
      }
    }
    return { ok: true, items };
  } catch (e) {
    return { ok: false, error: e.message || "log_fetch_failed", items: [] };
  }
}

/**
 * Paginate all consume logs in [start,end] (optional model filter).
 * Caps pages to avoid Admin timeouts.
 */
export async function listConsumeLogs({
  startTimestamp,
  endTimestamp,
  modelName,
  username,
  requestId,
  pageSize = 100,
  maxPages = 50,
} = {}) {
  if (!hasNewApiAdmin()) {
    return { ok: false, error: "no_admin_token", items: [], pages: 0 };
  }
  const items = [];
  let pages = 0;
  let total = null;
  try {
    for (let page = 1; page <= maxPages; page += 1) {
      const data = await newApiAdminFetch("/api/log/", {
        query: {
          type: 2,
          model_name: modelName || undefined,
          username: username || undefined,
          request_id: requestId || undefined,
          start_timestamp: startTimestamp || undefined,
          end_timestamp: endTimestamp || undefined,
          p: page,
          page_size: pageSize,
        },
      });
      pages += 1;
      const batch = data?.data?.items || data?.data || [];
      const list = Array.isArray(batch) ? batch : [];
      if (data?.data?.total != null) total = Number(data.data.total);
      items.push(...list);
      if (list.length < pageSize) break;
      if (total != null && items.length >= total) break;
    }
    const truncated =
      pages >= maxPages &&
      (total == null ? items.length >= maxPages * pageSize : items.length < total);
    return { ok: true, items, pages, total: total ?? items.length, truncated };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "log_fetch_failed",
      items,
      pages,
      total: total ?? items.length,
    };
  }
}

/** Map New API redemption row → Admin UI shape (Deep face value). */
export function publicRedemption(row) {
  if (!row || typeof row !== "object") return null;
  const quota = Number(row.quota || 0);
  const statusNum = Number(row.status);
  let status = "unused";
  if (statusNum === 3 || row.used_user_id) status = "used";
  else if (statusNum === 2) status = "revoked";
  return {
    id: row.id,
    code: row.key || row.code || "",
    name: row.name || "",
    quota,
    deep: quota / QUOTA_PER_DEEP,
    status,
    status_num: statusNum,
    used_by: row.used_user_id || null,
    used_at: row.redeemed_time
      ? new Date(Number(row.redeemed_time) * 1000).toISOString()
      : null,
    created_at: row.created_time
      ? new Date(Number(row.created_time) * 1000).toISOString()
      : null,
    expired_at: row.expired_time
      ? new Date(Number(row.expired_time) * 1000).toISOString()
      : null,
    note: row.name || "",
  };
}

/** List redemption codes (admin). */
export async function listRedemptions({ page = 1, pageSize = 50, keyword } = {}) {
  const query = { p: page, page_size: pageSize };
  const kw = String(keyword || "").trim();
  if (kw) query.keyword = kw;
  const data = await newApiAdminFetch("/api/redemption/", { query });
  const raw = data?.data;
  let items = [];
  let total = 0;
  if (Array.isArray(raw)) {
    items = raw;
    total = raw.length;
  } else if (raw && typeof raw === "object") {
    items = Array.isArray(raw.items) ? raw.items : [];
    total = Number(raw.total ?? items.length);
  }
  return {
    items: items.map(publicRedemption).filter(Boolean),
    total,
    page,
    page_size: pageSize,
  };
}

/**
 * Resolve New API one-shot redemption face value by code (used or unused).
 * Used after /api/user/topup so redeem-record never trusts client deep/credit.
 *
 * Pagination note: when New API returns a bare array, `total` equals that page's
 * length — never treat that as a global total. Keep scanning while pages are full.
 */
export async function findRedemptionByCode(code) {
  const key = String(code || "").trim();
  if (!key) return null;
  if (!hasNewApiAdmin()) return null;
  const needle = key.toUpperCase();
  const match = (row) =>
    String(row?.code || "").trim().toUpperCase() === needle;
  try {
    const keyed = await listRedemptions({ page: 1, pageSize: 100, keyword: key });
    const hit = (keyed.items || []).find(match);
    if (hit && Number(hit.deep) > 0) return hit;
  } catch {
    /* fall through to page scan */
  }
  const pageSize = 100;
  const maxPages = 50;
  for (let page = 1; page <= maxPages; page++) {
    try {
      const batch = await listRedemptions({ page, pageSize });
      const items = batch.items || [];
      const hit = items.find(match);
      if (hit && Number(hit.deep) > 0) return hit;
      if (!items.length) break;
      // Short page ⇒ last page. Do not trust total when it equals this page length.
      if (items.length < pageSize) break;
      const total = Number(batch.total);
      if (
        Number.isFinite(total) &&
        total > items.length &&
        page * pageSize >= total
      ) {
        break;
      }
    } catch {
      break;
    }
  }
  return null;
}

/**
 * Create redemption codes. Face value is Deep → quota points.
 * @param {{ deep: number, count?: number, name?: string, expired_time?: number }} opts
 */
export async function createRedemptions(opts = {}) {
  const deep = Number(opts.deep);
  const count = Math.min(100, Math.max(1, Number(opts.count || 1)));
  if (!(deep > 0)) return { ok: false, error: "invalid_deep" };
  const quota = Math.round(deep * QUOTA_PER_DEEP);
  const name = String(opts.name || opts.note || "cd").slice(0, 20) || "cd";
  try {
    const data = await newApiAdminFetch("/api/redemption/", {
      method: "POST",
      body: {
        name,
        count,
        quota,
        expired_time: Number(opts.expired_time || 0),
      },
    });
    const codes = Array.isArray(data?.data) ? data.data : [];
    return {
      ok: true,
      codes,
      deep,
      quota,
      count: codes.length || count,
      items: codes.map((code) =>
        publicRedemption({
          key: code,
          name,
          quota,
          status: 1,
          created_time: Math.floor(Date.now() / 1000),
        })
      ),
    };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "create_failed",
      code: e.code,
      status: e.status,
    };
  }
}

/** Revoke (disable) a redemption code by id. */
export async function revokeRedemption(id) {
  const rid = Number(id);
  if (!(rid > 0)) return { ok: false, error: "invalid_id" };
  try {
    await newApiAdminFetch("/api/redemption/", {
      method: "PUT",
      body: { id: rid, status: 2 },
    });
    return { ok: true, id: rid };
  } catch (e) {
    try {
      await newApiAdminFetch(`/api/redemption/${rid}`, { method: "DELETE" });
      return { ok: true, id: rid, via: "delete" };
    } catch (e2) {
      return {
        ok: false,
        error: e2.message || e.message || "revoke_failed",
        status: e2.status || e.status,
      };
    }
  }
}

/**
 * Cache-hit quota portion from a consume log (ratio billing).
 * Formula: cache_tokens × cache_ratio × model_ratio × group_ratio
 */
export function hitQuotaFromLog(log) {
  if (!log || Number(log.type) !== 2) return 0;
  let other = log.other;
  if (typeof other === "string") {
    try {
      other = JSON.parse(other || "{}");
    } catch {
      other = {};
    }
  }
  if (!other || typeof other !== "object") return 0;
  const cacheTokens = Number(other.cache_tokens || 0);
  if (!(cacheTokens > 0)) return 0;
  const cacheRatio = Number(other.cache_ratio);
  const modelRatio = Number(other.model_ratio);
  const groupRatio = Number(
    other.user_group_ratio > 0 ? other.user_group_ratio : other.group_ratio
  );
  if (
    !Number.isFinite(cacheRatio) ||
    !Number.isFinite(modelRatio) ||
    !Number.isFinite(groupRatio)
  ) {
    return 0;
  }
  // When launch promo sets cache_ratio=0, hit was already free — nothing to rebate.
  if (cacheRatio === 0) return 0;
  const q = cacheTokens * cacheRatio * modelRatio * groupRatio;
  return Math.max(0, Math.round(q));
}
