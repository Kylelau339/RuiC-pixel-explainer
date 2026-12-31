/**
 * CacheDeep console → live New API client.
 * Base: https://api.cachedeep.com (also same-origin via Caddy /api/*).
 * Auth: Bearer access_token + New-Api-User.
 * Ledger quota: 500000 = 1 USD; UI shows Deep via currency.js.
 */

export const API_ROOT = "https://api.cachedeep.com";
/**
 * Prefer same-origin when on cachedeep.com so cookies/CORS stay simple.
 * Returns "" for same-origin (falsy — callers must use nullish coalescing, not ||).
 */
export function resolveApiRoot() {
  try {
    const host = location.hostname;
    if (host === "cachedeep.com" || host === "www.cachedeep.com" || host === "localhost" || host === "127.0.0.1") {
      return ""; // same-origin /api/* → New API via Caddy (prod) or local proxy
    }
  } catch {
    /* ignore */
  }
  return API_ROOT;
}

export const QUOTA_PER_USD = 500000;
export const LLM_BASE = `${API_ROOT}/v1`;
export const MODEL = "deepseek-v4.1-flash";
export const KIMI_MODEL = "kimi-k3.2-flash";
export const PUBLIC_MODELS = [MODEL, KIMI_MODEL];
/** Standard sell list rate for cache-hit input (USD / 1M tokens). */
export const CACHE_HIT_USD_PER_1M = 0.0015;

const SESSION_KEY = "cachedeep-newapi-session-v1";
const PENDING_KEY = "cachedeep-pending-register-v1";
/** Keep pending signup across email-app tab switches (sessionStorage alone is too fragile on mobile). */
const PENDING_TTL_MS = 2 * 60 * 60 * 1000;
/** @type {null | { username: string, password: string, email: string, aff_code?: string, turnstile?: string, savedAt?: number }} */
let pendingRegisterMemory = null;

/**
 * @typedef {{ accessToken: string, userId: number, username: string, email: string, affCode?: string, expiresAt?: number|null, sid?: string, clientRefreshBy?: number|null }} ApiSession
 */

/** @type {Promise<ApiSession>|null} */
let refreshInFlight = null;
/** @type {ReturnType<typeof setTimeout>|null} */
let proactiveRefreshTimer = null;

/** New API access JWT is 15m by design — schedule refresh on client clock to avoid device skew. */
export const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_MARGIN_MS = 60 * 1000;

/** New API `access_expires_at` is unix seconds; tolerate ms if ever returned. */
export function accessExpiresAtMs(expiresAt) {
  const n = Number(expiresAt);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n;
}

/** Client-side deadline for proactive refresh (skew-safe). */
export function clientRefreshDeadlineMs(session) {
  const n = Number(session?.clientRefreshBy);
  if (Number.isFinite(n) && n > 0) return n;
  const expMs = accessExpiresAtMs(session?.expiresAt);
  if (expMs != null) return Math.max(Date.now() + 5_000, expMs - REFRESH_MARGIN_MS);
  return null;
}

/** @returns {ApiSession|null} */
export function loadApiSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!raw?.accessToken || !raw?.userId) return null;
    return raw;
  } catch {
    return null;
  }
}

/** @param {ApiSession|null} session */
export function saveApiSession(session) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    if (proactiveRefreshTimer) {
      clearTimeout(proactiveRefreshTimer);
      proactiveRefreshTimer = null;
    }
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  scheduleProactiveRefresh();
}

export function clearApiSession() {
  saveApiSession(null);
}

/** Readable session hint cookie (Path=/). Missing ≠ anonymous if refresh cookie still valid. */
export function hasSessionHint() {
  try {
    return /(?:^|;\s*)new_api_has_session=1(?:;|$)/.test(document.cookie || "");
  } catch {
    return false;
  }
}

/** Proactive refresh ~60s before access JWT expiry (15m by design; client clock). */
export function scheduleProactiveRefresh() {
  if (proactiveRefreshTimer) {
    clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
  const s = loadApiSession();
  if (!s?.accessToken) return;
  const deadline = clientRefreshDeadlineMs(s);
  const delay =
    deadline != null
      ? Math.max(5_000, deadline - Date.now())
      : Math.max(5_000, ACCESS_TTL_MS - REFRESH_MARGIN_MS);
  proactiveRefreshTimer = setTimeout(() => {
    refreshAccessToken().catch(() => {
      /* keep local session until a 401 path clears it */
    });
  }, delay);
}

/**
 * Apply login/refresh AuthBundle into localStorage + schedule next refresh.
 * @param {any} data login/refresh JSON body
 * @param {ApiSession|null} [prev]
 * @returns {ApiSession}
 */
function applyAuthBundle(data, prev = null) {
  const bundle = data?.data || data;
  const user = bundle?.user || prev;
  const accessToken = bundle?.access_token;
  if (!accessToken) {
    throw new Error(data?.message || "auth_incomplete");
  }
  const sid = bundle?.session?.sid || prev?.sid || undefined;
  const userId = Number(user?.id ?? prev?.userId);
  if (!userId) {
    throw new Error(data?.message || "auth_incomplete");
  }
  /** @type {ApiSession} */
  const session = {
    accessToken,
    userId,
    username: user?.username || prev?.username || "",
    email: user?.email || prev?.email || "",
    affCode: user?.aff_code || prev?.affCode || "",
    expiresAt: bundle?.access_expires_at ?? prev?.expiresAt ?? null,
    // Skew-safe: refresh on this browser's clock ~60s before nominal 15m TTL.
    clientRefreshBy: Date.now() + ACCESS_TTL_MS - REFRESH_MARGIN_MS,
    sid: sid || undefined,
  };
  saveApiSession(session);
  return session;
}

/**
 * @param {any} raw
 * @returns {null | { username: string, password: string, email: string, aff_code?: string, turnstile?: string, savedAt?: number }}
 */
function normalizePendingRegister(raw) {
  if (!raw || typeof raw !== "object") return null;
  const username = String(raw.username || "").trim().toLowerCase();
  const password = String(raw.password || "");
  const email = String(raw.email || "").trim().toLowerCase();
  if (!username || !password || !email) return null;
  const savedAt = Number(raw.savedAt) || 0;
  if (savedAt > 0 && Date.now() - savedAt > PENDING_TTL_MS) return null;
  /** @type {{ username: string, password: string, email: string, aff_code?: string, turnstile?: string, savedAt?: number }} */
  const out = { username, password, email, savedAt: savedAt || undefined };
  const aff = String(raw.aff_code || "").trim();
  if (aff) out.aff_code = aff;
  const turnstile = String(raw.turnstile || "").trim();
  if (turnstile) out.turnstile = turnstile;
  return out;
}

function readPendingFromStore(store) {
  try {
    return normalizePendingRegister(JSON.parse(store.getItem(PENDING_KEY) || "null"));
  } catch {
    return null;
  }
}

/** Pending signup for OTP verify — memory → sessionStorage → localStorage. */
export function loadPendingRegister() {
  const fromMem = normalizePendingRegister(pendingRegisterMemory);
  if (fromMem) {
    pendingRegisterMemory = fromMem;
    return fromMem;
  }
  const fromSession = readPendingFromStore(sessionStorage);
  if (fromSession) {
    pendingRegisterMemory = fromSession;
    // Re-mirror to localStorage so a later tab discard still recovers.
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify(fromSession));
    } catch {
      /* ignore */
    }
    return fromSession;
  }
  const fromLocal = readPendingFromStore(localStorage);
  if (fromLocal) {
    pendingRegisterMemory = fromLocal;
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(fromLocal));
    } catch {
      /* ignore */
    }
    return fromLocal;
  }
  return null;
}

/** Dual-write pending signup (clears all layers when data is null). */
export function savePendingRegister(data) {
  if (!data) {
    pendingRegisterMemory = null;
    try {
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      /* ignore */
    }
    try {
      localStorage.removeItem(PENDING_KEY);
    } catch {
      /* ignore */
    }
    return;
  }
  const payload = normalizePendingRegister({
    ...data,
    savedAt: Date.now(),
  });
  if (!payload) return;
  pendingRegisterMemory = payload;
  const raw = JSON.stringify(payload);
  try {
    sessionStorage.setItem(PENDING_KEY, raw);
  } catch {
    /* ignore */
  }
  try {
    localStorage.setItem(PENDING_KEY, raw);
  } catch {
    /* ignore */
  }
}

/**
 * Last-resort: rebuild pending from signup form DOM if storage was wiped
 * but the user never left the page (password fields may still be filled).
 * @returns {ReturnType<typeof loadPendingRegister>}
 */
export function pendingRegisterFromSignupDom() {
  try {
    const username = String(document.getElementById("signupUser")?.value || "")
      .trim()
      .toLowerCase();
    const password = String(document.getElementById("signupPass")?.value || "");
    const email = String(document.getElementById("signupEmail")?.value || "")
      .trim()
      .toLowerCase();
    const aff = String(document.getElementById("signupReferral")?.value || "").trim();
    const pending = normalizePendingRegister({
      username,
      password,
      email,
      aff_code: aff || undefined,
      savedAt: Date.now(),
    });
    if (pending) savePendingRegister(pending);
    return pending;
  } catch {
    return null;
  }
}

/** Resolve pending signup for verify submit (storage + DOM fallback). */
export function resolvePendingRegister() {
  return loadPendingRegister() || pendingRegisterFromSignupDom();
}

/** Paint signup inputs from pending blob (used when user goes back). */
export function hydrateSignupFormFromPending(pending = loadPendingRegister()) {
  if (!pending) return false;
  try {
    const emailEl = document.getElementById("signupEmail");
    const userEl = document.getElementById("signupUser");
    const passEl = document.getElementById("signupPass");
    const pass2El = document.getElementById("signupPass2");
    const affEl = document.getElementById("signupReferral");
    if (emailEl && !emailEl.value) emailEl.value = pending.email || "";
    if (userEl && !userEl.value) userEl.value = pending.username || "";
    if (passEl && !passEl.value) passEl.value = pending.password || "";
    if (pass2El && !pass2El.value) pass2El.value = pending.password || "";
    if (affEl && pending.aff_code && !affEl.value) affEl.value = pending.aff_code;
    const out = document.getElementById("verifyEmailOut");
    if (out && pending.email) out.textContent = pending.email;
    return true;
  } catch {
    return false;
  }
}

export function quotaToUsd(quota) {
  return Number(quota || 0) / QUOTA_PER_USD;
}

export function usdToQuota(usd) {
  return Math.round(Number(usd || 0) * QUOTA_PER_USD);
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: any, auth?: boolean, query?: Record<string,string|undefined>, headers?: Record<string,string>, credentials?: RequestCredentials, skipRefresh?: boolean, _retried?: boolean }} [opts]
 */
export async function apiFetch(path, opts = {}) {
  // "" means same-origin; do not collapse with || (would force api.cachedeep.com).
  const root = resolveApiRoot() ?? API_ROOT;
  const url = new URL(path.startsWith("http") ? path : `${root}${path}`, location.origin);
  if (opts.query) {
    Object.entries(opts.query).forEach(([k, v]) => {
      if (v != null && v !== "") url.searchParams.set(k, String(v));
    });
  }
  /** @type {Record<string,string>} */
  const headers = { Accept: "application/json", ...(opts.headers || {}) };
  if (opts.body != null) headers["Content-Type"] = "application/json";
  if (opts.auth !== false) {
    const s = loadApiSession();
    if (s?.accessToken) {
      headers.Authorization = `Bearer ${s.accessToken}`;
      headers["New-Api-User"] = String(s.userId);
    }
  }
  const res = await fetch(url.toString(), {
    method: opts.method || (opts.body != null ? "POST" : "GET"),
    headers,
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    credentials: opts.credentials || "omit",
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  const unauthorized =
    res.status === 401 ||
    data?.code === "AUTH_UNAUTHORIZED" ||
    data?.message_key === "AUTH_UNAUTHORIZED";
  if (
    unauthorized &&
    opts.auth !== false &&
    !opts.skipRefresh &&
    !opts._retried &&
    loadApiSession()
  ) {
    try {
      await refreshAccessToken();
      return apiFetch(path, { ...opts, _retried: true, skipRefresh: true });
    } catch {
      /* fall through to original error; caller clears only after refresh fails */
    }
  }
  if (!res.ok || data?.success === false) {
    const err = new Error(data?.message || data?.error || `http_${res.status}`);
    err.status = res.status;
    err.code = data?.code || data?.message_key;
    err.body = data;
    throw err;
  }
  return data;
}

/**
 * Rotate refresh cookie → new access JWT. Uses credentials + optional X-Auth-Session.
 * @returns {Promise<ApiSession>}
 */
export async function refreshAccessToken() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const prev = loadApiSession();
    /** @type {Record<string,string>} */
    const headers = { Accept: "application/json", "Content-Type": "application/json" };
    if (prev?.sid) headers["X-Auth-Session"] = prev.sid;
    const root = resolveApiRoot() ?? API_ROOT;
    const url = new URL(`${root}/api/user/auth/refresh`, location.origin);
    const res = await fetch(url.toString(), {
      method: "POST",
      headers,
      body: "{}",
      credentials: "include",
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok || data?.success === false) {
      const err = new Error(data?.message || data?.error || `http_${res.status}`);
      err.status = res.status;
      err.code = data?.code || data?.message_key;
      err.body = data;
      // Session mismatch: drop stale sid and retry once without header.
      if (res.status === 409 || data?.code === "AUTH_SESSION_MISMATCH") {
        if (prev?.sid) {
          const cleared = { ...prev, sid: undefined };
          saveApiSession(cleared);
          const retry = await fetch(url.toString(), {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: "{}",
            credentials: "include",
          });
          let retryData = null;
          try {
            retryData = await retry.json();
          } catch {
            retryData = null;
          }
          if (retry.ok && retryData?.success !== false) {
            return applyAuthBundle(retryData, cleared);
          }
        }
      }
      throw err;
    }
    return applyAuthBundle(data, prev);
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

/**
 * Boot / pre-call: refresh if missing expiry or within 60s of client deadline.
 * Does not clear localStorage on soft failure while access JWT still usable.
 * @returns {Promise<ApiSession|null>}
 */
export async function ensureAccessToken() {
  const s = loadApiSession();
  if (!s?.accessToken) return null;
  const deadline = clientRefreshDeadlineMs(s);
  const needsRefresh = deadline == null || deadline - Date.now() <= 0;
  if (!needsRefresh) {
    scheduleProactiveRefresh();
    return s;
  }
  try {
    return await refreshAccessToken();
  } catch (err) {
    // Soft-fail on 429/network while token may still work — retry later.
    const status = Number(err?.status) || 0;
    if (status === 429 || status === 0 || status >= 500) {
      scheduleProactiveRefresh();
      return s;
    }
    const expMs = accessExpiresAtMs(s.expiresAt);
    if (expMs != null && expMs > Date.now()) {
      scheduleProactiveRefresh();
      return s;
    }
    // No reliable server expiry + client deadline passed — keep token; let 401 path clear.
    scheduleProactiveRefresh();
    return s;
  }
}

/**
 * Cold-start: renew via HttpOnly refresh when needed. Soft edge (API-166):
 * skip an immediate CriticalRateLimit-costing refresh when the access JWT is
 * still clearly fresh on the client clock AND the has_session hint is present
 * (sticky login preserved; proactive timer still armed). Always refresh when
 * the hint is missing or the deadline is within 2m. Never wipe on soft
 * failures (429 / network / still-within client TTL) — only clear when refresh
 * hard-fails with 401 and client deadline already passed.
 * @returns {Promise<ApiSession|null>}
 */
export async function bootSessionRefresh() {
  const s = loadApiSession();
  if (!s?.accessToken) return null;
  const deadline = clientRefreshDeadlineMs(s);
  const BOOT_SKIP_MS = 2 * 60 * 1000;
  if (hasSessionHint() && deadline != null && deadline - Date.now() > BOOT_SKIP_MS) {
    scheduleProactiveRefresh();
    return s;
  }
  try {
    return await refreshAccessToken();
  } catch (err) {
    const status = Number(err?.status) || 0;
    const expMs = accessExpiresAtMs(s.expiresAt);
    const stillFresh =
      (deadline != null && deadline + REFRESH_MARGIN_MS > Date.now()) ||
      (expMs != null && expMs > Date.now());
    if (stillFresh || status === 429 || status === 0 || status >= 500) {
      scheduleProactiveRefresh();
      return s;
    }
    // Hard auth failure (401/403) after deadline — force re-login.
    if (status === 401 || status === 403 || err?.code === "AUTH_UNAUTHORIZED") {
      clearApiSession();
      throw err;
    }
    scheduleProactiveRefresh();
    return s;
  }
}

/** Public status (register / email flags). */
export async function fetchApiStatus() {
  return apiFetch("/api/status", { auth: false });
}

/**
 * Send email verification code (Resend via New API).
 * @param {{ email: string, turnstile?: string }} opts
 */
export async function sendVerificationEmail(opts) {
  return apiFetch("/api/verification", {
    auth: false,
    method: "GET",
    query: { email: opts.email, turnstile: opts.turnstile || undefined },
  });
}

/**
 * Register via CacheDeep sidecar (proxies New API + idempotent welcome 1.5 Deep).
 * Never credit from the browser — sidecar owns creditNewApiDeep("welcome:<userId>").
 * @param {{ username: string, password: string, email: string, verification_code: string, aff_code?: string, turnstile?: string }} body
 */
export async function registerUser(body) {
  // Same-origin /api/auth/* → opcpay-sidecar (not New API directly).
  return apiFetch("/api/auth/register", {
    auth: false,
    method: "POST",
    body: {
      username: body.username,
      password: body.password,
      email: body.email,
      verification_code: body.verification_code,
      aff_code: body.aff_code || undefined,
      turnstile: body.turnstile || undefined,
    },
  });
}

/**
 * @param {{ username: string, password: string, turnstile?: string }} body
 * @returns {Promise<ApiSession & { user: object }>}
 */
export async function loginUser(body) {
  // credentials include so Set-Cookie refresh lands (Path=/api/user/auth).
  const data = await apiFetch("/api/user/login", {
    auth: false,
    method: "POST",
    credentials: "include",
    skipRefresh: true,
    query: body.turnstile ? { turnstile: body.turnstile } : undefined,
    body: { username: body.username, password: body.password },
  });
  const user = data.data?.user || data.data;
  const session = applyAuthBundle(data, {
    accessToken: "",
    userId: Number(user?.id) || 0,
    username: user?.username || "",
    email: user?.email || "",
    affCode: user?.aff_code || "",
  });
  return { ...session, user, raw: data.data };
}

/**
 * Revoke server session + clear refresh cookie. Soft edge (API-166): on
 * AUTH_SESSION_MISMATCH (409), retry once without X-Auth-Session so the cookie
 * session is still revoked (mirrors refresh mismatch recovery).
 */
export async function logoutUser() {
  const s = loadApiSession();
  const root = resolveApiRoot() ?? API_ROOT;
  const url = new URL(`${root}/api/user/auth/logout`, location.origin);

  /** @param {boolean} withSid */
  async function postLogout(withSid) {
    /** @type {Record<string,string>} */
    const headers = { Accept: "application/json", "Content-Type": "application/json" };
    if (withSid && s?.sid) headers["X-Auth-Session"] = s.sid;
    if (s?.accessToken) {
      headers.Authorization = `Bearer ${s.accessToken}`;
      headers["New-Api-User"] = String(s.userId);
    }
    return fetch(url.toString(), {
      method: "POST",
      headers,
      body: "{}",
      credentials: "include",
    });
  }

  try {
    let res = await postLogout(true);
    if (res.status === 409 && s?.sid) {
      res = await postLogout(false);
    }
    // Best-effort; local clear below is authoritative for FE.
    void res;
  } catch {
    /* ignore */
  }
  clearApiSession();
}

/**
 * Keep current session; revoke all other active login sessions.
 * Soft edge after register→login (session fixation) and password change.
 * @returns {Promise<boolean>}
 */
export async function revokeOtherSessions() {
  try {
    await apiFetch("/api/user/sessions/revoke-others", {
      method: "POST",
      body: {},
      credentials: "include",
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchSelf() {
  const data = await apiFetch("/api/user/self");
  return data.data;
}

/**
 * Issue a one-minute New API security proof (POST /api/verify).
 * Password changes require scope `account.password.change` (or `.set`).
 * @param {{ method?: string, password?: string, code?: string, scope: string }} body
 * @returns {Promise<{ proof_token: string, expires_at?: number, method?: string, scope?: string }>}
 */
export async function issueSecurityProof(body) {
  const data = await apiFetch("/api/verify", {
    method: "POST",
    body: {
      method: body.method || "password",
      password: body.password || undefined,
      code: body.code || undefined,
      scope: body.scope,
    },
  });
  const proof = data?.data?.proof_token || data?.data?.proofToken;
  if (!proof) throw new Error(data?.message || "security_proof_missing");
  return { ...data.data, proof_token: proof };
}

/**
 * Change password via New API:
 * 1) POST /api/verify (password method → proof for account.password.change)
 * 2) PUT /api/user/self with original_password + password + X-Security-Proof
 * Rotates access_token on success when returned.
 * @param {{ original_password: string, password: string }} body
 */
export async function updateSelfPassword(body) {
  const original = String(body.original_password || "");
  const password = String(body.password || "");
  if (!original || !password) {
    throw new Error("password_required");
  }
  const proof = await issueSecurityProof({
    method: "password",
    password: original,
    scope: "account.password.change",
  });
  const data = await apiFetch("/api/user/self", {
    method: "PUT",
    headers: { "X-Security-Proof": proof.proof_token },
    body: {
      original_password: original,
      password,
    },
  });
  const nextToken = data?.data?.access_token;
  if (nextToken) {
    const session = loadApiSession();
    if (session) {
      session.accessToken = nextToken;
      if (data.data.access_expires_at != null) {
        session.expiresAt = data.data.access_expires_at;
      }
      // Password change bumps auth_version server-side; re-arm client TTL.
      session.clientRefreshBy = Date.now() + ACCESS_TTL_MS - REFRESH_MARGIN_MS;
      saveApiSession(session);
    }
  }
  // Soft edge: drop other devices after password change (stolen JWT / refresh).
  await revokeOtherSessions();
  return data;
}

/**
 * Sidecar: request email-change OTP (sent to the *new* mailbox).
 * @param {{ email: string }} body
 */
export async function requestEmailChange(body) {
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  return apiFetch("/api/auth/email-change/request", {
    method: "POST",
    body: { email },
  });
}

/**
 * Sidecar: confirm email-change OTP → updates New API email.
 * @param {{ email: string, code: string }} body
 */
export async function confirmEmailChange(body) {
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const code = String(body.code || "")
    .trim();
  const data = await apiFetch("/api/auth/email-change/confirm", {
    method: "POST",
    body: { email, code },
  });
  const session = loadApiSession();
  if (session && data?.email) {
    session.email = data.email;
    saveApiSession(session);
  }
  return data;
}

/**
 * Stock New API: GET /api/user/aff mints a 4-char aff_code when missing, else returns existing.
 * @returns {Promise<string>}
 */
export async function fetchOrMintAffCode() {
  const data = await apiFetch("/api/user/aff");
  const code = typeof data.data === "string" ? data.data.trim() : "";
  if (!code) throw new Error(data.message || "aff_code_empty");
  const session = loadApiSession();
  if (session) {
    session.affCode = code;
    saveApiSession(session);
  }
  return code;
}

/**
 * Ensure the current user has an invite/aff code (self may still be empty for legacy accounts).
 * @param {string} [existing]
 * @returns {Promise<string>}
 */
export async function ensureAffCode(existing = "") {
  const known = String(existing || "").trim();
  if (known) return known;
  try {
    return await fetchOrMintAffCode();
  } catch {
    return "";
  }
}

export async function listTokens({ page = 0, pageSize = 50 } = {}) {
  const data = await apiFetch("/api/token/", {
    query: { p: String(page), page_size: String(pageSize) },
  });
  return data.data;
}

/**
 * @param {{ name: string, remain_quota?: number, unlimited_quota?: boolean, expired_time?: number, model_limits_enabled?: boolean, model_limits?: string }} body
 */
export async function createToken(body) {
  const modelLimits = String(body.model_limits || "").trim();
  const limitsEnabled = Boolean(body.model_limits_enabled && modelLimits);
  const data = await apiFetch("/api/token/", {
    method: "POST",
    body: {
      name: body.name,
      remain_quota: body.remain_quota ?? usdToQuota(20),
      unlimited_quota: body.unlimited_quota ?? false,
      expired_time: body.expired_time ?? -1,
      model_limits_enabled: limitsEnabled,
      ...(limitsEnabled ? { model_limits: modelLimits } : {}),
    },
  });
  return data;
}

/** One-time full key reveal (POST /api/token/:id/key). */
export async function revealTokenKey(id) {
  const data = await apiFetch(`/api/token/${id}/key`, { method: "POST", body: {} });
  const raw = data.data;
  if (typeof raw === "string") return raw.startsWith("sk-") ? raw : `sk-${raw}`;
  if (raw && typeof raw === "object") {
    const k = raw.key || raw.token || "";
    return k ? (String(k).startsWith("sk-") ? k : `sk-${k}`) : "";
  }
  return "";
}

/**
 * Create token then resolve full key (list newest match + reveal).
 * When `idempotent` is true and an enabled token with the same name exists,
 * reuse it (avoids multi-click duplicates for quickstart).
 * @param {{ name: string, remain_quota?: number, unlimited_quota?: boolean, idempotent?: boolean }} body
 */
export async function createTokenWithKey(body) {
  const listedBefore = await listTokens({ page: 0, pageSize: 50 });
  const beforeItems = listedBefore?.items || listedBefore || [];
  if (body.idempotent && body.name) {
    const existing = beforeItems.find(
      (t) => t.name === body.name && Number(t.status) === 1
    );
    if (existing?.id) {
      const key = await revealTokenKey(existing.id);
      return { id: existing.id, key, item: existing, reused: true };
    }
  }
  await createToken(body);
  const listed = await listTokens({ page: 0, pageSize: 50 });
  const items = listed?.items || listed || [];
  const match =
    items.find((t) => t.name === body.name && !beforeItems.some((b) => String(b.id) === String(t.id))) ||
    items.find((t) => t.name === body.name) ||
    items[0];
  if (!match?.id) return { id: null, key: "", item: null };
  const key = await revealTokenKey(match.id);
  return { id: match.id, key, item: match };
}

export async function updateToken(body) {
  return apiFetch("/api/token/", { method: "PUT", body });
}

export async function deleteToken(id) {
  return apiFetch(`/api/token/${id}`, { method: "DELETE" });
}

export async function setTokenStatus(id, status) {
  // status: 1 enabled, 2 disabled (New API convention)
  return apiFetch("/api/token/?status_only=true", {
    method: "PUT",
    body: { id: Number(id), status: Number(status) },
  });
}

/** Forgot-password: New API emails a reset link (token), not a 6-digit OTP. */
export async function sendPasswordResetEmail(opts) {
  return apiFetch("/api/reset_password", {
    auth: false,
    method: "GET",
    query: { email: opts.email, turnstile: opts.turnstile || undefined },
  });
}

/**
 * Complete reset with token from email link → returns new random password in data.
 * @param {{ email: string, token: string }} body
 */
export async function resetPassword(body) {
  return apiFetch("/api/user/reset", {
    auth: false,
    method: "POST",
    body: { email: body.email, token: body.token },
  });
}

/**
 * Parse New API log.other (object or JSON string).
 * @param {unknown} other
 */
export function parseLogOther(other) {
  if (!other) return {};
  if (typeof other === "object") return other;
  try {
    return JSON.parse(String(other || "{}")) || {};
  } catch {
    return {};
  }
}

/**
 * List / would-be cache-hit sell cost for this request (USD ledger).
 * Formula: cache_tokens / 1e6 × CACHE_HIT_USD_PER_1M ($0.0015).
 * @param {number} cacheTokens
 */
export function listHitCostUsd(cacheTokens) {
  const t = Math.max(0, Number(cacheTokens) || 0);
  return (t / 1e6) * CACHE_HIT_USD_PER_1M;
}

/**
 * Actual billed cache-hit quota portion (New API ratio billing).
 * Formula: round(cache_tokens × cache_ratio × model_ratio × group_ratio).
 * When cache_ratio=0 (命中免計 promo), returns 0.
 * @param {object} other parsed log.other
 * @param {number} cacheTokens
 */
export function hitQuotaFromOther(other, cacheTokens) {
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
 * Map one New API consume log → console usage row.
 * @param {object} log
 */
/** Customer-facing model id — never leak internal *-eco (API-168/229/235b). */
export function publicFacingModelName(raw) {
  const id = String(raw || "").trim();
  if (!id) return "deepseek-v4.1-flash";
  if (id.toLowerCase().includes(KIMI_MODEL)) return KIMI_MODEL;
  if (id === "deepseek-v4.1-flash-eco" || id.endsWith("-eco")) {
    return "deepseek-v4.1-flash";
  }
  return id;
}

export function mapLogToUsageRow(log) {
  if (!log) return null;
  const other = parseLogOther(log.other);
  const cacheTokens = Number(other.cache_tokens || 0);
  const prompt = Number(log.prompt_tokens || 0);
  const completion = Number(log.completion_tokens || 0);
  const tokens = prompt + completion;
  const created = Number(log.created_at || 0);
  const whenMs = created > 1e12 ? created : created * 1000;
  const useTime = Number(log.use_time || 0);
  // New API use_time is seconds for chat completions.
  const latencyMs = useTime > 0 && useTime < 1000 ? Math.round(useTime * 1000) : Math.round(useTime);
  const costUsd = quotaToUsd(log.quota);
  const cacheRatio = Number(other.cache_ratio);
  const isHit = cacheTokens > 0;
  // Per-order hit cost (USD), never the $0.003/1M list rate itself.
  const isKimi = publicFacingModelName(log.model_name) === KIMI_MODEL;
  // Kimi bills at the flat peak cache-hit rate ($0.003 / 1M).
  const listHitCost = isHit ? listHitCostUsd(cacheTokens) * (isKimi ? 2 : 1) : 0;
  const billedHitQuota = isHit ? hitQuotaFromOther(other, cacheTokens) : 0;
  // Prefer ratio-billed portion; fall back to list×tokens when ratios missing.
  const cacheHitCost = isHit
    ? billedHitQuota > 0
      ? quotaToUsd(billedHitQuota)
      : Number.isFinite(cacheRatio) && cacheRatio === 0
        ? 0
        : listHitCost
    : 0;
  return {
    id: log.id,
    when: whenMs ? new Date(whenMs).toISOString() : new Date().toISOString(),
    model: publicFacingModelName(log.model_name),
    tokens,
    promptTokens: prompt,
    completionTokens: completion,
    cache: isHit ? "hit" : "miss",
    cacheTokens,
    cost: costUsd,
    latencyMs,
    /** Actual cache-hit related Deep cost for this order (USD ledger). */
    cacheHitCost,
    /** Would-be list cost for this order's cache tokens (USD); for strikethrough. */
    listHitCost,
    freeCard: isHit && cacheRatio === 0,
    tokenName: log.token_name || "",
    raw: log,
  };
}

/**
 * Fetch current user's usage logs.
 * Session JWT: /api/log/self (own rows).
 * @param {{ page?: number, pageSize?: number }} [opts]
 */
export async function fetchSelfUsageLogs({ page = 1, pageSize = 100 } = {}) {
  const path = "/api/log/self";
  const data = await apiFetch(path, { query: { p: String(page), page_size: String(pageSize), type: "2" } });
  const raw = data?.data;
  const items = Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw)
      ? raw
      : [];
  return {
    items: items.map(mapLogToUsageRow).filter(Boolean),
    total: Number(raw?.total ?? items.length),
    source: path,
  };
}

/**
 * New API daily (or hourly) quota export for the signed-in user.
 * Prefer this for Overview spend / traffic / heatmap — `/api/log/self` is capped at 100/page.
 * @param {{ startTimestamp?: number, endTimestamp?: number, defaultTime?: 'hour'|'day'|'week' }} [opts]
 */
export async function fetchSelfQuotaData({
  startTimestamp,
  endTimestamp,
  defaultTime = "day",
} = {}) {
  const end = Number.isFinite(Number(endTimestamp))
    ? Math.floor(Number(endTimestamp))
    : Math.floor(Date.now() / 1000);
  // New API rejects ranges > 365 days.
  const maxSpan = 360 * 24 * 3600;
  const startRaw = Number.isFinite(Number(startTimestamp))
    ? Math.floor(Number(startTimestamp))
    : end - maxSpan;
  const start = Math.max(startRaw, end - maxSpan);
  const data = await apiFetch("/api/data/self", {
    query: {
      start_timestamp: String(start),
      end_timestamp: String(end),
      default_time: defaultTime,
    },
  });
  const raw = data?.data;
  const items = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
  return { items, start, end, source: "/api/data/self" };
}

/**
 * Roll New API quota_data rows into local-calendar daily buckets.
 * spend = quota→USD; calls = count; hitTokens = cache_read_tokens.
 *
 * Hit-rate denom: quota_data has no prompt/completion split — `token_used` is
 * prompt+completion. Using it as the denom is slightly conservative vs docs
 * (`cache ÷ prompt`, typically &lt;1pp low). Do NOT invent a prompt share from the
 * latest log page and clip cache_read to it — that can discard real hits and
 * snap Overview 命中率 / orange bars to 100% when today's mix ≠ a past day.
 *
 * @param {object[]} rows
 * @returns {Array<{ key: string, when: string, spend: number, calls: number, tokens: number, promptTokens: number, hitTokens: number, completionTokens: number }>}
 */
export function rollupQuotaDataByDay(rows) {
  const byKey = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (!row || typeof row !== "object") return;
    const created = Number(row.created_at || 0);
    if (!(created > 0)) return;
    const whenMs = created > 1e12 ? created : created * 1000;
    const when = new Date(whenMs);
    if (Number.isNaN(when.getTime())) return;
    const y = when.getFullYear();
    const m = String(when.getMonth() + 1).padStart(2, "0");
    const d = String(when.getDate()).padStart(2, "0");
    const key = `${y}-${m}-${d}`;
    const prev = byKey.get(key) || {
      key,
      when: new Date(when.getFullYear(), when.getMonth(), when.getDate()).toISOString(),
      spend: 0,
      calls: 0,
      tokens: 0,
      promptTokens: 0,
      hitTokens: 0,
      completionTokens: 0,
    };
    const quota = Number(row.quota) || 0;
    const count = Number(row.count) || 0;
    const tokenUsed = Math.max(0, Number(row.token_used) || 0);
    const cacheRead = Math.max(0, Number(row.cache_read_tokens) || 0);
    prev.spend += quotaToUsd(quota);
    prev.calls += count;
    prev.tokens += tokenUsed;
    // Measured fields only — never clip cache_read to an estimated prompt.
    prev.promptTokens += tokenUsed;
    prev.hitTokens += cacheRead;
    byKey.set(key, prev);
  });
  return [...byKey.values()]
    .map((row) => ({
      ...row,
      spend: +Number(row.spend).toFixed(6),
    }))
    .sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

/**
 * Redeem a New API one-shot 兑换码 into the logged-in wallet.
 * Console prefers sidecar shared promo first (`redeemSharedPromo`); this is the fallback.
 * @param {string} code
 * @returns {Promise<{ ok: true, quota: number, deepUsd: number, credit: number, source: 'newapi' } | { ok: false, error: string }>}
 */
export async function redeemTopupCode(code) {
  const key = String(code || "").trim();
  if (!key) return { ok: false, error: "請輸入兌換碼。" };
  try {
    const data = await apiFetch("/api/user/topup", {
      method: "POST",
      body: { key },
    });
    const quota = Number(data?.data ?? 0);
    const deepUsd = quotaToUsd(quota); // USD ledger; UI formats as Deep
    return {
      ok: true,
      source: "newapi",
      quota,
      deepUsd,
      credit: deepUsd,
      message: data?.message || "",
    };
  } catch (e) {
    return {
      ok: false,
      error: e.message || "兌換失敗",
      code: e.code,
    };
  }
}

/**
 * Map New API user + tokens into console view-model (Deep-ready USD fields).
 * @param {object} self
 * @param {object[]} [tokenItems]
 * @param {object[]} [usageRows]
 * @param {object[]} [dailyStats] rolled `/api/data/self` days (preferred for today KPIs / charts)
 */
export function mapSelfToConsoleUser(self, tokenItems = [], usageRows = [], dailyStats = []) {
  const balanceUsd = quotaToUsd(self.quota);
  const usedUsd = quotaToUsd(self.used_quota);
  const usage = (Array.isArray(usageRows) ? usageRows : []).map((row) => {
    if (!row || typeof row !== "object") return row;
    return { ...row, model: publicFacingModelName(row.model || row.model_name || row.raw?.model_name) };
  });
  const daily = Array.isArray(dailyStats) ? dailyStats : [];
  const todayKey = (() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  })();
  let todayCalls = 0;
  let todayCredits = 0;
  let latencySum = 0;
  let latencyN = 0;
  const todayDaily = daily.find((row) => row && row.key === todayKey);
  if (todayDaily) {
    // Prefer quota_data day rollup — log page is capped at 100 and undercounts busy days.
    todayCalls = Math.max(0, Number(todayDaily.calls) || 0);
    todayCredits = Number(todayDaily.spend) || 0;
  } else {
    usage.forEach((row) => {
      const when = row?.when ? new Date(row.when) : null;
      if (!when || Number.isNaN(when.getTime())) return;
      const key = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
      if (key === todayKey) {
        todayCalls += 1;
        todayCredits += Number(row.cost) || 0;
      }
    });
  }
  usage.forEach((row) => {
    if (Number(row.latencyMs) > 0) {
      latencySum += Number(row.latencyMs);
      latencyN += 1;
    }
  });
  const keys = (tokenItems || []).map((t) => {
    const unlimited = Boolean(t.unlimited_quota);
    const remainUsd = unlimited ? 0 : Math.max(0, quotaToUsd(t.remain_quota));
    const usedUsd = Math.max(0, quotaToUsd(t.used_quota));
    const totalCapUsd = unlimited ? 0 : Math.max(0, remainUsd + usedUsd);
    const rawExp = Number(t.expired_time);
    const rawAcc = Number(t.accessed_time);
    const rawCre = Number(t.created_time || t.created_at || 0);
    const toMs = (v) => (Number.isFinite(v) && v > 0 ? v * (String(Math.trunc(v)).length > 10 ? 1 : 1000) : null);
    return {
      id: String(t.id),
      name: t.name || "key",
      token: t.key ? (String(t.key).startsWith("sk-") ? t.key : `sk-${t.key}`) : "",
      status: ({ 1: "active", 2: "disabled", 3: "expired", 4: "exhausted" })[Number(t.status)] || "disabled",
      createdAt: toMs(rawCre) || Date.now(),
      expiredAt: toMs(rawExp),
      accessedAt: toMs(rawAcc),
      /** Remaining quota in USD (New API remain_quota); kept as quotaUsd for backwards compat. */
      quotaUsd: remainUsd,
      remainUsd,
      /** Lifetime spend on this key (USD; Deep via formatDeep); from New API token.used_quota. */
      usedUsd,
      /** Reconstructed cap = remain + used when limited. */
      totalCapUsd,
      unlimited,
      modelLimitsEnabled: Boolean(t.model_limits_enabled && String(t.model_limits || "").trim()),
      modelLimits: String(t.model_limits || "").trim(),
      raw: t,
    };
  });
  return {
    id: self.id,
    email: self.email || "",
    username: self.username,
    // New API gates email at register when EmailVerificationEnabled; session ⇒ allowed.
    emailVerified: true,
    balance: balanceUsd,
    usedLifetime: usedUsd,
    // Today KPIs from quota_data when present; never fall back to lifetime request_count.
    todayCalls,
    todayCredits,
    avgLatencyMs: latencyN ? Math.round(latencySum / latencyN) : 0,
    lifetimeRequests: Number(self.request_count) || 0,
    health: "healthy",
    keys,
    usage,
    /** Daily rollups from `/api/data/self` for Overview charts / heatmap. */
    dailyStats: daily,
    orders: [],
    redeemHistory: [],
    inviteCode: self.aff_code || "",
    // invitees come from OPCPay sidecar GET /invitees (New API inviter_id) —
    // stub here; callers merge via mergeInviteesFromSidecar / refreshFromApi.
    invitees: [],
    // freeCards / rebates come from OPCPay sidecar — never force-wipe here;
    // callers merge via mergeFreeCardsFromSidecar / refreshFromApi.
    freeCards: undefined,
    rebates: undefined,
    referredBy: self.inviter_id || null,
    firstTopupUsd: 0,
    group: self.group || "default",
    quota: self.quota,
    used_quota: self.used_quota,
    activeFreeCard: false,
  };
}
