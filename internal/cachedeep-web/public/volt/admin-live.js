/**
 * CacheDeep Admin live helpers — New API via opcpay-sidecar (/api/pay/admin/*).
 * Session keepalive: same New API 15m JWT + HttpOnly refresh as console (API-123/API-150).
 */
import {
  loadApiSession,
  refreshAccessToken,
  ensureAccessToken,
} from "./console-api.js?v=api166";

export function loadAdminSession() {
  return loadApiSession();
}

export function adminSessionHeaders(extra = {}) {
  const session = loadAdminSession();
  const headers = { Accept: "application/json", ...extra };
  if (session?.accessToken) {
    headers.Authorization = `Bearer ${session.accessToken}`;
    headers["New-Api-User"] = String(session.userId);
  }
  return headers;
}

/**
 * @param {string} path e.g. /admin/users
 * @param {{ method?: string, body?: object, query?: Record<string,string|number|undefined>, _retried?: boolean }} [opts]
 */
export async function payAdminFetch(path, opts = {}) {
  try {
    await ensureAccessToken();
  } catch {
    /* keep going; 401 path below may still refresh */
  }
  const url = new URL(`/api/pay${path.startsWith("/") ? path : `/${path}`}`, location.origin);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v != null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url.toString(), {
    method: opts.method || (opts.body != null ? "POST" : "GET"),
    headers: adminSessionHeaders(
      opts.body != null ? { "Content-Type": "application/json" } : {}
    ),
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (
    res.status === 401 &&
    !opts._retried &&
    loadAdminSession()
  ) {
    try {
      await refreshAccessToken();
      return payAdminFetch(path, { ...opts, _retried: true });
    } catch {
      /* fall through — clear only after refresh fails (caller / boot) */
    }
  }
  if (!res.ok || data?.ok === false) {
    const err = new Error(data?.error || data?.message || `admin_${res.status}`);
    err.status = res.status;
    err.body = data;
    err.code = data?.code || data?.error;
    throw err;
  }
  return data;
}

export function formatDeepShort(n, digits = 2) {
  const v = Number(n || 0);
  return `${v.toFixed(digits)} Deep`;
}

export function roleLabel(role) {
  const r = Number(role);
  if (r >= 100) return "root";
  if (r >= 10) return "admin";
  return "user";
}
