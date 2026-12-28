/**
 * Admin dashboard gate — New API role >= 10 (admin) or 100 (root).
 */
import { newApiBase } from "./newapi.js";

/** New API: RoleAdminUser=10, RoleRootUser=100 (common convention). */
export const ADMIN_ROLE_MIN = 10;

export function isAdminRole(role) {
  const n = Number(role);
  return Number.isFinite(n) && n >= ADMIN_ROLE_MIN;
}

/**
 * Validate user Bearer against New API /api/user/self.
 * @param {{ accessToken: string, userId: string|number }} opts
 */
export async function fetchSelfAsUser(opts) {
  const token = String(opts.accessToken || "").trim();
  const userId = String(opts.userId || "").trim();
  if (!token || !userId) {
    const err = new Error("missing_session");
    err.status = 401;
    err.code = "missing_session";
    throw err;
  }
  const url = `${newApiBase()}/api/user/self`;
  const signal = AbortSignal.timeout(10_000);
  let res;
  let data;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "New-Api-User": userId,
      },
      signal,
    });
    data = await res.json().catch((e) => {
      if (signal.aborted) throw e;
      return {};
    });
  } catch (e) {
    if (!signal.aborted) throw e;
    throw Object.assign(new Error("session_check_timeout"), { status: 503, code: "session_check_timeout" });
  }
  if (!res.ok || data?.success === false) {
    const err = new Error(data?.message || "unauthorized");
    err.status = res.status === 401 || res.status === 403 ? res.status : 401;
    err.code = "unauthorized";
    throw err;
  }
  return data.data || data;
}

export async function requireAdminSession(opts) {
  const self = await fetchSelfAsUser(opts);
  const role = Number(self.role);
  if (!isAdminRole(role)) {
    const err = new Error("admin_only");
    err.status = 403;
    err.code = "admin_only";
    err.role = role;
    throw err;
  }
  return {
    ok: true,
    id: self.id,
    username: self.username,
    display_name: self.display_name,
    role,
    isRoot: role >= 100,
  };
}
