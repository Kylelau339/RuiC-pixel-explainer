/**
 * Per API key billing mode: auto | pass_only | payg_only.
 * Stored by key fingerprint, never the raw key.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { dataDir } from "./env.js";

const MODES = new Set(["auto", "pass_only", "payg_only"]);

function modePath() {
  return path.join(dataDir(), "pass-billing-modes.json");
}

/** Same normalization as the routing proxy: trim, drop Bearer, drop a leading sk-. */
export function normalizeTokenKey(tokenKey) {
  let raw = String(tokenKey || "").trim();
  if (!raw) return "";
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (/^sk-/i.test(raw)) raw = raw.slice(3);
  return raw;
}

export function keyFingerprint(tokenKey) {
  const raw = normalizeTokenKey(tokenKey);
  if (!raw) return null;
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(modePath(), "utf8"));
  } catch {
    return { byKey: {} };
  }
}

function writeAll(data) {
  fs.mkdirSync(path.dirname(modePath()), { recursive: true });
  const tmp = `${modePath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, modePath());
}

export function normalizeBillingMode(mode) {
  const value = String(mode || "auto").trim();
  return MODES.has(value) ? value : null;
}

export function getBillingMode(tokenKey) {
  const fp = keyFingerprint(tokenKey);
  if (!fp) return "auto";
  const row = readAll().byKey?.[fp];
  return normalizeBillingMode(row?.mode) || "auto";
}

export function setBillingMode({ userId, tokenKey, mode }) {
  const normalized = normalizeBillingMode(mode);
  const fp = keyFingerprint(tokenKey);
  if (!normalized || !fp || !userId) {
    const err = new Error("invalid_billing_mode");
    err.status = 400;
    err.body = { ok: false, error: "invalid_billing_mode" };
    throw err;
  }
  const data = readAll();
  data.byKey = data.byKey || {};
  data.byKey[fp] = {
    userId,
    mode: normalized,
    updatedAt: new Date().toISOString(),
  };
  writeAll(data);
  return { ok: true, mode: normalized, key_fp: fp };
}

export function listBillingModes(userId) {
  const data = readAll();
  return Object.entries(data.byKey || {})
    .filter(([, row]) => row.userId === userId)
    .map(([fp, row]) => ({ key_fp: fp, mode: row.mode, updated_at: row.updatedAt }));
}
