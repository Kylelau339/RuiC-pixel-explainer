/**
 * Per API key billing mode: auto | pass_only | payg_only.
 * Stored by key fingerprint, never the raw key.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { dataDir } from "./env.js";
import { readLedger, viewLedger, writeLedger } from "./pass-ledger-file.js";

const MODES = new Set(["auto", "pass_only", "payg_only"]);

function modePath() {
  return path.join(dataDir(), "pass-billing-modes.json");
}

/** Same normalization as the routing proxy: trim, drop Bearer, a leading sk-, and any -suffix. */
export function normalizeTokenKey(tokenKey) {
  let raw = String(tokenKey || "").trim();
  if (!raw) return "";
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (/^sk-/i.test(raw)) raw = raw.slice(3);
  return raw.split("-")[0];
}

export function keyFingerprint(tokenKey) {
  const raw = normalizeTokenKey(tokenKey);
  if (!raw) return null;
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

function readAll() {
  return viewLedger(modePath(), { byKey: {} });
}

/** Create the mode file at startup so the proxy can read it before anyone saves a mode. */
export function ensureBillingModeFile() {
  if (fs.existsSync(modePath())) return false;
  writeLedger(modePath(), { byKey: {} });
  return true;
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
    err.local = true;
    err.body = { ok: false, error: "invalid_billing_mode" };
    throw err;
  }
  const data = readLedger(modePath(), { byKey: {} });
  data.byKey = data.byKey || {};
  data.byKey[fp] = {
    userId,
    mode: normalized,
    updatedAt: new Date().toISOString(),
  };
  writeLedger(modePath(), data);
  return { ok: true, mode: normalized, key_fp: fp };
}

export function listBillingModes(userId) {
  const data = readAll();
  return Object.entries(data.byKey || {})
    .filter(([, row]) => row.userId === userId)
    .map(([fp, row]) => ({ key_fp: fp, mode: row.mode, updated_at: row.updatedAt }));
}
