/**
 * Special signup invite codes (register aff field) → Deep bonus.
 * These are NOT New API aff_code and NOT Credits shared promos.
 * File: /opt/cachedeep/config/signup-invites.json (optional; FEIYU6767 baked in).
 * When the config file exists, it is the sole source of truth (Admin CRUD).
 */
import fs from "node:fs";
import path from "node:path";

const DEFAULTS = {
  FEIYU6767: { deep: 5, note: "special signup invite" },
};

export function signupInvitesPath() {
  return (
    process.env.CD_SIGNUP_INVITES_PATH ||
    "/opt/cachedeep/config/signup-invites.json"
  );
}

export function normalizeSignupInviteCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase();
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

/**
 * @returns {Record<string, { deep: number, note: string }> | null}
 * null = config file missing (fall back to DEFAULTS).
 */
function readFileMapOrNull() {
  try {
    const file = signupInvitesPath();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const src =
      raw?.invites && typeof raw.invites === "object" ? raw.invites : raw;
    if (!src || typeof src !== "object") return {};
    const out = {};
    for (const [k, v] of Object.entries(src)) {
      const code = normalizeSignupInviteCode(k);
      if (!code) continue;
      if (v == null || v === false) continue;
      const deep = Number(v?.deep ?? v);
      if (!(deep > 0)) continue;
      out[code] = {
        deep,
        note: String(v?.note || "").trim() || `signup:${code}`,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function persistInviteMap(map) {
  const invites = {};
  for (const [code, row] of Object.entries(map || {})) {
    const key = normalizeSignupInviteCode(code);
    if (!key || !row) continue;
    invites[key] = {
      deep: Number(row.deep),
      note: String(row.note || "").trim() || `signup:${key}`,
    };
  }
  writeJsonAtomic(signupInvitesPath(), {
    invites,
    updatedAt: new Date().toISOString(),
  });
  return invites;
}

/** Effective map: file if present, else baked defaults. */
export function signupInviteMap() {
  const file = readFileMapOrNull();
  if (file !== null) return file;
  return { ...DEFAULTS };
}

/**
 * @param {string} code
 * @returns {{ deep: number, note: string, code: string } | null}
 */
export function lookupSignupInvite(code) {
  const key = normalizeSignupInviteCode(code);
  if (!key) return null;
  const row = signupInviteMap()[key];
  if (!row) return null;
  return { code: key, deep: Number(row.deep), note: row.note || `signup:${key}` };
}

/**
 * Deep amount for this signup invite, or 0 if not special.
 * @param {string} code
 */
export function signupInviteBonusDeep(code) {
  return lookupSignupInvite(code)?.deep || 0;
}

/** Public row for Admin list. */
export function publicSignupInvite(code, row) {
  const key = normalizeSignupInviteCode(code);
  if (!key || !row) return null;
  return {
    code: key,
    deep: Number(row.deep) || 0,
    note: String(row.note || "").trim() || `signup:${key}`,
  };
}

/**
 * @returns {{ ok: true, items: object[], total: number }}
 */
export function listSignupInvites() {
  const map = signupInviteMap();
  const items = Object.entries(map)
    .map(([code, row]) => publicSignupInvite(code, row))
    .filter(Boolean)
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return { ok: true, items, total: items.length };
}

/**
 * Create or replace a signup invite. Writes config file (becomes sole source).
 * @param {{ code: string, deep: number, note?: string }} input
 */
export function upsertSignupInvite(input = {}) {
  const code = normalizeSignupInviteCode(input.code);
  if (!code || code.length < 2 || code.length > 64) {
    return { ok: false, error: "invalid_code", status: 400 };
  }
  if (!/^[A-Z0-9_-]+$/.test(code)) {
    return { ok: false, error: "invalid_code", status: 400 };
  }
  const deep = Number(input.deep);
  if (!(deep > 0) || !Number.isFinite(deep)) {
    return { ok: false, error: "deep_required", status: 400 };
  }
  const map = { ...signupInviteMap() };
  const existed = Boolean(map[code]);
  map[code] = {
    deep: Math.round((deep + Number.EPSILON) * 100) / 100,
    note: String(input.note || "").trim().slice(0, 200) || `signup:${code}`,
  };
  persistInviteMap(map);
  return {
    ok: true,
    created: !existed,
    invite: publicSignupInvite(code, map[code]),
  };
}

/**
 * Delete a signup invite. Writes config file without that code.
 * @param {string} code
 */
export function deleteSignupInvite(code) {
  const key = normalizeSignupInviteCode(code);
  if (!key) return { ok: false, error: "invalid_code", status: 400 };
  const map = { ...signupInviteMap() };
  if (!map[key]) return { ok: false, error: "not_found", status: 404 };
  const removed = publicSignupInvite(key, map[key]);
  delete map[key];
  persistInviteMap(map);
  return { ok: true, invite: removed };
}
