/**
 * Shared promo codes (custom string, once per account, max_uses total).
 * Durability: promos.json + credits.json creditedKeys["promo:<CODE>:<userId>"].
 * Credit via creditNewApiDeep; revoke blocks new redeems only (no clawback).
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import { creditDeep, recordRedeemOrder } from "./store.js";
import { toNewApiUserId } from "./free-cards.js";
import { creditNewApiDeep, isPreflightCreditError } from "./newapi.js";
import { isSafeToken } from "./order-id-validate.js";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function promosPath() {
  return path.join(dataDir(), "promos.json");
}

function creditsPath() {
  return path.join(dataDir(), "credits.json");
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function readPromos() {
  const raw = readJson(promosPath(), { promos: {}, updatedAt: null });
  return {
    promos: raw.promos && typeof raw.promos === "object" ? raw.promos : {},
    updatedAt: raw.updatedAt || null,
  };
}

function writePromos(store) {
  return writeJson(promosPath(), {
    promos: store.promos || {},
    updatedAt: new Date().toISOString(),
  });
}

function readCredits() {
  return readJson(creditsPath(), { users: {}, creditedKeys: {} });
}

/**
 * Sync claim of creditedKeys[idemKey] before any await.
 * Single-threaded Node: closes the double-credit race across concurrent redeems.
 * Pending rows are released on New API failure so the user can retry.
 * @returns {{ ok: true } | { ok: false, already: true, credit: object }}
 */
export function claimPromoIdempotencyKey(idemKey, stub = {}) {
  const data = readCredits();
  if (!data.creditedKeys || typeof data.creditedKeys !== "object") {
    data.creditedKeys = {};
  }
  if (!data.users || typeof data.users !== "object") {
    data.users = {};
  }
  const existing = data.creditedKeys[idemKey];
  if (existing) {
    return { ok: false, already: true, credit: existing };
  }
  data.creditedKeys[idemKey] = {
    ...stub,
    pending: true,
    at: new Date().toISOString(),
  };
  writeJson(creditsPath(), data);
  return { ok: true };
}

export function releasePromoIdempotencyKey(idemKey) {
  const data = readCredits();
  const row = data.creditedKeys?.[idemKey];
  if (!row || row.pending !== true) return;
  delete data.creditedKeys[idemKey];
  writeJson(creditsPath(), data);
}

/** Public error body — never leak used/max or ledger rows to clients. */
function redeemGateError(error, status, code) {
  return { ok: false, error, status, code };
}

/**
 * Normalize promo code for lookup + idempotency (trim + upper).
 * @param {string} code
 * @returns {string}
 */
export function normalizePromoCode(code) {
  return String(code || "").trim().toUpperCase();
}

/**
 * @param {string} code
 * @param {string|number} userId
 */
export function promoIdempotencyKey(code, userId) {
  const c = normalizePromoCode(code);
  const id = toNewApiUserId(userId) || String(userId || "").trim();
  return `promo:${c}:${id}`;
}

/**
 * @param {object} row
 */
export function publicPromo(row) {
  if (!row || typeof row !== "object") return null;
  return {
    code: row.code,
    deep: Number(row.deep) || 0,
    max_uses: Number(row.max_uses) || 0,
    used_count: Number(row.used_count) || 0,
    name: row.name || "",
    note: row.note || "",
    status: row.status === "revoked" ? "revoked" : "active",
    created_at: row.created_at || null,
    revoked_at: row.revoked_at || null,
    expires_at: row.expires_at || null,
  };
}

/**
 * @returns {{ ok: true, items: object[], total: number }}
 */
export function listPromos() {
  const store = readPromos();
  const items = Object.values(store.promos)
    .map(publicPromo)
    .filter(Boolean)
    .sort((a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
    );
  return { ok: true, items, total: items.length };
}

/**
 * Create a shared promo. Rejects duplicate normalized codes.
 * @param {{ code: string, deep: number, max_uses: number, name?: string, note?: string }} input
 */
export function createPromo(input = {}) {
  const code = normalizePromoCode(input.code);
  if (!code || code.length < 2 || code.length > 64 || !isSafeToken(code)) {
    return { ok: false, error: "invalid_code", status: 400 };
  }
  const deep = Number(input.deep);
  const maxUses = Number(input.max_uses ?? input.maxUses);
  if (!(deep > 0) || !Number.isFinite(deep)) {
    return { ok: false, error: "deep_required", status: 400 };
  }
  if (!(maxUses >= 1) || !Number.isFinite(maxUses) || !Number.isInteger(maxUses)) {
    return { ok: false, error: "max_uses_required", status: 400 };
  }
  let expiresAt = null;
  if (input.expires_at) {
    const t = Date.parse(input.expires_at);
    if (!Number.isFinite(t) || t <= Date.now()) return { ok: false, error: "invalid_expires_at", status: 400 };
    expiresAt = new Date(t).toISOString();
  }
  const store = readPromos();
  if (store.promos[code]) {
    return {
      ok: false,
      error: "code_exists",
      status: 409,
      promo: publicPromo(store.promos[code]),
    };
  }
  const row = {
    code,
    deep: Math.round((deep + Number.EPSILON) * 100) / 100,
    max_uses: maxUses,
    used_count: 0,
    name: String(input.name || "").trim().slice(0, 64),
    note: String(input.note || "").trim().slice(0, 200),
    status: "active",
    created_at: new Date().toISOString(),
    revoked_at: null,
    ...(expiresAt ? { expires_at: expiresAt } : {}),
  };
  store.promos[code] = row;
  writePromos(store);
  return { ok: true, promo: publicPromo(row) };
}

/**
 * Revoke blocks new redeems only — no clawback.
 * @param {string} code
 */
export function revokePromo(code) {
  const key = normalizePromoCode(code);
  if (!key) return { ok: false, error: "invalid_code", status: 400 };
  const store = readPromos();
  const row = store.promos[key];
  if (!row) return { ok: false, error: "not_found", status: 404 };
  if (row.status === "revoked") {
    return { ok: true, already: true, promo: publicPromo(row) };
  }
  row.status = "revoked";
  row.revoked_at = new Date().toISOString();
  store.promos[key] = row;
  writePromos(store);
  return { ok: true, already: false, promo: publicPromo(row) };
}

/**
 * Lookup promo by normalized code (or null).
 * @param {string} code
 */
export function getPromo(code) {
  const key = normalizePromoCode(code);
  if (!key) return null;
  return readPromos().promos[key] || null;
}

/**
 * Redeem shared promo for a pay-session / New API user.
 * Unknown code → not_promo (console falls through to New API one-shot).
 *
 * Flow: gate checks → sync claim creditedKeys → creditNewApiDeep → finalize ledger + used_count + order.
 *
 * @param {string|number} userId
 * @param {string} code
 */
export async function grantPromoRedeem(userId, code) {
  const apiId = toNewApiUserId(userId);
  if (!apiId) {
    return { ok: false, error: "invalid_user_id", status: 400 };
  }
  const normalized = normalizePromoCode(code);
  if (!normalized) {
    return { ok: false, error: "invalid_code", status: 400 };
  }

  const promo = getPromo(normalized);
  if (!promo) {
    return { ok: false, error: "not_promo", status: 404 };
  }

  // Gate order: unknown → not_promo (console falls through to New API topup).
  // Revoked / exhausted stay distinct for UX but no used/max leakage.
  if (promo.status === "revoked") {
    return redeemGateError("revoked", 410, normalized);
  }
  if (promo.expires_at && Date.parse(promo.expires_at) <= Date.now()) {
    return redeemGateError("revoked", 410, normalized);
  }

  const used = Number(promo.used_count) || 0;
  const maxUses = Number(promo.max_uses) || 0;
  const prefix = `promo:${normalized}:`;
  const pending = Object.entries(readCredits().creditedKeys || {}).filter(([k, v]) => v?.pending && k.startsWith(prefix) && !k.slice(prefix.length).includes(":")).length;
  if (used + pending >= maxUses) {
    return redeemGateError("exhausted", 410, normalized);
  }

  const deep = Number(promo.deep);
  if (!(deep > 0)) {
    return { ok: false, error: "invalid_promo", status: 500 };
  }

  const idemKey = promoIdempotencyKey(normalized, apiId);
  // Sync claim before await — blocks concurrent double New API credit.
  const claim = claimPromoIdempotencyKey(idemKey, {
    userId: `cd_uid_${apiId}`,
    deep,
    usd: deep * 0.1,
    code: normalized,
  });
  if (!claim.ok) {
    return redeemGateError("already_redeemed", 409, normalized);
  }

  const note = `promo:${normalized}`;
  const newApiCredit = await creditNewApiDeep(apiId, deep, note);
  if (!newApiCredit?.ok) {
    // An ambiguous failure may have credited the wallet, so the claim stays.
    if (isPreflightCreditError(newApiCredit)) releasePromoIdempotencyKey(idemKey);
    return {
      ok: false,
      error: newApiCredit?.error || "newapi_credit_failed",
      status: 502,
      detail: newApiCredit?.detail || newApiCredit?.error,
      code: normalized,
      deep,
    };
  }

  // Drop pending stub then write real ledger (sync pair; no await between).
  releasePromoIdempotencyKey(idemKey);
  const credit = creditDeep(`cd_uid_${apiId}`, deep, idemKey);

  if (!credit.already) {
    const store = readPromos();
    const row = store.promos[normalized];
    if (row) {
      row.used_count = (Number(row.used_count) || 0) + 1;
      store.promos[normalized] = row;
      writePromos(store);
    }
  }

  const orderResult = recordRedeemOrder({
    userId: `cd_uid_${apiId}`,
    code: normalized,
    deep,
    creditUsd: deep * 0.1,
    quota: newApiCredit.quota,
  });

  return {
    ok: true,
    already: Boolean(credit.already),
    code: normalized,
    deep,
    credit: deep * 0.1,
    deepUsd: deep * 0.1,
    quota: newApiCredit.quota,
    user_id: apiId,
    order: orderResult?.order || null,
    promo: publicPromo(getPromo(normalized)),
  };
}
