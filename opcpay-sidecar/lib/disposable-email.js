/**
 * Disposable / temp-mail domain denylist (API-188).
 *
 * Status (2026-12-05 Asia/Taipei): **RE-ENABLED** per Kyle「ban all @euploading.com sign up」.
 * Enforcement requires BOTH wiring in server.js AND config `enabled: true`
 * (or env `CD_DISPOSABLE_EMAIL_BLOCK=1`).
 *
 * When enabled, blocks by email domain (local-part +tags ignored).
 * Gmail/provider +tag normalize (API-113/164) does NOT apply to these domains.
 *
 * Sources (merged, lowercase):
 * 1) Seed domains (starts with euploading.com)
 * 2) Optional JSON config CD_DISPOSABLE_DOMAINS_PATH
 *    default /opt/cachedeep/config/disposable-email-domains.json
 * 3) Optional newline list file CD_DISPOSABLE_DOMAINS_LIST
 *
 * No MX lookup by default (false-positive risk).
 */
import fs from "node:fs";
import path from "node:path";

/** Always-on seed — confirmed farm + common temp providers seen in smoke/abuse. */
const SEED_DOMAINS = Object.freeze([
  "euploading.com",
  // mail.tm / similar temp hosts (extend via config as needed)
  "mail.tm",
  "tmpmail.org",
  "tmpmail.net",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamailblock.com",
  "sharklasers.com",
  "grr.la",
  "guerrillamail.de",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
  "cool.fr.nf",
  "jetable.org",
  "trashmail.com",
  "trashmail.me",
  "trashmail.net",
  "maildrop.cc",
  "discard.email",
  "discardmail.com",
  "mailinator.com",
  "mailnesia.com",
  "temp-mail.org",
  "tempmail.com",
  "10minutemail.com",
  "10minutemail.net",
  "throwaway.email",
  "getnada.com",
  "nada.ltd",
  "emailondeck.com",
  "moakt.com",
  "tempail.com",
]);

const MESSAGE_ZH = "暫不支援此電郵域名，請使用常用電郵註冊";

function configPath() {
  return (
    process.env.CD_DISPOSABLE_DOMAINS_PATH ||
    "/opt/cachedeep/config/disposable-email-domains.json"
  );
}

function listPath() {
  return String(process.env.CD_DISPOSABLE_DOMAINS_LIST || "").trim();
}

/**
 * @param {string} domain
 * @returns {string}
 */
export function normalizeEmailDomain(domain) {
  return String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "")
    .replace(/\.+$/, "");
}

/**
 * Extract registrable-ish domain from email. +tags stay in local-part only.
 * @param {string} email
 * @returns {string} empty if invalid
 */
export function emailDomain(email) {
  const raw = String(email || "")
    .trim()
    .toLowerCase();
  const at = raw.lastIndexOf("@");
  if (at < 0) return "";
  return normalizeEmailDomain(raw.slice(at + 1));
}

/**
 * @param {unknown} value
 * @param {Set<string>} into
 */
function addDomains(value, into) {
  if (!value) return;
  if (typeof value === "string") {
    for (const part of value.split(/[\s,;]+/)) {
      const d = normalizeEmailDomain(part);
      if (d && d.includes(".")) into.add(d);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addDomains(item, into);
    return;
  }
  if (typeof value === "object") {
    if (Array.isArray(value.domains)) addDomains(value.domains, into);
    if (Array.isArray(value.block)) addDomains(value.block, into);
    if (Array.isArray(value.denylist)) addDomains(value.denylist, into);
  }
}

let cached = null;
let cachedAt = 0;
let cachedEnabled = false;
const CACHE_MS = 30_000;

/**
 * Kill switch: default OFF after API-188 revert.
 * Enable only with CD_DISPOSABLE_EMAIL_BLOCK=1 or config.enabled === true.
 */
export function isDisposableBlockEnabled() {
  loadDomainSet();
  return cachedEnabled;
}

function readEnabledFlag(raw) {
  const env = String(process.env.CD_DISPOSABLE_EMAIL_BLOCK || "")
    .trim()
    .toLowerCase();
  if (["1", "true", "yes", "on"].includes(env)) return true;
  if (["0", "false", "no", "off"].includes(env)) return false;
  if (raw && typeof raw === "object" && "enabled" in raw) {
    return raw.enabled === true || raw.enabled === 1 || raw.enabled === "true";
  }
  return false;
}

function loadDomainSet(force = false) {
  const now = Date.now();
  if (!force && cached && now - cachedAt < CACHE_MS) return cached;

  const set = new Set(SEED_DOMAINS.map(normalizeEmailDomain));
  let enabled = false;

  try {
    const file = configPath();
    if (file && fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      enabled = readEnabledFlag(raw);
      addDomains(raw, set);
    } else {
      enabled = readEnabledFlag(null);
    }
  } catch {
    enabled = readEnabledFlag(null);
  }

  try {
    const list = listPath();
    if (list && fs.existsSync(list)) {
      const text = fs.readFileSync(list, "utf8");
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const d = normalizeEmailDomain(trimmed.split(/\s+/)[0]);
        if (d && d.includes(".")) set.add(d);
      }
    }
  } catch {
    /* keep seed+json */
  }

  // Env overlay: CD_DISPOSABLE_DOMAINS=a.com,b.com
  addDomains(process.env.CD_DISPOSABLE_DOMAINS, set);

  cached = set;
  cachedEnabled = enabled;
  cachedAt = now;
  return set;
}

/** Test helper / Admin: force reload. */
export function reloadDisposableDomains() {
  return loadDomainSet(true);
}

/**
 * @param {string} emailOrDomain
 * @returns {boolean}
 */
export function isDisposableEmailDomain(emailOrDomain) {
  if (!isDisposableBlockEnabled()) return false;
  const raw = String(emailOrDomain || "")
    .trim()
    .toLowerCase();
  if (!raw) return false;
  const domain = raw.includes("@") ? emailDomain(raw) : normalizeEmailDomain(raw);
  if (!domain) return false;
  const set = loadDomainSet();
  if (set.has(domain)) return true;
  // Subdomain match: foo.euploading.com
  for (const blocked of set) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/**
 * Gate helper for auth routes.
 * @param {string} email
 * @returns {{ ok: true } | { ok: false, error: string, message: string, domain: string, status: number }}
 */
export function assertNotDisposableEmail(email) {
  const domain = emailDomain(email);
  if (!domain) {
    return {
      ok: false,
      error: "invalid_email",
      message: "請輸入有效電郵",
      domain: "",
      status: 400,
    };
  }
  if (isDisposableEmailDomain(email)) {
    return {
      ok: false,
      error: "disposable_email_blocked",
      message: MESSAGE_ZH,
      domain,
      status: 403,
    };
  }
  return { ok: true };
}

export function disposableEmailPublicMessage() {
  return MESSAGE_ZH;
}

/**
 * Lightweight stats for Admin / health (no full list dump by default).
 */
export function disposableEmailStats() {
  const set = loadDomainSet();
  const enabled = isDisposableBlockEnabled();
  return {
    ok: true,
    enabled,
    count: set.size,
    seed_count: SEED_DOMAINS.length,
    config_path: configPath(),
    list_path: listPath() || null,
    euploading_in_seed: set.has("euploading.com"),
    euploading_blocked: enabled && set.has("euploading.com"),
  };
}
