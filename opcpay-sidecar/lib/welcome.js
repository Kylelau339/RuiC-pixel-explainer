/**
 * Welcome 1 Deep trial for new accounts.
 * Idempotent: key welcome:<newApiUserId> in sidecar credits ledger.
 * Amount from site config welcome_deep (locked default 1.0).
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { creditDeep, getCreditBalance } from "./store.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep, getUserById, isPreflightCreditError, searchUsers } from "./newapi.js";
import { claimPromoIdempotencyKey as claimCredit, releasePromoIdempotencyKey as releaseCredit } from "./promo.js";
import { readSiteConfig } from "./site-config.js";

/** Locked product default — prefs / plan. */
export const WELCOME_DEEP_DEFAULT = 1;

function creditsPath() {
  return path.join(dataDir(), "credits.json");
}

function readCredits() {
  try {
    const file = creditsPath();
    if (!fs.existsSync(file)) return { users: {}, creditedKeys: {} };
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { users: {}, creditedKeys: {} };
  }
}

/**
 * Resolve welcome Deep amount from site config (fallback 1.0).
 * @returns {number}
 */
export function welcomeDeepAmount() {
  try {
    const cfg = readSiteConfig();
    const n = Number(cfg?.welcome_deep);
    if (Number.isFinite(n) && n > 0) return n;
  } catch {
    /* use default */
  }
  const envN = Number(process.env.CD_WELCOME_DEEP);
  if (Number.isFinite(envN) && envN > 0) return envN;
  return WELCOME_DEEP_DEFAULT;
}

/**
 * @param {string|number} userId
 * @returns {string}
 */
export function welcomeIdempotencyKey(userId) {
  const id = toNewApiUserId(userId) || String(userId || "").trim();
  return `welcome:${id}`;
}

/**
 * @param {string|number} userId
 */
export function hasWelcomeGrant(userId) {
  const key = welcomeIdempotencyKey(userId);
  const data = readCredits();
  return Boolean(data.creditedKeys?.[key]);
}

/**
 * Peek stored welcome grant row (if any).
 * @param {string|number} userId
 */
export function getWelcomeGrant(userId) {
  const key = welcomeIdempotencyKey(userId);
  const data = readCredits();
  return data.creditedKeys?.[key] || null;
}

/**
 * Find New API user id by exact username (post-register).
 * @param {string} username
 * @returns {Promise<number|null>}
 */
export async function resolveUserIdByUsername(username) {
  const name = String(username || "").trim();
  if (!name) return null;
  try {
    const page = await searchUsers({ keyword: name, page: 1, pageSize: 20 });
    const items = Array.isArray(page?.items) ? page.items : [];
    const exact = items.find(
      (u) => String(u?.username || "").toLowerCase() === name.toLowerCase()
    );
    if (exact?.id) return Number(exact.id);
    // Fallback: admin get by scanning when search ranking is fuzzy
    for (const u of items) {
      if (String(u?.username || "") === name && u?.id) return Number(u.id);
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Idempotent welcome credit after New API user id exists.
 * Never double-credits: persist key only after New API add_quota succeeds
 * (or when already present).
 *
 * @param {string|number} userId
 * @param {{ deep?: number, note?: string }} [opts]
 */
export async function grantWelcomeDeep(userId, opts = {}) {
  const apiId = toNewApiUserId(userId);
  if (!apiId) {
    return { ok: false, error: "invalid_user_id" };
  }
  const deep =
    opts.deep != null && Number(opts.deep) > 0
      ? Number(opts.deep)
      : welcomeDeepAmount();
  const key = welcomeIdempotencyKey(apiId);
  const note = opts.note || key;

  const existing = getWelcomeGrant(apiId);
  if (existing) {
    const balance = getCreditBalance(`cd_uid_${apiId}`);
    return {
      ok: true,
      already: true,
      deep: Number(existing.deep) || deep,
      user_id: apiId,
      idempotency_key: key,
      credit: existing,
      balance_deep: balance.deep,
      newApiCredit: { ok: true, already: true, skipped: true },
    };
  }

  const claim = claimCredit(key, { userId: `cd_uid_${apiId}`, deep, usd: deep * 0.1 });
  if (!claim.ok) return grantWelcomeDeep(userId, opts);
  const newApiCredit = await creditNewApiDeep(apiId, deep, note);
  if (!newApiCredit?.ok) {
    if (isPreflightCreditError(newApiCredit)) releaseCredit(key);
    return {
      ok: false,
      error: newApiCredit?.error || "newapi_credit_failed",
      detail: newApiCredit?.detail || newApiCredit?.error,
      user_id: apiId,
      deep,
      idempotency_key: key,
      newApiCredit,
    };
  }

  releaseCredit(key);
  const credit = creditDeep(`cd_uid_${apiId}`, deep, key);
  return {
    ok: true,
    already: Boolean(credit.already),
    deep,
    user_id: apiId,
    idempotency_key: key,
    credit: credit.credit,
    balance_deep: credit.balanceDeep,
    newApiCredit,
  };
}

/**
 * Soft no-backfill: refuse accounts older than maxAgeMs (default 1h).
 * Register path always creates a brand-new id; this blocks login-only claims.
 * @param {string|number} userId
 * @param {number} [maxAgeMs]
 */
export async function assertNewAccount(userId, maxAgeMs = 60 * 60 * 1000) {
  const id = toNewApiUserId(userId);
  if (!id) return { ok: false, error: "invalid_user_id" };
  try {
    const user = await getUserById(id);
    const raw = Number(
      user?.created_at ||
        user?.CreatedAt ||
        user?.created_time ||
        user?.CreatedTime ||
        0
    );
    if (!(raw > 0)) return { ok: true, user_id: id, age_unknown: true };
    const createdMs = raw > 1e12 ? raw : raw * 1000;
    const ageMs = Date.now() - createdMs;
    if (ageMs > maxAgeMs) {
      return {
        ok: false,
        error: "not_new_account",
        user_id: id,
        detail: "Welcome grant only for newly registered accounts",
        age_ms: ageMs,
      };
    }
    return { ok: true, user_id: id, age_ms: ageMs };
  } catch {
    // Register path just created the user — allow if lookup fails briefly.
    return { ok: true, user_id: id, age_unknown: true };
  }
}

/**
 * Grant welcome for a freshly registered username (lookup id then credit).
 * @param {string} username
 * @param {{ deep?: number, note?: string }} [opts]
 */
export async function grantWelcomeForUsername(username, opts = {}) {
  const id = await resolveUserIdByUsername(username);
  if (!id) {
    return { ok: false, error: "user_not_found", username };
  }
  const gate = await assertNewAccount(id);
  if (!gate.ok) return gate;
  return grantWelcomeDeep(id, opts);
}
